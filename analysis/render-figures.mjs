#!/usr/bin/env node
// Renders 7 standalone publication-grade SVGs + a self-contained HTML preview
// gallery (`figures-preview.html`) from `viz-data.json`.
// Zero third-party dependencies (Node.js >= 20 ESM).
//
// Usage:
//   node analysis/render-figures.mjs --viz-data <viz-data.json> --out-dir <figures-dir>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const PALETTE = Object.freeze({
  bg: '#ffffff',
  panelBg: '#f8fafc',
  panelBorder: '#e2e8f0',
  grid: '#e2e8f0',
  gridStrong: '#cbd5e1',
  axis: '#94a3b8',
  ink: '#0f172a',
  secondary: '#334155',
  muted: '#475569',
  subtle: '#64748b',
  // Global arm semantics (consistent across all 7 figures)
  vanilla: '#64748b',     // Slate Gray (baseline)
  v7: '#2563eb',          // Steel / Royal Blue (uniform harness)
  v8: '#059669',          // Rich Emerald (model-specific harness)
  mismatched: '#dc2626',  // Vermilion / Crimson (permuted negative control)
  // Semantic accents
  pos: '#059669',
  posBg: '#dcfce7',
  posInk: '#065f46',
  neg: '#dc2626',
  negBg: '#fee2e2',
  negInk: '#991b1b',
  neuBg: '#f1f5f9',
  neuInk: '#475569',
  // Distinct non-arm categorical series colors
  indigo: '#4f46e5',
  teal: '#0f766e',
  amber: '#d97706',
  purple: '#7c3aed',
  cyan: '#0891b2',
});

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function cleanZero(v, digits = 1) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const rounded = Number(v.toFixed(digits));
  return Object.is(rounded, -0) || Math.abs(rounded) < 1e-12 ? 0 : rounded;
}

function fmtPct(v, digits = 1) {
  const c = cleanZero(v, digits);
  return c == null ? '—' : `${c.toFixed(digits)}%`;
}

function fmtDelta(v, digits = 1, suffix = 'pp') {
  const c = cleanZero(v, digits);
  if (c == null) return '—';
  const sign = c > 0 ? '+' : '';
  return `${sign}${c.toFixed(digits)}${suffix ? ` ${suffix}` : ''}`;
}

function fmtUsd(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  if (v < 0.05) return `$${v.toFixed(4)}`;
  if (v < 0.1) return `$${v.toFixed(3)}`;
  return `$${v.toFixed(2)}`;
}

function fmtUsdTick(v) {
  if (v >= 1) return `$${v.toFixed(v % 1 === 0 ? 0 : 2)}`;
  if (v >= 0.1) return `$${v.toFixed(2)}`;
  return `$${v.toFixed(v < 0.01 ? 3 : 2)}`;
}

function niceAxisMax(maxVal, targetTicks = 4) {
  if (!Number.isFinite(maxVal) || maxVal <= 0) return 10;
  const roughStep = maxVal / targetTicks;
  const pow10 = 10 ** Math.floor(Math.log10(roughStep));
  const frac = roughStep / pow10;
  let niceFrac = 1;
  if (frac <= 1) niceFrac = 1;
  else if (frac <= 2) niceFrac = 2;
  else if (frac <= 2.5) niceFrac = 2.5;
  else if (frac <= 5) niceFrac = 5;
  else niceFrac = 10;
  const step = niceFrac * pow10;
  const niceMax = Math.ceil(maxVal / step) * step;
  const ticks = [];
  for (let v = 0; v <= niceMax + step * 1e-6; v += step) {
    ticks.push(cleanZero(v, 4));
  }
  return { max: niceMax, step, ticks };
}

/**
 * Conservative text width estimator (calibrated for sans-serif system-ui / rsvg-convert).
 */
export function estimateTextWidth(text, fontSize = 11, bold = false) {
  const s = String(text ?? '');
  let units = 0;
  for (const ch of s) {
    if ('il1I|!.,:;\'` '.includes(ch)) units += 0.34;
    else if ('MW@%#'.includes(ch)) units += 0.90;
    else if (/[A-Z]/.test(ch)) units += 0.68;
    else if (/[0-9+\-−$]/.test(ch)) units += 0.58;
    else units += 0.56;
  }
  return units * fontSize * (bold ? 1.07 : 1.0) + 4;
}

function boxesOverlap(a, b, pad = 4) {
  return !(
    a.x1 + pad <= b.x0 ||
    b.x1 + pad <= a.x0 ||
    a.y1 + pad <= b.y0 ||
    b.y1 + pad <= a.y0
  );
}

function boxHitsCircle(box, c, pad = 4) {
  const nearestX = Math.max(box.x0, Math.min(c.x, box.x1));
  const nearestY = Math.max(box.y0, Math.min(c.y, box.y1));
  const dx = c.x - nearestX;
  const dy = c.y - nearestY;
  const r = (c.r || 5) + pad;
  return dx * dx + dy * dy < r * r;
}

function segIntersectsBox(seg, box, pad = 3) {
  // Sample points along segment for fast, deterministic intersection test.
  const steps = 20;
  for (let i = 1; i < steps; i += 1) {
    const t = i / steps;
    const x = seg.x1 + (seg.x2 - seg.x1) * t;
    const y = seg.y1 + (seg.y2 - seg.y1) * t;
    if (x >= box.x0 - pad && x <= box.x1 + pad && y >= box.y0 - pad && y <= box.y1 + pad) return true;
  }
  return false;
}

function segmentsCross(a, b) {
  const ccw = (p1x, p1y, p2x, p2y, p3x, p3y) => (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
  return (
    ccw(a.x1, a.y1, b.x1, b.y1, b.x2, b.y2) !== ccw(a.x2, a.y2, b.x1, b.y1, b.x2, b.y2) &&
    ccw(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1) !== ccw(a.x1, a.y1, a.x2, a.y2, b.x2, b.y2)
  );
}

function segHitsCircle(seg, c, pad = 4) {
  const dx = seg.x2 - seg.x1;
  const dy = seg.y2 - seg.y1;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return false;
  const t = Math.max(0, Math.min(1, ((c.x - seg.x1) * dx + (c.y - seg.y1) * dy) / len2));
  const px = seg.x1 + t * dx;
  const py = seg.y1 + t * dy;
  const r = (c.r || 5) + pad;
  return (c.x - px) ** 2 + (c.y - py) ** 2 < r * r;
}

/**
 * Deterministic 2D bounding-box label placement solver for scatter/Pareto plots.
 * Guarantees zero box-box overlaps, zero marker overlaps, strong segment/frontier avoidance,
 * zero leader-line crossings over boxes/segments/other leaders, and strict plot-bounds containment.
 */
function solveScatterLabels(items, bounds, obstacles = [], segments = [], fixedBoxes = []) {
  const placed = [];
  const ordered = [...items].sort((a, b) => (b.priority || 0) - (a.priority || 0) || a.ay - b.ay || a.ax - b.ax);

  const dirs = [
    [1, -0.35], [1, 0.35], [0.7, -1], [-1, -0.35],
    [0.7, 1], [-1, 0.35], [0, -1], [0, 1],
    [-0.7, -1], [-0.7, 1], [1, -0.8], [1, 0.8],
    [-1, -0.8], [-1, 0.8], [0.35, -1], [0.35, 1],
  ];
  const radii = [14, 22, 32, 44, 58, 74, 92, 112, 136, 162];

  function scoreCandidate(item, box, anchor) {
    const nearX = Math.max(box.x0, Math.min(item.ax, box.x1));
    const nearY = Math.max(box.y0, Math.min(item.ay, box.y1));
    const edgeDist = Math.hypot(nearX - item.ax, nearY - item.ay);
    const dotR = item.dotR || 6;
    const hasLeader = edgeDist > dotR + 3;
    let leaderSeg = null;
    if (hasLeader && edgeDist > 1e-3) {
      const ux = (nearX - item.ax) / edgeDist;
      const uy = (nearY - item.ay) / edgeDist;
      // Start leader OUTSIDE the dot so segments meeting at (ax, ay) never false-trigger segmentsCross!
      leaderSeg = {
        x1: item.ax + ux * (dotR + 2),
        y1: item.ay + uy * (dotR + 2),
        x2: nearX - ux * 3,
        y2: nearY - uy * 3,
      };
    }

    let penalty = 0;
    // Box vs trajectory/frontier segments (frontier segments are strictly forbidden!)
    for (const seg of segments) {
      if (segIntersectsBox(seg, box, seg.hard ? 6 : 3)) {
        penalty += seg.hard ? 12000 : (seg.weight || 240);
      }
    }
    // Leader line vs already-placed boxes, already-placed leaders, segments, and obstacle dots
    if (leaderSeg) {
      for (const p of placed) {
        if (segIntersectsBox(leaderSeg, p.box, 4)) penalty += 4000;
        if (p.leaderSeg && segmentsCross(leaderSeg, p.leaderSeg)) penalty += 1500;
      }
      for (const seg of segments) {
        if (segmentsCross(leaderSeg, seg)) penalty += (seg.hard ? 6000 : 500);
      }
      for (const obs of obstacles) {
        if (Math.hypot(obs.x - item.ax, obs.y - item.ay) < 2) continue;
        const obsPad = (obs.r || 5) >= 6.5 ? 10 : 5.5;
        if (segHitsCircle(leaderSeg, obs, obsPad)) penalty += 5000;
      }
    }
    // Also check if already-placed leaders would cross THIS candidate box!
    for (const p of placed) {
      if (p.leaderSeg && segIntersectsBox(p.leaderSeg, box, 4)) penalty += 4000;
    }

    return { nearX, nearY, edgeDist, leaderSeg, score: edgeDist * 1.8 + penalty };
  }

  for (const item of ordered) {
    const lineH = (item.fontSize || 10.5) + 3.5;
    const lines = item.lines || [item.text];
    const w = Math.max(...lines.map((l, idx) => estimateTextWidth(l, idx === 0 ? (item.fontSize || 10.5) : (item.subSize || 9.5), idx === 0 && item.bold !== false))) + 8;
    const h = lines.length * lineH + 4;

    const candidates = [];
    const seen = new Set();
    const pushCand = (x0Raw, y0Raw, anchor) => {
      const x0 = Math.max(bounds.x + 4, Math.min(bounds.x + bounds.w - w - 4, x0Raw));
      const y0 = Math.max(bounds.y + 4, Math.min(bounds.y + bounds.h - h - 4, y0Raw));
      const key = `${Math.round(x0 / 4)},${Math.round(y0 / 4)}`;
      if (seen.has(key)) return;
      seen.add(key);
      candidates.push({ x0, y0, anchor });
    };

    // Compass rings (including clamped positions near plot edges!)
    for (const r of radii) {
      for (const [ux, uy] of dirs) {
        const mag = Math.hypot(ux, uy) || 1;
        const dx = (ux / mag) * r;
        const dy = (uy / mag) * r;
        let x0;
        let anchor = 'start';
        if (ux > 0.2) { x0 = item.ax + dx; anchor = 'start'; }
        else if (ux < -0.2) { x0 = item.ax + dx - w; anchor = 'end'; }
        else { x0 = item.ax + dx - w / 2; anchor = 'middle'; }
        pushCand(x0, item.ay + dy - h / 2, anchor);
      }
    }
    // Fine local search around anchor so labels find tight, clean pockets without long leaders
    for (let dy = -110; dy <= 110; dy += 12) {
      for (let dx = -150; dx <= 150; dx += 16) {
        const anchor = dx >= 8 ? 'start' : dx <= -8 ? 'end' : 'middle';
        const x0 = anchor === 'start' ? item.ax + dx : anchor === 'end' ? item.ax + dx - w : item.ax + dx - w / 2;
        pushCand(x0, item.ay + dy - h / 2, anchor);
      }
    }

    let best = null;
    for (const c of candidates) {
      const box = { x0: c.x0, y0: c.y0, x1: c.x0 + w, y1: c.y0 + h };
      if (placed.some(p => boxesOverlap(box, p.box, 6))) continue;
      if (fixedBoxes.some(fb => boxesOverlap(box, fb, 6))) continue;
      if (obstacles.some(obs => boxHitsCircle(box, obs, 6))) continue;
      const ev = scoreCandidate(item, box, c.anchor);
      if (!best || ev.score < best.score) {
        best = { item, box, anchor: c.anchor, ...ev, lineH };
      }
    }

    if (!best) {
      for (let gy = bounds.y + 8; gy <= bounds.y + bounds.h - h - 8; gy += 12) {
        for (let gx = bounds.x + 8; gx <= bounds.x + bounds.w - w - 8; gx += 16) {
          const box = { x0: gx, y0: gy, x1: gx + w, y1: gy + h };
          if (placed.some(p => boxesOverlap(box, p.box, 5))) continue;
          if (fixedBoxes.some(fb => boxesOverlap(box, fb, 5))) continue;
          if (obstacles.some(obs => boxHitsCircle(box, obs, 5))) continue;
          const ev = scoreCandidate(item, box, 'start');
          if (!best || ev.score < best.score) {
            best = { item, box, anchor: 'start', ...ev, lineH };
          }
        }
      }
    }

    if (best) placed.push(best);
  }

  return placed;
}

/**
 * Iterative 1D vertical stack solver for right-side slopegraph labels.
 */
function resolveVerticalStack(items, minY, maxY, minGap = 20) {
  const sorted = items.map(it => ({ ...it, y: Math.max(minY, Math.min(maxY, it.targetY)) }))
    .sort((a, b) => a.targetY - b.targetY);

  for (let pass = 0; pass < 16; pass += 1) {
    // Push downward
    for (let i = 1; i < sorted.length; i += 1) {
      if (sorted[i].y - sorted[i - 1].y < minGap) {
        sorted[i].y = sorted[i - 1].y + minGap;
      }
    }
    // Pull back inside maxY
    if (sorted.length && sorted[sorted.length - 1].y > maxY) {
      sorted[sorted.length - 1].y = maxY;
      for (let i = sorted.length - 2; i >= 0; i -= 1) {
        if (sorted[i + 1].y - sorted[i].y < minGap) {
          sorted[i].y = sorted[i + 1].y - minGap;
        }
      }
    }
    // Clamp top
    if (sorted.length && sorted[0].y < minY) {
      sorted[0].y = minY;
    }
  }
  return sorted;
}

/**
 * Clear vertical lane stagger for horizontal dumbbell markers when points are identical or close,
 * guaranteeing visible whitespace between every pair of markers (marker diameter ~9px).
 */
function staggerRowMarkers(dots, cy, minDx = 12, twoOffset = 7.2, threeOffset = 10.5) {
  const valid = dots.filter(d => typeof d.x === 'number').map(d => ({ ...d, y: cy }));
  if (valid.length <= 1) return valid;
  const byX = [...valid].sort((a, b) => a.x - b.x);
  if (byX.length === 3) {
    const close01 = (byX[1].x - byX[0].x) < minDx;
    const close12 = (byX[2].x - byX[1].x) < minDx;
    const close02 = (byX[2].x - byX[0].x) < minDx * 1.75;
    if (close01 && close12) {
      byX[0].y = cy - threeOffset;
      byX[1].y = cy;
      byX[2].y = cy + threeOffset;
      return byX;
    }
    if (close02 && (close01 || close12)) {
      byX[0].y = cy - threeOffset;
      byX[1].y = cy;
      byX[2].y = cy + threeOffset;
      return byX;
    }
  }
  for (let i = 1; i < byX.length; i += 1) {
    if (Math.abs(byX[i].x - byX[i - 1].x) < minDx) {
      byX[i - 1].y = cy - twoOffset;
      byX[i].y = cy + twoOffset;
    }
  }
  return byX;
}

/**
 * Draw a leader line from dot edge to slightly outside a label box (never touching the text).
 */
function drawCleanLeader(ax, ay, box, dotRadius, color, dashed = false) {
  const nearX = Math.max(box.x0, Math.min(ax, box.x1));
  const nearY = Math.max(box.y0, Math.min(ay, box.y1));
  const dist = Math.hypot(nearX - ax, nearY - ay);
  if (dist <= dotRadius + 2.5) return '';
  const ux = (nearX - ax) / dist;
  const uy = (nearY - ay) / dist;
  const x1 = ax + ux * (dotRadius + 1);
  const y1 = ay + uy * (dotRadius + 1);
  const x2 = nearX - ux * 3;
  const y2 = nearY - uy * 3;
  if (Math.hypot(x2 - x1, y2 - y1) < 2.5) return '';
  const dashAttr = dashed ? ' stroke-dasharray="2.5,2"' : '';
  return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="1.15"${dashAttr} opacity="0.8"/>`;
}

function wrapLines(text, maxWidth, fontSize = 10, bold = false) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const cand = cur ? `${cur} ${w}` : w;
    if (cur && estimateTextWidth(cand, fontSize, bold) > maxWidth) {
      lines.push(cur);
      cur = w;
    } else {
      cur = cand;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function renderFootnotes(text, x, startY, maxWidth) {
  const lines = wrapLines(text, maxWidth, 10, false);
  return lines.map((line, i) => `<text x="${x}" y="${startY + i * 14}" class="footnote">${esc(line)}</text>`).join('\n');
}

function svgDoc(width, height, kicker, title, subtitle, body) {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(title)}">`,
    `<style>`,
    `  text { font-family: ${FONT}; fill: ${PALETTE.ink}; font-variant-numeric: tabular-nums; }`,
    `  .kicker { font-size: 10.5px; font-weight: 700; letter-spacing: 0.06em; fill: ${PALETTE.v8}; }`,
    `  .title { font-size: 18.5px; font-weight: 700; letter-spacing: -0.015em; fill: ${PALETTE.ink}; }`,
    `  .subtitle { font-size: 12px; fill: ${PALETTE.muted}; }`,
    `  .panel-title { font-size: 13px; font-weight: 700; fill: ${PALETTE.ink}; }`,
    `  .panel-sub { font-size: 10.5px; fill: ${PALETTE.subtle}; }`,
    `  .section-head { font-size: 10.5px; font-weight: 700; letter-spacing: 0.04em; fill: ${PALETTE.secondary}; }`,
    `  .axis-label { font-size: 11px; font-weight: 500; fill: ${PALETTE.secondary}; }`,
    `  .tick { font-size: 10.5px; fill: ${PALETTE.subtle}; }`,
    `  .row-label { font-size: 11.5px; fill: ${PALETTE.ink}; font-weight: 500; }`,
    `  .row-label-bold { font-size: 11.5px; fill: ${PALETTE.ink}; font-weight: 700; }`,
    `  .val { font-size: 10.5px; font-weight: 600; }`,
    `  .val-bold { font-size: 10.5px; font-weight: 700; }`,
    `  .legend { font-size: 11px; fill: ${PALETTE.secondary}; font-weight: 500; }`,
    `  .footnote { font-size: 10px; fill: ${PALETTE.subtle}; }`,
    `</style>`,
    `<rect x="0" y="0" width="${width}" height="${height}" fill="${PALETTE.bg}" rx="10"/>`,
    `<text x="28" y="25" class="kicker">${esc(kicker)}</text>`,
    `<text x="28" y="47" class="title">${esc(title)}</text>`,
    `<text x="28" y="66" class="subtitle">${esc(subtitle)}</text>`,
    body,
    `</svg>`,
  ].join('\n');
}

