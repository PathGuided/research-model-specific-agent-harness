#!/usr/bin/env node
// Renders the publication figures as standalone SVGs, plus `figures-preview.html`,
// from `viz-data.json` (see build-viz-data.mjs). Zero third-party dependencies.
//
// The SVGs carry no figure numbers or headline titles: the paper's captions number
// and describe them, so reordering the paper never requires re-rendering.
//
// Usage:
//   node analysis/render-figures.mjs --viz-data <viz-data.json> --out-dir <figures-dir>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Arm colors: one meaning in every figure. Validated as a set with the dataviz
// palette checker (all pairs, light surface). Vanilla is the gray baseline and is
// always drawn hollow, so shape separates it from the coloured arms.
export const ARM_STYLE = Object.freeze({
  vanilla: { color: '#64748b', label: 'Vanilla Pi', hollow: true },
  v7: { color: '#1f6fd1', label: 'PathGuided v7' },
  v8: { color: '#0f8a72', label: 'PathGuided v8' },
  'v8-mismatched': { color: '#d9480f', label: 'v8 mismatched' },
});

const C = Object.freeze({
  ink: '#0f172a',
  text2: '#334155',
  muted: '#475569',
  grid: '#e2e8f0',
  rule: '#cbd5e1',
  zero: '#475569',
  connector: '#94a3b8',
});

const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const W = 720;
const LABEL_X = 16;
const TWO_PANELS = [{ x: 220, w: 210 }, { x: 494, w: 210 }];
const ARMS = ['vanilla', 'v7', 'v8'];
const STEPS = [
  { key: 'v7_vs_vanilla', arm: 'v7', label: 'v7 − Vanilla' },
  { key: 'v8_vs_v7', arm: 'v8', label: 'v8 − v7' },
];

// ---------- formatting ----------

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

function fmtNum(v, digits = 1) {
  const c = cleanZero(v, digits);
  if (c == null) return '—';
  return c < 0 ? `−${Math.abs(c).toFixed(digits)}` : c.toFixed(digits);
}

function fmtSigned(v, digits = 1) {
  const c = cleanZero(v, digits);
  if (c == null) return '—';
  return c > 0 ? `+${c.toFixed(digits)}` : fmtNum(c, digits);
}

function fmtPct(v, digits = 1) {
  const c = cleanZero(v, digits);
  return c == null ? '—' : `${c.toFixed(digits)}%`;
}

function fmtEstimate(e) {
  if (!e || e.mean == null) return '—';
  return `${fmtSigned(e.mean)} pp [${fmtNum(e.lo)}, ${fmtNum(e.hi)}]`;
}

const DOMAIN_LABEL = { rust: 'Rust', elixir: 'Elixir', tailwind_v4: 'Tailwind v4' };

function fmtUsd(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return v < 1 ? `$${v.toFixed(3)}` : `$${v.toFixed(2)}`;
}

function fmtUsdTick(v) {
  return v >= 0.1 ? `$${v.toFixed(2)}` : `$${v.toFixed(v < 0.01 ? 3 : 2)}`;
}

const f1 = v => Number(Number(v).toFixed(1));

// ---------- scales ----------

function linScale([d0, d1], [r0, r1]) {
  return v => r0 + ((v - d0) / (d1 - d0)) * (r1 - r0);
}

function niceStep(span, target = 5) {
  const rough = span / target;
  const p = 10 ** Math.floor(Math.log10(rough));
  const m = rough / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

function linearTicks([lo, hi], target = 5) {
  const step = niceStep(hi - lo, target);
  const out = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9; v += step) out.push(cleanZero(v, 6));
  return out;
}

function paddedDomain(values, { step = 10, min = -Infinity, max = Infinity, includeZero = false } = {}) {
  const vs = values.filter(v => typeof v === 'number' && Number.isFinite(v));
  if (!vs.length) return [0, 100];
  let lo = Math.min(...vs);
  let hi = Math.max(...vs);
  if (includeZero) {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }
  lo = Math.max(min, Math.floor(lo / step) * step);
  hi = Math.min(max, Math.ceil(hi / step) * step);
  if (hi - lo < step) hi = lo + step;
  return [lo, hi];
}

// ---------- text measurement and scatter label placement ----------

export function estimateTextWidth(text, fontSize = 11, bold = false) {
  const s = String(text ?? '');
  let units = 0;
  for (const ch of s) {
    if ('il1I|!.,:;\'` '.includes(ch)) units += 0.34;
    else if ('MW@%#'.includes(ch)) units += 0.9;
    else if (/[A-Z]/.test(ch)) units += 0.68;
    else if (/[0-9+\-−$]/.test(ch)) units += 0.58;
    else units += 0.56;
  }
  return units * fontSize * (bold ? 1.07 : 1.0) + 4;
}

function boxesOverlap(a, b, pad = 4) {
  return !(a.x1 + pad <= b.x0 || b.x1 + pad <= a.x0 || a.y1 + pad <= b.y0 || b.y1 + pad <= a.y0);
}

function boxHitsCircle(box, c, pad = 4) {
  const nearestX = Math.max(box.x0, Math.min(c.x, box.x1));
  const nearestY = Math.max(box.y0, Math.min(c.y, box.y1));
  const r = (c.r || 5) + pad;
  return (c.x - nearestX) ** 2 + (c.y - nearestY) ** 2 < r * r;
}

