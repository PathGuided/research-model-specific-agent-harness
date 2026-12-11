#!/usr/bin/env node
// Renders 7 standalone publication-grade SVGs + a self-contained HTML preview
// gallery (`figures-preview.html`) from `viz-data.json`.
// Zero third-party dependencies (Node.js >= 20 ESM).
//
// Usage:
//   node analysis/render-figures.mjs --viz-data <viz-data.json> --out-dir <figures-dir>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const PALETTE = Object.freeze({
  bg: '#ffffff',
  panelBg: '#f8fafc',
  grid: '#e2e8f0',
  axis: '#94a3b8',
  ink: '#0f172a',
  muted: '#475569',
  subtle: '#64748b',
  vanilla: '#64748b',     // Slate
  v7: '#d97706',          // Warm Amber
  v8: '#0284c7',          // Deep Sky/Teal-Blue
  mismatched: '#dc2626',  // Crimson
  pos: '#059669',         // Emerald
  neg: '#dc2626',         // Crimson
  purple: '#7c3aed',      // Violet
  teal: '#0d9488',        // Teal
});

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtPct(v, digits = 1) {
  return typeof v === 'number' && Number.isFinite(v) ? `${v.toFixed(digits)}%` : '—';
}

function fmtDelta(v, digits = 1, suffix = 'pp') {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toFixed(digits)}${suffix ? ` ${suffix}` : ''}`;
}

function fmtUsd(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  if (v < 0.01) return `$${v.toFixed(4)}`;
  if (v < 0.1) return `$${v.toFixed(3)}`;
  return `$${v.toFixed(2)}`;
}

function svgDoc(width, height, title, subtitle, body) {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(title)}">`,
    `<style>`,
    `  text { font-family: ${FONT}; fill: ${PALETTE.ink}; }`,
    `  .title { font-size: 18px; font-weight: 700; letter-spacing: -0.01em; }`,
    `  .subtitle { font-size: 12px; fill: ${PALETTE.muted}; }`,
    `  .panel-title { font-size: 13px; font-weight: 700; fill: ${PALETTE.ink}; }`,
    `  .axis-label { font-size: 11px; fill: ${PALETTE.muted}; }`,
    `  .tick { font-size: 10px; fill: ${PALETTE.subtle}; }`,
    `  .row-label { font-size: 11px; fill: ${PALETTE.ink}; font-weight: 500; }`,
    `  .row-label-bold { font-size: 11px; fill: ${PALETTE.ink}; font-weight: 700; }`,
    `  .val { font-size: 10px; font-weight: 600; }`,
    `  .legend { font-size: 11px; fill: ${PALETTE.muted}; }`,
    `</style>`,
    `<rect x="0" y="0" width="${width}" height="${height}" fill="${PALETTE.bg}" rx="8"/>`,
    `<text x="24" y="32" class="title">${esc(title)}</text>`,
    `<text x="24" y="50" class="subtitle">${esc(subtitle)}</text>`,
    body,
    `</svg>`,
  ].join('\n');
}

function legendItem(x, y, color, label, shape = 'circle') {
  const marker = shape === 'square'
    ? `<rect x="${x - 5}" y="${y - 5}" width="10" height="10" rx="2" fill="${color}"/>`
    : shape === 'open-circle'
      ? `<circle cx="${x}" cy="${y}" r="5" fill="#ffffff" stroke="${color}" stroke-width="2.2"/>`
      : shape === 'diamond'
        ? `<polygon points="${x},${y - 6} ${x + 6},${y} ${x},${y + 6} ${x - 6},${y}" fill="${color}"/>`
        : `<circle cx="${x}" cy="${y}" r="5" fill="${color}"/>`;
  return `${marker}<text x="${x + 10}" y="${y + 4}" class="legend">${esc(label)}</text>`;
}

/**
 * Fig 1: Three-Arm Harness Ladder (Vanilla Pi -> PathGuided v7 -> PathGuided v8)
 */