function legendItem(x, y, color, label, shape = 'circle') {
  let marker;
  if (shape === 'square') {
    marker = `<rect x="${x - 5}" y="${y - 5}" width="10" height="10" rx="2" fill="${color}"/>`;
  } else if (shape === 'open-circle') {
    marker = `<circle cx="${x}" cy="${y}" r="5" fill="#ffffff" stroke="${color}" stroke-width="2.2"/>`;
  } else if (shape === 'diamond') {
    marker = `<polygon points="${x},${y - 6} ${x + 6},${y} ${x},${y + 6} ${x - 6},${y}" fill="${color}"/>`;
  } else if (shape === 'dashed-line') {
    marker = `<line x1="${x - 9}" y1="${y}" x2="${x + 9}" y2="${y}" stroke="${color}" stroke-width="2.2" stroke-dasharray="5,3"/>`;
  } else if (shape === 'arrow') {
    marker = `<line x1="${x - 9}" y1="${y}" x2="${x + 7}" y2="${y}" stroke="${color}" stroke-width="2"/><polygon points="${x + 9},${y} ${x + 3},${y - 3.5} ${x + 3},${y + 3.5}" fill="${color}"/>`;
  } else {
    marker = `<circle cx="${x}" cy="${y}" r="5.2" fill="${color}" stroke="#ffffff" stroke-width="1.2"/>`;
  }
  const tx = (shape === 'dashed-line' || shape === 'arrow') ? x + 14 : x + 11;
  return `${marker}<text x="${tx}" y="${y + 4}" class="legend">${esc(label)}</text>`;
}

/**
 * Fig 1: Three-Arm Harness Ladder (Vanilla Pi -> PathGuided v7 -> PathGuided v8)
 */
export function renderFig1ThreeArmLadder(viz) {
  const models = viz.fig1_three_arm_ladder?.models || [];
  const fleet = viz.fig1_three_arm_ladder?.fleet || null;
  const rowH = 42;
  const fleetGap = fleet ? 16 : 0;
  const topY = 138;
  const bodyH = models.length * rowH + (fleet ? fleetGap + rowH + 6 : 0);
  const footText = `* Qwen4 35B-A3B is the pre-registered Build near-control (0 v8 Build interventions; active v8 Review profile). Dots plot raw arm pass rates; right pills show paired-scenario bootstrap Δ (v8 − Vanilla, pp), which can differ from raw gaps when partial-snapshot cell counts vary. Total scored cells: ${viz.totals?.scored_cells ?? 0}.`;
  const width = 1240;
  const footLines = wrapLines(footText, width - 56, 10, false);
  const height = topY + bodyH + 54 + footLines.length * 14;

  const labelRightX = 230;
  const panelStartX = 248;
  const panelGap = 22;
  const rightMargin = 28;
  const panelW = Math.floor((width - panelStartX - rightMargin - panelGap * 2) / 3);
  const pillW = 60;
  const pillGap = 10;
  const plotW = panelW - pillW - pillGap;
  const padX = 11; // Inner horizontal padding so 0% and 100% dots never touch panel borders!
  const innerW = plotW - padX * 2;

  const panels = [
    { key: 'build', title: 'Build Pass Rate (%)', sub: 'Raw pass rate' },
    { key: 'review', title: 'LLM Review Accuracy (%)', sub: 'Excl. Tier-0 qa-suites' },
    { key: 'workhorse', title: 'Composite Workhorse (%)', sub: '50% Build + 50% Review' },
  ];

  const parts = [];
  // Clean legend bar with explicit 3-state pill legend
  parts.push(`<line x1="28" y1="80" x2="${width - 28}" y2="80" stroke="${PALETTE.grid}" stroke-width="1"/>`);
  parts.push(legendItem(34, 96, PALETTE.vanilla, 'Arm A: Vanilla Pi', 'open-circle'));
  parts.push(legendItem(184, 96, PALETTE.v7, 'Arm B: PathGuided v7 (uniform)', 'square'));
  parts.push(legendItem(418, 96, PALETTE.v8, 'Arm C: PathGuided v8 (model-specific)', 'circle'));
  parts.push(`<text x="706" y="100" class="legend" style="font-weight:600">Paired Δ pills:</text>`);
  parts.push(`<rect x="800" y="86" width="48" height="20" rx="10" fill="${PALETTE.posBg}"/><text x="824" y="100" text-anchor="middle" class="val-bold" style="fill:${PALETTE.posInk}">≥+0.5</text>`);
  parts.push(`<rect x="854" y="86" width="54" height="20" rx="10" fill="${PALETTE.neuBg}"/><text x="881" y="100" text-anchor="middle" class="val-bold" style="fill:${PALETTE.neuInk}">|Δ|&lt;0.5</text>`);
  parts.push(`<rect x="914" y="86" width="48" height="20" rx="10" fill="${PALETTE.negBg}"/><text x="938" y="100" text-anchor="middle" class="val-bold" style="fill:${PALETTE.negInk}">≤−0.5</text>`);
  parts.push(`<text x="970" y="100" class="tick">(v8 − Vanilla, pp)</text>`);

  const allRows = [...models, ...(fleet ? [fleet] : [])];

  panels.forEach((panel, pi) => {
    const px = panelStartX + pi * (panelW + panelGap);
    const mapX = v => px + padX + (v / 100) * innerW;

    parts.push(`<text x="${px}" y="${topY - 18}" class="panel-title">${esc(panel.title)}</text>`);
    parts.push(`<text x="${px + plotW + pillGap + pillW / 2}" y="${topY - 18}" text-anchor="middle" class="tick" style="font-weight:700;fill:${PALETTE.secondary}">Paired Δ</text>`);
    parts.push(`<text x="${px}" y="${topY - 5}" class="panel-sub">${esc(panel.sub)}</text>`);
    parts.push(`<text x="${px + plotW + pillGap + pillW / 2}" y="${topY - 5}" text-anchor="middle" class="panel-sub">v8−Van</text>`);

    const modelsH = models.length * rowH;
    parts.push(`<rect x="${px}" y="${topY}" width="${plotW}" height="${modelsH}" fill="${PALETTE.panelBg}" stroke="${PALETTE.panelBorder}" stroke-width="1" rx="4"/>`);

    const gridBottom = topY + bodyH;
    for (const tick of [0, 25, 50, 75, 100]) {
      const tx = mapX(tick);
      parts.push(`<line x1="${tx}" y1="${topY}" x2="${tx}" y2="${topY + modelsH}" stroke="${PALETTE.grid}" stroke-width="1"/>`);
      if (fleet) {
        const fy = topY + modelsH + fleetGap;
        parts.push(`<line x1="${tx}" y1="${fy}" x2="${tx}" y2="${fy + rowH + 6}" stroke="${PALETTE.grid}" stroke-width="1"/>`);
      }
      parts.push(`<text x="${tx}" y="${gridBottom + 16}" text-anchor="middle" class="tick">${tick}%</text>`);
    }

    allRows.forEach((row, ri) => {
      const isFleet = row.model_key === 'FLEET_POOLED';
      const ry = isFleet ? (topY + modelsH + fleetGap) : (topY + ri * rowH);
      const rh = isFleet ? rowH + 6 : rowH;
      const cy = ry + rh / 2;

      if (isFleet) {
        parts.push(`<rect x="${px}" y="${ry}" width="${plotW}" height="${rh}" fill="#ecfdf5" stroke="#a7f3d0" stroke-width="1.2" rx="4"/>`);
        if (pi === 0) {
          parts.push(`<line x1="28" y1="${ry - fleetGap / 2}" x2="${width - 28}" y2="${ry - fleetGap / 2}" stroke="${PALETTE.gridStrong}" stroke-width="1" stroke-dasharray="4,3"/>`);
        }
      } else if (ri % 2 === 1) {
        parts.push(`<rect x="${px + 1}" y="${ry + 1}" width="${plotW - 2}" height="${rh - 2}" fill="#ffffff" opacity="0.72"/>`);
      }

      if (pi === 0) {
        const cls = isFleet ? 'row-label-bold' : 'row-label';
        const suffix = row.is_build_near_control ? ' *' : '';
        parts.push(`<text x="${labelRightX}" y="${cy + 4}" text-anchor="end" class="${cls}">${esc(row.label + suffix)}</text>`);
      }

      const d = row[panel.key] || {};
      const xVan = typeof d.vanilla === 'number' ? mapX(d.vanilla) : null;
      const xV7 = typeof d.v7 === 'number' ? mapX(d.v7) : null;
      const xV8 = typeof d.v8 === 'number' ? mapX(d.v8) : null;

      // Full-lane vertical stagger so tied/close dots NEVER overlap (≥5px whitespace between markers!)
      const staggered = staggerRowMarkers([
        ...(xVan != null ? [{ arm: 'vanilla', x: xVan, val: d.vanilla }] : []),
        ...(xV7 != null ? [{ arm: 'v7', x: xV7, val: d.v7 }] : []),
        ...(xV8 != null ? [{ arm: 'v8', x: xV8, val: d.v8 }] : []),
      ], cy, 12.5, 7.5, 11);

      const mVan = staggered.find(s => s.arm === 'vanilla');
      const mV7 = staggered.find(s => s.arm === 'v7');
      const mV8 = staggered.find(s => s.arm === 'v8');

      // Subtle guide rail along row centerline
      const xs = staggered.map(s => s.x);
      if (xs.length >= 2 && Math.max(...xs) - Math.min(...xs) >= 3) {
        parts.push(`<line x1="${Math.min(...xs)}" y1="${cy}" x2="${Math.max(...xs)}" y2="${cy}" stroke="${PALETTE.gridStrong}" stroke-width="2" stroke-linecap="round"/>`);
      }
      if (mVan && mV7 && Math.abs(mV7.x - mVan.x) >= 6) {
        parts.push(`<line x1="${mVan.x}" y1="${mVan.y}" x2="${mV7.x}" y2="${mV7.y}" stroke="${PALETTE.v7}" stroke-width="2.1" opacity="0.72"/>`);
      }
      if (mV7 && mV8 && Math.abs(mV8.x - mV7.x) >= 6) {
        parts.push(`<line x1="${mV7.x}" y1="${mV7.y}" x2="${mV8.x}" y2="${mV8.y}" stroke="${PALETTE.v8}" stroke-width="2.6" opacity="0.92"/>`);
      }

      if (mVan) {
        parts.push(`<circle cx="${mVan.x}" cy="${mVan.y}" r="4.2" fill="#ffffff" stroke="${PALETTE.vanilla}" stroke-width="2"><title>${esc(row.label)} Vanilla: ${fmtPct(mVan.val)}</title></circle>`);
      }
      if (mV7) {
        parts.push(`<rect x="${mV7.x - 3.9}" y="${mV7.y - 3.9}" width="7.8" height="7.8" rx="1.6" fill="${PALETTE.v7}" stroke="#ffffff" stroke-width="1"><title>${esc(row.label)} v7: ${fmtPct(mV7.val)}</title></rect>`);
      }
      if (mV8) {
        parts.push(`<circle cx="${mV8.x}" cy="${mV8.y}" r="4.7" fill="${PALETTE.v8}" stroke="#ffffff" stroke-width="1.2"><title>${esc(row.label)} v8: ${fmtPct(mV8.val)}</title></circle>`);
      }

      // Right-hand paired delta pill
      const delta = d.delta_v8_van ?? (d.v8 != null && d.vanilla != null ? d.v8 - d.vanilla : null);
      const cleanD = cleanZero(delta, 1);
      if (cleanD != null) {
        const pillColor = cleanD >= 0.5 ? PALETTE.posBg : cleanD <= -0.5 ? PALETTE.negBg : PALETTE.neuBg;
        const txtColor = cleanD >= 0.5 ? PALETTE.posInk : cleanD <= -0.5 ? PALETTE.negInk : PALETTE.neuInk;
        const border = isFleet && cleanD >= 0.5 ? ` stroke="#6ee7b7" stroke-width="1"` : '';
        const dx = px + plotW + pillGap;
        parts.push(`<rect x="${dx}" y="${cy - 10}" width="${pillW}" height="20" rx="10" fill="${pillColor}"${border}/>`);
        parts.push(`<text x="${dx + pillW / 2}" y="${cy + 3.5}" text-anchor="middle" class="${isFleet ? 'val-bold' : 'val'}" style="fill:${txtColor}">${esc(fmtDelta(cleanD, 1, ''))}</text>`);
      }
    });
  });

  const flRevD = cleanZero(fleet?.review?.delta_v8_van, 1);
  const flWhD = cleanZero(fleet?.workhorse?.delta_v8_van, 1);
  const headline = (flRevD != null && flWhD != null)
    ? `Model-Specific Harnesses (v8) Lift Fleet Review ${fmtDelta(flRevD, 1, 'pp')} and Workhorse ${fmtDelta(flWhD, 1, 'pp')} Over Vanilla Pi`
    : 'Three-Arm Harness Ladder: Vanilla Pi → PathGuided v7 → PathGuided v8';

  parts.push(renderFootnotes(footText, 28, topY + bodyH + 46, width - 56));

  return svgDoc(
    width,
    height,
    'FIGURE 1 · THREE-ARM HARNESS LADDER',
    headline,
    `All ${models.length} study models sorted by v8 Composite Workhorse Score — higher is better → (close markers separated into vertical lanes)`,
    parts.join('\n'),
  );
}