function segIntersectsBox(seg, box, pad = 3) {
  for (let i = 1; i < 20; i += 1) {
    const t = i / 20;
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
  const r = (c.r || 5) + pad;
  return (c.x - (seg.x1 + t * dx)) ** 2 + (c.y - (seg.y1 + t * dy)) ** 2 < r * r;
}

// Greedy label placement: tries compass rings and a local grid around each anchor,
// rejects boxes that overlap placed labels or markers, and penalizes labels or
// leaders that cross data segments. Deterministic for a given input.
function solveScatterLabels(items, bounds, obstacles = [], segments = []) {
  const placed = [];
  const ordered = [...items].sort((a, b) => (b.priority || 0) - (a.priority || 0) || a.ay - b.ay || a.ax - b.ax);
  const dirs = [
    [1, -0.35], [1, 0.35], [0.7, -1], [-1, -0.35], [0.7, 1], [-1, 0.35], [0, -1], [0, 1],
    [-0.7, -1], [-0.7, 1], [1, -0.8], [1, 0.8], [-1, -0.8], [-1, 0.8], [0.35, -1], [0.35, 1],
  ];
  const radii = [12, 20, 30, 42, 56, 72, 90, 110];

  function evaluate(item, box) {
    const nearX = Math.max(box.x0, Math.min(item.ax, box.x1));
    const nearY = Math.max(box.y0, Math.min(item.ay, box.y1));
    const edgeDist = Math.hypot(nearX - item.ax, nearY - item.ay);
    const dotR = item.dotR || 6;
    let leaderSeg = null;
    if (edgeDist > dotR + 3) {
      const ux = (nearX - item.ax) / edgeDist;
      const uy = (nearY - item.ay) / edgeDist;
      leaderSeg = { x1: item.ax + ux * (dotR + 2), y1: item.ay + uy * (dotR + 2), x2: nearX, y2: nearY };
    }
    let penalty = 0;
    for (const seg of segments) if (segIntersectsBox(seg, box, 3)) penalty += seg.weight || 240;
    if (leaderSeg) {
      for (const p of placed) {
        if (segIntersectsBox(leaderSeg, p.box, 4)) penalty += 4000;
        if (p.leaderSeg && segmentsCross(leaderSeg, p.leaderSeg)) penalty += 1500;
      }
      for (const seg of segments) if (segmentsCross(leaderSeg, seg)) penalty += seg.weight || 400;
      for (const obs of obstacles) {
        if (Math.hypot(obs.x - item.ax, obs.y - item.ay) < 2) continue;
        if (segHitsCircle(leaderSeg, obs, 4)) penalty += 5000;
      }
    }
    for (const p of placed) if (p.leaderSeg && segIntersectsBox(p.leaderSeg, box, 4)) penalty += 4000;
    // A label nearer another marker than its own reads as that marker's label.
    for (const obs of obstacles) {
      if (Math.hypot(obs.x - item.ax, obs.y - item.ay) < 2) continue;
      const ox = Math.max(box.x0, Math.min(obs.x, box.x1));
      const oy = Math.max(box.y0, Math.min(obs.y, box.y1));
      if (Math.hypot(ox - obs.x, oy - obs.y) < edgeDist + 4) penalty += 900;
    }
    return { leaderSeg, score: edgeDist * 1.8 + penalty };
  }

  for (const item of ordered) {
    const fs = item.fontSize || 11.5;
    const w = estimateTextWidth(item.text, fs) + 4;
    const h = fs + 5;
    const candidates = [];
    const seen = new Set();
    const push = (x0Raw, y0Raw) => {
      const x0 = Math.max(bounds.x + 2, Math.min(bounds.x + bounds.w - w - 2, x0Raw));
      const y0 = Math.max(bounds.y + 2, Math.min(bounds.y + bounds.h - h - 2, y0Raw));
      const key = `${Math.round(x0 / 3)},${Math.round(y0 / 3)}`;
      if (!seen.has(key)) {
        seen.add(key);
        candidates.push({ x0, y0 });
      }
    };
    for (const r of radii) {
      for (const [ux, uy] of dirs) {
        const mag = Math.hypot(ux, uy) || 1;
        const dx = (ux / mag) * r;
        const dy = (uy / mag) * r;
        const x0 = ux > 0.2 ? item.ax + dx : ux < -0.2 ? item.ax + dx - w : item.ax + dx - w / 2;
        push(x0, item.ay + dy - h / 2);
      }
    }
    for (let dy = -100; dy <= 100; dy += 10) {
      for (let dx = -140; dx <= 140; dx += 14) push(item.ax + dx - (dx < 0 ? w : 0), item.ay + dy - h / 2);
    }
    let best = null;
    for (const c of candidates) {
      const box = { x0: c.x0, y0: c.y0, x1: c.x0 + w, y1: c.y0 + h };
      if (placed.some(p => boxesOverlap(box, p.box, 3))) continue;
      if (obstacles.some(obs => boxHitsCircle(box, obs, 3))) continue;
      const ev = evaluate(item, box);
      if (!best || ev.score < best.score) best = { item, box, ...ev };
    }
    if (best) placed.push(best);
  }
  return placed;
}

// Spreads end-of-line labels vertically so none closer than `gap`.
function spreadLabels(items, minY, maxY, gap = 15) {
  const sorted = [...items].sort((a, b) => a.y - b.y);
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].y - sorted[i - 1].y < gap) sorted[i].y = sorted[i - 1].y + gap;
  }
  const overflow = sorted.length ? sorted[sorted.length - 1].y - maxY : 0;
  if (overflow > 0) for (const it of sorted) it.y -= overflow;
  for (let i = sorted.length - 2; i >= 0; i -= 1) {
    if (sorted[i + 1].y - sorted[i].y < gap) sorted[i].y = sorted[i + 1].y - gap;
  }
  for (const it of sorted) it.y = Math.max(minY, it.y);
  return items;
}

// ---------- SVG building blocks ----------

function svgDoc(width, height, label, body) {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${f1(height)}" width="${width}" height="${f1(height)}" role="img" aria-label="${esc(label)}">`,
    `<title>${esc(label)}</title>`,
    '<style>',
    `  text { font-family: ${FONT}; fill: ${C.ink}; font-size: 12px; font-variant-numeric: tabular-nums; }`,
    '  .panel { font-size: 12.5px; font-weight: 700; }',
    `  .tick { font-size: 11px; fill: ${C.muted}; }`,
    `  .axis { font-size: 11.5px; fill: ${C.text2}; }`,
    '  .row-b { font-weight: 700; }',
    `  .legend { font-size: 11.5px; fill: ${C.text2}; }`,
    `  .note { font-size: 11px; fill: ${C.muted}; }`,
    `  .val { font-size: 11px; fill: ${C.text2}; }`,
    `  .head { font-size: 11px; font-weight: 700; fill: ${C.text2}; }`,
    `  .group { font-size: 11px; font-weight: 700; fill: ${C.muted}; }`,
    '</style>',
    `<rect width="${width}" height="${f1(height)}" fill="#ffffff"/>`,
    body,
    '</svg>',
  ].join('\n');
}

function mark(arm, x, y, { shape = 'circle', r = 4.2, tip = '' } = {}) {
  const st = ARM_STYLE[arm];
  const fill = st.hollow ? '#ffffff' : st.color;
  const stroke = st.hollow ? st.color : '#ffffff';
  const sw = st.hollow ? 1.8 : 1;
  const t = tip ? `<title>${esc(tip)}</title>` : '';
  const cx = f1(x);
  const cy = f1(y);
  if (shape === 'diamond') {
    const d = r * 1.3;
    return `<polygon points="${cx},${f1(cy - d)} ${f1(cx + d)},${cy} ${cx},${f1(cy + d)} ${f1(cx - d)},${cy}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}">${t}</polygon>`;
  }
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}">${t}</circle>`;
}

