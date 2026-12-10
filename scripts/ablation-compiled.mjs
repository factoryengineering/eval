// Re-reads an ablation aggregate (its run list) among the trials that compiled: per rule and model, with vs without, one-sided Fisher on the with arm being higher.
// Usage: node scripts/ablation-compiled.mjs <docs/ablation-x.json> <rule-id>...
import fs from 'fs';
import { pool, outcomes } from './lib/pool.mjs';
const lf=[0];for(let i=1;i<600;i++)lf[i]=lf[i-1]+Math.log(i);const lc=(n,k)=>lf[n]-lf[k]-lf[n-k];
// one-sided Fisher: P(with passes >= observed)
const fisher=(k1,n1,k0,n0)=>{const K=k1+k0,N=n1+n0;let p=0;for(let x=k1;x<=Math.min(n1,K);x++)p+=Math.exp(lc(K,x)+lc(N-K,n1-x)-lc(N,n1));return p};
const [ablation, ...ids] = process.argv.slice(2);
const a = JSON.parse(fs.readFileSync(ablation));
const { trials } = pool(a.runs.filter((f) => fs.existsSync(f)));
for (const id of ids) for (const m of a.models.filter((m) => m !== 'swe-2-flash')) {
  const sel = (v) => outcomes(trials.filter((t) => t.line === id && t.model === m && t.variant === v));
  const [w, wo] = [sel('with'), sel('without')];
  console.log(id.padEnd(26), m.padEnd(11), `without ${wo.k}/${wo.compiled} (nc ${wo.noCompile}/${wo.n})  with ${w.k}/${w.compiled} (nc ${w.noCompile}/${w.n})  rate ${(wo.k/wo.compiled).toFixed(2)} -> ${(w.k/w.compiled).toFixed(2)}  p=${fisher(w.k,w.compiled,wo.k,wo.compiled).toFixed(3)}`);
}