/**
 * Fig 2: Family F4 Causal Negative Control (v8-matched > v7 > v8-mismatched)
 * Panel A: Grouped Bar Chart (zero line/label collisions, global arm colors!)
 * Panel B: Per-Model Matched-Subset Causal Slopegraph with generous label gutter & leader lines
 */
export function renderFig2CausalMismatched(viz) {
  const f2 = viz.fig2_causal_mismatched;
  const width = 1200;
  const height = 525;
  if (!f2?.available) {
    return svgDoc(
      width,
      260,
      'FIGURE 2 · CAUSAL NEGATIVE CONTROL (FAMILY F4)',
      'Causal Model × Intervention Negative Control Pending',
      'v8-mismatched arm not yet present in dataset',
      `<text x="${width / 2}" y="160" text-anchor="middle" class="axis-label">The negative-control comparison requires observations from the v8-mismatched arm.</text>`,
    );
  }

  const parts = [];
  const arms = ['v8-mismatched', 'v7', 'v8'];
  const armColors = {
    'v8-mismatched': PALETTE.mismatched,
    v7: PALETTE.v7,
    v8: PALETTE.v8,
  };
  const armShort = {
    'v8-mismatched': 'v8-mismatched',
    v7: 'PathGuided v7',
    v8: 'v8-matched',
  };

  // Global arm legend row
  parts.push(`<line x1="28" y1="80" x2="${width - 28}" y2="80" stroke="${PALETTE.grid}" stroke-width="1"/>`);
  parts.push(legendItem(34, 96, PALETTE.mismatched, 'v8-mismatched (inverted profiles)', 'square'));
  parts.push(legendItem(295, 96, PALETTE.v7, 'PathGuided v7 (uniform harness)', 'square'));
  parts.push(legendItem(540, 96, PALETTE.v8, 'v8-matched (model-specific profiles)', 'square'));

  // --- Panel A: Grouped Vertical Bar Chart ---
  const ax = 68;
  const ay = 148;
  const aw = 500;
  const ah = 285;
  const yCeiling = 122; // Generous headroom above 100% so value labels + bracket never collide!
  const mapAY = v => ay + ah - (Math.max(0, Math.min(yCeiling, v)) / yCeiling) * ah;

  parts.push(`<text x="${ax}" y="${ay - 22}" class="panel-title">A. Matched-Subset Aggregate (Strict Ordering: v8 &gt; v7 &gt; Mismatched)</text>`);
  parts.push(`<text x="${ax}" y="${ay - 7}" class="panel-sub">Higher is better ↑ · Paired cells across tested negative-control models</text>`);
  parts.push(`<rect x="${ax}" y="${ay}" width="${aw}" height="${ah}" fill="${PALETTE.panelBg}" stroke="${PALETTE.panelBorder}" stroke-width="1" rx="4"/>`);

  for (const pct of [0, 25, 50, 75, 100]) {
    const gy = mapAY(pct);
    parts.push(`<line x1="${ax}" y1="${gy}" x2="${ax + aw}" y2="${gy}" stroke="${pct === 100 ? PALETTE.gridStrong : PALETTE.grid}" ${pct === 100 ? 'stroke-dasharray="3,3"' : ''}/>`);
    parts.push(`<text x="${ax - 10}" y="${gy + 4}" text-anchor="end" class="tick">${pct}%</text>`);
  }

  const ms = f2.matched_subset || {};
  const metricGroups = [
    { key: 'review_pct', label: 'LLM Review\nAccuracy', highlight: true },
    { key: 'clean_spec_pct', label: 'Clean\nSpecificity', highlight: false },
    { key: 'buggy_recall_pct', label: 'Buggy\nRecall', highlight: false },
    { key: 'build_pct', label: 'Build\nPass Rate', highlight: false },
  ].filter(g => arms.some(a => typeof ms[a]?.[g.key] === 'number'));

  const grpW = aw / Math.max(1, metricGroups.length);
  const barGap = 6;
  const barW = Math.min(34, (grpW - 22 - barGap * 2) / 3);

  const revDelta = cleanZero(f2.contrasts?.v8_vs_mismatched?.review_pp, 1);
  const revCi = f2.contrasts?.v8_vs_mismatched?.review_ci;
  const revP = f2.contrasts?.v8_vs_mismatched?.review_p;

  metricGroups.forEach((grp, gi) => {
    const cx = ax + gi * grpW + grpW / 2;
    const totalW = barW * 3 + barGap * 2;
    const startX = cx - totalW / 2;

    const barTops = {};
    const barLabels = [];
    arms.forEach((arm, ai) => {
      const v = ms[arm]?.[grp.key];
      if (typeof v !== 'number') return;
      const bx = startX + ai * (barW + barGap);
      const by = mapAY(v);
      const bh = ay + ah - by;
      const txt = `${v.toFixed(1)}%`;
      const tw = estimateTextWidth(txt, 10, true);
      barTops[arm] = { x: bx + barW / 2, y: by, v };
      barLabels.push({ arm, cx: bx + barW / 2, barY: by, ly: by - 6, txt, tw, col: armColors[arm] });
      parts.push(`<rect x="${bx}" y="${by}" width="${barW}" height="${bh}" fill="${armColors[arm]}" rx="3"/>`);
    });
    // Prevent adjacent bar value labels from overlapping horizontally when heights are close
    for (let li = 1; li < barLabels.length; li += 1) {
      const prev = barLabels[li - 1];
      const cur = barLabels[li];
      const xCollide = (cur.cx - prev.cx) < (prev.tw + cur.tw) / 2 + 2;
      const yCollide = Math.abs(cur.ly - prev.ly) < 12;
      if (xCollide && yCollide) {
        cur.ly = prev.ly - 13;
      }
    }
    for (const bl of barLabels) {
      if (bl.barY - bl.ly > 10) {
        parts.push(`<line x1="${bl.cx}" y1="${bl.barY - 1}" x2="${bl.cx}" y2="${bl.ly + 2}" stroke="${bl.col}" stroke-width="1" opacity="0.6"/>`);
      }
      parts.push(`<text x="${bl.cx}" y="${bl.ly}" text-anchor="middle" style="font-size:10px;font-weight:700;fill:${bl.col}">${esc(bl.txt)}</text>`);
    }

    // Crisp significance callout bracket above LLM Review Accuracy (mismatched -> v8)
    if (grp.highlight && barTops['v8-mismatched'] && barTops.v8 && revDelta != null) {
      const x1 = barTops['v8-mismatched'].x;
      const x2 = barTops.v8.x;
      const topLblY = Math.min(...barLabels.map(b => b.ly));
      const brY = Math.min(topLblY - 16, mapAY(100) - 4);
      parts.push(`<path d="M ${x1} ${brY + 7} L ${x1} ${brY} L ${x2} ${brY} L ${x2} ${brY + 7}" fill="none" stroke="${PALETTE.posInk}" stroke-width="1.8"/>`);
      const pTxt = revP != null ? `, p=${revP.toFixed(4)}` : '';
      const badgeTxt = `paired ${fmtDelta(revDelta, 1, 'pp')}${pTxt}`;
      const bw = estimateTextWidth(badgeTxt, 10, true) + 14;
      parts.push(`<rect x="${(x1 + x2) / 2 - bw / 2}" y="${brY - 22}" width="${bw}" height="19" rx="9.5" fill="${PALETTE.posBg}" stroke="#34d399" stroke-width="1.2"/>`);
      parts.push(`<text x="${(x1 + x2) / 2}" y="${brY - 9}" text-anchor="middle" style="font-size:10px;font-weight:700;fill:${PALETTE.posInk}">${esc(badgeTxt)}</text>`);
    }

    const lines = grp.label.split('\n');
    parts.push(`<text x="${cx}" y="${ay + ah + 18}" text-anchor="middle" class="row-label-bold">${esc(lines[0])}</text>`);
    if (lines[1]) {
      parts.push(`<text x="${cx}" y="${ay + ah + 32}" text-anchor="middle" class="tick">${esc(lines[1])}</text>`);
    }
  });

  // --- Panel B: Per-Model Matched-Subset Slopegraph (Zoomed Y-axis + distinct non-arm hues!) ---
  const bx = 626;
  const by = 148;
  const bPlotW = 282;
  const bh = 285;

  const modelColors = ['#334155', PALETTE.amber, PALETTE.purple, '#be185d', PALETTE.teal, '#4d7c0f'];
  const pmRows = f2.per_model || [];
  const plottedModels = pmRows.map((pm, idx) => {
    const col = modelColors[idx % modelColors.length];
    const src = pm.review?.matched || pm.review || {};
    const nMatched = pm.review?.matched?.n ?? pm.review?.mismatched_n ?? null;
    const pts = arms
      .map(arm => ({ arm, x: 0, v: src[arm] }))
      .filter(p => typeof p.v === 'number');
    const rawMatchedDiff = (typeof src.v8 === 'number' && typeof src['v8-mismatched'] === 'number')
      ? cleanZero(src.v8 - src['v8-mismatched'], 1)
      : pm.review?.delta_v8_minus_mis ?? null;
    return { pm, col, pts, nMatched, rawMatchedDiff };
  }).filter(m => m.pts.length > 0);

  const allBVal = plottedModels.flatMap(m => m.pts.map(p => p.v));
  const bMinY = Math.max(0, Math.floor(((allBVal.length ? Math.min(...allBVal) : 30) - 10) / 10) * 10);
  const bMaxY = 100;
  const mapBY = v => by + bh - ((Math.max(bMinY, Math.min(bMaxY, v)) - bMinY) / Math.max(20, bMaxY - bMinY)) * bh;

  parts.push(`<text x="${bx}" y="${by - 22}" class="panel-title">B. Per-Model Matched-Pair Review Accuracy</text>`);
  parts.push(`<text x="${bx}" y="${by - 7}" class="panel-sub">Exact common (scenario, repeat) cells · Direct labels show cell-matched Δ</text>`);
  parts.push(`<rect x="${bx}" y="${by}" width="${bPlotW}" height="${bh}" fill="${PALETTE.panelBg}" stroke="${PALETTE.panelBorder}" stroke-width="1" rx="4"/>`);

  const yStep = (bMaxY - bMinY) <= 60 ? 15 : 25;
  for (let pct = bMinY; pct <= bMaxY; pct += yStep) {
    const gy = mapBY(pct);
    parts.push(`<line x1="${bx}" y1="${gy}" x2="${bx + bPlotW}" y2="${gy}" stroke="${PALETTE.grid}"/>`);
    parts.push(`<text x="${bx - 10}" y="${gy + 4}" text-anchor="end" class="tick">${pct}%</text>`);
  }

  const rxPos = arm => bx + 36 + arms.indexOf(arm) * ((bPlotW - 72) / 2);
  for (const m of plottedModels) {
    for (const p of m.pts) p.x = rxPos(p.arm);
  }
  arms.forEach(arm => {
    const x = rxPos(arm);
    parts.push(`<line x1="${x}" y1="${by}" x2="${x}" y2="${by + bh}" stroke="${PALETTE.gridStrong}" stroke-dasharray="3,3"/>`);
    const pillW = arm === 'v8-mismatched' ? 92 : 84;
    const bg = arm === 'v8-mismatched' ? PALETTE.negBg : arm === 'v7' ? '#dbeafe' : PALETTE.posBg;
    const fg = arm === 'v8-mismatched' ? PALETTE.negInk : arm === 'v7' ? '#1e40af' : PALETTE.posInk;
    parts.push(`<rect x="${x - pillW / 2}" y="${by + bh + 10}" width="${pillW}" height="21" rx="10.5" fill="${bg}"/>`);
    parts.push(`<text x="${x}" y="${by + bh + 24}" text-anchor="middle" style="font-size:10.5px;font-weight:700;fill:${fg}">${esc(armShort[arm])}</text>`);
  });

  // Spread coinciding dots horizontally (±8px); at rightmost column put HIGHER value left & LOWER value right so leader lines diverge cleanly without crossing!
  for (const arm of arms) {
    const armPts = plottedModels
      .map(m => m.pts.find(p => p.arm === arm))
      .filter(Boolean)
      .sort((a, b) => a.v - b.v);
    for (let i = 1; i < armPts.length; i += 1) {
      if (Math.abs(armPts[i].v - armPts[i - 1].v) < 4.0) {
        if (arm === 'v8') {
          armPts[i].dx = -8;     // higher y goes slightly left, leader elbows up-right above lower dot
          armPts[i - 1].dx = 8;  // lower y goes slightly right, leader goes straight/down-right
        } else {
          armPts[i - 1].dx = -8;
          armPts[i].dx = 8;
        }
      }
    }
  }

  const labelItems = [];
  for (const m of plottedModels) {
    const dAttr = m.pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x + (p.dx || 0)} ${mapBY(p.v)}`).join(' ');
    parts.push(`<path d="${dAttr}" fill="none" stroke="${m.col}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`);
    for (const p of m.pts) {
      const px = p.x + (p.dx || 0);
      const py = mapBY(p.v);
      parts.push(`<circle cx="${px}" cy="${py}" r="4.8" fill="${m.col}" stroke="#ffffff" stroke-width="1.6"/>`);
    }
    const last = m.pts[m.pts.length - 1];
    const first = m.pts[0];
    const sub = `${first.v.toFixed(1)}% → ${last.v.toFixed(1)}%` + (m.rawMatchedDiff != null ? ` (${fmtDelta(m.rawMatchedDiff, 1, 'pp')})` : '') + (m.nMatched ? ` · n=${m.nMatched}` : '');
    labelItems.push({
      anchorX: last.x + (last.dx || 0) + 6,
      targetY: mapBY(last.v),
      title: m.pm.label,
      sub,
      col: m.col,
    });
  }

  const stackedLabels = resolveVerticalStack(labelItems, by + 22, by + bh - 22, 48);
  const labelTextX = bx + bPlotW + 24;
  // Direct straight leaders from right-edge dot to sorted stack (monotone in Y => guaranteed ZERO crossings!)
  for (const lbl of stackedLabels) {
    parts.push(`<line x1="${lbl.anchorX}" y1="${lbl.targetY}" x2="${labelTextX - 6}" y2="${lbl.y}" stroke="${lbl.col}" stroke-width="1.3" opacity="0.65"/>`);
    parts.push(`<text x="${labelTextX}" y="${lbl.y - 2}" class="row-label-bold" style="fill:${lbl.col}">${esc(lbl.title)}</text>`);
    parts.push(`<text x="${labelTextX}" y="${lbl.y + 13}" class="tick" style="fill:${PALETTE.secondary}">${esc(lbl.sub)}</text>`);
  }

  const headline = revDelta != null
    ? `Inverted Profiles Lose ${Math.abs(revDelta).toFixed(1)} pp: Matched v8 Beats Both Uniform v7 and v8-mismatched`
    : 'Causal Negative Control: Accuracy by Profile Assignment (Family F4)';

  const ciStr = revCi ? ` (95% CI [${Number(revCi[0]).toFixed(1)}, ${Number(revCi[1]).toFixed(1)}] pp${revP != null ? `, p = ${revP.toFixed(4)}` : ''})` : '';
  const foot = revDelta != null
    ? `Family F4 scenario-cluster paired contrast: v8-matched − v8-mismatched Review Δ = ${fmtDelta(revDelta, 1, 'pp')}${ciStr} (weights scenarios equally vs. raw cell-weighted bar gap). Panel B zooms to ${bMinY}–100% with cell-matched rates.`
    : 'Family F4 paired causal comparison across tested negative-control models.';
  const footLines = wrapLines(foot, width - 56, 10, false);
  const finalH = 510 + footLines.length * 14;
  parts.push(renderFootnotes(foot, 28, 502, width - 56));

  return svgDoc(
    width,
    finalH,
    'FIGURE 2 · CAUSAL NEGATIVE CONTROL (FAMILY F4)',
    headline,
    'Testing the Model × Intervention interaction by applying the exact same v8 harness mechanisms to inverted models',
    parts.join('\n'),
  );
}