// items: { arm, shape } marker entries or { line: { color, dash } } line entries.
function legendRow(items, x, y) {
  let s = '';
  let cx = x;
  for (const it of items) {
    if (it.shape && !it.arm) {
      const d = 5.6;
      s += `<polygon points="${cx + 5},${y - 4 - d} ${cx + 5 + d},${y - 4} ${cx + 5},${y - 4 + d} ${cx + 5 - d},${y - 4}" fill="${C.muted}"/>`;
      cx += 14;
    } else if (it.arm) {
      s += mark(it.arm, cx + 5, y - 4, { shape: it.shape || 'circle' });
      cx += 14;
    } else if (it.line) {
      s += `<line x1="${cx}" y1="${y - 4}" x2="${cx + 18}" y2="${y - 4}" stroke="${it.line.color}" stroke-width="2"${it.line.dash ? ` stroke-dasharray="${it.line.dash}"` : ''}/>`;
      cx += 24;
    }
    s += `<text x="${f1(cx)}" y="${y}" class="legend">${esc(it.label)}</text>`;
    cx += estimateTextWidth(it.label, 11.5) + 14;
  }
  return s;
}

function notes(lines, x, y, maxWidth = W - 2 * LABEL_X) {
  const out = [];
  for (const line of lines) {
    const words = line.split(' ');
    let cur = '';
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (estimateTextWidth(next, 11) > maxWidth && cur) {
        out.push(cur);
        cur = w;
      } else cur = next;
    }
    if (cur) out.push(cur);
  }
  const svg = out.map((l, i) => `<text x="${x}" y="${f1(y + i * 15)}" class="note">${esc(l)}</text>`).join('');
  return { svg, height: out.length * 15 };
}

// Lays out labelled rows top-down; dividers and group headings take less height.
function layoutRows(entries, top, rowH) {
  let y = top;
  const rows = [];
  for (const e of entries) {
    if (e.kind === 'divider') {
      rows.push({ ...e, y: y + 5 });
      y += 10;
    } else if (e.kind === 'heading') {
      rows.push({ ...e, y: y + 15 });
      y += 22;
    } else {
      rows.push({ ...e, y: y + rowH / 2 });
      y += rowH;
    }
  }
  return { rows, bottom: y };
}

function rowLabels(rows, x1 = W - LABEL_X) {
  let s = '';
  for (const r of rows) {
    if (r.kind === 'divider') s += `<line x1="${LABEL_X}" y1="${f1(r.y)}" x2="${x1}" y2="${f1(r.y)}" stroke="${C.rule}" stroke-width="1"/>`;
    else if (r.kind === 'heading') s += `<text x="${LABEL_X}" y="${f1(r.y)}" class="group">${esc(r.label)}</text>`;
    else s += `<text x="${LABEL_X}" y="${f1(r.y + 4)}"${r.kind === 'pooled' ? ' class="row-b"' : ''}>${esc(r.label)}</text>`;
  }
  return s;
}

function xAxis({ x, w, top, bottom, domain, fmt, label, zero = false, target = 5 }) {
  const sx = linScale(domain, [x, x + w]);
  let s = '';
  for (const t of linearTicks(domain, target)) {
    const tx = f1(sx(t));
    const isZero = zero && t === 0;
    s += `<line x1="${tx}" y1="${f1(top)}" x2="${tx}" y2="${f1(bottom)}" stroke="${isZero ? C.zero : C.grid}" stroke-width="${isZero ? 1.2 : 1}"/>`;
    s += `<text x="${tx}" y="${f1(bottom + 15)}" text-anchor="middle" class="tick">${esc(fmt(t))}</text>`;
  }
  if (label) s += `<text x="${f1(x + w / 2)}" y="${f1(bottom + 32)}" text-anchor="middle" class="axis">${esc(label)}</text>`;
  return { svg: s, sx };
}

function emptyFigure(label, message) {
  return svgDoc(W, 60, label, `<text x="${LABEL_X}" y="34" class="note">${esc(message)}</text>`);
}

// Forest panel: two ladder steps per row, mean marker plus 95% interval.
function forestPanel({ x, w, rows, top, bottom, domain, title, axisLabel, metric }) {
  const ax = xAxis({ x, w, top, bottom, domain, fmt: v => fmtSigned(v, 0), label: axisLabel, zero: true });
  let s = `<text x="${x}" y="${f1(top - 10)}" class="panel">${esc(title)}</text>${ax.svg}`;
  for (const r of rows) {
    if (r.kind !== 'model' && r.kind !== 'pooled') continue;
    STEPS.forEach((step, i) => {
      const e = r.get(metric, step.key);
      if (!e || e.mean == null) return;
      const y = f1(r.y + (i === 0 ? -6 : 6));
      const color = ARM_STYLE[step.arm].color;
      const lo = Math.max(domain[0], e.lo);
      const hi = Math.min(domain[1], e.hi);
      s += `<line x1="${f1(ax.sx(lo))}" y1="${y}" x2="${f1(ax.sx(hi))}" y2="${y}" stroke="${color}" stroke-width="2" stroke-linecap="round"/>`;
      s += mark(step.arm, ax.sx(e.mean), y, {
        shape: r.kind === 'pooled' ? 'diamond' : 'circle',
        r: 4.6,
        tip: `${r.label} · ${title} · ${step.label}: ${fmtEstimate(e)}`,
      });
    });
  }
  return s;
}

// Dot panel: one marker per arm on a shared row, joined by a thin range line.
function dotPanel({ x, w, rows, top, bottom, domain, title, axisLabel, arms, value, fmt, tickFmt }) {
  const ax = xAxis({ x, w, top, bottom, domain, fmt: tickFmt || (v => String(v)), label: axisLabel });
  let s = `<text x="${x}" y="${f1(top - 10)}" class="panel">${esc(title)}</text>${ax.svg}`;
  for (const r of rows) {
    if (r.kind !== 'model' && r.kind !== 'pooled') continue;
    const vals = arms.map(a => [a, value(r, a)]).filter(([, v]) => typeof v === 'number' && Number.isFinite(v));
    if (!vals.length) continue;
    const xs = vals.map(([, v]) => ax.sx(Math.max(domain[0], Math.min(domain[1], v))));
    const ys = vals.map(([a]) => r.y + (arms.indexOf(a) - (arms.length - 1) / 2) * 8.5);
    vals.forEach(([a, v], i) => {
      s += mark(a, xs[i], ys[i], {
        shape: r.kind === 'pooled' ? 'diamond' : 'circle',
        r: 4.2,
        tip: `${r.label} · ${title} · ${ARM_STYLE[a].label}: ${fmt(v)}`,
      });
    });
  }
  return s;
}