export function renderFig1ThreeArmLadder(viz) {
  const rows = [...(viz.fig1_three_arm_ladder?.models || []), viz.fig1_three_arm_ladder?.fleet].filter(Boolean);
  const rowH = 34;
  const topY = 104;
  const height = topY + rows.length * rowH + 46;
  const width = 1140;

  const labelW = 195;
  const panelGap = 24;
  const deltaW = 54;
  const panelW = Math.floor((width - labelW - 48 - panelGap * 2) / 3);
  const plotW = panelW - deltaW;

  const panels = [
    { key: 'build', title: 'Build Pass Rate (%)' },
    { key: 'review', title: 'LLM Review Accuracy (%)' },
    { key: 'workhorse', title: 'Composite Workhorse Score (%)' },
  ];

  const parts = [];
  // Legend
  parts.push(legendItem(24, 72, PALETTE.vanilla, 'Arm A: Vanilla Pi', 'open-circle'));
  parts.push(legendItem(175, 72, PALETTE.v7, 'Arm B: PathGuided v7 (Uniform)', 'square'));
  parts.push(legendItem(395, 72, PALETTE.v8, 'Arm C: PathGuided v8 (Model-Specific)', 'circle'));
  parts.push(`<text x="${width - 24}" y="76" text-anchor="end" class="tick">Right pill: Δ (v8 − Vanilla)</text>`);

  panels.forEach((panel, pi) => {
    const px = labelW + 24 + pi * (panelW + panelGap);
    parts.push(`<text x="${px}" y="${topY - 12}" class="panel-title">${esc(panel.title)}</text>`);
    parts.push(`<rect x="${px}" y="${topY}" width="${plotW}" height="${rows.length * rowH}" fill="${PALETTE.panelBg}" rx="4"/>`);

    // Vertical gridlines 0..100
    for (const tick of [0, 25, 50, 75, 100]) {
      const tx = px + (tick / 100) * plotW;
      parts.push(`<line x1="${tx}" y1="${topY}" x2="${tx}" y2="${topY + rows.length * rowH}" stroke="${PALETTE.grid}" stroke-width="1"/>`);
      parts.push(`<text x="${tx}" y="${topY + rows.length * rowH + 16}" text-anchor="middle" class="tick">${tick}%</text>`);
    }

    rows.forEach((row, ri) => {
      const cy = topY + ri * rowH + rowH / 2;
      const isFleet = row.model_key === 'FLEET_POOLED';
      if (isFleet) {
        parts.push(`<rect x="${px}" y="${topY + ri * rowH}" width="${plotW}" height="${rowH}" fill="#e0f2fe" opacity="0.55"/>`);
        parts.push(`<line x1="${px}" y1="${topY + ri * rowH}" x2="${px + plotW}" y2="${topY + ri * rowH}" stroke="${PALETTE.v8}" stroke-width="1.2" stroke-dasharray="3,2"/>`);
      } else if (ri % 2 === 1) {
        parts.push(`<rect x="${px}" y="${topY + ri * rowH}" width="${plotW}" height="${rowH}" fill="#ffffff" opacity="0.65"/>`);
      }

      if (pi === 0) {
        const cls = isFleet ? 'row-label-bold' : 'row-label';
        const suffix = row.is_build_near_control ? ' *' : '';
        parts.push(`<text x="${labelW + 14}" y="${cy + 4}" text-anchor="end" class="${cls}">${esc(row.label + suffix)}</text>`);
      }

      const d = row[panel.key] || {};
      const xVan = typeof d.vanilla === 'number' ? px + (d.vanilla / 100) * plotW : null;
      const xV7 = typeof d.v7 === 'number' ? px + (d.v7 / 100) * plotW : null;
      const xV8 = typeof d.v8 === 'number' ? px + (d.v8 / 100) * plotW : null;

      // Connecting track Vanilla -> v7
      if (xVan != null && xV7 != null) {
        parts.push(`<line x1="${xVan}" y1="${cy}" x2="${xV7}" y2="${cy}" stroke="${PALETTE.v7}" stroke-width="2.2" opacity="0.7"/>`);
      }
      // Connecting track v7 -> v8
      if (xV7 != null && xV8 != null) {
        parts.push(`<line x1="${xV7}" y1="${cy}" x2="${xV8}" y2="${cy}" stroke="${PALETTE.v8}" stroke-width="2.8" opacity="0.9"/>`);
      } else if (xVan != null && xV8 != null) {
        parts.push(`<line x1="${xVan}" y1="${cy}" x2="${xV8}" y2="${cy}" stroke="${PALETTE.v8}" stroke-width="2.2" stroke-dasharray="3,2"/>`);
      }

      // Dots
      if (xVan != null) {
        parts.push(`<circle cx="${xVan}" cy="${cy}" r="4.8" fill="#ffffff" stroke="${PALETTE.vanilla}" stroke-width="2.2"><title>${esc(row.label)} Vanilla: ${fmtPct(d.vanilla)}</title></circle>`);
      }
      if (xV7 != null) {
        parts.push(`<rect x="${xV7 - 4.5}" y="${cy - 4.5}" width="9" height="9" rx="1.8" fill="${PALETTE.v7}"><title>${esc(row.label)} v7: ${fmtPct(d.v7)}</title></rect>`);
      }
      if (xV8 != null) {
        parts.push(`<circle cx="${xV8}" cy="${cy}" r="5.5" fill="${PALETTE.v8}"><title>${esc(row.label)} v8: ${fmtPct(d.v8)}</title></circle>`);
      }

      // Delta pill (v8 - van)
      const delta = d.delta_v8_van ?? (d.v8 != null && d.vanilla != null ? d.v8 - d.vanilla : null);
      if (delta != null) {
        const pillColor = delta >= 0.5 ? '#dcfce7' : delta <= -0.5 ? '#fee2e2' : '#f1f5f9';
        const txtColor = delta >= 0.5 ? '#065f46' : delta <= -0.5 ? '#991b1b' : PALETTE.muted;
        const dx = px + plotW + 6;
        parts.push(`<rect x="${dx}" y="${cy - 10}" width="${deltaW - 8}" height="20" rx="10" fill="${pillColor}"/>`);
        parts.push(`<text x="${dx + (deltaW - 8) / 2}" y="${cy + 3.5}" text-anchor="middle" class="val" style="fill:${txtColor}">${esc(fmtDelta(delta, 1, ''))}</text>`);
      }
    });
  });

  parts.push(`<text x="24" y="${height - 10}" class="tick">* Qwen4 35B-A3B is the pre-registered Build near-control (0 v8 Build interventions; active v8 Review profile). Total scored cells: ${viz.totals?.scored_cells ?? 0}.</text>`);

  return svgDoc(
    width,
    height,
    'Figure 1. Three-Arm Harness Ladder: Vanilla Pi → PathGuided v7 → PathGuided v8',
    'Raw pass rates across Build, LLM Review (excluding deterministic Tier-0 qa-suites), and Composite Workhorse Score',
    parts.join('\n'),
  );
}

/**
 * Fig 2: Family F4 Causal Negative Control (v8-matched > v7 > v8-mismatched)
 */