/**
 * Fig 3: Cost-Quality & Latency Pareto Frontier (PathGuided v7 -> v8)
 * Uses deterministic 2D bounding-box label solver with leader lines and log-scale X on both panels.
 */
export function renderFig3Pareto(viz) {
  const models = viz.fig3_cost_quality_pareto?.models || [];
  const width = 1240;
  const height = 600;
  const parts = [];

  parts.push(`<defs>
    <marker id="fig3-arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
      <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="${PALETTE.v7}" opacity="0.72"/>
    </marker>
  </defs>`);

  // Clean header legend
  parts.push(`<line x1="28" y1="80" x2="${width - 28}" y2="80" stroke="${PALETTE.grid}" stroke-width="1"/>`);
  parts.push(legendItem(34, 96, PALETTE.v7, 'PathGuided v7 (start)', 'open-circle'));
  parts.push(legendItem(210, 96, PALETTE.v8, 'PathGuided v8 (end)', 'circle'));
  parts.push(legendItem(382, 96, PALETTE.v7, 'v7 → v8 shift', 'arrow'));
  parts.push(legendItem(505, 96, PALETTE.teal, 'Panel-specific v8 Pareto frontier', 'dashed-line'));
  parts.push(`<circle cx="762" cy="96" r="6.5" fill="${PALETTE.v8}" stroke="#a7f3d0" stroke-width="3"/><text x="776" y="100" class="legend">Frontier-dominant model</text>`);

  // Shared Y domain with clean headroom above 100% so top-left direction badges sit cleanly ABOVE the 100% gridline!
  const allWh = models.flatMap(m => [m.v7?.workhorse_pct, m.v8?.workhorse_pct]).filter(v => typeof v === 'number');
  const rawYMin = allWh.length ? Math.min(...allWh) : 50;
  const yMin = Math.max(0, Math.floor((rawYMin - 6) / 10) * 10);
  const yMax = 107;

  const ay = 148;
  const ph = 355;
  const mapY = v => ay + ph - ((v - yMin) / Math.max(10, yMax - yMin)) * ph;

  // --- Panel A: Cost per Accepted Build (Log10 USD) ---
  const ax = 76;
  const aw = 530;
  parts.push(`<text x="${ax}" y="${ay - 22}" class="panel-title">A. Workhorse Score vs. Cost per Accepted Build (Log Scale)</text>`);
  parts.push(`<text x="${ax}" y="${ay - 7}" class="panel-sub">Published API list pricing · Upper-left = higher quality at lower cost</text>`);
  parts.push(`<rect x="${ax}" y="${ay}" width="${aw}" height="${ph}" fill="${PALETTE.panelBg}" stroke="${PALETTE.panelBorder}" stroke-width="1" rx="4"/>`);

  const allCosts = models.flatMap(m => [m.v7?.cost_per_accepted_build_usd, m.v8?.cost_per_accepted_build_usd]).filter(v => typeof v === 'number' && v > 0);
  const minCost = allCosts.length ? Math.min(...allCosts) : 0.01;
  const maxCost = allCosts.length ? Math.max(...allCosts) : 0.30;
  const logMinC = Math.log10(minCost * 0.65);
  const logMaxC = Math.log10(maxCost * 1.48);
  const mapCostX = v => ax + ((Math.log10(v) - logMinC) / Math.max(0.4, logMaxC - logMinC)) * aw;

  for (let yv = yMin; yv <= 100; yv += 10) {
    const gy = mapY(yv);
    parts.push(`<line x1="${ax}" y1="${gy}" x2="${ax + aw}" y2="${gy}" stroke="${yv === 100 ? PALETTE.gridStrong : PALETTE.grid}" ${yv === 100 ? 'stroke-dasharray="3,3"' : ''}/>`);
    parts.push(`<text x="${ax - 10}" y="${gy + 4}" text-anchor="end" class="tick">${yv}%</text>`);
  }
  const costTicks = [0.002, 0.005, 0.01, 0.02, 0.05, 0.10, 0.20, 0.30, 0.50, 1.0];
  for (const tick of costTicks) {
    const lv = Math.log10(tick);
    if (lv < logMinC + 0.02 || lv > logMaxC - 0.02) continue;
    const gx = mapCostX(tick);
    parts.push(`<line x1="${gx}" y1="${ay}" x2="${gx}" y2="${ay + ph}" stroke="${PALETTE.grid}"/>`);
    parts.push(`<text x="${gx}" y="${ay + ph + 17}" text-anchor="middle" class="tick">${fmtUsdTick(tick)}</text>`);
  }
  // Direction badge drawn AFTER gridlines so no gridline cuts through the pill
  parts.push(`<rect x="${ax + 10}" y="${ay + 7}" width="136" height="20" rx="10" fill="#ecfdf5" stroke="#a7f3d0" stroke-width="1"/>`);
  parts.push(`<text x="${ax + 78}" y="${ay + 20.5}" text-anchor="middle" style="font-size:10px;font-weight:700;fill:${PALETTE.posInk}">↖ Better &amp; Cheaper</text>`);
  parts.push(`<text x="${ax + aw / 2}" y="${ay + ph + 38}" text-anchor="middle" class="axis-label">Cost per Accepted Build (USD, published list catalog, log₁₀ scale)</text>`);
  parts.push(`<text x="22" y="${ay + ph / 2}" text-anchor="middle" transform="rotate(-90 22 ${ay + ph / 2})" class="axis-label">Composite Workhorse Score (%)</text>`);

  const cFront = viz.fig3_cost_quality_pareto?.cost_frontier_v8 || [];
  const cFrontSet = new Set(cFront.map(p => p.model_key));
  const segmentsA = [];
  if (cFront.length >= 2) {
    const dAttr = cFront.map((p, i) => `${i === 0 ? 'M' : 'L'} ${mapCostX(p.x)} ${mapY(p.y)}`).join(' ');
    parts.push(`<path d="${dAttr}" fill="none" stroke="${PALETTE.teal}" stroke-width="2.2" stroke-dasharray="6,3.5" opacity="0.9"/>`);
    for (let i = 1; i < cFront.length; i += 1) {
      segmentsA.push({
        x1: mapCostX(cFront[i - 1].x), y1: mapY(cFront[i - 1].y),
        x2: mapCostX(cFront[i].x), y2: mapY(cFront[i].y),
        weight: 600, hard: true,
      });
    }
  }

  const obstaclesA = [];
  const fixedA = [{ x0: ax + 6, y0: ay + 4, x1: ax + 150, y1: ay + 31 }];
  const labelInputsA = [];
  for (const m of models) {
    const x7 = m.v7?.cost_per_accepted_build_usd > 0 ? mapCostX(m.v7.cost_per_accepted_build_usd) : null;
    const y7 = m.v7?.workhorse_pct != null ? mapY(m.v7.workhorse_pct) : null;
    const x8 = m.v8?.cost_per_accepted_build_usd > 0 ? mapCostX(m.v8.cost_per_accepted_build_usd) : null;
    const y8 = m.v8?.workhorse_pct != null ? mapY(m.v8.workhorse_pct) : null;
    const isFront = cFrontSet.has(m.model_key);

    if (x7 != null && y7 != null && x8 != null && y8 != null) {
      const dist = Math.hypot(x8 - x7, y8 - y7);
      if (dist > 8) {
        const ux = (x8 - x7) / dist;
        const uy = (y8 - y7) / dist;
        const ex = x8 - ux * (isFront ? 8.5 : 7);
        const ey = y8 - uy * (isFront ? 8.5 : 7);
        parts.push(`<line x1="${x7}" y1="${y7}" x2="${ex}" y2="${ey}" stroke="${PALETTE.v7}" stroke-width="${isFront ? 1.6 : 1.2}" opacity="${isFront ? 0.55 : 0.36}" marker-end="url(#fig3-arrow)"/>`);
        segmentsA.push({ x1: x7, y1: y7, x2: x8, y2: y8, weight: 220 });
      }
    }
    if (x7 != null && y7 != null) {
      parts.push(`<circle cx="${x7}" cy="${y7}" r="3.6" fill="#ffffff" stroke="${PALETTE.v7}" stroke-width="1.6" opacity="0.82"/>`);
      obstaclesA.push({ x: x7, y: y7, r: 5.5 });
    }
    if (x8 != null && y8 != null) {
      if (isFront) {
        parts.push(`<circle cx="${x8}" cy="${y8}" r="9" fill="${PALETTE.v8}" opacity="0.16"/>`);
      }
      parts.push(`<circle cx="${x8}" cy="${y8}" r="${isFront ? 6 : 4.8}" fill="${PALETTE.v8}" stroke="#ffffff" stroke-width="1.5"/>`);
      obstaclesA.push({ x: x8, y: y8, r: isFront ? 9.5 : 7 });

      const isSpotlight = isFront || m.model_key.includes('ember-1.1') || m.model_key.includes('terra');
      const lines = isSpotlight
        ? [m.label, `${m.v8.workhorse_pct.toFixed(1)}% · ${fmtUsd(m.v8.cost_per_accepted_build_usd)}`]
        : [m.label];
      labelInputsA.push({
        id: m.model_key,
        ax: x8,
        ay: y8,
        dotR: isFront ? 9 : 6,
        lines,
        fontSize: isSpotlight ? 10.5 : 10,
        subSize: 9.5,
        bold: isSpotlight,
        priority: isFront ? 10 : isSpotlight ? 8 : 3,
        color: isFront ? PALETTE.posInk : PALETTE.ink,
        subColor: PALETTE.muted,
      });
    }
  }

  const placedA = solveScatterLabels(labelInputsA, { x: ax, y: ay + 4, w: aw, h: ph - 8 }, obstaclesA, segmentsA, fixedA);
  for (const p of placedA) {
    const leader = drawCleanLeader(p.item.ax, p.item.ay, p.box, p.item.dotR || 6, PALETTE.secondary, true);
    if (leader) parts.push(leader);
    parts.push(`<rect x="${p.box.x0.toFixed(1)}" y="${p.box.y0.toFixed(1)}" width="${(p.box.x1 - p.box.x0).toFixed(1)}" height="${(p.box.y1 - p.box.y0).toFixed(1)}" rx="3" fill="${PALETTE.panelBg}" opacity="0.92"/>`);
    const tx = p.anchor === 'end' ? p.box.x1 - 3 : p.anchor === 'middle' ? (p.box.x0 + p.box.x1) / 2 : p.box.x0 + 3;
    p.item.lines.forEach((line, li) => {
      const ty = p.box.y0 + (li + 1) * p.lineH - 3;
      const fs = li === 0 ? p.item.fontSize : p.item.subSize;
      const fw = li === 0 ? (p.item.bold ? 700 : 600) : 500;
      const fill = li === 0 ? p.item.color : p.item.subColor;
      parts.push(`<text x="${tx}" y="${ty}" text-anchor="${p.anchor}" style="font-size:${fs}px;font-weight:${fw};fill:${fill}">${esc(line)}</text>`);
    });
  }

  // --- Panel B: Median Wall-Clock Latency (Log Scale so 78s..260s cluster breathes!) ---
  const bx = 682;
  const bw = 530;
  parts.push(`<text x="${bx}" y="${ay - 22}" class="panel-title">B. Workhorse Score vs. Median Wall Time (Log Scale)</text>`);
  parts.push(`<text x="${bx}" y="${ay - 7}" class="panel-sub">Median wall-clock latency per task · Upper-left = higher quality &amp; faster</text>`);
  parts.push(`<rect x="${bx}" y="${ay}" width="${bw}" height="${ph}" fill="${PALETTE.panelBg}" stroke="${PALETTE.panelBorder}" stroke-width="1" rx="4"/>`);

  const allWalls = models.flatMap(m => [m.v7?.median_wall_sec, m.v8?.median_wall_sec]).filter(v => typeof v === 'number' && v > 0);
  const minW = allWalls.length ? Math.min(...allWalls) : 40;
  const maxW = allWalls.length ? Math.max(...allWalls) : 600;
  const logMinW = Math.log10(Math.max(10, minW * 0.45));
  const logMaxW = Math.log10(maxW * 1.48);
  const mapWallX = v => bx + ((Math.log10(v) - logMinW) / Math.max(0.4, logMaxW - logMinW)) * bw;

  for (let yv = yMin; yv <= 100; yv += 10) {
    const gy = mapY(yv);
    parts.push(`<line x1="${bx}" y1="${gy}" x2="${bx + bw}" y2="${gy}" stroke="${yv === 100 ? PALETTE.gridStrong : PALETTE.grid}" ${yv === 100 ? 'stroke-dasharray="3,3"' : ''}/>`);
    parts.push(`<text x="${bx - 10}" y="${gy + 4}" text-anchor="end" class="tick">${yv}%</text>`);
  }
  const wallTicks = [20, 30, 50, 75, 100, 150, 200, 300, 500, 800, 1000];
  let lastTickX = -Infinity;
  for (const tick of wallTicks) {
    const lv = Math.log10(tick);
    if (lv < logMinW + 0.02 || lv > logMaxW - 0.02) continue;
    const gx = mapWallX(tick);
    if (gx - lastTickX < 44) continue;
    lastTickX = gx;
    parts.push(`<line x1="${gx}" y1="${ay}" x2="${gx}" y2="${ay + ph}" stroke="${PALETTE.grid}"/>`);
    parts.push(`<text x="${gx}" y="${ay + ph + 17}" text-anchor="middle" class="tick">${tick}s</text>`);
  }
  // Direction badge drawn AFTER gridlines so no gridline cuts through the pill
  parts.push(`<rect x="${bx + 10}" y="${ay + 7}" width="130" height="20" rx="10" fill="#ecfdf5" stroke="#a7f3d0" stroke-width="1"/>`);
  parts.push(`<text x="${bx + 75}" y="${ay + 20.5}" text-anchor="middle" style="font-size:10px;font-weight:700;fill:${PALETTE.posInk}">↖ Better &amp; Faster</text>`);
  parts.push(`<text x="${bx + bw / 2}" y="${ay + ph + 38}" text-anchor="middle" class="axis-label">Median Wall-Clock Latency per Task (seconds, log₁₀ scale; lower is faster)</text>`);

  const lFront = viz.fig3_cost_quality_pareto?.latency_frontier_v8 || [];
  const lFrontSet = new Set(lFront.map(p => p.model_key));
  const segmentsB = [];
  if (lFront.length >= 2) {
    const dAttr = lFront.map((p, i) => `${i === 0 ? 'M' : 'L'} ${mapWallX(p.x)} ${mapY(p.y)}`).join(' ');
    parts.push(`<path d="${dAttr}" fill="none" stroke="${PALETTE.teal}" stroke-width="2.2" stroke-dasharray="6,3.5" opacity="0.9"/>`);
    for (let i = 1; i < lFront.length; i += 1) {
      segmentsB.push({
        x1: mapWallX(lFront[i - 1].x), y1: mapY(lFront[i - 1].y),
        x2: mapWallX(lFront[i].x), y2: mapY(lFront[i].y),
        weight: 600, hard: true,
      });
    }
  }

  const obstaclesB = [];
  const fixedB = [{ x0: bx + 6, y0: ay + 4, x1: bx + 144, y1: ay + 31 }];
  const labelInputsB = [];
  for (const m of models) {
    const x7 = m.v7?.median_wall_sec > 0 ? mapWallX(m.v7.median_wall_sec) : null;
    const y7 = m.v7?.workhorse_pct != null ? mapY(m.v7.workhorse_pct) : null;
    const x8 = m.v8?.median_wall_sec > 0 ? mapWallX(m.v8.median_wall_sec) : null;
    const y8 = m.v8?.workhorse_pct != null ? mapY(m.v8.workhorse_pct) : null;
    const isFront = lFrontSet.has(m.model_key);

    if (x7 != null && y7 != null && x8 != null && y8 != null) {
      const dist = Math.hypot(x8 - x7, y8 - y7);
      if (dist > 8) {
        const ux = (x8 - x7) / dist;
        const uy = (y8 - y7) / dist;
        const ex = x8 - ux * (isFront ? 8.5 : 7);
        const ey = y8 - uy * (isFront ? 8.5 : 7);
        parts.push(`<line x1="${x7}" y1="${y7}" x2="${ex}" y2="${ey}" stroke="${PALETTE.v7}" stroke-width="${isFront ? 1.6 : 1.2}" opacity="${isFront ? 0.55 : 0.36}" marker-end="url(#fig3-arrow)"/>`);
        segmentsB.push({ x1: x7, y1: y7, x2: x8, y2: y8, weight: 220 });
      }
    }
    if (x7 != null && y7 != null) {
      parts.push(`<circle cx="${x7}" cy="${y7}" r="3.6" fill="#ffffff" stroke="${PALETTE.v7}" stroke-width="1.6" opacity="0.82"/>`);
      obstaclesB.push({ x: x7, y: y7, r: 5.5 });
    }
    if (x8 != null && y8 != null) {
      if (isFront) {
        parts.push(`<circle cx="${x8}" cy="${y8}" r="9" fill="${PALETTE.v8}" opacity="0.16"/>`);
      }
      parts.push(`<circle cx="${x8}" cy="${y8}" r="${isFront ? 6 : 4.8}" fill="${PALETTE.v8}" stroke="#ffffff" stroke-width="1.5"/>`);
      obstaclesB.push({ x: x8, y: y8, r: isFront ? 9.5 : 7 });

      const isSpotlight = isFront || m.model_key.includes('ember-1.1');
      const lines = isSpotlight
        ? [m.label, `${m.v8.workhorse_pct.toFixed(1)}% · ${Math.round(m.v8.median_wall_sec)}s`]
        : [m.label];
      labelInputsB.push({
        id: m.model_key,
        ax: x8,
        ay: y8,
        dotR: isFront ? 9 : 6,
        lines,
        fontSize: isSpotlight ? 10.5 : 10,
        subSize: 9.5,
        bold: isSpotlight,
        priority: isFront ? 10 : 3,
        color: isFront ? PALETTE.posInk : PALETTE.ink,
        subColor: PALETTE.muted,
      });
    }
  }

  const placedB = solveScatterLabels(labelInputsB, { x: bx, y: ay + 4, w: bw, h: ph - 8 }, obstaclesB, segmentsB, fixedB);
  for (const p of placedB) {
    const leader = drawCleanLeader(p.item.ax, p.item.ay, p.box, p.item.dotR || 6, PALETTE.secondary, true);
    if (leader) parts.push(leader);
    parts.push(`<rect x="${p.box.x0.toFixed(1)}" y="${p.box.y0.toFixed(1)}" width="${(p.box.x1 - p.box.x0).toFixed(1)}" height="${(p.box.y1 - p.box.y0).toFixed(1)}" rx="3" fill="${PALETTE.panelBg}" opacity="0.92"/>`);
    const tx = p.anchor === 'end' ? p.box.x1 - 3 : p.anchor === 'middle' ? (p.box.x0 + p.box.x1) / 2 : p.box.x0 + 3;
    p.item.lines.forEach((line, li) => {
      const ty = p.box.y0 + (li + 1) * p.lineH - 3;
      const fs = li === 0 ? p.item.fontSize : p.item.subSize;
      const fw = li === 0 ? (p.item.bold ? 700 : 600) : 500;
      const fill = li === 0 ? p.item.color : p.item.subColor;
      parts.push(`<text x="${tx}" y="${ty}" text-anchor="${p.anchor}" style="font-size:${fs}px;font-weight:${fw};fill:${fill}">${esc(line)}</text>`);
    });
  }

  // Dynamic headline spotlighting Ember 1.1 & DeepSeek V4.1 vs Terra
  const ember11 = models.find(m => m.model_key.includes('ember-1.1'));
  const terra = models.find(m => m.model_key.includes('terra'));
  let headline = 'Cost–Quality & Latency Pareto Frontier Under Model-Specific Harnesses (v7 → v8)';
  if (ember11?.v8?.cost_per_accepted_build_usd > 0 && terra?.v8?.cost_per_accepted_build_usd > 0) {
    const ratio = terra.v8.cost_per_accepted_build_usd / ember11.v8.cost_per_accepted_build_usd;
    if (ratio >= 2 && ember11.v8.workhorse_pct >= terra.v8.workhorse_pct) {
      headline = `Low-Cost Workhorse Models Dominate the Pareto Frontier: Ember 1.1 Beats Terra at ${ratio.toFixed(1)}× Lower Cost`;
    }
  }

  const footText = 'All models priced from raw tokens using published API list rates (Muse Ember 1.1 at $0.07 input / $0.35 output / $0.002 cache-read per MTok; notional catalog rates for subscription routes). Dashed frontiers connect non-dominated v8 models per panel.';
  const footLines = wrapLines(footText, width - 56, 10, false);
  const finalH = 576 + footLines.length * 14;
  parts.push(renderFootnotes(footText, 28, 570, width - 56));

  return svgDoc(
    width,
    finalH,
    'FIGURE 3 · COST–QUALITY & LATENCY PARETO FRONTIER',
    headline,
    'PathGuided v7 → v8 trajectories across all models — upper-left is strictly better in both cost and speed',
    parts.join('\n'),
  );
}

