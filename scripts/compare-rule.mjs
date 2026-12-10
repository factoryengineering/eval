// Compares one rule's pass counts between two sets of run files or journals (before and after a text change), per model and in total,
// then lists the most common failure reasons of the "with" arm after the change.
// Usage: node scripts/compare-rule.mjs <line> --from <file>... --to <file>... [--variant with|without] [--show-failures n]
import { count, outcomes, pool, providerError } from './lib/pool.mjs';

const argv = process.argv.slice(2);
const line = argv.shift();
const opt = (name, fallback) => { const i = argv.indexOf(name); return i < 0 ? fallback : argv.splice(i, 2)[1]; };
const variant = opt('--variant', 'with');
const show = Number(opt('--show-failures', 8));
const split = (a, b) => {
  const i = argv.indexOf(a), j = argv.indexOf(b);
  if (i < 0 || j < 0) throw new Error('usage: compare-rule.mjs <line> --from <file>... --to <file>...');
  return [argv.slice(i + 1, i > j ? undefined : j), argv.slice(j + 1, j > i ? undefined : i)];
};
const [from, to] = split('--from', '--to').map((fs) => fs);
const [before, after] = [pool(from), pool(to)];
const sel = (p) => p.trials.filter((t) => t.line === line && t.variant === variant);
const models = [...new Set([...sel(before), ...sel(after)].map((t) => t.model))];
const fmt = (c) => `${c.k}/${c.n}${c.errors ? ` (+${c.errors} provider errors)` : ''}`;
console.log(`${line} (${variant}), hashes ${before.hashes.join(',') || '?'} -> ${after.hashes.join(',') || '?'}`);
for (const m of models) console.log(`${m.padEnd(14)} ${fmt(count(sel(before).filter((t) => t.model === m)))} -> ${fmt(count(sel(after).filter((t) => t.model === m)))}`);
console.log(`${'total'.padEnd(14)} ${fmt(count(sel(before)))} -> ${fmt(count(sel(after)))}`);

const cc = (o) => `${o.k}/${o.compiled} compiled (${o.noCompile} of ${o.n} did not compile)`;
console.log('\npassing among trials that compiled (compile failures are reported, not blamed on the rule):');
for (const m of models) console.log(`${m.padEnd(14)} ${cc(outcomes(sel(before).filter((t) => t.model === m)))} -> ${cc(outcomes(sel(after).filter((t) => t.model === m)))}`);
console.log(`${'total'.padEnd(14)} ${cc(outcomes(sel(before)))} -> ${cc(outcomes(sel(after)))}`);

const guards = (p) => p.trials.filter((t) => t.line === '(guard)');
console.log('\nguards (full skill):');
for (const m of models) console.log(`${m.padEnd(14)} ${fmt(count(guards(before).filter((t) => t.model === m)))} -> ${fmt(count(guards(after).filter((t) => t.model === m)))}`);

const reasons = {};
for (const t of sel(after).filter((x) => !x.pass && !providerError(x)))
  for (const f of t.failures) { const k = `${t.model} | ${f.slice(0, 110)}`; reasons[k] = (reasons[k] ?? 0) + 1; }
console.log(`\nfailure reasons after (top ${show}):`);
for (const [k, v] of Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, show)) console.log(`${String(v).padStart(4)}  ${k}`);
