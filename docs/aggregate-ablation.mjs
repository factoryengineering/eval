// Pools the with/without trials of one or more `run` files into per-rule, per-model counts.
// Usage: node docs/aggregate-ablation.mjs <lines.json> <out.json> <run.json>...
// Provider errors are excluded from every count and reported next to the cell. Guard trials are reported separately.
import fs from 'fs';

const [, , linesFile, outFile, ...runFiles] = process.argv;
if (!linesFile || !outFile || !runFiles.length) throw new Error('usage: aggregate-ablation.mjs <lines.json> <out.json> <run.json>...');
const lines = JSON.parse(fs.readFileSync(linesFile, 'utf8'));
const providerError = (t) => t.failures.some((f) => f.startsWith('provider error'));
const trials = [];
const hashes = new Set();
for (const file of runFiles) {
  const run = JSON.parse(fs.readFileSync(file, 'utf8'));
  hashes.add(run.summary?.skillHash ?? run.skillHash);
  trials.push(...run.trials);
}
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
const failing = {};
for (const t of trials.filter((x) => x.line === '(guard)' && !x.pass && !providerError(x)))
  for (const f of t.failures) { const k = `${t.model} | ${f.split(': ').slice(0, 2).join(': ').slice(0, 90)}`; failing[k] = (failing[k] ?? 0) + 1; }
fs.writeFileSync(outFile, JSON.stringify({ skillHashes: [...hashes], runs: runFiles, models, rules, guards, guardFailures: failing }, null, 2) + '\n');
console.log(`${rules.length} rules, ${models.length} models, ${trials.length} trials, skill hashes ${[...hashes].join(', ')}`);
