#!/usr/bin/env node
// Regenerates profiles/study-profiles.json from the study's frozen registry
// (../harness/model-profiles.mjs, the `v8` arm). Run with --check to fail when the
// committed file differs from what the registry produces.
//
//   node scripts/build-profiles.mjs          # write profiles/study-profiles.json
//   node scripts/build-profiles.mjs --check  # exit 1 if it is out of date

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as registry from '../../harness/model-profiles.mjs';

const OUT = fileURLToPath(new URL('../profiles/study-profiles.json', import.meta.url));
const env = { SPEC_RUNTIME_MODEL_PROFILES: '1' }; // the study's v8 arm

const LABELS = {
  'openai-codex/gpt-6.1-terra': 'GPT-6.1 Terra (OpenAI Codex)',
  'isoquant/deepseek-v4.1-flash-1017-fast': 'DeepSeek V4.1 Flash (Isoquant)',
  'deepseek/deepseek-flash': 'DeepSeek V4.1 Flash (DeepSeek official API)',
  'openrouter-muse-google-vertex/meta/muse-ember': 'Muse Ember 1.0 (OpenRouter → Google Vertex)',
  'openrouter-meta/meta/muse-ember-1.1:free': 'Muse Ember 1.1 (OpenRouter → Meta)',
  'openrouter-fireworks/tencent/hy4-flash': 'HY4 Flash (OpenRouter → Fireworks)',
  'openrouter-alibaba/qwen/qwen4-35b-a3b': 'Qwen4 35B A3B (OpenRouter → Alibaba)',
  'subq/subq-savant-1.4': 'SubQ Savant 1.4 (SubQ)',
  'openai-codex/gpt-6-luna': 'GPT-6 Luna (OpenAI Codex)',
  'isoquant/glm-5.3-flash': 'GLM-5.3 Flash (Isoquant)',
  'github-copilot/mai-code-2-flash': 'MAI Code 2 Flash (GitHub Copilot)',
};

/** Thinking level the study used for a role, or null for "leave the model's level alone". */
function thinkingFor(key, role, reviewTier) {
  const resolved = registry.effectiveModelSelectorFor(`${key}:max`, role, { env, reviewTier });
  const level = registry.extractThinkingLevel(resolved);
  return level === 'max' ? null : level;
}

function profileFor(key) {
  const build = registry.v8BuildMechanismsFor(key, { env });
  const review = registry.v8ReviewMechanismsFor(key, { env });
  return {
    label: LABELS[key] ?? key,
    build: {
      thinking: thinkingFor(key, 'owner'),
      suppressConciseReasoning: registry.shouldSuppressBoundedReasoningFor(key, 'owner', { env }),
      readWidener: registry.readWidenerOptionsFor(key, { env }),
      turn1Inventory: build.turn1Inventory,
      shellPatchGuard: build.shellPatchGuard,
      serialLookupStop: build.serialLookupStop,
      missingPathGuard: build.missingPathGuard,
      editAnchorGuard: build.editAnchorGuard,
      // Present in the study profile; this package does not apply them yet (see README).
      seededBatchedTurn1: build.seededBatchedTurn1,
      compactPrehydrate: Boolean(build.compactPrehydrate),
      budgetDriftNudge: build.budgetDriftNudge,
      realProducerGuard: build.realProducerGuard,
      noSuccessorRefusal: build.noSuccessorRefusal,
    },
    review: {
      thinking: thinkingFor(key, 'reviewer', 'tier1'),
      // Present in the study profile; this package does not apply them yet (see README).
      ownRecord: review.ownRecord ? review.ownRecord.direction ?? true : null,
      demotedFindingIntercept: Boolean(review.demotedFindingIntercept),
      evidenceOnlyChallenge: review.evidenceOnlyMode ?? null,
      runOrRetract: Boolean(review.runOrRetract),
    },
  };
}

const profiles = Object.fromEntries(Object.keys(registry.MODEL_PROFILES).sort().map(k => [k, profileFor(k)]));
const json = `${JSON.stringify({
  source: 'Generated from harness/model-profiles.mjs (study commit 840684a80, v8 arm) by scripts/build-profiles.mjs. Do not edit by hand.',
  profiles,
}, null, 2)}\n`;

if (process.argv.includes('--check')) {
  const current = readFileSync(OUT, 'utf8');
  if (current !== json) {
    console.error('profiles/study-profiles.json is out of date: run node scripts/build-profiles.mjs');
    process.exit(1);
  }
  console.log('profiles/study-profiles.json matches the study registry');
} else {
  writeFileSync(OUT, json);
  console.log(`wrote ${Object.keys(profiles).length} profiles to profiles/study-profiles.json`);
}