// Fleet models, then reference models below a rule, then pooled rows below another.
function modelEntries(models, pooled, labelFor = m => m.label) {
  const fleet = models.filter(m => !m.reference);
  const refs = models.filter(m => m.reference);
  return [
    ...fleet.map(m => ({ kind: 'model', label: labelFor(m), data: m })),
    ...(refs.length ? [{ kind: 'divider' }, ...refs.map(m => ({ kind: 'model', label: `${labelFor(m)} (reference)`, data: m }))] : []),
    ...(pooled.length ? [{ kind: 'divider' }, ...pooled.map(p => ({ kind: 'pooled', label: p.label, data: p }))] : []),
  ];
}

// ---------- figures ----------

export function renderHarnessEffects(viz) {
  const label = 'Paired change in Build pass rate and Review accuracy for each harness step, by model';
  const d = viz.harness_effects;
  if (!d?.models?.length) return emptyFigure(label, 'No per-model contrasts in this dataset.');
  const nearControl = d.models.some(m => m.build_near_control);
  const entries = modelEntries(
    d.models,
    d.pooled || [],
    m => `${m.label}${m.build_near_control ? ' †' : ''}`,
  ).map(e => (e.data ? { ...e, get: (metric, step) => e.data[metric]?.[step] } : e));
  const top = 66;
  const { rows, bottom } = layoutRows(entries, top, 28);
  const bounds = [];
  for (const r of rows) {
    if (!r.get) continue;
    for (const metric of ['build', 'review']) {
      for (const step of STEPS) {
        const e = r.get(metric, step.key);
        if (e) bounds.push(e.lo, e.hi);
      }
    }
  }
  const domain = paddedDomain(bounds, { step: 10, includeZero: true });
  let body = legendRow(
    [
      { arm: 'v7', label: 'v7 − Vanilla' },
      { arm: 'v8', label: 'v8 − v7' },
    ],
    LABEL_X,
    22,
  );
  body += rowLabels(rows);
  const axisLabel = 'Change (percentage points)';
  body += forestPanel({ ...TWO_PANELS[0], rows, top, bottom, domain, title: 'Build pass rate', axisLabel, metric: 'build' });
  body += forestPanel({ ...TWO_PANELS[1], rows, top, bottom, domain, title: 'Review accuracy', axisLabel, metric: 'review' });
  const n = notes(
    [
      'Markers: mean paired-scenario change. Lines: 95% two-level cluster-bootstrap interval, not adjusted for multiple comparisons. A marker without a line has a zero-width interval. Diamonds: pooled rows.',
      ...(nearControl ? ['† Pre-registered Build near-control: its v8 profile changes nothing in Build.'] : []),
    ],
    LABEL_X,
    bottom + 56,
  );
  return svgDoc(W, bottom + 56 + n.height + 6, label, body + n.svg);
}

export function renderCostQuality(viz) {
  const label = 'Workhorse Score against cost per accepted build, Vanilla Pi to PathGuided v8, by model';
  const SHOWN = ['vanilla', 'v8'];
  const models = (viz.cost_quality?.models || []).filter(m =>
    SHOWN.every(a => m.by_arm?.[a]?.cost_per_accepted_build_usd > 0 && Number.isFinite(m.by_arm?.[a]?.workhorse_pct)),
  );
  if (!models.length) return emptyFigure(label, 'No cost data in this dataset.');
  const plot = { x: 78, y: 44, w: 616, h: 440 };
  const costs = models.flatMap(m => SHOWN.map(a => m.by_arm[a].cost_per_accepted_build_usd));
  const scores = models.flatMap(m => SHOWN.map(a => m.by_arm[a].workhorse_pct));
  const lx = [Math.log10(Math.min(...costs) * 0.85), Math.log10(Math.max(...costs) * 1.45)];
  const sx = v => plot.x + ((Math.log10(v) - lx[0]) / (lx[1] - lx[0])) * plot.w;
  const yd = paddedDomain(scores, { step: 10, max: 100 });
  const sy = linScale(yd, [plot.y + plot.h, plot.y]);

  let body = legendRow(
    [
      { arm: 'vanilla', label: 'Vanilla Pi' },
      { arm: 'v8', label: 'PathGuided v8' },
      { line: { color: C.connector }, label: 'change, Vanilla → v8' },
      { line: { color: ARM_STYLE.v8.color, dash: '5 3' }, label: 'v8 cost–quality frontier' },
    ],
    LABEL_X,
    22,
  );
  for (const t of linearTicks(yd, 5)) {
    const ty = f1(sy(t));
    body += `<line x1="${plot.x}" y1="${ty}" x2="${plot.x + plot.w}" y2="${ty}" stroke="${C.grid}"/>`;
    body += `<text x="${plot.x - 8}" y="${f1(ty + 4)}" text-anchor="end" class="tick">${t}%</text>`;
  }
  for (const t of [0.002, 0.003, 0.005, 0.01, 0.02, 0.03, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2, 3]) {
    if (Math.log10(t) < lx[0] || Math.log10(t) > lx[1]) continue;
    const tx = f1(sx(t));
    body += `<line x1="${tx}" y1="${plot.y}" x2="${tx}" y2="${plot.y + plot.h}" stroke="${C.grid}"/>`;
    body += `<text x="${tx}" y="${plot.y + plot.h + 16}" text-anchor="middle" class="tick">${fmtUsdTick(t)}</text>`;
  }
  body += `<text x="${f1(plot.x + plot.w / 2)}" y="${plot.y + plot.h + 34}" text-anchor="middle" class="axis">Cost per accepted build (USD, log scale) — lower is cheaper</text>`;
  body += `<text x="${LABEL_X + 4}" y="${f1(plot.y + plot.h / 2)}" text-anchor="middle" class="axis" transform="rotate(-90 ${LABEL_X + 4} ${f1(plot.y + plot.h / 2)})">Workhorse Score (%)</text>`;

  const segments = [];
  const obstacles = [];
  const frontier = (viz.cost_quality.frontier_v8 || []).filter(p => p.x > 0);
  if (frontier.length > 1) {
    const pts = frontier.map(p => `${f1(sx(p.x))},${f1(sy(p.y))}`).join(' ');
    body += `<polyline points="${pts}" fill="none" stroke="${ARM_STYLE.v8.color}" stroke-width="1.5" stroke-dasharray="5 3" opacity="0.8"/>`;
    for (let i = 1; i < frontier.length; i += 1) {
      segments.push({ x1: sx(frontier[i - 1].x), y1: sy(frontier[i - 1].y), x2: sx(frontier[i].x), y2: sy(frontier[i].y), weight: 600 });
    }
  }
  body += `<defs><marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="${C.connector}"/></marker></defs>`;
  for (const m of models) {
    const [p0, p1] = SHOWN.map(a => ({ x: sx(m.by_arm[a].cost_per_accepted_build_usd), y: sy(m.by_arm[a].workhorse_pct) }));
    const len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    segments.push({ x1: p0.x, y1: p0.y, x2: p1.x, y2: p1.y, weight: 4000 });
    if (len > 14) {
      const ux = (p1.x - p0.x) / len;
      const uy = (p1.y - p0.y) / len;
      body += `<line x1="${f1(p0.x + ux * 5)}" y1="${f1(p0.y + uy * 5)}" x2="${f1(p1.x - ux * 7)}" y2="${f1(p1.y - uy * 7)}" stroke="${C.connector}" stroke-width="1.3" marker-end="url(#arrow)"/>`;
    }
  }
  const items = [];
  for (const m of models) {
    SHOWN.forEach(a => {
      const v = m.by_arm[a];
      const x = sx(v.cost_per_accepted_build_usd);
      const y = sy(v.workhorse_pct);
      const r = a === 'v8' ? 5.2 : 4;
      body += mark(a, x, y, {
        r,
        tip: `${m.label} · ${ARM_STYLE[a].label}: ${fmtPct(v.workhorse_pct)} Workhorse Score, ${fmtUsd(v.cost_per_accepted_build_usd)} per accepted build`,
      });
      obstacles.push({ x, y, r: r + 1 });
    });
    const v8 = m.by_arm.v8;
    items.push({
      ax: sx(v8.cost_per_accepted_build_usd),
      ay: sy(v8.workhorse_pct),
      text: m.reference ? `${m.label} (reference)` : m.label,
      priority: v8.workhorse_pct,
      dotR: 5.2,
    });
  }
  // Labels may run into the right margin, where a label beside a right-hand point has room.
  const labelBounds = { ...plot, w: W - plot.x - 4 };
  for (const p of solveScatterLabels(items, labelBounds, obstacles, segments)) {
    if (p.leaderSeg) {
      const l = p.leaderSeg;
      body += `<line x1="${f1(l.x1)}" y1="${f1(l.y1)}" x2="${f1(l.x2)}" y2="${f1(l.y2)}" stroke="${C.muted}" stroke-width="1"/>`;
    }
    // Anchor the text on the side its point lies, so the leader meets the text even
    // where the width estimate differs from the rendered font.
    const { box, item } = p;
    const [x, anchor] =
      item.ax >= box.x1 ? [box.x1 - 2, 'end'] : item.ax <= box.x0 ? [box.x0 + 2, 'start'] : [(box.x0 + box.x1) / 2, 'middle'];
    body += `<text x="${f1(x)}" y="${f1(box.y0 + 12)}" text-anchor="${anchor}" class="val">${esc(item.text)}</text>`;
  }
  const n = notes(
    [
      'Labels sit on each model’s PathGuided v8 point; PathGuided v7 is omitted for legibility. Cost per accepted build: the list-price cost of all Build cells, failed ones included, divided by the number that passed.',
    ],
    LABEL_X,
    plot.y + plot.h + 56,
  );
  return svgDoc(W, plot.y + plot.h + 56 + n.height + 6, label, body + n.svg);
}