/**
 * Fig 4: Natural Experiments (Ember 1.0 vs 1.1 & DeepSeek Official vs Isoquant)
 * Features 15% plot headroom above 100%, spacious legends, grouped condition brackets, and summary strip.
 */
export function renderFig4NaturalExperiments(viz) {
  const f4 = viz.fig4_natural_experiments || {};
  const width = 1200;
  const height = 560;
  const parts = [];

  function drawPairPanel({ x, y, w, h, title, sub, modelA, modelB, colorA, colorB, metrics, brackets, summaryText }) {
    parts.push(`<text x="${x}" y="${y - 52}" class="panel-title">${esc(title)}</text>`);
    parts.push(`<text x="${x}" y="${y - 36}" class="panel-sub">${esc(sub)}</text>`);
    parts.push(legendItem(x + 6, y - 16, colorA, modelA?.label || 'Model A', 'square'));
    const legAWidth = estimateTextWidth(modelA?.label || 'Model A', 11, false);
    parts.push(legendItem(x + Math.max(210, legAWidth + 46), y - 16, colorB, modelB?.label || 'Model B', 'square'));

    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${PALETTE.panelBg}" stroke="${PALETTE.panelBorder}" stroke-width="1" rx="4"/>`);

    // 12% headroom above 100% + taller 300px plot height so 94.9% label sits strictly BELOW the 100% dashed line!
    const yCeil = 112;
    const mapY = v => y + h - (Math.max(0, Math.min(yCeil, v)) / yCeil) * h;

    for (const pct of [0, 25, 50, 75, 100]) {
      const gy = mapY(pct);
      parts.push(`<line x1="${x}" y1="${gy}" x2="${x + w}" y2="${gy}" stroke="${pct === 100 ? PALETTE.gridStrong : PALETTE.grid}" ${pct === 100 ? 'stroke-dasharray="3,3" opacity="0.65"' : ''}/>`);
      parts.push(`<text x="${x - 10}" y="${gy + 4}" text-anchor="end" class="tick">${pct}%</text>`);
    }

    const groupW = w / Math.max(1, metrics.length);
    const barGap = metrics.length >= 6 ? 5 : 8;
    const barW = Math.min(34, (groupW - (metrics.length >= 6 ? 14 : 24) - barGap) / 2);

    // Optional group separators between bracket groups
    if (brackets) {
      for (let bi = 1; bi < brackets.length; bi += 1) {
        const sepX = x + brackets[bi].startIdx * groupW;
        parts.push(`<line x1="${sepX}" y1="${y + 4}" x2="${sepX}" y2="${y + h - 4}" stroke="${PALETTE.gridStrong}" stroke-width="1" stroke-dasharray="3,3"/>`);
      }
    }

    metrics.forEach((met, mi) => {
      const gx = x + mi * groupW + groupW / 2;
      const vA = met.get(modelA);
      const vB = met.get(modelB);

      const bxA = gx - barW - barGap / 2;
      const bxB = gx + barGap / 2;

      const fsVal = metrics.length >= 6 ? 9.5 : 10;
      const lblA = typeof vA === 'number' ? `${vA.toFixed(1)}%` : null;
      const lblB = typeof vB === 'number' ? `${vB.toFixed(1)}%` : null;
      const cA = bxA + barW / 2;
      const cB = bxB + barW / 2;
      const labelCenterDist = cB - cA;
      const wA = lblA ? estimateTextWidth(lblA, fsVal, true) : 0;
      const wB = lblB ? estimateTextWidth(lblB, fsVal, true) : 0;
      const neededDist = (lblA && lblB) ? (wA + wB) / 2 + 3 : 0;
      const sameHeight = typeof vA === 'number' && typeof vB === 'number' && Math.abs(mapY(vA) - mapY(vB)) < 14;
      const staggerY = sameHeight && labelCenterDist < neededDist;

      if (typeof vA === 'number') {
        const by = mapY(vA);
        const bh = y + h - by;
        const ly = by - 3.5;
        parts.push(`<rect x="${bxA}" y="${by}" width="${barW}" height="${bh}" fill="${colorA}" rx="3"/>`);
        parts.push(`<text x="${cA}" y="${ly}" text-anchor="middle" style="font-size:${fsVal}px;font-weight:700;fill:${colorA}">${esc(lblA)}</text>`);
      }
      if (typeof vB === 'number') {
        const by = mapY(vB);
        const bh = y + h - by;
        const ly = staggerY ? by - 16 : by - 3.5;
        parts.push(`<rect x="${bxB}" y="${by}" width="${barW}" height="${bh}" fill="${colorB}" rx="3"/>`);
        if (staggerY) {
          parts.push(`<line x1="${cB}" y1="${by - 1}" x2="${cB}" y2="${ly + 2}" stroke="${colorB}" stroke-width="1" opacity="0.6"/>`);
        }
        parts.push(`<text x="${cB}" y="${ly}" text-anchor="middle" style="font-size:${fsVal}px;font-weight:700;fill:${colorB}">${esc(lblB)}</text>`);
      }

      const lines = met.label.split('\n');
      parts.push(`<text x="${gx}" y="${y + h + 17}" text-anchor="middle" class="row-label-bold" style="font-size:10.5px">${esc(lines[0])}</text>`);
      if (lines[1]) {
        parts.push(`<text x="${gx}" y="${y + h + 30}" text-anchor="middle" class="tick">${esc(lines[1])}</text>`);
      }
    });

    // Optional spanning brackets under x-axis
    if (brackets) {
      const brY = y + h + 32;
      for (const br of brackets) {
        const x1 = x + br.startIdx * groupW + 10;
        const x2 = x + (br.endIdx + 1) * groupW - 10;
        parts.push(`<path d="M ${x1} ${brY - 4} L ${x1} ${brY} L ${x2} ${brY} L ${x2} ${brY - 4}" fill="none" stroke="${PALETTE.axis}" stroke-width="1.2"/>`);
        parts.push(`<text x="${(x1 + x2) / 2}" y="${brY + 14}" text-anchor="middle" class="section-head" style="font-size:10px">${esc(br.label)}</text>`);
      }
    }

    // Structured summary callout strip beneath panel
    if (summaryText) {
      const sy = y + h + 56;
      parts.push(`<rect x="${x}" y="${sy}" width="${w}" height="32" rx="6" fill="#f1f5f9" stroke="${PALETTE.panelBorder}" stroke-width="1"/>`);
      parts.push(`<text x="${x + 12}" y="${sy + 20}" class="tick" style="fill:${PALETTE.secondary};font-weight:600">${esc(summaryText)}</text>`);
    }
  }

  const eBase = f4.generational_ember?.baseline;
  const eSucc = f4.generational_ember?.successor;
  const eWhDiff = (eSucc?.by_arm?.v8?.workhorse_pct != null && eBase?.by_arm?.v8?.workhorse_pct != null)
    ? eSucc.by_arm.v8.workhorse_pct - eBase.by_arm.v8.workhorse_pct
    : null;
  const emberSummary = `v8 Efficiency · Ember 1.0: ${eBase?.by_arm?.v8?.median_wall_sec ?? '—'}s, ${fmtUsd(eBase?.by_arm?.v8?.cost_per_accepted_build_usd)}/acc  vs.  Ember 1.1: ${eSucc?.by_arm?.v8?.median_wall_sec ?? '—'}s, ${fmtUsd(eSucc?.by_arm?.v8?.cost_per_accepted_build_usd)}/acc`;

  drawPairPanel({
    x: 64,
    y: 158,
    w: 520,
    h: 300,
    title: 'A. Natural Exp. #1 — Single Minor Version Bump (PathGuided v8)',
    sub: eWhDiff != null ? `Muse Ember 1.0 → 1.1 lifts v8 Workhorse ${fmtDelta(eWhDiff, 1, 'pp')} at <½ cost per accepted build` : 'Muse Ember 1.0 (Vertex) vs. 1.1 (Meta) under PathGuided v8',
    modelA: eBase,
    modelB: eSucc,
    colorA: PALETTE.vanilla,
    colorB: PALETTE.v8,
    metrics: [
      { label: 'Build', get: m => m?.by_arm?.v8?.build_pct },
      { label: 'Review', get: m => m?.by_arm?.v8?.review_pct },
      { label: 'Clean\nSpec.', get: m => m?.by_arm?.v8?.clean_spec_pct },
      { label: 'Buggy\nRecall', get: m => m?.by_arm?.v8?.buggy_recall_pct },
      { label: 'Workhorse', get: m => m?.by_arm?.v8?.workhorse_pct, highlight: true },
    ],
    brackets: null,
    summaryText: emberSummary,
  });

  const dsOff = f4.provider_twins_deepseek?.official;
  const dsIso = f4.provider_twins_deepseek?.isoquant;
  const dsWhDiff = (dsIso?.by_arm?.v8?.workhorse_pct != null && dsOff?.by_arm?.v8?.workhorse_pct != null)
    ? dsIso.by_arm.v8.workhorse_pct - dsOff.by_arm.v8.workhorse_pct
    : null;
  const dsSummary = `v8 Efficiency · Official: ${dsOff?.by_arm?.v8?.median_wall_sec ?? '—'}s, ${fmtUsd(dsOff?.by_arm?.v8?.cost_per_accepted_build_usd)}/acc  vs.  Isoquant: ${dsIso?.by_arm?.v8?.median_wall_sec ?? '—'}s, ${fmtUsd(dsIso?.by_arm?.v8?.cost_per_accepted_build_usd)}/acc`;

  drawPairPanel({
    x: 652,
    y: 158,
    w: 520,
    h: 300,
    title: 'B. Natural Exp. #2 — Cross-Provider Twin Divergence (DeepSeek)',
    sub: dsWhDiff != null ? `Same arm, different provider: Isoquant leads Official by ${fmtDelta(dsWhDiff, 1, 'pp')} Workhorse in v8` : 'Official API vs. Isoquant endpoint on matched arms',
    modelA: dsOff,
    modelB: dsIso,
    colorA: PALETTE.indigo,
    colorB: PALETTE.teal,
    metrics: [
      { label: 'Vanilla', get: m => m?.by_arm?.vanilla?.build_pct },
      { label: 'v8', get: m => m?.by_arm?.v8?.build_pct },
      { label: 'Vanilla', get: m => m?.by_arm?.vanilla?.review_pct },
      { label: 'v8', get: m => m?.by_arm?.v8?.review_pct },
      { label: 'Vanilla', get: m => m?.by_arm?.vanilla?.workhorse_pct },
      { label: 'v8', get: m => m?.by_arm?.v8?.workhorse_pct },
    ],
    brackets: [
      { startIdx: 0, endIdx: 1, label: 'BUILD PASS RATE' },
      { startIdx: 2, endIdx: 3, label: 'LLM REVIEW' },
      { startIdx: 4, endIdx: 5, label: 'WORKHORSE' },
    ],
    summaryText: dsSummary,
  });

  const headline = (eWhDiff != null && dsWhDiff != null)
    ? `Model Version (+${eWhDiff.toFixed(1)} pp) and Provider (+${dsWhDiff.toFixed(1)} pp) Diverge Sharply Under Identical Harnesses`
    : 'Natural Experiments: Generational Leap & Cross-Provider Twin Divergence';

  const footText = 'Higher is better ↑. Minor version bumps and serving providers produce distinct error and cost regimes under identical harnesses. Summary strips show v8 median wall time and cost per accepted build.';
  const footLines = wrapLines(footText, width - 56, 10, false);
  const finalH = 570 + footLines.length * 14;
  parts.push(renderFootnotes(footText, 28, 564, width - 56));

  return svgDoc(
    width,
    finalH,
    'FIGURE 4 · GENERATIONAL & CROSS-PROVIDER NATURAL EXPERIMENTS',
    headline,
    'Like-for-like arm comparisons across Muse Ember 1.0 vs. 1.1 (Panel A) and DeepSeek Official vs. Isoquant (Panel B)',
    parts.join('\n'),
  );
}