export function renderFig2CausalMismatched(viz) {
  const f2 = viz.fig2_causal_mismatched;
  const width = 1130;
  const height = 470;
  if (!f2?.available) {
    return svgDoc(
      width,
      260,
      'Figure 2. Causal Model × Intervention Negative Control (Family F4)',
      'v8-mismatched arm not yet present in dataset',
      `<text x="${width / 2}" y="150" text-anchor="middle" class="axis-label">The negative-control comparison requires observations from the mismatched arm.</text>`,
    );
  }

  const parts = [];
  const arms = ['v8-mismatched', 'v7', 'v8'];
  const armLabels = { 'v8-mismatched': 'v8-mismatched\n(Inverted)', v7: 'PathGuided v7\n(Uniform)', v8: 'v8-matched\n(Targeted)' };
  const armColors = { 'v8-mismatched': PALETTE.mismatched, v7: PALETTE.v7, v8: PALETTE.v8 };

  // Left Panel: Matched-Subset Aggregate Interaction
  const lx = 70;
  const ly = 96;
  const lw = 360;
  const lh = 290;
  parts.push(`<text x="${lx}" y="${ly - 14}" class="panel-title">A. Matched-Subset Aggregate (Family F4)</text>`);
  parts.push(`<rect x="${lx}" y="${ly}" width="${lw}" height="${lh}" fill="${PALETTE.panelBg}" rx="4"/>`);

  for (const pct of [0, 25, 50, 75, 100]) {
    const gy = ly + lh - (pct / 100) * lh;
    parts.push(`<line x1="${lx}" y1="${gy}" x2="${lx + lw}" y2="${gy}" stroke="${PALETTE.grid}" stroke-width="1"/>`);
    parts.push(`<text x="${lx - 8}" y="${gy + 4}" text-anchor="end" class="tick">${pct}%</text>`);
  }

  const ms = f2.matched_subset || {};
  const seriesDefs = [
    { key: 'review_pct', label: 'LLM Review Accuracy', color: PALETTE.v8, dash: '' },
    { key: 'clean_spec_pct', label: 'Clean Specificity', color: PALETTE.pos, dash: '5,3' },
    { key: 'buggy_recall_pct', label: 'Buggy Recall', color: PALETTE.purple, dash: '2,2' },
    { key: 'build_pct', label: 'Build Pass Rate', color: PALETTE.v7, dash: '' },
  ];

  const xPos = arm => lx + (arms.indexOf(arm) + 0.5) * (lw / arms.length);
  arms.forEach(arm => {
    const x = xPos(arm);
    const lines = armLabels[arm].split('\n');
    parts.push(`<text x="${x}" y="${ly + lh + 18}" text-anchor="middle" class="row-label-bold" style="fill:${armColors[arm]}">${esc(lines[0])}</text>`);
    parts.push(`<text x="${x}" y="${ly + lh + 32}" text-anchor="middle" class="tick">${esc(lines[1])}</text>`);
  });

  let legX = lx;
  for (const s of seriesDefs) {
    const pts = arms
      .map(arm => ({ arm, x: xPos(arm), v: ms[arm]?.[s.key] }))
      .filter(p => typeof p.v === 'number');
    if (pts.length < 2) continue;
    const dAttr = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${ly + lh - (p.v / 100) * lh}`).join(' ');
    parts.push(`<path d="${dAttr}" fill="none" stroke="${s.color}" stroke-width="2.8" ${s.dash ? `stroke-dasharray="${s.dash}"` : ''}/>`);
    for (const p of pts) {
      const py = ly + lh - (p.v / 100) * lh;
      parts.push(`<circle cx="${p.x}" cy="${py}" r="5.5" fill="${s.color}" stroke="#ffffff" stroke-width="1.5"/>`);
      parts.push(`<text x="${p.x}" y="${py - 10}" text-anchor="middle" class="val" style="fill:${s.color}">${p.v.toFixed(1)}%</text>`);
    }
    parts.push(legendItem(legX + 6, ly + lh + 54, s.color, s.label));
    legX += 130;
  }

  // Right Panel: Per-Model Slope Interaction
  const rx = 500;
  const ry = 96;
  const rw = 445;
  const rh = 290;
  parts.push(`<text x="${rx}" y="${ry - 14}" class="panel-title">B. Per-Model Causal Slope (Review Accuracy)</text>`);
  parts.push(`<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" fill="${PALETTE.panelBg}" rx="4"/>`);

  for (const pct of [0, 25, 50, 75, 100]) {
    const gy = ry + rh - (pct / 100) * rh;
    parts.push(`<line x1="${rx}" y1="${gy}" x2="${rx + rw}" y2="${gy}" stroke="${PALETTE.grid}" stroke-width="1"/>`);
    parts.push(`<text x="${rx - 8}" y="${gy + 4}" text-anchor="end" class="tick">${pct}%</text>`);
  }

  const rxPos = arm => rx + 42 + arms.indexOf(arm) * ((rw - 175) / 2);
  arms.forEach(arm => {
    const x = rxPos(arm);
    parts.push(`<line x1="${x}" y1="${ry}" x2="${x}" y2="${ry + rh}" stroke="${PALETTE.grid}" stroke-dasharray="3,3"/>`);
    parts.push(`<text x="${x}" y="${ry + rh + 18}" text-anchor="middle" class="row-label-bold" style="fill:${armColors[arm]}">${esc(arm)}</text>`);
  });

  const modelColors = [PALETTE.v8, PALETTE.teal, PALETTE.purple, PALETTE.v7, PALETTE.pos, PALETTE.mismatched];
  const pmRows = f2.per_model || [];
  // Track label y positions to avoid collisions on the right side
  const endLabels = [];
  pmRows.forEach((pm, idx) => {
    const col = modelColors[idx % modelColors.length];
    const pts = arms
      .map(arm => ({ arm, x: rxPos(arm), v: pm.review?.[arm] }))
      .filter(p => typeof p.v === 'number');
    if (!pts.length) return;
    const dAttr = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${ry + rh - (p.v / 100) * rh}`).join(' ');
    parts.push(`<path d="${dAttr}" fill="none" stroke="${col}" stroke-width="2.5"/>`);
    for (const p of pts) {
      const py = ry + rh - (p.v / 100) * rh;
      parts.push(`<circle cx="${p.x}" cy="${py}" r="5" fill="${col}" stroke="#ffffff" stroke-width="1.5"/>`);
    }
    const last = pts[pts.length - 1];
    const delta = pm.review?.delta_v8_minus_mis;
    const text = delta == null ? pm.label : `${pm.label} (${fmtDelta(delta, 1, 'pp')})`;
    endLabels.push({ x: last.x + 10, y: ry + rh - last.v * rh / 100 + 4, text, col });
  });
  endLabels.sort((a, b) => a.y - b.y);
  let previousY = ry - 16;
  endLabels.forEach((label, i) => {
    const roomForRest = ry + rh - (endLabels.length - 1 - i) * 16;
    previousY = Math.min(roomForRest, Math.max(label.y, previousY + 16));
    parts.push(`<text x="${label.x}" y="${previousY}" class="val" style="fill:${label.col}">${esc(label.text)}</text>`);
  });

  const revDelta = f2.contrasts?.v8_vs_mismatched?.review_pp;
  const revCi = f2.contrasts?.v8_vs_mismatched?.review_ci;
  const summaryNote = revDelta != null
    ? `Paired v8-matched − v8-mismatched Review Δ = ${fmtDelta(revDelta, 1, 'pp')}${revCi ? ` (95% CI [${revCi[0]} , ${revCi[1]}])` : ''}.`
    : 'Paired causal comparison across tested negative-control models.';
  parts.push(`<text x="24" y="${height - 10}" class="tick">${esc(summaryNote)}</text>`);

  return svgDoc(
    width,
    height,
    'Figure 2. Accuracy by Profile Assignment',
    'Matched scenarios and repeats under the uniform, model-specific and permuted profiles',
    parts.join('\n'),
  );
}

/**
 * Fig 3: Pareto Frontier — Workhorse Score vs Cost/Accepted Build (log-$) & Median Wall Time
 */
export function renderFig3Pareto(viz) {
  const models = viz.fig3_cost_quality_pareto?.models || [];
  const width = 1080;
  const height = 500;
  const parts = [];

  parts.push(legendItem(24, 72, PALETTE.v7, 'PathGuided v7 (start)', 'open-circle'));
  parts.push(legendItem(190, 72, PALETTE.v8, 'PathGuided v8 (end)', 'circle'));
  parts.push(`<line x1="360" y1="72" x2="390" y2="72" stroke="${PALETTE.pos}" stroke-width="2" stroke-dasharray="5,3"/><text x="398" y="76" class="legend">v8 Pareto Frontier</text>`);

  // Compute shared Y domain (Workhorse %)
  const allWh = models.flatMap(m => [m.v7?.workhorse_pct, m.v8?.workhorse_pct]).filter(v => typeof v === 'number');
  const yMin = Math.max(0, Math.floor((Math.min(...allWh, 40) - 8) / 10) * 10);
  const yMax = Math.min(100, Math.ceil((Math.max(...allWh, 90) + 5) / 10) * 10);

  // Panel A: Cost per Accepted Build (log10 x-axis)
  const ax = 72;
  const ay = 100;
  const aw = 440;
  const ah = 330;
  parts.push(`<text x="${ax}" y="${ay - 12}" class="panel-title">A. Workhorse Score vs. Cost per Accepted Build (Log₁₀ USD)</text>`);
  parts.push(`<rect x="${ax}" y="${ay}" width="${aw}" height="${ah}" fill="${PALETTE.panelBg}" rx="4"/>`);

  const allCosts = models.flatMap(m => [m.v7?.cost_per_accepted_build_usd, m.v8?.cost_per_accepted_build_usd]).filter(v => typeof v === 'number' && v > 0);
  const logMin = Math.floor(Math.log10(Math.min(...allCosts, 0.01)) * 2) / 2;
  const logMax = Math.ceil(Math.log10(Math.max(...allCosts, 0.5)) * 2) / 2;
  const mapCostX = v => ax + ((Math.log10(v) - logMin) / Math.max(0.5, logMax - logMin)) * aw;
  const mapY = v => ay + ah - ((v - yMin) / Math.max(1, yMax - yMin)) * ah;

  // Gridlines Y
  for (let yv = yMin; yv <= yMax; yv += 10) {
    const gy = mapY(yv);
    parts.push(`<line x1="${ax}" y1="${gy}" x2="${ax + aw}" y2="${gy}" stroke="${PALETTE.grid}"/>`);
    parts.push(`<text x="${ax - 8}" y="${gy + 4}" text-anchor="end" class="tick">${yv}%</text>`);
  }
  // Gridlines X (log ticks)
  for (const tick of [0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1.0, 2.0]) {
    const lv = Math.log10(tick);
    if (lv < logMin - 0.01 || lv > logMax + 0.01) continue;
    const gx = mapCostX(tick);
    parts.push(`<line x1="${gx}" y1="${ay}" x2="${gx}" y2="${ay + ah}" stroke="${PALETTE.grid}"/>`);
    parts.push(`<text x="${gx}" y="${ay + ah + 16}" text-anchor="middle" class="tick">${fmtUsd(tick)}</text>`);
  }
  parts.push(`<text x="${ax + aw / 2}" y="${ay + ah + 36}" text-anchor="middle" class="axis-label">Cost per Accepted Build (USD, published list catalog, log scale)</text>`);
  parts.push(`<text x="18" y="${ay + ah / 2}" text-anchor="middle" transform="rotate(-90 18 ${ay + ah / 2})" class="axis-label">Composite Workhorse Score (%)</text>`);

  // Cost Pareto Frontier
  const cFront = viz.fig3_cost_quality_pareto?.cost_frontier_v8 || [];
  if (cFront.length >= 2) {
    const dAttr = cFront.map((p, i) => `${i === 0 ? 'M' : 'L'} ${mapCostX(p.x)} ${mapY(p.y)}`).join(' ');
    parts.push(`<path d="${dAttr}" fill="none" stroke="${PALETTE.pos}" stroke-width="2" stroke-dasharray="5,3"/>`);
  }

  // Cost trajectory arrows + dots + labels
  const placedA = [];
  for (const m of models) {
    const x7 = m.v7?.cost_per_accepted_build_usd > 0 ? mapCostX(m.v7.cost_per_accepted_build_usd) : null;
    const y7 = m.v7?.workhorse_pct != null ? mapY(m.v7.workhorse_pct) : null;
    const x8 = m.v8?.cost_per_accepted_build_usd > 0 ? mapCostX(m.v8.cost_per_accepted_build_usd) : null;
    const y8 = m.v8?.workhorse_pct != null ? mapY(m.v8.workhorse_pct) : null;
    if (x7 != null && y7 != null && x8 != null && y8 != null) {
      parts.push(`<line x1="${x7}" y1="${y7}" x2="${x8}" y2="${y8}" stroke="${PALETTE.v8}" stroke-width="1.6" opacity="0.55"/>`);
    }
    if (x7 != null && y7 != null) {
      parts.push(`<circle cx="${x7}" cy="${y7}" r="4" fill="#ffffff" stroke="${PALETTE.v7}" stroke-width="1.8"/>`);
    }
    if (x8 != null && y8 != null) {
      parts.push(`<circle cx="${x8}" cy="${y8}" r="5.5" fill="${PALETTE.v8}" stroke="#ffffff" stroke-width="1.2"/>`);
      let ly = y8 - 8;
      for (const prev of placedA) {
        if (Math.abs(x8 - prev.x) < 95 && Math.abs(ly - prev.y) < 13) ly = prev.y + 13;
      }
      placedA.push({ x: x8, y: ly });
      const anchor = x8 > ax + aw - 90 ? 'end' : 'start';
      const lx = anchor === 'end' ? x8 - 7 : x8 + 7;
      parts.push(`<text x="${lx}" y="${ly}" text-anchor="${anchor}" class="tick" style="fill:${PALETTE.ink};font-weight:600">${esc(m.label)}</text>`);
    }
  }

  // Panel B: Workhorse Score vs Median Wall Time (sec)
  const bx = 590;
  const by = 100;
  const bw = 450;
  const bh = 330;
  parts.push(`<text x="${bx}" y="${by - 12}" class="panel-title">B. Workhorse Score vs. Median Wall Time (seconds)</text>`);
  parts.push(`<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="${PALETTE.panelBg}" rx="4"/>`);

  const allWalls = models.flatMap(m => [m.v7?.median_wall_sec, m.v8?.median_wall_sec]).filter(v => typeof v === 'number' && v > 0);
  const wMax = Math.ceil((Math.max(...allWalls, 120) + 15) / 50) * 50;
  const mapWallX = v => bx + (v / Math.max(50, wMax)) * bw;

  for (let yv = yMin; yv <= yMax; yv += 10) {
    const gy = mapY(yv);
    parts.push(`<line x1="${bx}" y1="${gy}" x2="${bx + bw}" y2="${gy}" stroke="${PALETTE.grid}"/>`);
    parts.push(`<text x="${bx - 8}" y="${gy + 4}" text-anchor="end" class="tick">${yv}%</text>`);
  }
  const wStep = wMax <= 200 ? 50 : 100;
  for (let wv = 0; wv <= wMax; wv += wStep) {
    const gx = mapWallX(wv);
    parts.push(`<line x1="${gx}" y1="${by}" x2="${gx}" y2="${by + bh}" stroke="${PALETTE.grid}"/>`);
    parts.push(`<text x="${gx}" y="${by + bh + 16}" text-anchor="middle" class="tick">${wv}s</text>`);
  }
  parts.push(`<text x="${bx + bw / 2}" y="${by + bh + 36}" text-anchor="middle" class="axis-label">Median Wall-Clock Latency per Task (seconds; lower is faster)</text>`);

  const lFront = viz.fig3_cost_quality_pareto?.latency_frontier_v8 || [];
  if (lFront.length >= 2) {
    const dAttr = lFront.map((p, i) => `${i === 0 ? 'M' : 'L'} ${mapWallX(p.x)} ${mapY(p.y)}`).join(' ');
    parts.push(`<path d="${dAttr}" fill="none" stroke="${PALETTE.pos}" stroke-width="2" stroke-dasharray="5,3"/>`);
  }

  const placedB = [];
  for (const m of models) {
    const x7 = m.v7?.median_wall_sec > 0 ? mapWallX(m.v7.median_wall_sec) : null;
    const y7 = m.v7?.workhorse_pct != null ? mapY(m.v7.workhorse_pct) : null;
    const x8 = m.v8?.median_wall_sec > 0 ? mapWallX(m.v8.median_wall_sec) : null;
    const y8 = m.v8?.workhorse_pct != null ? mapY(m.v8.workhorse_pct) : null;
    if (x7 != null && y7 != null && x8 != null && y8 != null) {
      parts.push(`<line x1="${x7}" y1="${y7}" x2="${x8}" y2="${y8}" stroke="${PALETTE.v8}" stroke-width="1.6" opacity="0.55"/>`);
    }
    if (x7 != null && y7 != null) {
      parts.push(`<circle cx="${x7}" cy="${y7}" r="4" fill="#ffffff" stroke="${PALETTE.v7}" stroke-width="1.8"/>`);
    }
    if (x8 != null && y8 != null) {
      parts.push(`<circle cx="${x8}" cy="${y8}" r="5.5" fill="${PALETTE.v8}" stroke="#ffffff" stroke-width="1.2"/>`);
      let ly = y8 - 8;
      for (const prev of placedB) {
        if (Math.abs(x8 - prev.x) < 95 && Math.abs(ly - prev.y) < 13) ly = prev.y + 13;
      }
      placedB.push({ x: x8, y: ly });
      const anchor = x8 > bx + bw - 95 ? 'end' : 'start';
      const lx = anchor === 'end' ? x8 - 7 : x8 + 7;
      parts.push(`<text x="${lx}" y="${ly}" text-anchor="${anchor}" class="tick" style="fill:${PALETTE.ink};font-weight:600">${esc(m.label)}</text>`);
    }
  }

  parts.push(`<text x="24" y="${height - 10}" class="tick">All models priced via unified published list catalog (Muse Ember 1.1 at $0.07/$0.35/$0.002 per MTok; zero $0.00 claims).</text>`);

  return svgDoc(
    width,
    height,
    'Figure 3. Cost-Quality & Latency Pareto Frontier (PathGuided v7 → v8)',
    'Upper-left is dominant: higher Workhorse Score at lower Cost per Accepted Build and lower median wall time',
    parts.join('\n'),
  );
}

/**
 * Fig 4: Natural Experiments (Ember 1.0 vs 1.1 & DeepSeek Official vs Isoquant)
 */
export function renderFig4NaturalExperiments(viz) {
  const f4 = viz.fig4_natural_experiments || {};
  const width = 1040;
  const height = 470;
  const parts = [];

  function drawPairPanel({ x, y, w, h, title, modelA, modelB, colorA, colorB, metrics }) {
    parts.push(`<text x="${x}" y="${y - 44}" class="panel-title">${esc(title)}</text>`);
    parts.push(legendItem(x + 6, y - 24, colorA, modelA?.label || 'Model A', 'square'));
    parts.push(legendItem(x + 225, y - 24, colorB, modelB?.label || 'Model B', 'square'));
    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${PALETTE.panelBg}" rx="4"/>`);

    for (const pct of [0, 25, 50, 75, 100]) {
      const gy = y + h - (pct / 100) * h;
      parts.push(`<line x1="${x}" y1="${gy}" x2="${x + w}" y2="${gy}" stroke="${PALETTE.grid}"/>`);
      parts.push(`<text x="${x - 8}" y="${gy + 4}" text-anchor="end" class="tick">${pct}%</text>`);
    }

    const groupW = w / metrics.length;
    const barW = Math.min(28, (groupW - 24) / 2);

    metrics.forEach((met, mi) => {
      const gx = x + mi * groupW + groupW / 2;
      const vA = met.get(modelA);
      const vB = met.get(modelB);

      if (typeof vA === 'number') {
        const bh = (Math.min(100, Math.max(0, vA)) / 100) * h;
        const bx = gx - barW - 2;
        const by = y + h - bh;
        parts.push(`<rect x="${bx}" y="${by}" width="${barW}" height="${bh}" fill="${colorA}" rx="2.5"/>`);
        parts.push(`<text x="${bx + barW / 2}" y="${by - 5}" text-anchor="middle" class="val" style="fill:${colorA}">${vA.toFixed(1)}%</text>`);
      }
      if (typeof vB === 'number') {
        const bh = (Math.min(100, Math.max(0, vB)) / 100) * h;
        const bx = gx + 2;
        const by = y + h - bh;
        parts.push(`<rect x="${bx}" y="${by}" width="${barW}" height="${bh}" fill="${colorB}" rx="2.5"/>`);
        parts.push(`<text x="${bx + barW / 2}" y="${by - 5}" text-anchor="middle" class="val" style="fill:${colorB}">${vB.toFixed(1)}%</text>`);
      }

      const lines = met.label.split('\n');
      parts.push(`<text x="${gx}" y="${y + h + 16}" text-anchor="middle" class="tick" style="fill:${PALETTE.ink};font-weight:600">${esc(lines[0])}</text>`);
      if (lines[1]) parts.push(`<text x="${gx}" y="${y + h + 29}" text-anchor="middle" class="tick">${esc(lines[1])}</text>`);
    });
  }

  const emberMetrics = [
    { label: 'Build\n(v8)', get: m => m?.by_arm?.v8?.build_pct },
    { label: 'Review\n(v8)', get: m => m?.by_arm?.v8?.review_pct },
    { label: 'Clean Spec\n(v8)', get: m => m?.by_arm?.v8?.clean_spec_pct },
    { label: 'Buggy Rec\n(v8)', get: m => m?.by_arm?.v8?.buggy_recall_pct },
    { label: 'Workhorse\n(v8)', get: m => m?.by_arm?.v8?.workhorse_pct },
  ];

  drawPairPanel({
    x: 58,
    y: 130,
    w: 440,
    h: 262,
    title: 'A. Natural Exp. #1 — Single Minor Version Bump',
    modelA: f4.generational_ember?.baseline,
    modelB: f4.generational_ember?.successor,
    colorA: PALETTE.v7,
    colorB: PALETTE.v8,
    metrics: emberMetrics,
  });

  const dsMetrics = [
    { label: 'Build\n(Vanilla)', get: m => m?.by_arm?.vanilla?.build_pct },
    { label: 'Build\n(v8)', get: m => m?.by_arm?.v8?.build_pct },
    { label: 'Review\n(Vanilla)', get: m => m?.by_arm?.vanilla?.review_pct },
    { label: 'Review\n(v8)', get: m => m?.by_arm?.v8?.review_pct },
    { label: 'Workhorse\n(v8)', get: m => m?.by_arm?.v8?.workhorse_pct },
  ];

  drawPairPanel({
    x: 560,
    y: 130,
    w: 440,
    h: 262,
    title: 'B. DeepSeek by Provider',
    modelA: f4.provider_twins_deepseek?.official,
    modelB: f4.provider_twins_deepseek?.isoquant,
    colorA: PALETTE.purple,
    colorB: PALETTE.teal,
    metrics: dsMetrics,
  });

  const dsOffWall = f4.provider_twins_deepseek?.official?.by_arm?.v8?.median_wall_sec;
  const dsIsoWall = f4.provider_twins_deepseek?.isoquant?.by_arm?.v8?.median_wall_sec;
  const dsOffCpa = f4.provider_twins_deepseek?.official?.by_arm?.v8?.cost_per_accepted_build_usd;
  const dsIsoCpa = f4.provider_twins_deepseek?.isoquant?.by_arm?.v8?.cost_per_accepted_build_usd;
  const note = `DeepSeek v8 efficiency — Official: p50 ${dsOffWall ?? '—'}s, ${fmtUsd(dsOffCpa)}/acc build vs. Isoquant: p50 ${dsIsoWall ?? '—'}s, ${fmtUsd(dsIsoCpa)}/acc build.`;
  parts.push(`<text x="24" y="${height - 12}" class="tick">${esc(note)}</text>`);

  return svgDoc(
    width,
    height,
    'Figure 4. Accuracy by Model Version and Provider',
    'Build and Review measurements for the Ember versions and DeepSeek providers',
    parts.join('\n'),
  );
}

/**
 * Fig 5: Review Clean Specificity vs Buggy Recall Shift Arrows (vanilla -> v7 -> v8)
 */
export function renderFig5ReviewVectorField(viz) {
  const models = viz.fig5_review_specificity_recall?.models || [];
  const width = 900;
  const height = 580;
  const px = 84;
  const py = 104;
  const pw = 560;
  const ph = 410;
  const parts = [];

  parts.push(`<defs><marker id="arrow-v8" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${PALETTE.v8}"/></marker></defs>`);

  parts.push(legendItem(24, 72, PALETTE.vanilla, 'Vanilla Pi', 'open-circle'));
  parts.push(legendItem(130, 72, PALETTE.v7, 'PathGuided v7', 'square'));
  parts.push(legendItem(260, 72, PALETTE.v8, 'PathGuided v8', 'circle'));
  parts.push(`<rect x="395" y="66" width="14" height="12" fill="#dcfce7" stroke="#86efac"/><text x="415" y="76" class="legend">Balanced Reviewer Zone (≥75% × ≥75%)</text>`);

  parts.push(`<rect x="${px}" y="${py}" width="${pw}" height="${ph}" fill="${PALETTE.panelBg}" rx="4"/>`);

  const mapX = v => px + (Math.max(0, Math.min(100, v)) / 100) * pw;
  const mapY = v => py + ph - (Math.max(0, Math.min(100, v)) / 100) * ph;

  // Target balanced zone (>=75% x >=75%)
  parts.push(`<rect x="${mapX(75)}" y="${mapY(100)}" width="${mapX(100) - mapX(75)}" height="${mapY(75) - mapY(100)}" fill="#dcfce7" opacity="0.55"/>`);
  parts.push(`<text x="${mapX(87.5)}" y="${mapY(95)}" text-anchor="middle" class="tick" style="fill:#065f46;font-weight:700">Target Zone</text>`);

  for (const t of [0, 25, 50, 75, 100]) {
    const gx = mapX(t);
    const gy = mapY(t);
    parts.push(`<line x1="${gx}" y1="${py}" x2="${gx}" y2="${py + ph}" stroke="${PALETTE.grid}"/>`);
    parts.push(`<line x1="${px}" y1="${gy}" x2="${px + pw}" y2="${gy}" stroke="${PALETTE.grid}"/>`);
    parts.push(`<text x="${gx}" y="${py + ph + 16}" text-anchor="middle" class="tick">${t}%</text>`);
    parts.push(`<text x="${px - 8}" y="${gy + 4}" text-anchor="end" class="tick">${t}%</text>`);
  }

  // Diagonal reference line
  parts.push(`<line x1="${mapX(0)}" y1="${mapY(0)}" x2="${mapX(100)}" y2="${mapY(100)}" stroke="${PALETTE.axis}" stroke-dasharray="4,4" opacity="0.5"/>`);

  parts.push(`<text x="${px + pw / 2}" y="${py + ph + 38}" text-anchor="middle" class="axis-label">Clean Specificity (% clean PRs correctly passed)</text>`);
  parts.push(`<text x="24" y="${py + ph / 2}" text-anchor="middle" transform="rotate(-90 24 ${py + ph / 2})" class="axis-label">Buggy Recall (% defective PRs correctly caught)</text>`);

  // Side table of exact v8 values (prevents cluttered plot text!)
  const tx = px + pw + 24;
  parts.push(`<text x="${tx}" y="${py + 8}" class="panel-title">v8 Calibration Endpoints</text>`);
  parts.push(`<text x="${tx}" y="${py + 26}" class="tick">Model · Clean / Buggy (v7→v8)</text>`);

  const biasColors = { 'over-pass': PALETTE.v8, 'over-reject': PALETTE.purple, balanced: PALETTE.teal };
  models.forEach((m, idx) => {
    const pVan = m.points?.vanilla;
    const pV7 = m.points?.v7;
    const pV8 = m.points?.v8;
    const col = biasColors[m.bias_class] || PALETTE.v8;

    const okVan = pVan?.clean_spec_pct != null && pVan?.buggy_recall_pct != null;
    const okV7 = pV7?.clean_spec_pct != null && pV7?.buggy_recall_pct != null;
    const okV8 = pV8?.clean_spec_pct != null && pV8?.buggy_recall_pct != null;

    if (okVan && okV7) {
      parts.push(`<line x1="${mapX(pVan.clean_spec_pct)}" y1="${mapY(pVan.buggy_recall_pct)}" x2="${mapX(pV7.clean_spec_pct)}" y2="${mapY(pV7.buggy_recall_pct)}" stroke="${PALETTE.v7}" stroke-width="1.5" stroke-dasharray="3,2" opacity="0.65"/>`);
    }
    if (okV7 && okV8) {
      parts.push(`<line x1="${mapX(pV7.clean_spec_pct)}" y1="${mapY(pV7.buggy_recall_pct)}" x2="${mapX(pV8.clean_spec_pct)}" y2="${mapY(pV8.buggy_recall_pct)}" stroke="${col}" stroke-width="2.3" marker-end="url(#arrow-v8)" opacity="0.9"/>`);
    }
    if (okVan) {
      parts.push(`<circle cx="${mapX(pVan.clean_spec_pct)}" cy="${mapY(pVan.buggy_recall_pct)}" r="4" fill="#ffffff" stroke="${PALETTE.vanilla}" stroke-width="1.8"/>`);
    }
    if (okV7) {
      parts.push(`<rect x="${mapX(pV7.clean_spec_pct) - 3.5}" y="${mapY(pV7.buggy_recall_pct) - 3.5}" width="7" height="7" fill="${PALETTE.v7}" rx="1.5"/>`);
    }
    if (okV8) {
      const cx = mapX(pV8.clean_spec_pct);
      const cy = mapY(pV8.buggy_recall_pct);
      parts.push(`<circle cx="${cx}" cy="${cy}" r="6" fill="${col}" stroke="#ffffff" stroke-width="1.4"/>`);
      parts.push(`<text x="${cx}" y="${cy + 3.2}" text-anchor="middle" style="font-size:8.5px;font-weight:700;fill:#ffffff">${idx + 1}</text>`);
    }

    // Side index row
    const ry = py + 48 + idx * 32;
    parts.push(`<circle cx="${tx + 8}" cy="${ry - 3}" r="7.5" fill="${col}"/>`);
    parts.push(`<text x="${tx + 8}" y="${ry + 0.5}" text-anchor="middle" style="font-size:9px;font-weight:700;fill:#ffffff">${idx + 1}</text>`);
    parts.push(`<text x="${tx + 22}" y="${ry - 4}" class="row-label">${esc(m.label)}</text>`);
    const detail = `${fmtPct(pV8?.clean_spec_pct, 0)} / ${fmtPct(pV8?.buggy_recall_pct, 0)} (v7: ${fmtPct(pV7?.clean_spec_pct, 0)}/${fmtPct(pV7?.buggy_recall_pct, 0)})`;
    parts.push(`<text x="${tx + 22}" y="${ry + 9}" class="tick">${esc(detail)}</text>`);
  });

  parts.push(`<text x="24" y="${height - 10}" class="tick">Numbered v8 markers map to the calibration table at right. Over-pass models shift upward; over-reject models shift rightward.</text>`);

  return svgDoc(
    width,
    height,
    'Figure 5. Review Calibration Dynamics: Clean Specificity vs. Buggy Recall',
    'Directional trajectories from Vanilla Pi → PathGuided v7 → PathGuided v8 across all 11 models',
    parts.join('\n'),
  );
}

/**
 * Fig 6: Split x Domain x Difficulty Generalization Heatmap
 */
export function renderFig6GeneralizationHeatmap(viz) {
  const rows = viz.fig6_generalization_difficulty?.rows || [];
  const rowH = 30;
  const topY = 98;
  const width = 920;
  const height = topY + rows.length * rowH + 46;
  const parts = [];

  const labelW = 245;
  const cols = [
    { key: 'vanilla_pct', label: 'Vanilla', type: 'pct' },
    { key: 'v7_pct', label: 'v7', type: 'pct' },
    { key: 'v8_pct', label: 'v8', type: 'pct' },
    { key: 'delta_v7_van', label: 'Δ (v7−van)', type: 'delta' },
    { key: 'delta_v8_v7', label: 'Δ (v8−v7)', type: 'delta' },
    { key: 'delta_v8_van', label: 'Δ (v8−van)', type: 'delta' },
    { key: 'n_v8', label: 'v8 n', type: 'int' },
  ];
  const colW = Math.floor((width - labelW - 48) / cols.length);

  cols.forEach((col, ci) => {
    const cx = labelW + 24 + ci * colW + colW / 2;
    parts.push(`<text x="${cx}" y="${topY - 10}" text-anchor="middle" class="panel-title">${esc(col.label)}</text>`);
  });

  function pctFill(v) {
    if (typeof v !== 'number') return '#f1f5f9';
    // Light slate -> medium sky -> rich teal-blue
    if (v >= 85) return '#bae6fd';
    if (v >= 70) return '#e0f2fe';
    if (v >= 55) return '#f1f5f9';
    if (v >= 40) return '#fef3c7';
    return '#fee2e2';
  }

  function deltaFill(v) {
    if (typeof v !== 'number') return '#f8fafc';
    if (v >= 15) return '#86efac';
    if (v >= 5) return '#bbf7d0';
    if (v > 0.5) return '#dcfce7';
    if (v <= -15) return '#fca5a5';
    if (v <= -5) return '#fecaca';
    if (v < -0.5) return '#fee2e2';
    return '#f8fafc';
  }

  let prevGroup = null;
  rows.forEach((row, ri) => {
    const ry = topY + ri * rowH;
    if (prevGroup && row.group !== prevGroup) {
      parts.push(`<line x1="24" y1="${ry}" x2="${width - 24}" y2="${ry}" stroke="${PALETTE.axis}" stroke-width="1.2"/>`);
    }
    prevGroup = row.group;
    parts.push(`<text x="${labelW + 14}" y="${ry + 19}" text-anchor="end" class="row-label">${esc(row.label)}</text>`);

    cols.forEach((col, ci) => {
      const cx = labelW + 24 + ci * colW;
      const val = row[col.key];
      const bg = col.type === 'pct' ? pctFill(val) : col.type === 'delta' ? deltaFill(val) : '#f8fafc';
      parts.push(`<rect x="${cx + 2}" y="${ry + 2}" width="${colW - 4}" height="${rowH - 4}" rx="4" fill="${bg}"/>`);
      const text = col.type === 'pct'
        ? fmtPct(val, 1)
        : col.type === 'delta'
          ? fmtDelta(val, 1, '')
          : (val != null ? String(val) : '—');
      const txtColor = col.type === 'delta' && typeof val === 'number'
        ? (val >= 0.5 ? '#065f46' : val <= -0.5 ? '#991b1b' : PALETTE.muted)
        : PALETTE.ink;
      parts.push(`<text x="${cx + colW / 2}" y="${ry + 19}" text-anchor="middle" class="val" style="fill:${txtColor}">${esc(text)}</text>`);
    });
  });

  parts.push(`<text x="24" y="${height - 10}" class="tick">Exposure strata (top), non-JS cross-domain holdouts (middle), and target step difficulty tiers (bottom). Deltas in percentage points.</text>`);

  return svgDoc(
    width,
    height,
    'Figure 6. Generalization Across Exposure Splits, Cross-Domain Holdouts & Difficulty Tiers',
    'Dev vs. holdout JS (hist. v4.1 & strict zero-exposure), non-JS cross-domain stacks, and easy/medium/hard stratification',
    parts.join('\n'),
  );
}

/**
 * Fig 7: Efficiency & Serving-Layer Mechanics (2x2 grid: Wall Time, Model Calls, Cache Hit Rate, KV-Break Rate)
 */
export function renderFig7EfficiencyMechanics(viz) {
  const models = viz.fig7_efficiency_mechanics?.models || [];
  const width = 1120;
  const rowH = 24;
  const panelH = Math.max(220, models.length * rowH + 40);
  const height = 104 + panelH * 2 + 56;
  const parts = [];

  parts.push(legendItem(24, 72, PALETTE.vanilla, 'Vanilla Pi', 'square'));
  parts.push(legendItem(130, 72, PALETTE.v7, 'PathGuided v7', 'square'));
  parts.push(legendItem(260, 72, PALETTE.v8, 'PathGuided v8', 'square'));

  const panels = [
    {
      title: 'A. Median Wall Time (seconds; lower is faster)',
      field: 'median_wall_sec',
      unit: 's',
      fixedMax: null,
      col: 0,
      row: 0,
    },
    {
      title: 'B. Mean Model Calls per Task (lower is leaner)',
      field: 'mean_model_calls',
      unit: '',
      fixedMax: null,
      col: 1,
      row: 0,
    },
    {
      title: 'C. Prompt Cache Hit Rate (% of input served from cache)',
      field: 'cache_hit_pct',
      unit: '%',
      fixedMax: 100,
      col: 0,
      row: 1,
    },
    {
      title: 'D. KV-Cache Break Rate (% cells with ≥1 cache break)',
      field: 'kv_break_cell_rate_pct',
      unit: '%',
      fixedMax: 100,
      col: 1,
      row: 1,
    },
  ];

  const panelW = 524;
  const labelW = 162;
  const barAreaW = panelW - labelW - 56;

  for (const p of panels) {
    const px = 24 + p.col * (panelW + 24);
    const py = 104 + p.row * (panelH + 34);
    parts.push(`<text x="${px}" y="${py - 10}" class="panel-title">${esc(p.title)}</text>`);
    parts.push(`<rect x="${px + labelW}" y="${py}" width="${barAreaW}" height="${models.length * rowH}" fill="${PALETTE.panelBg}" rx="4"/>`);

    const vals = models.flatMap(m => ['vanilla', 'v7', 'v8'].map(a => m.by_arm?.[a]?.[p.field])).filter(v => typeof v === 'number');
    const maxV = p.fixedMax ?? Math.max(10, Math.ceil((Math.max(...vals, 10) * 1.12) / 10) * 10);

    for (let t = 0; t <= 4; t += 1) {
      const tv = (maxV * t) / 4;
      const tx = px + labelW + (t / 4) * barAreaW;
      parts.push(`<line x1="${tx}" y1="${py}" x2="${tx}" y2="${py + models.length * rowH}" stroke="${PALETTE.grid}"/>`);
      parts.push(`<text x="${tx}" y="${py + models.length * rowH + 14}" text-anchor="middle" class="tick">${Math.round(tv)}${p.unit}</text>`);
    }

    models.forEach((m, mi) => {
      const ry = py + mi * rowH;
      parts.push(`<text x="${px + labelW - 8}" y="${ry + 16}" text-anchor="end" class="tick" style="fill:${PALETTE.ink};font-weight:500">${esc(m.label)}</text>`);
      const armSpecs = [
        { arm: 'vanilla', color: PALETTE.vanilla, dy: 3 },
        { arm: 'v7', color: PALETTE.v7, dy: 9 },
        { arm: 'v8', color: PALETTE.v8, dy: 15 },
      ];
      for (const as of armSpecs) {
        const v = m.by_arm?.[as.arm]?.[p.field];
        if (typeof v !== 'number') continue;
        const bw = Math.max(1, (Math.min(maxV, Math.max(0, v)) / maxV) * barAreaW);
        parts.push(`<rect x="${px + labelW}" y="${ry + as.dy}" width="${bw}" height="5" rx="1.5" fill="${as.color}"/>`);
      }
      const v8Val = m.by_arm?.v8?.[p.field];
      if (typeof v8Val === 'number') {
        const lbl = p.unit === '%' ? `${v8Val.toFixed(0)}%` : p.unit === 's' ? `${v8Val.toFixed(0)}s` : v8Val.toFixed(1);
        parts.push(`<text x="${px + labelW + barAreaW + 6}" y="${ry + 16}" class="val" style="fill:${PALETTE.v8}">${esc(lbl)}</text>`);
      }
    });
  }

  parts.push(`<text x="24" y="${height - 10}" class="tick">Right-hand blue values show PathGuided v8 levels per model. Cache Hit Rate = cache_read / (input + cache_read).</text>`);

  return svgDoc(
    width,
    height,
    'Figure 7. Harness Efficiency & Serving-Layer Mechanics Across Arms',
    'Median wall time, model calls per task, prompt cache hit rate, and KV-cache break incidence across all 11 models',
    parts.join('\n'),
  );
}

export function renderAllFigures(vizData, outDir = null) {
  const figures = [
    { filename: 'fig1-three-arm-ladder.svg', title: 'Figure 1 — Three-Arm Harness Ladder', svg: renderFig1ThreeArmLadder(vizData) },
    { filename: 'fig2-causal-mismatched.svg', title: 'Figure 2 — Causal Negative Control (Family F4)', svg: renderFig2CausalMismatched(vizData) },
    { filename: 'fig3-cost-quality-pareto.svg', title: 'Figure 3 — Cost-Quality & Latency Pareto Frontier', svg: renderFig3Pareto(vizData) },
    { filename: 'fig4-natural-experiments.svg', title: 'Figure 4 — Generational & Cross-Provider Natural Experiments', svg: renderFig4NaturalExperiments(vizData) },
    { filename: 'fig5-review-specificity-recall.svg', title: 'Figure 5 — Review Calibration (Specificity vs. Recall)', svg: renderFig5ReviewVectorField(vizData) },
    { filename: 'fig6-generalization-difficulty.svg', title: 'Figure 6 — Split × Domain × Difficulty Heatmap', svg: renderFig6GeneralizationHeatmap(vizData) },
    { filename: 'fig7-efficiency-mechanics.svg', title: 'Figure 7 — Efficiency & Serving-Layer Mechanics', svg: renderFig7EfficiencyMechanics(vizData) },
  ];

  const html = [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    '  <title>PathGuided Workhorse Harness Study — Figures Preview</title>',
    '  <style>',
    `    body { margin: 0; padding: 32px 24px 64px; background: #f1f5f9; color: ${PALETTE.ink}; font-family: ${FONT}; }`,
    '    .wrap { max-width: 1200px; margin: 0 auto; }',
    '    header { margin-bottom: 28px; padding: 20px 24px; background: #ffffff; border-radius: 12px; box-shadow: 0 1px 3px rgba(15,23,42,0.08); }',
    '    header h1 { margin: 0 0 6px; font-size: 22px; }',
    '    header p { margin: 0; color: #475569; font-size: 13px; }',
    '    .card { background: #ffffff; border-radius: 12px; padding: 18px 20px; margin-bottom: 24px; box-shadow: 0 1px 3px rgba(15,23,42,0.08); overflow-x: auto; }',
    '    .card h2 { margin: 0 0 12px; font-size: 14px; color: #475569; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }',
    '    .card svg { display: block; max-width: 100%; height: auto; }',
    '  </style>',
    '</head>',
    '<body>',
    '  <div class="wrap">',
    '    <header>',
    '      <h1>Neither Cage Nor Bare Shell — Publication Figures Preview</h1>',
    `      <p>Protocol: ${esc(vizData.protocol)} · Models: ${vizData.totals?.models_count ?? 0} · Scored cells: ${vizData.totals?.scored_cells ?? 0} · Tier-0 cells: ${vizData.totals?.tier0_cells ?? 0} · Arms: ${esc((vizData.arms || []).join(', '))}</p>`,
    '    </header>',
    ...figures.map(f => `    <section class="card" id="${esc(f.filename.replace('.svg', ''))}">\n      <h2>${esc(f.title)} (${esc(f.filename)})</h2>\n      ${f.svg}\n    </section>`),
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