export function renderNegativeControl(viz) {
  const label = 'Negative control: Build and Review pass rates under v8 mismatched, PathGuided v7 and PathGuided v8';
  const d = viz.negative_control;
  if (!d?.available) return emptyFigure(label, 'The v8-mismatched arm is not present in this dataset.');
  const entries = modelEntries(d.models, d.pooled || []);
  const top = 66;
  const { rows, bottom } = layoutRows(entries, top, 34);
  const arms = ['v8-mismatched', 'v7', 'v8'];
  const value = (r, metric) => a => r.data?.[metric]?.rates?.[a];
  const all = rows.flatMap(r => (r.data ? ['build', 'review'].flatMap(m => arms.map(a => value(r, m)(a))) : []));
  const domain = paddedDomain(all, { step: 10, max: 100 });
  let body = legendRow(
    [
      { arm: 'v8-mismatched', label: 'v8 mismatched (profiles permuted)' },
      { arm: 'v7', label: 'PathGuided v7' },
      { arm: 'v8', label: 'PathGuided v8 (matched)' },
    ],
    LABEL_X,
    22,
  );
  body += rowLabels(rows);
  const common = { rows, top, bottom, domain, arms, fmt: v => fmtPct(v), tickFmt: v => `${v}%` };
  body += dotPanel({ ...TWO_PANELS[0], ...common, title: 'Build pass rate', axisLabel: 'Pass rate (%)', value: (r, a) => value(r, 'build')(a) });
  body += dotPanel({ ...TWO_PANELS[1], ...common, title: 'Review accuracy', axisLabel: 'Accuracy (%)', value: (r, a) => value(r, 'review')(a) });
  const lines = (d.pooled || []).map(
    p => `${p.label} pooled, v8 matched − v8 mismatched: Build ${fmtEstimate(p.build.v8_vs_mismatched)}; Review ${fmtEstimate(p.review.v8_vs_mismatched)} (95% cluster-bootstrap intervals).`,
  );
  lines.push('Rates use only the scenario repeats that all three arms completed. Diamonds: pooled rows.');
  const n = notes(lines, LABEL_X, bottom + 56);
  return svgDoc(W, bottom + 56 + n.height + 6, label, body + n.svg);
}

