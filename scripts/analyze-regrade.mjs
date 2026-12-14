// Reads the all-check regrade (scripts/regrade-all.mjs) and reports, among trials that compiled and hosted:
//  1. validation: does the old graded verdict equal "no owned check failed"?
//  2. per line: owned checks pass with vs without the line (leave-one-out redundancy, pooled over models and per model), one-sided Fisher on with > without
//  3. collateral: non-owned checks that fail more without a line than with the full skill
//  4. gaps: checks that still fail often under the full skill (with arms and guards)
// Usage: node scripts/analyze-regrade.mjs <lines.json> <regrade.jsonl>
import fs from 'fs';

const [linesFile, file] = process.argv.slice(2);
const lines = JSON.parse(fs.readFileSync(linesFile, 'utf8'));
const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.compiled && !r.failed.includes('host'));
const lf = [0]; for (let i = 1; i < 3000; i++) lf[i] = lf[i - 1] + Math.log(i);
const lc = (n, k) => lf[n] - lf[k] - lf[n - k];
const fisher = (k1, n1, k0, n0) => { const K = k1 + k0, N = n1 + n0; let p = 0; for (let x = k1; x <= Math.min(n1, K); x++) p += Math.exp(lc(K, x) + lc(N - K, n1 - x) - lc(N, n1)); return p; };
const models = [...new Set(rows.map((r) => r.model))];
const owned = (l) => new Set(l.owns);
const ownedFail = (r, l) => r.failed.some((f) => owned(l).has(f));
const rate = (k, n) => (n ? (k / n).toFixed(2) : ' - ');

console.log(`${rows.length} compiled and hosted trials, models ${models.join(', ')}\n`);

let mismatch = 0, checked = 0;
for (const r of rows) {
  const l = lines.find((x) => x.id === r.line);
  if (!l) continue;
  checked++;
  if (r.pass !== !ownedFail(r, l)) mismatch++;
}
console.log(`1. validation: old verdict differs from "no owned check failed" in ${mismatch} of ${checked} trials\n`);

console.log('2. leave-one-out per line: passing the line\'s owned checks, with (full skill) vs without the line, among compiled trials');
console.log('line'.padEnd(28), 'pooled without -> with   p      ', models.map((m) => m.padEnd(14)).join(''));
const verdict = [];
for (const l of lines) {
  const rs = rows.filter((r) => r.line === l.id);
  const cell = (ms, v) => { const t = rs.filter((r) => ms.includes(r.model) && r.variant === v); return { k: t.filter((r) => !ownedFail(r, l)).length, n: t.length }; };
  const [wo, w] = [cell(models, 'without'), cell(models, 'with')];
  const per = models.map((m) => { const a = cell([m], 'without'), b = cell([m], 'with'); return `${a.k}/${a.n}->${b.k}/${b.n}`.padEnd(14); }).join('');
  const p = fisher(w.k, w.n, wo.k, wo.n);
  verdict.push({ id: l.id, wo: wo.k / wo.n, w: w.k / w.n, p });
  console.log(l.id.padEnd(28), `${rate(wo.k, wo.n)} -> ${rate(w.k, w.n)}`.padEnd(15), p.toFixed(3).padEnd(7), per);
}

console.log('\n3. collateral: non-owned checks failing more without the line than with the full skill (p < 0.1, pooled over models)');
for (const l of lines) {
  const rs = rows.filter((r) => r.line === l.id);
  const [wo, w] = [rs.filter((r) => r.variant === 'without'), rs.filter((r) => r.variant === 'with')];
  const checks = [...new Set(wo.concat(w).flatMap((r) => r.failed))].filter((c) => !owned(l).has(c));
  const hits = checks.map((c) => {
    const [f0, f1] = [wo.filter((r) => r.failed.includes(c)).length, w.filter((r) => r.failed.includes(c)).length];
    return { c, f0, f1, p: fisher(w.length - f1, w.length, wo.length - f0, wo.length) };
  }).filter((h) => h.p < 0.1 && h.f0 > h.f1);
  if (hits.length) console.log(`${l.id}: ` + hits.map((h) => `${h.c} fails ${h.f0}/${wo.length} -> ${h.f1}/${w.length} (p ${h.p.toFixed(3)})`).join('; '));
}

console.log('\n4. gaps: checks failing in more than 15% of compiled full-skill trials (with arms and guards)');
const full = rows.filter((r) => r.variant === 'with' || r.line === '(guard)');
const counts = new Map();
for (const r of full) for (const c of r.failed) counts.set(c, (counts.get(c) ?? 0) + 1);
for (const [c, k] of [...counts].sort((a, b) => b[1] - a[1]).filter(([, k]) => k / full.length > 0.15)) {
  const per = models.map((m) => { const t = full.filter((r) => r.model === m); return `${m} ${t.filter((r) => r.failed.includes(c)).length}/${t.length}`; }).join(', ');
  console.log(`${c.padEnd(60)} ${k}/${full.length}  (${per})`);
}
