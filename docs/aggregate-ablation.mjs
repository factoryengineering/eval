// Pools the with/without trials of one or more `run` files into per-rule, per-model counts, next to the guard trials (full skill)
// and, optionally, the no-skill baseline of the same level 3 cases.
// Usage: node docs/aggregate-ablation.mjs <lines.json> <out.json> [--baseline <baseline-run.json>] <run.json>...
// Provider errors are excluded from every count and reported next to the cell.
import fs from 'fs';

const argv = process.argv.slice(2);
const baselineAt = argv.indexOf('--baseline');
const baselineFile = baselineAt >= 0 ? argv.splice(baselineAt, 2)[1] : undefined;
const [linesFile, outFile, ...runFiles] = argv;
if (!linesFile || !outFile || !runFiles.length) throw new Error('usage: aggregate-ablation.mjs <lines.json> <out.json> [--baseline <run.json>] <run.json>...');
const lines = JSON.parse(fs.readFileSync(linesFile, 'utf8'));
const providerError = (t) => t.failures.some((f) => f.startsWith('provider error'));
// Run files (*.json) and trial journals (*.jsonl) are pooled; a trial that appears more than once (a resumed run repeats the trials it reused)
// is counted once, and a graded trial replaces a provider error for the same trial.
const pooled = new Map();
const hashes = new Set();
for (const file of runFiles) {
  const text = fs.readFileSync(file, 'utf8');
  let list;
  if (file.endsWith('.jsonl')) list = text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  else {
    const run = JSON.parse(text);
    hashes.add(run.summary?.skillHash ?? run.skillHash);
    list = run.trials;
  }
  for (const t of list) {
    const key = [t.model, t.line, t.variant, t.caseId, t.trial].join('|');
    const old = pooled.get(key);
    if (!old || providerError(old) || !providerError(t)) pooled.set(key, t);
  }
}
const trials = [...pooled.values()];
const models = [...new Set(trials.map((t) => t.model))];
const count = (ts) => {
  const answered = ts.filter((t) => !providerError(t));
  return { k: answered.filter((t) => t.pass).length, n: answered.length, providerErrors: ts.length - answered.length };
};
const rules = lines.map((l) => ({
  id: l.id,
  cells: Object.fromEntries(models.map((m) => {
    const mine = trials.filter((t) => t.model === m && t.line === l.id);
    return [m, { without: count(mine.filter((t) => t.variant === 'without')), with: count(mine.filter((t) => t.variant === 'with')) }];
  })),
})).filter((r) => models.some((m) => r.cells[m].with.n + r.cells[m].without.n > 0));
const guardIds = [...new Set(trials.filter((t) => t.line === '(guard)').map((t) => t.caseId))];
const guards = Object.fromEntries(models.map((m) => [m, Object.fromEntries(guardIds.map((c) => [c, count(trials.filter((t) => t.model === m && t.line === '(guard)' && t.caseId === c))]))]));
const guardFailures = {};
for (const t of trials.filter((x) => x.line === '(guard)' && !x.pass && !providerError(x)))
  for (const f of t.failures) { const k = `${t.model} | ${f.split(': ').slice(0, 2).join(': ').slice(0, 90)}`; guardFailures[k] = (guardFailures[k] ?? 0) + 1; }
let baseline;
if (baselineFile) {
  const base = JSON.parse(fs.readFileSync(baselineFile, 'utf8'));
  baseline = Object.fromEntries(models.map((m) => [m, Object.fromEntries(guardIds.map((c) => [c, count(base.trials.filter((t) => t.model === m && t.caseId === c))]))]));
}
fs.writeFileSync(outFile, JSON.stringify({ skillHashes: [...hashes], runs: runFiles, baselineRun: baselineFile ?? null, models, rules, guards, guardFailures, baseline }, null, 2) + '\n');
console.log(`${rules.length} rules, ${models.length} models, ${trials.length} trials, skill hashes ${[...hashes].join(', ')}`);