export function renderReviewCalibration(viz) {
  const label = 'Review calibration: clean-PR specificity against defective-PR recall per arm, small multiples by model';
  const d = viz.review_calibration;
  if (!d?.models?.length) return emptyFigure(label, 'No Review calibration data in this dataset.');
  const panels = [
    ...d.models.filter(m => !m.reference).map(m => ({ title: m.label, pts: m.by_arm })),
    ...d.models.filter(m => m.reference).map(m => ({ title: `${m.label} (reference)`, pts: m.by_arm })),
  ];
  const xs = panels.flatMap(p => ARMS.map(a => p.pts?.[a]?.clean_pct));
  const ys = panels.flatMap(p => ARMS.map(a => p.pts?.[a]?.buggy_pct));
  const xd = paddedDomain(xs, { step: 20, max: 100 });
  const yd = paddedDomain(ys, { step: 20, max: 100 });
  xd[1] = 100;
  yd[1] = 100;
  const cols = 4;
  const cellW = (W - 2 * LABEL_X - 34) / cols;
  const plotW = cellW - 30;
  const plotH = 108;
  const top = 58;
  const rowStep = plotH + 50;
  let body = legendRow(
    [
      { arm: 'vanilla', label: 'Vanilla Pi' },
      { arm: 'v7', label: 'PathGuided v7' },
      { arm: 'v8', label: 'PathGuided v8' },
    ],
    LABEL_X,
    22,
  );
  const nRows = Math.ceil(panels.length / cols);
  panels.forEach((p, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x0 = LABEL_X + 34 + col * cellW;
    const y0 = top + row * rowStep;
    const sx = linScale(xd, [x0, x0 + plotW]);
    const sy = linScale(yd, [y0 + plotH, y0]);
    body += `<text x="${f1(x0)}" y="${f1(y0 - 8)}" class="head">${esc(p.title)}</text>`;
    body += `<rect x="${f1(x0)}" y="${f1(y0)}" width="${f1(plotW)}" height="${plotH}" fill="none" stroke="${C.rule}"/>`;
    for (const t of linearTicks(xd, 4)) {
      const tx = f1(sx(t));
      body += `<line x1="${tx}" y1="${f1(y0)}" x2="${tx}" y2="${f1(y0 + plotH)}" stroke="${C.grid}"/>`;
      if (row === nRows - 1 || i + cols >= panels.length) body += `<text x="${tx}" y="${f1(y0 + plotH + 13)}" text-anchor="middle" class="tick">${t}</text>`;
    }
    for (const t of linearTicks(yd, 4)) {
      const ty = f1(sy(t));
      body += `<line x1="${f1(x0)}" y1="${ty}" x2="${f1(x0 + plotW)}" y2="${ty}" stroke="${C.grid}"/>`;
      if (col === 0) body += `<text x="${f1(x0 - 5)}" y="${f1(ty + 4)}" text-anchor="end" class="tick">${t}</text>`;
    }
    const pts = ARMS.map(a => ({ a, v: p.pts?.[a] })).filter(q => Number.isFinite(q.v?.clean_pct) && Number.isFinite(q.v?.buggy_pct));
    if (pts.length > 1) {
      body += `<polyline points="${pts.map(q => `${f1(sx(q.v.clean_pct))},${f1(sy(q.v.buggy_pct))}`).join(' ')}" fill="none" stroke="${C.rule}" stroke-width="1"/>`;
    }
    // Decreasing radii keep coincident points visible as rings.
    const radius = { vanilla: 7, v7: 5.2, v8: 3.6 };
    for (const q of pts) {
      body += mark(q.a, sx(q.v.clean_pct), sy(q.v.buggy_pct), {
        r: radius[q.a],
        tip: `${p.title} · ${ARM_STYLE[q.a].label}: specificity ${fmtPct(q.v.clean_pct)} (n=${q.v.clean_n}), recall ${fmtPct(q.v.buggy_pct)} (n=${q.v.buggy_n})`,
      });
    }
  });
  const gridBottom = top + (nRows - 1) * rowStep + plotH;
  const gridMidY = f1(top + (gridBottom - top) / 2);
  body += `<text x="${f1(LABEL_X + 34 + (cols * cellW - 30) / 2)}" y="${f1(gridBottom + 32)}" text-anchor="middle" class="axis">Clean-PR specificity (% of clean PRs approved)</text>`;
  body += `<text x="${LABEL_X + 4}" y="${gridMidY}" text-anchor="middle" class="axis" transform="rotate(-90 ${LABEL_X + 4} ${gridMidY})">Defective-PR recall (% caught and located)</text>`;
  const cleanNs = d.models.flatMap(m => ARMS.map(a => m.by_arm?.[a]?.clean_n)).filter(Boolean);
  const buggyNs = d.models.flatMap(m => ARMS.map(a => m.by_arm?.[a]?.buggy_n)).filter(Boolean);
  const range = ns => (Math.min(...ns) === Math.max(...ns) ? `${ns[0]}` : `${Math.min(...ns)}–${Math.max(...ns)}`);
  const n = notes(
    [
      `Per model and arm: ${cleanNs.length ? range(cleanNs) : '—'} clean-PR reviews and ${buggyNs.length ? range(buggyNs) : '—'} defective-PR reviews. Lines join each model’s arms in order; markers shrink from Vanilla to v8 so coincident points stay visible. Upper right is better on both axes.`,
    ],
    LABEL_X,
    gridBottom + 54,
  );
  return svgDoc(W, gridBottom + 54 + n.height + 6, label, body + n.svg);
}

export function renderGeneralization(viz) {
  const label = 'Paired change per harness step by exposure split and by step difficulty';
  const d = viz.generalization;
  if (!d?.rows?.length) return emptyFigure(label, 'No stratified results in this dataset.');
  const zeroDomains = (d.non_js_domains || []).filter(x => ARMS.every(a => x.by_arm[a].passed === 0) && ARMS.some(a => x.by_arm[a].n > 0));
  const entries = [];
  const pop = d.populations || {};
  for (const [group, heading] of [
    ['exposure', `Exposure split · ${pop.exposure || 'all models'}`],
    ['difficulty', `Step difficulty · ${pop.difficulty || 'all models'}`],
  ]) {
    const rows = d.rows.filter(r => r.group === group);
    if (!rows.length) continue;
    entries.push({ kind: 'heading', label: heading });
    for (const r of rows) {
      entries.push({
        kind: 'model',
        label: `${r.label}${r.id === 'build_holdout_non_js' && zeroDomains.length ? ' ‡' : ''}`,
        data: r,
        get: (_metric, step) => r[step],
      });
    }
  }
  const top = 74;
  const { rows, bottom } = layoutRows(entries, top, 28);
  const bounds = rows.flatMap(r => (r.data ? STEPS.flatMap(s => [r.data[s.key]?.lo, r.data[s.key]?.hi]) : []));
  const domain = paddedDomain(bounds, { step: 10, includeZero: true });
  const forest = { x: 252, w: 250 };
  const rateX = [568, 616, 664];
  const nX = 706;
  let body = legendRow(
    [
      { arm: 'v7', label: 'v7 − Vanilla' },
      { arm: 'v8', label: 'v8 − v7' },
    ],
    LABEL_X,
    22,
  );
  body += `<text x="${f1(rateX[1])}" y="${top - 26}" text-anchor="middle" class="head">Pass rate (%)</text>`;
  ['Vanilla', 'v7', 'v8'].forEach((h, i) => {
    body += `<text x="${rateX[i]}" y="${top - 10}" text-anchor="end" class="head">${h}</text>`;
  });
  body += `<text x="${nX}" y="${top - 10}" text-anchor="end" class="head">n</text>`;
  body += rowLabels(rows);
  body += forestPanel({
    ...forest,
    rows,
    top,
    bottom,
    domain,
    title: 'Paired change',
    axisLabel: 'Change (percentage points)',
    metric: 'step',
  });
  for (const r of rows) {
    if (!r.data) continue;
    ARMS.forEach((a, i) => {
      body += `<text x="${rateX[i]}" y="${f1(r.y + 4)}" text-anchor="end" class="val">${fmtNum(r.data.rates[a])}</text>`;
    });
    body += `<text x="${nX}" y="${f1(r.y + 4)}" text-anchor="end" class="val">${r.data.n.v8}</text>`;
  }
  const lines = ['Lines: 95% two-level cluster-bootstrap interval, not adjusted for multiple comparisons; a marker without a line has a zero-width interval. n: PathGuided v8 cells per row.'];
  for (const [role, missing] of Object.entries(d.difficulty_unassigned_v8 || {})) {
    if (missing > 0) {
      lines.push(`${role === 'build' ? 'Build' : 'Review'} difficulty rows omit ${missing} PathGuided v8 cells from scenarios without a difficulty tier.`);
    }
  }
  if (zeroDomains.length) {
    const name = x => DOMAIN_LABEL[x.domain] || x.domain;
    const rest = d.non_js_domains.filter(x => !zeroDomains.includes(x)).map(name);
    const all = d.non_js_domains.map(x => `${name(x)} ${x.by_arm.v8.passed}/${x.by_arm.v8.n}`).join(', ');
    const source = rest.length === 1 ? `${rest[0]} alone` : rest.join(' and ');
    lines.push(
      `‡ ${zeroDomains.map(name).join(' and ')} holdout steps passed in no arm, so the arm differences in this row come from ${source}. PathGuided v8 passes: ${all}.`,
    );
  }
  const n = notes(lines, LABEL_X, bottom + 56);
  return svgDoc(W, bottom + 56 + n.height + 6, label, body + n.svg);
}

