// Bot memory: what was eaten, today's poll, votes. One JSON file, written atomically.

import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { BufferJSON } from 'baileys';

const EMPTY = () => ({ history: [], polls: {}, skipped: {}, names: {}, preSkips: {} });
const KEEP_POLL_DAYS = 30;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** Valid JSON can still be the wrong thing (a half-written or hand-edited file). */
function shapeProblem(s) {
  if (!isObject(s)) return 'not an object';
  if ('history' in s && !(Array.isArray(s.history) && s.history.every((h) => isObject(h) && typeof h.date === 'string'))) {
    return 'history is not a list of days';
  }
  for (const key of ['polls', 'skipped', 'names', 'preSkips', 'aliases', 'attempts', 'shuffles']) {
    if (key in s && !isObject(s[key])) return `${key} is not an object`;
  }
  if (Object.values(s.polls ?? {}).some((p) => !isObject(p) || !Array.isArray(p.options) || !isObject(p.votes ?? {}))) {
    return 'a poll is malformed';
  }
  return null;
}

/** Loads state; a damaged file falls back to the last good copy (.bak), then to empty. */
export function loadState(path, log = console.log) {
  for (const file of [path, path + '.bak']) {
    if (!existsSync(file)) continue;
    try {
      const s = JSON.parse(readFileSync(file, 'utf8'), BufferJSON.reviver);
      const problem = shapeProblem(s);
      if (problem) throw new Error(problem);
      if (file !== path) log(`⚠️ ${path} was damaged; restored from ${file}`);
      return { ...EMPTY(), ...s };
    } catch (err) {
      log(`⚠️ could not read ${file}: ${err.message}`);
    }
  }
  return EMPTY();
}

export function saveState(path, state) {
  // Drop old polls so the file stays small; history is kept (it's tiny).
  const dates = Object.keys(state.polls).sort();
  for (const d of dates.slice(0, Math.max(0, dates.length - KEEP_POLL_DAYS))) delete state.polls[d];

  mkdirSync(dirname(path), { recursive: true });
  const tmp = path + '.tmp';
  writeFileSync(tmp, JSON.stringify(state, BufferJSON.replacer, 2));
  if (existsSync(path)) copyFileSync(path, path + '.bak'); // last good copy
  renameSync(tmp, path);
}
