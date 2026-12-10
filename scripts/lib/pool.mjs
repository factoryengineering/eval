// Shared by the scripts in this folder: pools trials from run files (*.json) and trial journals (*.jsonl), counting a repeated trial once.
import fs from 'fs';

export const providerError = (t) => t.failures.some((f) => f.startsWith('provider error'));

export function readTrials(file) {
  const text = fs.readFileSync(file, 'utf8');
  if (file.endsWith('.jsonl')) return { hash: undefined, trials: text.split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
  const run = JSON.parse(text);
  return { hash: run.summary?.skillHash ?? run.skillHash, trials: run.trials };
}

export function pool(files) {
  const pooled = new Map();
  const hashes = new Set();
  for (const file of files) {
    const { hash, trials } = readTrials(file);
    if (hash) hashes.add(hash);
    for (const t of trials) {
      const key = [t.model, t.line, t.variant, t.caseId, t.trial].join('|');
      const old = pooled.get(key);
      if (!old || providerError(old) || !providerError(t)) pooled.set(key, t);
    }
  }
  return { trials: [...pooled.values()], hashes: [...hashes] };
}

export const count = (ts) => {
  const answered = ts.filter((t) => !providerError(t));
  return { k: answered.filter((t) => t.pass).length, n: answered.length, errors: ts.length - answered.length };
};

export const compileFailed = (t) => !providerError(t) && t.failures.some((f) => f.startsWith('api compile'));

// Pass counts split into the three outcomes that matter for a rule: did not compile, compiled and passed, compiled and failed.
export const outcomes = (ts) => {
  const answered = ts.filter((t) => !providerError(t));
  const noCompile = answered.filter(compileFailed).length;
  const compiled = answered.length - noCompile;
  return { n: answered.length, noCompile, compiled, k: answered.filter((t) => t.pass).length };
};