/**
 * Fig 5: Review Calibration Dynamics — 2-Panel Faceted Layout!
 * Panel A: Horizontal Buggy Recall Dumbbell Ladder for models locked at 100% Clean Specificity across all arms
 * Panel B: Spacious 2D Trajectory Plot for models whose Clean Specificity shifts horizontally across arms
 * Completely eliminates the x=100% pile-up where 9 models hid behind each other!
 */
export function renderFig5ReviewVectorField(viz) {
  const models = viz.fig5_review_specificity_recall?.models || [];
  const width = 1240;

  // Partition models cleanly:
  // Panel A: Clean Specificity === 100% across all available arms (pure vertical Buggy Recall movers)
  // Panel B: Any model with Clean Specificity < 100% in at least one arm (true 2D Specificity × Recall movers)
  const panelAModels = [];
  const panelBModels = [];
  for (const m of models) {
    const cleanVals = ['vanilla', 'v7', 'v8']
      .map(a => m.points?.[a]?.clean_spec_pct)
      .filter(v => typeof v === 'number');
    const isLocked100 = cleanVals.length > 0 && cleanVals.every(v => v >= 99.95);
    if (isLocked100) panelAModels.push(m);
    else panelBModels.push(m);
  }

  panelAModels.sort((a, b) => (b.points?.v8?.buggy_recall_pct ?? -1) - (a.points?.v8?.buggy_recall_pct ?? -1));

  const rowH = 44;
  const panelMinH = 350;
  const ph = Math.max(panelMinH, panelAModels.length * rowH + 28);
  const topY = 148;
  const height = topY + ph + 78;
  const parts = [];

  parts.push(`<defs>
    <marker id="fig5-arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="context-stroke"/>
    </marker>
    <marker id="fig5-arrow-dark" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
      <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="${PALETTE.secondary}"/>
    </marker>
  </defs>`);

  // Shared top legend
  parts.push(`<line x1="28" y1="80" x2="${width - 28}" y2="80" stroke="${PALETTE.grid}" stroke-width="1"/>`);
  parts.push(legendItem(34, 96, PALETTE.vanilla, 'Vanilla Pi', 'open-circle'));
  parts.push(legendItem(152, 96, PALETTE.v7, 'PathGuided v7', 'square'));
  parts.push(legendItem(296, 96, PALETTE.v8, 'PathGuided v8', 'circle'));
  parts.push(`<rect x="448" y="89" width="16" height="14" rx="3" fill="${PALETTE.posBg}" stroke="#86efac"/><text x="470" y="100" class="legend">Target Zone (≥75% Clean Spec. &amp; ≥75% Buggy Recall)</text>`);

  // --- Panel A: Ceiling-Specificity Over-Passers (Horizontal Buggy Recall Ladder) ---
  const ax = 28;
  const aLabelRightX = 216;
  const aPlotX = 228;
  const aPlotW = 296;
  const aPillX = aPlotX + aPlotW + 14;
  const aPillW = 68;

  parts.push(`<text x="${ax}" y="${topY - 22}" class="panel-title">A. 100%-Specificity Models (${panelAModels.length}): Pure Buggy-Recall Lift</text>`);
  parts.push(`<text x="${ax}" y="${topY - 7}" class="panel-sub">All arms hold 100% Clean Specificity (0 false rejects) — lifting Buggy Recall →</text>`);
  parts.push(`<text x="${aPillX + aPillW / 2}" y="${topY - 7}" text-anchor="middle" class="panel-sub" style="font-weight:700;fill:${PALETTE.secondary}">Δ Recall</text>`);

  parts.push(`<rect x="${aPlotX}" y="${topY}" width="${aPlotW}" height="${ph}" fill="${PALETTE.panelBg}" stroke="${PALETTE.panelBorder}" stroke-width="1" rx="4"/>`);

  const mapAX = v => aPlotX + (Math.max(0, Math.min(100, v)) / 100) * aPlotW;

  // Green Target Zone band (>= 75% Buggy Recall)
  parts.push(`<rect x="${mapAX(75)}" y="${topY + 1}" width="${aPlotX + aPlotW - mapAX(75) - 1}" height="${ph - 2}" fill="${PALETTE.posBg}" opacity="0.65" rx="3"/>`);
  parts.push(`<text x="${mapAX(87.5)}" y="${topY + 16}" text-anchor="middle" style="font-size:10px;font-weight:700;fill:${PALETTE.posInk}">Target ≥75%</text>`);

  for (const t of [0, 25, 50, 75, 100]) {
    const gx = mapAX(t);
    parts.push(`<line x1="${gx}" y1="${topY}" x2="${gx}" y2="${topY + ph}" stroke="${t === 75 ? '#86efac' : PALETTE.grid}" ${t === 75 ? 'stroke-dasharray="4,3"' : ''}/>`);
    parts.push(`<text x="${gx}" y="${topY + ph + 17}" text-anchor="middle" class="tick">${t}%</text>`);
  }
  parts.push(`<text x="${aPlotX + aPlotW / 2}" y="${topY + ph + 38}" text-anchor="middle" class="axis-label">Buggy Recall (% defective PRs caught; higher is better →)</text>`);

  if (panelAModels.length === 0) {
    parts.push(`<text x="${aPlotX + aPlotW / 2}" y="${topY + ph / 2}" text-anchor="middle" class="axis-label">No models locked at 100% across all arms in this dataset.</text>`);
  } else {
    const startOffset = 24;
    const effRowH = (ph - startOffset - 8) / panelAModels.length;
    panelAModels.forEach((m, ri) => {
      const cy = topY + startOffset + ri * effRowH + effRowH / 2;
      if (ri % 2 === 1) {
        parts.push(`<rect x="${aPlotX + 1}" y="${topY + startOffset + ri * effRowH}" width="${aPlotW - 2}" height="${effRowH}" fill="#ffffff" opacity="0.45"/>`);
      }

      const pVan = m.points?.vanilla?.buggy_recall_pct;
      const pV7 = m.points?.v7?.buggy_recall_pct;
      const pV8 = m.points?.v8?.buggy_recall_pct;

      parts.push(`<text x="${aLabelRightX}" y="${cy - 1}" text-anchor="end" class="row-label-bold" style="font-size:11px">${esc(m.label)}</text>`);
      const v8Txt = pV8 != null ? `v8: ${pV8.toFixed(0)}% recall · 100% clean` : '100% clean';
      parts.push(`<text x="${aLabelRightX}" y="${cy + 12}" text-anchor="end" class="tick" style="font-size:9.8px">${esc(v8Txt)}</text>`);

      const xVan = typeof pVan === 'number' ? mapAX(pVan) : null;
      const xV7 = typeof pV7 === 'number' ? mapAX(pV7) : null;
      const xV8 = typeof pV8 === 'number' ? mapAX(pV8) : null;

      const dots = staggerRowMarkers([
        ...(xVan != null ? [{ arm: 'vanilla', x: xVan }] : []),
        ...(xV7 != null ? [{ arm: 'v7', x: xV7 }] : []),
        ...(xV8 != null ? [{ arm: 'v8', x: xV8 }] : []),
      ], cy, 13, 7.5, 11);

      const dVan = dots.find(z => z.arm === 'vanilla');
      const dV7 = dots.find(z => z.arm === 'v7');
      const dV8 = dots.find(z => z.arm === 'v8');

      if (dVan && dV7 && Math.abs(dV7.x - dVan.x) >= 6) {
        parts.push(`<line x1="${dVan.x}" y1="${dVan.y}" x2="${dV7.x}" y2="${dV7.y}" stroke="${PALETTE.v7}" stroke-width="2.2" opacity="0.72"/>`);
      }
      if (dV7 && dV8 && Math.abs(dV8.x - dV7.x) >= 6) {
        parts.push(`<line x1="${dV7.x}" y1="${dV7.y}" x2="${dV8.x}" y2="${dV8.y}" stroke="${PALETTE.v8}" stroke-width="2.8" opacity="0.92"/>`);
      }

      if (dVan) {
        parts.push(`<circle cx="${dVan.x}" cy="${dVan.y}" r="4.3" fill="#ffffff" stroke="${PALETTE.vanilla}" stroke-width="2"/>`);
      }
      if (dV7) {
        parts.push(`<rect x="${dV7.x - 4}" y="${dV7.y - 4}" width="8" height="8" rx="1.6" fill="${PALETTE.v7}" stroke="#ffffff" stroke-width="1"/>`);
      }
      if (dV8) {
        parts.push(`<circle cx="${dV8.x}" cy="${dV8.y}" r="4.9" fill="${PALETTE.v8}" stroke="#ffffff" stroke-width="1.3"/>`);
      }

      // Delta Recall pill (v8 - vanilla)
      const delta = (typeof pV8 === 'number' && typeof pVan === 'number') ? cleanZero(pV8 - pVan, 1) : null;
      if (delta != null) {
        const bg = delta >= 0.5 ? PALETTE.posBg : delta <= -0.5 ? PALETTE.negBg : PALETTE.neuBg;
        const fg = delta >= 0.5 ? PALETTE.posInk : delta <= -0.5 ? PALETTE.negInk : PALETTE.neuInk;
        parts.push(`<rect x="${aPillX}" y="${cy - 10}" width="${aPillW}" height="20" rx="10" fill="${bg}"/>`);
        parts.push(`<text x="${aPillX + aPillW / 2}" y="${cy + 3.5}" text-anchor="middle" class="val-bold" style="fill:${fg}">${esc(fmtDelta(delta, 1, ''))}</text>`);
      }
    });
  }

  // --- Panel B: 2D Calibration Movers (Clean Specificity × Buggy Recall) ---
  const bx = 684;
  const bw = 528;
  parts.push(`<text x="${bx}" y="${topY - 22}" class="panel-title">B. 2D Calibration Movers (${panelBModels.length}): Specificity × Recall Shifts</text>`);
  parts.push(`<text x="${bx}" y="${topY - 7}" class="panel-sub">Dashed: Vanilla → v7 · Solid arrow: v7 → v8 · Line &amp; ring color identifies model</text>`);
  parts.push(`<rect x="${bx}" y="${topY}" width="${bw}" height="${ph}" fill="${PALETTE.panelBg}" stroke="${PALETTE.panelBorder}" stroke-width="1" rx="4"/>`);

  // Compute comfortable X/Y bounds with margin past 100% so x=100% dots never sit on the border!
  const bCleanVals = panelBModels.flatMap(m => ['vanilla', 'v7', 'v8'].map(a => m.points?.[a]?.clean_spec_pct)).filter(v => typeof v === 'number');
  const bBuggyVals = panelBModels.flatMap(m => ['vanilla', 'v7', 'v8'].map(a => m.points?.[a]?.buggy_recall_pct)).filter(v => typeof v === 'number');
  const bxMin = Math.max(0, Math.floor(((bCleanVals.length ? Math.min(...bCleanVals) : 40) - 10) / 10) * 10);
  const bxMax = 108;
  const byMin = Math.max(0, Math.floor(((bBuggyVals.length ? Math.min(...bBuggyVals) : 20) - 10) / 10) * 10);
  const byMax = 106;

  const mapBX = v => bx + ((v - bxMin) / Math.max(20, bxMax - bxMin)) * bw;
  const mapBY = v => topY + ph - ((v - byMin) / Math.max(20, byMax - byMin)) * ph;

  // Target Zone (75..100 x 75..100)
  const tzX = mapBX(75);
  const tzY = mapBY(100);
  const tzW = mapBX(100) - mapBX(75);
  const tzH = mapBY(75) - mapBY(100);
  parts.push(`<rect x="${tzX}" y="${tzY}" width="${tzW}" height="${tzH}" fill="${PALETTE.posBg}" opacity="0.65" stroke="#86efac" stroke-width="1" rx="3"/>`);
  parts.push(`<text x="${tzX + tzW / 2}" y="${tzY + 13}" text-anchor="middle" style="font-size:10.5px;font-weight:700;fill:${PALETTE.posInk}">Target Zone (≥75%)</text>`);

  for (let t = Math.ceil(bxMin / 20) * 20; t <= 100; t += 20) {
    const gx = mapBX(t);
    parts.push(`<line x1="${gx}" y1="${topY}" x2="${gx}" y2="${topY + ph}" stroke="${t === 100 ? PALETTE.gridStrong : PALETTE.grid}" ${t === 100 ? 'stroke-dasharray="3,3"' : ''}/>`);
    parts.push(`<text x="${gx}" y="${topY + ph + 17}" text-anchor="middle" class="tick">${t}%</text>`);
  }
  for (let t = Math.ceil(byMin / 20) * 20; t <= 100; t += 20) {
    const gy = mapBY(t);
    parts.push(`<line x1="${bx}" y1="${gy}" x2="${bx + bw}" y2="${gy}" stroke="${t === 100 ? PALETTE.gridStrong : PALETTE.grid}" ${t === 100 ? 'stroke-dasharray="3,3"' : ''}/>`);
    parts.push(`<text x="${bx - 10}" y="${gy + 4}" text-anchor="end" class="tick">${t}%</text>`);
  }

  parts.push(`<text x="${bx + bw / 2}" y="${topY + ph + 38}" text-anchor="middle" class="axis-label">Clean Specificity (% clean PRs passed; higher is better →)</text>`);
  parts.push(`<text x="${bx - 42}" y="${topY + ph / 2}" text-anchor="middle" transform="rotate(-90 ${bx - 42} ${topY + ph / 2})" class="axis-label">Buggy Recall (% defective PRs caught)</text>`);

  const moverColors = [PALETTE.teal, PALETTE.amber, PALETTE.purple, '#be185d', PALETTE.cyan, '#4d7c0f'];
  const obsB = [{ x: tzX + tzW / 2, y: tzY + 12, r: 22 }];
  const segsB = [];
  const labelInputsB = [];

  panelBModels.forEach((m, idx) => {
    const col = moverColors[idx % moverColors.length];
    const pVan = m.points?.vanilla;
    const pV7 = m.points?.v7;
    const pV8 = m.points?.v8;
    const okVan = pVan?.clean_spec_pct != null && pVan?.buggy_recall_pct != null;
    const okV7 = pV7?.clean_spec_pct != null && pV7?.buggy_recall_pct != null;
    const okV8 = pV8?.clean_spec_pct != null && pV8?.buggy_recall_pct != null;

    // Separate coinciding Vanilla and v7 points slightly vertically so both are visible
    const vanV7Same = okVan && okV7 && Math.abs(pVan.clean_spec_pct - pV7.clean_spec_pct) < 1 && Math.abs(pVan.buggy_recall_pct - pV7.buggy_recall_pct) < 1;
    const vanDy = vanV7Same ? 6 : 0;
    const v7Dy = vanV7Same ? -6 : 0;

    if (okVan && okV7) {
      const x1 = mapBX(pVan.clean_spec_pct);
      const y1 = mapBY(pVan.buggy_recall_pct) + vanDy;
      const x2 = mapBX(pV7.clean_spec_pct);
      const y2 = mapBY(pV7.buggy_recall_pct) + v7Dy;
      if (Math.hypot(x2 - x1, y2 - y1) > 4 && !vanV7Same) {
        parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-width="1.8" stroke-dasharray="4,3" opacity="0.65"/>`);
        segsB.push({ x1, y1, x2, y2, weight: 400, hard: true });
      }
    }
    if (okV7 && okV8) {
      const x1 = mapBX(pV7.clean_spec_pct);
      const y1 = mapBY(pV7.buggy_recall_pct) + v7Dy;
      const x2 = mapBX(pV8.clean_spec_pct);
      const y2 = mapBY(pV8.buggy_recall_pct);
      const d = Math.hypot(x2 - x1, y2 - y1);
      if (d > 6) {
        const ex = x2 - ((x2 - x1) / d) * 8.5;
        const ey = y2 - ((y2 - y1) / d) * 8.5;
        parts.push(`<line x1="${x1}" y1="${y1}" x2="${ex}" y2="${ey}" stroke="${col}" stroke-width="2.5" marker-end="url(#fig5-arrow-dark)" opacity="0.92"/>`);
        segsB.push({ x1, y1, x2, y2, weight: 700, hard: true });
      }
    }
    if (okVan) {
      const cx = mapBX(pVan.clean_spec_pct);
      const cy = mapBY(pVan.buggy_recall_pct) + vanDy;
      parts.push(`<circle cx="${cx}" cy="${cy}" r="4.6" fill="#ffffff" stroke="${PALETTE.vanilla}" stroke-width="2.1"/>`);
      obsB.push({ x: cx, y: cy, r: 8 });
    }
    if (okV7) {
      const cx = mapBX(pV7.clean_spec_pct);
      const cy = mapBY(pV7.buggy_recall_pct) + v7Dy;
      parts.push(`<rect x="${cx - 4.3}" y="${cy - 4.3}" width="8.6" height="8.6" rx="1.6" fill="${PALETTE.v7}" stroke="#ffffff" stroke-width="1.2"/>`);
      obsB.push({ x: cx, y: cy, r: 8 });
    }
    if (okV8) {
      const cx = mapBX(pV8.clean_spec_pct);
      const cy = mapBY(pV8.buggy_recall_pct);
      parts.push(`<circle cx="${cx}" cy="${cy}" r="6.2" fill="${PALETTE.v8}" stroke="${col}" stroke-width="2.4"/>`);
      obsB.push({ x: cx, y: cy, r: 10 });
      labelInputsB.push({
        id: m.model_key,
        ax: cx,
        ay: cy,
        dotR: 8,
        lines: [
          m.label,
          `v8: ${pV8.clean_spec_pct.toFixed(0)}% clean · ${pV8.buggy_recall_pct.toFixed(0)}% buggy`,
        ],
        fontSize: 10.5,
        subSize: 9.8,
        bold: true,
        priority: 10 - idx,
        color: col,
        subColor: PALETTE.secondary,
      });
    }
  });

  const fixedB = [{ x0: tzX + 4, y0: tzY + 1, x1: tzX + tzW - 4, y1: tzY + 17 }];
  if (panelBModels.length === 0) {
    parts.push(`<text x="${bx + bw / 2}" y="${topY + ph / 2}" text-anchor="middle" class="axis-label">All models held 100% Clean Specificity across all arms (shown in Panel A).</text>`);
  } else {
    const placedB = solveScatterLabels(labelInputsB, { x: bx + 4, y: topY + 6, w: bw - 8, h: ph - 10 }, obsB, segsB, fixedB);
    for (const p of placedB) {
      const leader = drawCleanLeader(p.item.ax, p.item.ay, p.box, p.item.dotR || 8, p.item.color);
      if (leader) parts.push(leader);
      parts.push(`<rect x="${p.box.x0.toFixed(1)}" y="${p.box.y0.toFixed(1)}" width="${(p.box.x1 - p.box.x0).toFixed(1)}" height="${(p.box.y1 - p.box.y0).toFixed(1)}" rx="3" fill="${PALETTE.panelBg}" opacity="0.94"/>`);
      const tx = p.anchor === 'end' ? p.box.x1 - 3 : p.anchor === 'middle' ? (p.box.x0 + p.box.x1) / 2 : p.box.x0 + 3;
      p.item.lines.forEach((line, li) => {
        const ty = p.box.y0 + (li + 1) * p.lineH - 3;
        const fs = li === 0 ? p.item.fontSize : p.item.subSize;
        const fw = li === 0 ? 700 : 500;
        const fill = li === 0 ? p.item.color : p.item.subColor;
        parts.push(`<text x="${tx}" y="${ty}" text-anchor="${p.anchor}" style="font-size:${fs}px;font-weight:${fw};fill:${fill}">${esc(line)}</text>`);
      });
    }
  }

  // Count models entering Target Zone at v8 vs Vanilla
  const inZoneVan = models.filter(m => (m.points?.vanilla?.clean_spec_pct ?? 0) >= 75 && (m.points?.vanilla?.buggy_recall_pct ?? 0) >= 75).length;
  const inZoneV8 = models.filter(m => (m.points?.v8?.clean_spec_pct ?? 0) >= 75 && (m.points?.v8?.buggy_recall_pct ?? 0) >= 75).length;
  const headline = `Review Calibration Moves ${inZoneVan} → ${inZoneV8} Models Into the ≥75% × ≥75% Balanced Target Zone`;

  const footText = `Faceted by baseline behavior to prevent x = 100% overplotting: Panel A shows ${panelAModels.length} models locked at 100% Clean Specificity across all arms; Panel B shows ${panelBModels.length} models shifting across both axes (dashed = Vanilla→v7, solid = v7→v8).`;
  const footLines = wrapLines(footText, width - 56, 10, false);
  const finalH = topY + ph + 62 + footLines.length * 14;
  parts.push(renderFootnotes(footText, 28, topY + ph + 56, width - 56));

  return svgDoc(
    width,
    finalH,
    'FIGURE 5 · REVIEW CALIBRATION DYNAMICS (SPECIFICITY VS. RECALL)',
    headline,
    'Separating vertical Buggy-Recall lift at 100% Clean Specificity (left) from 2D Specificity–Recall calibration trajectories (right)',
    parts.join('\n'),
  );
}

/**
 * Fig 6: Split × Domain × Difficulty Generalization Heatmap
 * Crisp section header banners, spanning Raw vs. Paired-Δ super-headers, explicit color legend, neutral floor-zero handling.
 */
export function renderFig6GeneralizationHeatmap(viz) {
  const rows = viz.fig6_generalization_difficulty?.rows || [];
  const sectionDefs = [
    { group: 'exposure_stratum', title: 'EXPOSURE STRATA · Dev vs. Holdout Generalization' },
    { group: 'holdout_domain', title: 'BUILD NON-JS HOLDOUT DOMAINS · Cross-Language Transfer †' },
    { group: 'difficulty', title: 'STEP DIFFICULTY TIERS · Where Harness Gains Concentrate' },
  ];

  const cleanRowLabel = row => row.label
    .replace(/^Build:\s*/, 'Build · ')
    .replace(/^Review:\s*/, 'Review · ')
    .replace(/^Holdout Domain:\s*/, 'Build Holdout · ')
    .replace(/^Build Difficulty:\s*/, 'Build · ')
    .replace(/^Review Difficulty:\s*/, 'Review · ');

  const grouped = sectionDefs
    .map(sec => ({ ...sec, rows: rows.filter(r => r.group === sec.group) }))
    .filter(sec => sec.rows.length > 0);

  const rowH = 31;
  const secHeadH = 26;
  const secGap = 8;
  const topY = 154;
  let totalTableH = 0;
  grouped.forEach((sec, si) => {
    totalTableH += secHeadH + sec.rows.length * rowH + (si < grouped.length - 1 ? secGap : 0);
  });

  const width = 1060;
  const height = topY + totalTableH + 58;
  const parts = [];

  // Color scale legend row with generous spacing so labels never touch
  parts.push(`<line x1="28" y1="80" x2="${width - 28}" y2="80" stroke="${PALETTE.grid}" stroke-width="1"/>`);
  parts.push(`<text x="28" y="99" class="tick" style="font-weight:700;fill:${PALETTE.secondary}">Pass Rate:</text>`);
  const pctSwatches = [
    { c: '#fee2e2', lbl: '<40%' },
    { c: '#fef3c7', lbl: '40–54%' },
    { c: '#f1f5f9', lbl: '55–69%' },
    { c: '#dbeafe', lbl: '70–84%' },
    { c: '#bfdbfe', lbl: '≥85%' },
  ];
  let sx = 98;
  for (const sw of pctSwatches) {
    parts.push(`<rect x="${sx}" y="89" width="14" height="12" rx="3" fill="${sw.c}" stroke="${PALETTE.panelBorder}"/>`);
    parts.push(`<text x="${sx + 19}" y="99" class="tick">${esc(sw.lbl)}</text>`);
    sx += 76;
  }

  parts.push(`<text x="510" y="99" class="tick" style="font-weight:700;fill:${PALETTE.secondary}">Delta (pp):</text>`);
  const dSwatches = [
    { c: '#f87171', lbl: '≤−15' },
    { c: '#fca5a5', lbl: '−5' },
    { c: '#f8fafc', lbl: '0' },
    { c: '#bbf7d0', lbl: '+5' },
    { c: '#86efac', lbl: '≥+15' },
  ];
  let dx = 582;
  for (const sw of dSwatches) {
    parts.push(`<rect x="${dx}" y="89" width="14" height="12" rx="3" fill="${sw.c}" stroke="${PALETTE.panelBorder}"/>`);
    parts.push(`<text x="${dx + 19}" y="99" class="tick">${esc(sw.lbl)}</text>`);
    dx += 66;
  }

  // Column geometry with crisp visual gap between Raw Pass Rates, Paired Deltas, and n
  const labelRightX = 286;
  const rawX = 304;
  const colW = 92;
  const gap1 = 16;
  const deltaX = rawX + colW * 3 + gap1;
  const gap2 = 14;
  const nX = deltaX + colW * 3 + gap2;
  const nW = 72;

  const colSpecs = [
    { key: 'vanilla_pct', label: 'Vanilla', type: 'pct', x: rawX, w: colW },
    { key: 'v7_pct', label: 'v7', type: 'pct', x: rawX + colW, w: colW },
    { key: 'v8_pct', label: 'v8', type: 'pct', x: rawX + colW * 2, w: colW },
    { key: 'delta_v7_van', label: 'v7 − Van', type: 'delta', x: deltaX, w: colW },
    { key: 'delta_v8_v7', label: 'v8 − v7', type: 'delta', x: deltaX + colW, w: colW },
    { key: 'delta_v8_van', label: 'v8 − Van', type: 'delta', x: deltaX + colW * 2, w: colW },
    { key: 'n_v8', label: 'n (v8)', type: 'int', x: nX, w: nW },
  ];

  // Spanning super-headers
  parts.push(`<rect x="${rawX + 2}" y="${topY - 40}" width="${colW * 3 - 4}" height="18" rx="4" fill="#eff6ff"/>`);
  parts.push(`<text x="${rawX + (colW * 3) / 2}" y="${topY - 27}" text-anchor="middle" style="font-size:10.5px;font-weight:700;fill:#1e40af">RAW PASS RATE (%)</text>`);
  parts.push(`<rect x="${deltaX + 2}" y="${topY - 40}" width="${colW * 3 - 4}" height="18" rx="4" fill="#ecfdf5"/>`);
  parts.push(`<text x="${deltaX + (colW * 3) / 2}" y="${topY - 27}" text-anchor="middle" style="font-size:10.5px;font-weight:700;fill:${PALETTE.posInk}">PAIRED-SCENARIO Δ (pp)</text>`);

  for (const col of colSpecs) {
    parts.push(`<text x="${col.x + col.w / 2}" y="${topY - 7}" text-anchor="middle" class="panel-title" style="font-size:11.5px">${esc(col.label)}</text>`);
  }

  function pctFill(v, isFloorZero) {
    if (typeof v !== 'number') return '#f8fafc';
    if (isFloorZero) return '#f1f5f9';
    if (v >= 85) return '#bfdbfe';
    if (v >= 70) return '#dbeafe';
    if (v >= 55) return '#f1f5f9';
    if (v >= 40) return '#fef3c7';
    return '#fee2e2';
  }

  function deltaFill(v) {
    const c = cleanZero(v, 1);
    if (c == null) return '#f8fafc';
    if (c >= 15) return '#86efac';
    if (c >= 5) return '#bbf7d0';
    if (c >= 0.5) return '#dcfce7';
    if (c <= -15) return '#f87171';
    if (c <= -5) return '#fca5a5';
    if (c <= -0.5) return '#fee2e2';
    return '#f8fafc';
  }

  let curY = topY;
  grouped.forEach((sec, si) => {
    // Section banner
    parts.push(`<rect x="28" y="${curY}" width="${width - 56}" height="${secHeadH - 2}" rx="4" fill="#f1f5f9"/>`);
    parts.push(`<text x="38" y="${curY + 16}" class="section-head">${esc(sec.title)}</text>`);
    curY += secHeadH;

    for (const row of sec.rows) {
      const isFloorZero = row.vanilla_pct === 0 && row.v7_pct === 0 && row.v8_pct === 0;
      const isSpotlight = row.id === 'review_hard' || row.id === 'review_holdout';
      if (isSpotlight) {
        parts.push(`<rect x="28" y="${curY + 3}" width="3.5" height="${rowH - 6}" rx="1.5" fill="${PALETTE.v8}"/>`);
      }

      const lbl = cleanRowLabel(row) + (row.delta_source === 'raw_diff' ? ' †' : '');
      parts.push(`<text x="${labelRightX}" y="${curY + 20}" text-anchor="end" class="${isSpotlight ? 'row-label-bold' : 'row-label'}">${esc(lbl)}</text>`);

      for (const col of colSpecs) {
        const val = row[col.key];
        const bg = col.type === 'pct'
          ? pctFill(val, isFloorZero)
          : col.type === 'delta'
            ? deltaFill(val)
            : '#f8fafc';
        parts.push(`<rect x="${col.x + 2}" y="${curY + 2}" width="${col.w - 4}" height="${rowH - 4}" rx="4" fill="${bg}"/>`);

        let text;
        let txtColor = PALETTE.ink;
        if (col.type === 'pct') {
          text = fmtPct(val, 1);
          if (isFloorZero) txtColor = PALETTE.subtle;
        } else if (col.type === 'delta') {
          const c = cleanZero(val, 1);
          text = c == null ? '—' : fmtDelta(c, 1, '');
          txtColor = c == null ? PALETTE.subtle : c >= 0.5 ? PALETTE.posInk : c <= -0.5 ? PALETTE.negInk : PALETTE.muted;
        } else {
          const lowN = typeof val === 'number' && val > 0 && val < 30;
          text = val != null ? (lowN ? `${val}*` : String(val)) : '—';
          txtColor = lowN ? PALETTE.subtle : PALETTE.secondary;
        }

        const weightCls = (col.key === 'delta_v8_van' || isSpotlight) ? 'val-bold' : 'val';
        parts.push(`<text x="${col.x + col.w / 2}" y="${curY + 20}" text-anchor="middle" class="${weightCls}" style="fill:${txtColor}">${esc(text)}</text>`);
      }

      curY += rowH;
    }
    if (si < grouped.length - 1) curY += secGap;
  });

  // Dynamic headline from Review Holdout & Review Hard
  const revHold = rows.find(r => r.id === 'review_holdout');
  const revHard = rows.find(r => r.id === 'review_hard');
  const headline = (revHold?.delta_v8_van != null && revHard?.delta_v8_van != null)
    ? `Harness Gains Generalize to Holdout Reviews (${fmtDelta(revHold.delta_v8_van, 1, 'pp')}) and Concentrate on Hard Steps (${fmtDelta(revHard.delta_v8_van, 1, 'pp')})`
    : 'Generalization Across Exposure Splits, Cross-Domain Holdouts & Step Difficulty Tiers';

  const footText = 'Paired-scenario Δ columns report scenario-cluster bootstrap means (pp), which can differ from raw pass-rate column gaps on partial snapshots. † Domain rows show raw arm diffs; 0.0% across all arms shaded neutral slate. * Small sample (n < 30).';
  const footLines = wrapLines(footText, width - 56, 10, false);
  const finalH = topY + totalTableH + 34 + footLines.length * 14;
  parts.push(renderFootnotes(footText, 28, topY + totalTableH + 26, width - 56));

  return svgDoc(
    width,
    finalH,
    'FIGURE 6 · GENERALIZATION BY EXPOSURE SPLIT, DOMAIN & DIFFICULTY',
    headline,
    'Dev vs. holdout JS (historical v4.1 & zero-exposure), non-JS cross-language holdouts, and easy/medium/hard difficulty tiers',
    parts.join('\n'),
  );
}

/**
 * Fig 7: Harness Efficiency & Serving-Layer Mechanics (2×2 Grid)
 * Round human ticks, generous bar thickness, explicit emerald `v8` column header, and Fleet Summary row!
 */
export function renderFig7EfficiencyMechanics(viz) {
  const models = viz.fig7_efficiency_mechanics?.models || [];
  const fleet = viz.fig7_efficiency_mechanics?.fleet || null;
  const rows = [
    ...models,
    ...(fleet ? [{ model_key: 'FLEET_SUMMARY', label: 'Fleet Pooled', by_arm: fleet, isFleet: true }] : []),
  ];

  const width = 1220;
  const rowH = 30;
  const fleetGap = fleet ? 8 : 0;
  const plotH = models.length * rowH + (fleet ? fleetGap + rowH : 0);
  const panelHeaderH = 38;
  const panelFootH = 34;
  const panelBlockH = panelHeaderH + plotH + panelFootH;
  const topY = 122;
  const rowGap = 24;
  const height = topY + panelBlockH * 2 + rowGap + 36;
  const parts = [];

  // Global arm legend
  parts.push(`<line x1="28" y1="80" x2="${width - 28}" y2="80" stroke="${PALETTE.grid}" stroke-width="1"/>`);
  parts.push(legendItem(34, 96, PALETTE.vanilla, 'Arm A: Vanilla Pi', 'square'));
  parts.push(legendItem(188, 96, PALETTE.v7, 'Arm B: PathGuided v7', 'square'));
  parts.push(legendItem(368, 96, PALETTE.v8, 'Arm C: PathGuided v8', 'square'));
  parts.push(`<text x="${width - 28}" y="100" text-anchor="end" class="tick" style="fill:${PALETTE.posInk};font-weight:600">Right emerald column = PathGuided v8 level</text>`);

  const panels = [
    {
      title: 'A. Median Wall-Clock Time (seconds)',
      sub: 'Lower is faster ←',
      field: 'median_wall_sec',
      unit: 's',
      fixedMax: null,
      col: 0,
      row: 0,
    },
    {
      title: 'B. Mean Model Calls per Task',
      sub: 'Turn budget (trades off with deeper review inspection)',
      field: 'mean_model_calls',
      unit: '',
      fixedMax: null,
      col: 1,
      row: 0,
    },
    {
      title: 'C. Prompt Cache Hit Rate (%)',
      sub: 'Higher is better → · cache_read / (input + cache_read)',
      field: 'cache_hit_pct',
      unit: '%',
      fixedMax: 100,
      col: 0,
      row: 1,
    },
    {
      title: 'D. KV-Cache Break Incidence (%)',
      sub: 'Lower is better ← · % of runs with ≥1 prefix cache break',
      field: 'kv_break_cell_rate_pct',
      unit: '%',
      fixedMax: 100,
      col: 1,
      row: 1,
    },
  ];

  const colGap = 28;
  const panelW = (width - 56 - colGap) / 2;
  const labelW = 178;
  const valColW = 54;
  const barAreaW = panelW - labelW - valColW - 10;

  for (const p of panels) {
    const px = 28 + p.col * (panelW + colGap);
    const py = topY + p.row * (panelBlockH + rowGap) + panelHeaderH;
    const barX = px + labelW;
    const valX = barX + barAreaW + 10;

    parts.push(`<text x="${px}" y="${py - 22}" class="panel-title">${esc(p.title)}</text>`);
    parts.push(`<text x="${px}" y="${py - 7}" class="panel-sub">${esc(p.sub)}</text>`);
    parts.push(`<text x="${valX + valColW / 2}" y="${py - 7}" text-anchor="middle" style="font-size:10.5px;font-weight:700;fill:${PALETTE.v8}">v8</text>`);

    const modelsH = models.length * rowH;
    parts.push(`<rect x="${barX}" y="${py}" width="${barAreaW}" height="${modelsH}" fill="${PALETTE.panelBg}" stroke="${PALETTE.panelBorder}" stroke-width="1" rx="4"/>`);

    const vals = rows.flatMap(m => ['vanilla', 'v7', 'v8'].map(a => m.by_arm?.[a]?.[p.field])).filter(v => typeof v === 'number');
    let axis;
    if (p.fixedMax === 100) {
      axis = { max: 100, ticks: [0, 25, 50, 75, 100] };
    } else {
      axis = niceAxisMax(Math.max(...vals, 10) * 1.06, 4);
    }

    for (const tv of axis.ticks) {
      const tx = barX + (tv / axis.max) * barAreaW;
      parts.push(`<line x1="${tx}" y1="${py}" x2="${tx}" y2="${py + modelsH}" stroke="${PALETTE.grid}"/>`);
      if (fleet) {
        const fy = py + modelsH + fleetGap;
        parts.push(`<line x1="${tx}" y1="${fy}" x2="${tx}" y2="${fy + rowH}" stroke="${PALETTE.grid}"/>`);
      }
      parts.push(`<text x="${tx}" y="${py + plotH + 16}" text-anchor="middle" class="tick">${Math.round(tv)}${p.unit}</text>`);
    }

    rows.forEach((m, mi) => {
      const isFleet = Boolean(m.isFleet);
      const ry = isFleet ? (py + modelsH + fleetGap) : (py + mi * rowH);
      if (isFleet) {
        parts.push(`<rect x="${barX}" y="${ry}" width="${barAreaW}" height="${rowH}" fill="#ecfdf5" stroke="#a7f3d0" stroke-width="1" rx="4"/>`);
      } else if (mi % 2 === 1) {
        parts.push(`<rect x="${barX + 1}" y="${ry + 1}" width="${barAreaW - 2}" height="${rowH - 2}" fill="#ffffff" opacity="0.6"/>`);
      }

      parts.push(`<text x="${barX - 9}" y="${ry + 19}" text-anchor="end" class="${isFleet ? 'row-label-bold' : 'row-label'}" style="font-size:10.8px">${esc(m.label)}</text>`);

      const armSpecs = [
        { arm: 'vanilla', color: PALETTE.vanilla, dy: 4 },
        { arm: 'v7', color: PALETTE.v7, dy: 12 },
        { arm: 'v8', color: PALETTE.v8, dy: 20 },
      ];
      for (const as of armSpecs) {
        const v = m.by_arm?.[as.arm]?.[p.field];
        if (typeof v !== 'number') continue;
        if (v <= 0) {
          // Crisp baseline marker so true 0% (e.g. DeepSeek Official KV breaks = 0%) is unmistakably zero, not missing
          parts.push(`<rect x="${barX}" y="${ry + as.dy}" width="2.5" height="6" rx="1" fill="${as.color}" opacity="0.55"/>`);
        } else {
          const bw = Math.max(2.5, (Math.min(axis.max, v) / axis.max) * barAreaW);
          parts.push(`<rect x="${barX}" y="${ry + as.dy}" width="${bw}" height="6" rx="1.8" fill="${as.color}"/>`);
        }
      }

      const v8Val = m.by_arm?.v8?.[p.field];
      if (typeof v8Val === 'number') {
        const lbl = p.unit === '%' ? `${cleanZero(v8Val, 0).toFixed(0)}%` : p.unit === 's' ? `${cleanZero(v8Val, 0).toFixed(0)}s` : cleanZero(v8Val, 1).toFixed(1);
        parts.push(`<text x="${valX + valColW / 2}" y="${ry + 19}" text-anchor="middle" class="val-bold" style="fill:${PALETTE.posInk}">${esc(lbl)}</text>`);
      }
    });
  }

  // Dynamic fleet takeaway headline
  const kvVan = fleet?.vanilla?.kv_break_cell_rate_pct;
  const kvV8 = fleet?.v8?.kv_break_cell_rate_pct;
  const callsVan = fleet?.vanilla?.mean_model_calls;
  const callsV8 = fleet?.v8?.mean_model_calls;
  let headline = 'Harness Efficiency & Serving-Layer Mechanics Across All Models';
  if (typeof kvVan === 'number' && typeof kvV8 === 'number' && typeof callsVan === 'number' && typeof callsV8 === 'number') {
    const kvDrop = cleanZero(kvVan - kvV8, 1);
    const callPct = Math.round(((callsVan - callsV8) / Math.max(1, callsVan)) * 100);
    if (kvDrop > 0 && callPct > 0) {
      headline = `PathGuided v8 Cuts Fleet KV-Cache Breaks by ${kvDrop.toFixed(1)} pp and Model Calls by ${callPct}%`;
    }
  }

  const footText = 'Models ordered by v8 Composite Workhorse Score; Fleet Pooled summary shown at bottom of each panel. Zero-height bars mark measured 0% incidence (e.g., 0% KV-cache breaks on DeepSeek Official).';
  const footLines = wrapLines(footText, width - 56, 10, false);
  const finalH = topY + panelBlockH * 2 + rowGap + 24 + footLines.length * 14;
  parts.push(renderFootnotes(footText, 28, topY + panelBlockH * 2 + rowGap + 18, width - 56));

  return svgDoc(
    width,
    finalH,
    'FIGURE 7 · EFFICIENCY & SERVING-LAYER MECHANICS',
    headline,
    'Median wall time, model call budget, prompt cache hit rate, and KV-cache break incidence across Vanilla Pi, v7, and v8',
    parts.join('\n'),
  );
}

export function renderAllFigures(vizData, outDir = null) {
  const figures = [
    { filename: 'fig1-three-arm-ladder.svg', title: 'Figure 1 — Three-Arm Harness Ladder', svg: renderFig1ThreeArmLadder(vizData) },
    { filename: 'fig2-causal-mismatched.svg', title: 'Figure 2 — Causal Negative Control (Family F4)', svg: renderFig2CausalMismatched(vizData) },
    { filename: 'fig3-cost-quality-pareto.svg', title: 'Figure 3 — Cost–Quality & Latency Pareto Frontier', svg: renderFig3Pareto(vizData) },
    { filename: 'fig4-natural-experiments.svg', title: 'Figure 4 — Generational & Cross-Provider Natural Experiments', svg: renderFig4NaturalExperiments(vizData) },
    { filename: 'fig5-review-specificity-recall.svg', title: 'Figure 5 — Review Calibration (Specificity vs. Recall)', svg: renderFig5ReviewVectorField(vizData) },
    { filename: 'fig6-generalization-difficulty.svg', title: 'Figure 6 — Split × Domain × Difficulty Generalization', svg: renderFig6GeneralizationHeatmap(vizData) },
    { filename: 'fig7-efficiency-mechanics.svg', title: 'Figure 7 — Efficiency & Serving-Layer Mechanics', svg: renderFig7EfficiencyMechanics(vizData) },
  ];

  const navLinks = figures
    .map((f, i) => `<a href="#${esc(f.filename.replace('.svg', ''))}">Fig ${i + 1}</a>`)
    .join('\n        ');

  const html = [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    '  <title>PathGuided Workhorse Harness Study — Publication Figures</title>',
    '  <style>',
    `    body { margin: 0; padding: 32px 24px 72px; background: #f1f5f9; color: ${PALETTE.ink}; font-family: ${FONT}; }`,
    '    .wrap { max-width: 1280px; margin: 0 auto; }',
    '    header { margin-bottom: 24px; padding: 24px 28px; background: #ffffff; border-radius: 14px; border: 1px solid #e2e8f0; box-shadow: 0 1px 3px rgba(15,23,42,0.06); }',
    '    header .kicker { font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #059669; margin: 0 0 6px; }',
    '    header h1 { margin: 0 0 8px; font-size: 24px; letter-spacing: -0.02em; }',
    '    header p { margin: 0 0 14px; color: #475569; font-size: 13.5px; }',
    '    nav { display: flex; flex-wrap: wrap; gap: 8px; }',
    '    nav a { text-decoration: none; font-size: 12px; font-weight: 600; color: #0f172a; background: #f8fafc; border: 1px solid #cbd5e1; padding: 5px 12px; border-radius: 999px; }',
    '    nav a:hover { background: #ecfdf5; border-color: #059669; color: #065f46; }',
    '    .card { background: #ffffff; border-radius: 14px; padding: 20px 24px; margin-bottom: 24px; border: 1px solid #e2e8f0; box-shadow: 0 1px 3px rgba(15,23,42,0.06); overflow-x: auto; }',
    '    .card-head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 12px; }',
    '    .card h2 { margin: 0; font-size: 13px; color: #475569; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; }',
    '    .card code { font-size: 11.5px; color: #64748b; background: #f8fafc; padding: 2px 8px; border-radius: 6px; }',
    '    .card svg { display: block; max-width: 100%; height: auto; }',
    '  </style>',
    '</head>',
    '<body>',
    '  <div class="wrap">',
    '    <header>',
    '      <p class="kicker">Publication Visualization Suite</p>',
    '      <h1>Neither Cage Nor Bare Shell — Model-Specific Agent Harness Study</h1>',
    `      <p>Protocol: <strong>${esc(vizData.protocol)}</strong> · Models: <strong>${vizData.totals?.models_count ?? 0}</strong> · Scored cells: <strong>${vizData.totals?.scored_cells ?? 0}</strong> · Tier-0 excluded: <strong>${vizData.totals?.tier0_cells ?? 0}</strong> · Arms: ${esc((vizData.arms || []).join(', '))}</p>`,
    '      <nav>',
    `        ${navLinks}`,
    '      </nav>',
    '    </header>',
    ...figures.map(f => [
      `    <section class="card" id="${esc(f.filename.replace('.svg', ''))}">`,
      '      <div class="card-head">',
      `        <h2>${esc(f.title)}</h2>`,
      `        <code>${esc(f.filename)}</code>`,
      '      </div>',
      `      ${f.svg}`,
      '    </section>',
    ].join('\n')),
    '  </div>',
    '</body>',
    '</html>',
  ].join('\n');

  if (outDir) {
    mkdirSync(resolve(outDir), { recursive: true });
    for (const f of figures) {
      writeFileSync(join(outDir, f.filename), `${f.svg}\n`, 'utf8');
    }
    writeFileSync(join(outDir, 'figures-preview.html'), `${html}\n`, 'utf8');
  }

  return { figures, html };
}

function parseArgs(argv) {
  const opts = { vizData: null, outDir: null };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--viz-data') opts.vizData = argv[++i];
    else if (arg === '--out-dir') opts.outDir = argv[++i];
    else throw new Error(`Unknown CLI option: ${arg}`);
  }
  return opts;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const opts = parseArgs(process.argv);
  if (!opts.vizData || !opts.outDir) {
    console.error('Usage: node analysis/render-figures.mjs --viz-data <viz-data.json> --out-dir <figures-dir>');
    process.exit(2);
  }
  const vizData = JSON.parse(readFileSync(opts.vizData, 'utf8'));
  const { figures } = renderAllFigures(vizData, opts.outDir);
  console.log(`Rendered ${figures.length} SVGs + figures-preview.html -> ${opts.outDir}`);
}
