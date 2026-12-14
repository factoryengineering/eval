// Regrades stored completions (the `output` of journal trials) on EVERY non-advisory api check, not only the checks the case grades. No model calls: it only runs the dotnet conformance CLI.
// Usage: node scripts/regrade-all.mjs <home> <out.jsonl> <journal-or-run-file>...      env: WORKERS (default 4), LIMIT (first n trials, for timing)
// Writes one JSON line per trial: { key, model, line, variant, caseId, trial, pass, compiled, failed: ["layer:id", ...] }. A re-run skips keys already in the out file.
// Needs `npx tsc` and `npm run build:api` first.
import fs from 'fs';
import { ApiRunner, sourcesOf, bucketName } from '../dist/src/api.js';
import { pool, providerError } from './lib/pool.mjs';

const [home, out, ...files] = process.argv.slice(2);
if (!home || !out || !files.length) throw new Error('usage: regrade-all.mjs <home> <out.jsonl> <file>...');
const workers = Number(process.env.WORKERS ?? 4);
const config = JSON.parse(fs.readFileSync(`${home}/eval.config.json`, 'utf8'));
const cases = new Map(JSON.parse(fs.readFileSync(config.cases, 'utf8')).map((c) => [c.id, c]));
const done = new Set(fs.existsSync(out) ? fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).key) : []);
const keyOf = (t) => [t.model, t.line, t.variant, t.caseId, t.trial].join('|');

let todo = pool(files).trials.filter((t) => !providerError(t) && t.output && cases.get(t.caseId)?.api && !done.has(keyOf(t)));
if (process.env.LIMIT) todo = todo.slice(0, Number(process.env.LIMIT));
console.error(`${done.size} already graded, ${todo.length} to grade, ${workers} workers`);

const runner = new ApiRunner(config.apiCli, config.domains, workers);
let next = 0, finished = 0;
const started = Date.now();
const worker = async () => {
  while (next < todo.length) {
    const t = todo[next++];
    const r = await runner.run(cases.get(t.caseId).api.domain, sourcesOf(t.output));
    const failed = r.error || !r.compile.ok ? [] : r.checks.filter((k) => !k.passed && !k.advisory).map((k) => (k.layer === 'host' ? 'host' : `${k.layer}:${k.layer === 'scenario' ? k.id : k.id}`));
    fs.appendFileSync(out, JSON.stringify({ key: keyOf(t), model: t.model, line: t.line, variant: t.variant, caseId: t.caseId, trial: t.trial, pass: t.pass, compiled: !r.error && r.compile.ok, error: r.error ?? null, failed }) + '\n');
    if (++finished % 25 === 0) console.error(`${finished}/${todo.length} in ${Math.round((Date.now() - started) / 1000)} s`);
  }
};
await Promise.all(Array.from({ length: workers }, worker));
runner.close();
console.error(`done: ${finished} graded in ${Math.round((Date.now() - started) / 1000)} s`);
