// M1: exact (provider, model) profiles behind one switch.
//
// A profile applies only when the session's `provider/model` equals a study key exactly, or
// when the user binds their own key to a study key in `<agent dir>/workhorse.json`. There is
// no prefix, family or fuzzy matching: two providers serving the same weights needed
// different settings in the study.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const STUDY = JSON.parse(readFileSync(new URL('../profiles/study-profiles.json', import.meta.url), 'utf8'));
export const STUDY_PROFILES = Object.freeze(STUDY.profiles);

const THINKING_SUFFIX = /:(off|minimal|low|medium|high|xhigh|max)$/;
export const THINKING_ORDER = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

/** `WORKHORSE_PROFILES`: unset or "1" turns the model layer on, "0" off. Anything else throws. */
export function parseProfilesSwitch(env = process.env) {
  const raw = env.WORKHORSE_PROFILES;
  if (raw === undefined || raw === '1') return true;
  if (raw === '0') return false;
  throw new Error(`Invalid WORKHORSE_PROFILES=${JSON.stringify(raw)}; expected "0" or "1"`);
}

/** Bindings from `<agent dir>/workhorse.json`: `{ "bindings": { "<your provider/model>": "<study key>" } }`. */
export function loadBindings(agentDir) {
  const file = join(agentDir, 'workhorse.json');
  if (!existsSync(file)) return { bindings: {}, file, errors: [] };
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'))?.bindings ?? {};
    const bindings = {};
    const errors = [];
    for (const [key, target] of Object.entries(raw)) {
      if (Object.hasOwn(STUDY_PROFILES, target)) bindings[key] = target;
      else errors.push(`${key} → ${target}: no study profile has that key`);
    }
    return { bindings, file, errors };
  } catch (error) {
    return { bindings: {}, file, errors: [`could not read: ${error.message}`] };
  }
}

export function modelKey(provider, modelId) {
  return `${provider}/${String(modelId ?? '').replace(THINKING_SUFFIX, '')}`;
}

/** @returns {{key: string, studyKey: string|null, via: 'exact'|'binding'|null, profile: object|null}} */
export function resolveProfile(provider, modelId, bindings = {}) {
  const key = modelKey(provider, modelId);
  if (Object.hasOwn(STUDY_PROFILES, key)) return { key, studyKey: key, via: 'exact', profile: STUDY_PROFILES[key] };
  if (Object.hasOwn(bindings, key)) return { key, studyKey: bindings[key], via: 'binding', profile: STUDY_PROFILES[bindings[key]] };
  return { key, studyKey: null, via: null, profile: null };
}

/** M2 is a ceiling: lower the level to the profile's, never raise it. */
export function thinkingCeiling(current, target) {
  if (!target) return null;
  const c = THINKING_ORDER.indexOf(current);
  const t = THINKING_ORDER.indexOf(target);
  return c > t && t >= 0 ? target : null;
}