export function renderNaturalExperiment(viz, id) {
  const d = viz.natural_experiments?.[id];
  const label = d?.a && d?.b
    ? `Build pass rate and Review accuracy across arms: ${d.a.short} against ${d.b.short}`
    : 'Natural experiment';
  if (!d?.a || !d?.b) return emptyFigure(label, 'One of the two models is not present in this dataset.');
  const lines = [
    { card: d.a, color: C.muted, dash: '5 3', shape: 'open' },
    { card: d.b, color: C.ink, dash: null, shape: 'filled' },
  ];
  const metrics = [
    { key: 'build_pct', title: 'Build pass rate (%)' },
    { key: 'review_pct', title: 'Review accuracy (%)' },
  ];
  // One y-scale across every natural-experiment figure so they compare directly.
  const vals = Object.values(viz.natural_experiments || {})
    .flatMap(x => [x?.a, x?.b])
    .filter(Boolean)
    .flatMap(c => metrics.flatMap(m => ARMS.map(a => c.by_arm[a][m.key])));
  const yd = paddedDomain(vals, { step: 10, max: 100 });
  yd[1] = 100;
  const top = 62;
  const bottom = 262;
  const sy = linScale(yd, [bottom, top]);
  let body = '';
  let lx = LABEL_X;
  for (const l of lines) {
    body += `<line x1="${lx}" y1="18" x2="${lx + 22}" y2="18" stroke="${l.color}" stroke-width="2"${l.dash ? ` stroke-dasharray="${l.dash}"` : ''}/>`;
    body += l.shape === 'open'
      ? `<rect x="${lx + 7}" y="14" width="8" height="8" fill="#ffffff" stroke="${l.color}" stroke-width="1.6"/>`
      : `<circle cx="${lx + 11}" cy="18" r="4.2" fill="${l.color}"/>`;
    const text = `${l.card.short} — ${l.card.label}`;
    body += `<text x="${lx + 30}" y="22" class="legend">${esc(text)}</text>`;
    lx += 30 + estimateTextWidth(text, 11.5) + 22;
  }
  metrics.forEach((m, i) => {
    const px = 60 + i * 330;
    const armX = [px + 16, px + 86, px + 156];
    body += `<text x="${px - 46}" y="${top - 14}" class="panel">${esc(m.title)}</text>`;
    for (const t of linearTicks(yd, 5)) {
      const ty = f1(sy(t));
      body += `<line x1="${px}" y1="${ty}" x2="${px + 172}" y2="${ty}" stroke="${C.grid}"/>`;
      body += `<text x="${px - 8}" y="${f1(ty + 4)}" text-anchor="end" class="tick">${t}</text>`;
    }
    ARMS.forEach((a, j) => {
      body += `<text x="${armX[j]}" y="${bottom + 18}" text-anchor="middle" class="tick">${esc(ARM_STYLE[a].label.replace('PathGuided ', ''))}</text>`;
    });
    const endLabels = [];
    for (const l of lines) {
      const pts = ARMS.map((a, j) => ({ x: armX[j], v: l.card.by_arm[a][m.key], a })).filter(q => Number.isFinite(q.v));
      body += `<polyline points="${pts.map(q => `${q.x},${f1(sy(q.v))}`).join(' ')}" fill="none" stroke="${l.color}" stroke-width="2"${l.dash ? ` stroke-dasharray="${l.dash}"` : ''}/>`;
      for (const q of pts) {
        const tip = `<title>${esc(`${l.card.short} · ${ARM_STYLE[q.a].label}: ${fmtPct(q.v)}`)}</title>`;
        body += l.shape === 'open'
          ? `<rect x="${q.x - 4.5}" y="${f1(sy(q.v) - 4.5)}" width="9" height="9" fill="#ffffff" stroke="${l.color}" stroke-width="1.6">${tip}</rect>`
          : `<circle cx="${q.x}" cy="${f1(sy(q.v))}" r="4.6" fill="${l.color}" stroke="#ffffff" stroke-width="1">${tip}</circle>`;
      }
      const last = pts[pts.length - 1];
      if (last) endLabels.push({ y: sy(last.v) + 4, text: `${l.card.short} ${fmtPct(last.v)}` });
    }
    spreadLabels(endLabels, top, bottom, 15);
    for (const e of endLabels) body += `<text x="${armX[2] + 12}" y="${f1(e.y)}" class="val">${esc(e.text)}</text>`;
  });
  body += `<text x="${f1(W / 2)}" y="${bottom + 38}" text-anchor="middle" class="axis">Harness arm</text>`;
  const effLine = lines
    .map(l => `${l.card.short} ${fmtNum(l.card.by_arm.v8.median_wall_sec, 0)} s median wall time, ${fmtUsd(l.card.by_arm.v8.cost_per_accepted_build_usd)} per accepted build`)
    .join('; ');
  const nLine = lines
    .map(l => `${l.card.short}: Build n=${ARMS.map(a => l.card.by_arm[a].build_n).join('/')}, Review n=${ARMS.map(a => l.card.by_arm[a].review_n).join('/')}`)
    .join('; ');
  const n = notes([`Under PathGuided v8: ${effLine}.`, `Cells per arm (Vanilla/v7/v8) — ${nLine}.`], LABEL_X, bottom + 62);
  return svgDoc(W, bottom + 62 + n.height + 6, label, body + n.svg);
}

function renderEfficiencyPair(viz, panels, label, extraNotes = []) {
  const d = viz.efficiency;
  if (!d?.models?.length) return emptyFigure(label, 'No efficiency data in this dataset.');
  const entries = modelEntries(d.models, d.pooled || []);
  const top = 66;
  const { rows, bottom } = layoutRows(entries, top, 34);
  let body = legendRow(
    [
      { arm: 'vanilla', label: 'Vanilla Pi' },
      { arm: 'v7', label: 'PathGuided v7' },
      { arm: 'v8', label: 'PathGuided v8' },
    ],
    LABEL_X,
    22,
  );
  body += rowLabels(rows);
  panels.forEach((p, i) => {
    const value = (r, a) => r.data?.by_arm?.[a]?.[p.key];
    const vals = rows.flatMap(r => ARMS.map(a => value(r, a)));
    const domain = p.domain(vals);
    body += dotPanel({ ...TWO_PANELS[i], rows, top, bottom, domain, arms: ARMS, value, title: p.title, axisLabel: p.axisLabel, fmt: p.fmt, tickFmt: p.tickFmt });
  });
  const n = notes(['All scored Build and Review cells. Diamonds: pooled rows.', ...extraNotes], LABEL_X, bottom + 56);
  return svgDoc(W, bottom + 56 + n.height + 6, label, body + n.svg);
}

export function renderTurnsAndWallTime(viz) {
  return renderEfficiencyPair(
    viz,
    [
      {
        key: 'median_wall_sec',
        title: 'Median wall time per task',
        axisLabel: 'Seconds (lower is faster)',
        fmt: v => `${fmtNum(v, 0)} s`,
        domain: vals => paddedDomain([0, ...vals], { step: 200 }),
      },
      {
        key: 'mean_model_calls',
        title: 'Mean model calls per task',
        axisLabel: 'Calls',
        fmt: v => fmtNum(v, 1),
        domain: vals => paddedDomain([0, ...vals], { step: 10 }),
      },
    ],
    'Median wall time and mean model calls per task, by model and arm',
    ['Wall time: median over tasks (pooled rows: median over all of their tasks). Calls: mean over tasks.'],
  );
}

export function renderCacheBehavior(viz) {
  return renderEfficiencyPair(
    viz,
    [
      {
        key: 'cache_hit_pct',
        title: 'Prompt-cache hit rate',
        axisLabel: 'Cached share of input tokens (higher is better)',
        fmt: v => fmtPct(v),
        tickFmt: v => `${v}%`,
        domain: vals => [paddedDomain(vals.map(v => v - 3), { step: 10 })[0], 100],
      },
      {
        key: 'kv_break_cell_rate_pct',
        title: 'Tasks with a KV-cache break',
        axisLabel: 'Share of tasks (lower is better)',
        fmt: v => fmtPct(v),
        tickFmt: v => `${v}%`,
        domain: () => [0, 100],
      },
    ],
    'Prompt-cache hit rate and share of tasks with at least one KV-cache break, by model and arm',
    ['Hit rate: cache-read tokens / (input + cache-read tokens), averaged over tasks. Break share: tasks whose run recorded one or more KV-cache reuse breaks, among tasks where breaks were measured.'],
  );
}

// Paper order. File names describe the figure, not its number.
export const FIGURES = Object.freeze([
  { file: 'harness-effects.svg', title: 'Paired change per harness step, by model', render: renderHarnessEffects },
  { file: 'cost-quality.svg', title: 'Workhorse Score against cost per accepted build', render: renderCostQuality },
  { file: 'negative-control.svg', title: 'Negative control: matched against permuted v8 profiles', render: renderNegativeControl },
  { file: 'review-calibration.svg', title: 'Review calibration by model', render: renderReviewCalibration },
  { file: 'generalization-difficulty.svg', title: 'Change by exposure split and step difficulty', render: renderGeneralization },
  { file: 'ember-versions.svg', title: 'Natural experiment: Muse Ember 1.0 and 1.1', render: v => renderNaturalExperiment(v, 'ember_versions') },
  { file: 'deepseek-providers.svg', title: 'Natural experiment: one DeepSeek model, two providers', render: v => renderNaturalExperiment(v, 'deepseek_providers') },
  { file: 'turns-wall-time.svg', title: 'Wall time and model calls per task', render: renderTurnsAndWallTime },
  { file: 'cache-behavior.svg', title: 'Prompt-cache hits and KV-cache breaks', render: renderCacheBehavior },
]);

export function renderAllFigures(vizData, outDir = null) {
  const figures = FIGURES.map(f => ({ filename: f.file, title: f.title, svg: f.render(vizData) }));
  const t = vizData.totals || {};
  const html = [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    '  <title>Model-specific agent harness study — figures</title>',
    '  <style>',
    `    body { margin: 0; padding: 24px; background: #ffffff; color: ${C.ink}; font-family: ${FONT}; }`,
    '    main { max-width: 760px; margin: 0 auto; }',
    '    h1 { font-size: 20px; margin: 0 0 4px; }',
    `    p { margin: 0 0 24px; color: ${C.muted}; font-size: 13px; }`,
    `    section { padding: 16px 0 24px; border-top: 1px solid ${C.rule}; }`,
    '    h2 { font-size: 14px; margin: 0 0 12px; }',
    `    h2 code { font-weight: 400; color: ${C.muted}; font-size: 12px; margin-left: 8px; }`,
    '    svg { display: block; max-width: 100%; height: auto; }',
    '  </style>',
    '</head>',
    '<body>',
    '<main>',
    '  <h1>Model-specific agent harness study — figures</h1>',
    `  <p>${esc(vizData.protocol)} · ${t.models_count ?? 0} models (${t.fleet_models_count ?? t.models_count ?? 0} in the fleet) · ${t.scored_cells ?? 0} scored cells · ${t.tier0_cells ?? 0} Tier-0 cells excluded</p>`,
    ...figures.map((f, i) =>
      [
        `  <section id="${esc(f.filename.replace('.svg', ''))}">`,
        `    <h2>Figure ${i + 1}. ${esc(f.title)}<code>${esc(f.filename)}</code></h2>`,
        `    ${f.svg}`,
        '  </section>',
      ].join('\n'),
    ),
    '</main>',
    '</body>',
    '</html>',
  ].join('\n');

  if (outDir) {
    mkdirSync(resolve(outDir), { recursive: true });
    for (const f of figures) writeFileSync(join(outDir, f.filename), `${f.svg}\n`, 'utf8');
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
