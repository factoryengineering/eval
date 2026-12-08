// Builds docs/skill-progression.html from recorded evidence.
//   docs/report-data.json                cell counts recorded in PROGRESS.md (ef-linq, unit-testing)
//   docs/ablation-<skill>.json           produced by docs/aggregate-ablation.mjs from the run files (idempotent-writes, api-design)
//   <home>/runs/trigger-*.json           trigger tune and held-out runs
// Usage: node docs/build-report.mjs
import fs from 'fs';

const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const data = read('docs/report-data.json');
const iw = read('docs/ablation-idempotent-writes.json');
const ad = read('docs/ablation-api-design.json');
const a21 = read('docs/ablation-idempotent-writes-a21.json');
const a22iw = read('docs/ablation-idempotent-writes-a22.json');
const a22ad = read('docs/ablation-api-design-a22.json');
const TRIGGER = {
  'idempotent-writes': { tune: 'idempotent-writes/runs/trigger-2026-11-19T12-30-46-337Z.json', holdout: 'idempotent-writes/runs/trigger-2026-11-19T12-45-30-939Z.json', shipped: 'no-exclusions' },
  'api-design': { tune: 'api-design/runs/trigger-2026-11-19T12-30-25-131Z.json', holdout: 'api-design/runs/trigger-2026-11-19T12-44-43-197Z.json', shipped: 'full' },
};

const short = { 'haiku-5.5': 'haiku', 'sonnet-5.5': 'sonnet', 'gpt-6-luna': 'luna', 'swe-1.7': 'swe-1.7', 'swe-2': 'swe-2', 'swe-2-flash': 'flash' };
const lf = [0];
for (let i = 1; i <= 400; i++) lf[i] = lf[i - 1] + Math.log(i);
const lc = (n, k) => lf[n] - lf[k] - lf[n - k];
// One-sided Fisher exact: probability of at least k1 successes with the skill given the pooled successes.
function fisher(k0, n0, k1, n1) {
  const K = k0 + k1, N = n0 + n1;
  let p = 0;
  for (let x = k1; x <= Math.min(K, n1); x++) if (K - x <= n0) p += Math.exp(lc(n1, x) + lc(n0, K - x) - lc(N, K));
  return Math.min(1, p);
}
const judge = (c) => {
  const [k0, n0, k1, n1] = c;
  const delta = n0 && n1 ? k1 / n1 - k0 / n0 : NaN;
  const p = n0 && n1 ? fisher(k0, n0, k1, n1) : 1;
  return { p, delta, lb: delta >= 0.3, sig: p < 0.05 && delta >= 0.3 };
};
const asCell = (c) => [c.without.k, c.without.n, c.with.k, c.with.n];
// swe-2-flash does not finish within the provider timeout on the long API prompts: it has too few graded trials per cell to analyse.
const EXCLUDED = ['swe-2-flash'];
const analysed = (a) => a.models.filter((m) => !EXCLUDED.includes(m));
const fromAblation = (a) => ({ models: analysed(a), rules: a.rules.map((r) => [r.id, analysed(a).map((m) => asCell(r.cells[m]))]) });
const flashTrials = (a) => a.rules.reduce((t, r) => ({ graded: t.graded + r.cells['swe-2-flash'].with.n + r.cells['swe-2-flash'].without.n, errors: t.errors + r.cells['swe-2-flash'].with.providerErrors + r.cells['swe-2-flash'].without.providerErrors }), { graded: 0, errors: 0 });
const skills = {
  ef: { name: 'ef-linq', ...data.efLinq },
  ut: { name: 'unit-testing', ...data.unitTesting },
  iw: { name: 'idempotent-writes', ...fromAblation(iw) },
  ad: { name: 'api-design', ...fromAblation(ad) },
};
const stats = (s) => {
  const cells = s.rules.flatMap(([, cs]) => cs);
  const j = cells.map(judge);
  const m = cells.length;
  return {
    rules: s.rules.length, cells: m, lb: j.filter((x) => x.lb).length, sig: j.filter((x) => x.sig).length,
    bonf: j.filter((x) => x.lb && x.p < 0.05 / m).length,
    withFull: cells.filter((c) => c[3] && c[2] === c[3]).length, withLow: cells.filter((c) => c[3] && c[2] / c[3] < 0.9).length,
    perRule: s.rules.map(([id, cs]) => ({ id, sig: cs.map(judge).filter((x) => x.sig).length, lb: cs.map(judge).filter((x) => x.lb).length, models: cs.length })),
  };
};
const st = Object.fromEntries(Object.entries(skills).map(([k, s]) => [k, stats(s)]));

// ---------- figures and tables ----------
function figure(s, aria, cols = 2) {
  const pw = 440, ph = 178, rows = Math.ceil(s.rules.length / cols), W = 900, H = rows * ph + 10;
  let out = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${aria}">`;
  s.rules.forEach(([id, cells], i) => {
    const x0 = (i % cols) * pw + 10, y0 = Math.floor(i / cols) * ph + 8, top = y0 + 34, bot = y0 + 124, h = bot - top;
    const n0 = cells[0][1], n1 = cells[0][3];
    out += `<text x="${x0 + 44}" y="${y0 + 14}" class="ptitle">${id}</text><text x="${x0 + 44}" y="${y0 + 28}" class="pn">n = ${n0 === n1 ? n0 : `${n0}/${n1}`} per cell</text>`;
    out += `<line class="grid" x1="${x0 + 40}" y1="${top}" x2="${x0 + pw - 30}" y2="${top}"/><line class="grid" x1="${x0 + 40}" y1="${top + h / 2}" x2="${x0 + pw - 30}" y2="${top + h / 2}"/><line class="axis" x1="${x0 + 40}" y1="${bot}" x2="${x0 + pw - 30}" y2="${bot}"/><line class="axis" x1="${x0 + 40}" y1="${top}" x2="${x0 + 40}" y2="${bot}"/>`;
    out += `<text x="${x0 + 34}" y="${top + 4}" text-anchor="end">1</text><text x="${x0 + 34}" y="${top + h / 2 + 4}" text-anchor="end">.5</text><text x="${x0 + 34}" y="${bot + 4}" text-anchor="end">0</text>`;
    cells.forEach((c, j) => {
      const gx = x0 + 50 + j * 76, r0 = c[1] ? c[0] / c[1] : 0, r1 = c[3] ? c[2] / c[3] : 0, v = judge(c);
      const h0 = Math.max(1, r0 * h), h1 = Math.max(1, r1 * h);
      out += `<rect x="${gx}" y="${bot - h0}" width="26" height="${h0}" fill="var(--without)"/><rect x="${gx + 28}" y="${bot - h1}" width="26" height="${h1}" fill="var(--with)"/>`;
      out += `<text x="${gx + 13}" y="${bot - h0 - 3}" text-anchor="middle" class="v">${r0.toFixed(2).replace(/^0/, '')}</text><text x="${gx + 41}" y="${bot - h1 - 3}" text-anchor="middle" class="v">${r1.toFixed(2).replace(/^0/, '')}</text>`;
      if (v.sig) out += `<text x="${gx + 27}" y="${top - 6}" text-anchor="middle" class="star">&#9733;</text>`;
      out += `<text x="${gx + 27}" y="${bot + 15}" text-anchor="middle" class="m">${short[s.models[j]]}</text>`;
    });
  });
  return `${out}</svg>`;
}
const table = (s) => {
  let t = `<table><tr><th>Rule</th>${s.models.map((m) => `<th>${short[m]}</th>`).join('')}<th>delta &ge; 0.3</th><th>&#9733;</th></tr>`;
  for (const [id, cells] of s.rules) {
    const j = cells.map(judge);
    t += `<tr><td><code>${id}</code></td>${cells.map((c, k) => `<td>${c[0]}/${c[1]} &rarr; ${c[2]}/${c[3]}${j[k].sig ? ' &#9733;' : ''}</td>`).join('')}<td>${j.filter((x) => x.lb).length} of ${cells.length}</td><td>${j.filter((x) => x.sig).length} of ${cells.length}</td></tr>`;
  }
  return `${t}</table>`;
};
const pct = (x) => x.toFixed(2).replace(/^0/, '');
const listNames = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const code = (xs) => listNames(xs.map((x) => `<code>${x}</code>`));

// Re-measurement of the reworded etag-canonical-hash rule (new skill text, one rule re-run).
const a21Rule = a21.rules.find((r) => r.id === 'etag-canonical-hash');
const a21Table = () => {
  const ms = analysed(a21);
  let t = `<table><tr><th>Rule</th>${ms.map((m) => `<th>${short[m]}</th>`).join('')}<th>&#9733;</th></tr><tr><td><code>etag-canonical-hash</code></td>`;
  const j = ms.map((m) => { const c = asCell(a21Rule.cells[m]); return { c, v: judge(c) }; });
  t += j.map(({ c, v }) => `<td>${c[0]}/${c[1]} &rarr; ${c[2]}/${c[3]}${v.sig ? ' &#9733;' : ''}</td>`).join('');
  return `${t}<td>${j.filter((x) => x.v.sig).length} of ${ms.length}</td></tr></table>`;
};
const a21Sig = analysed(a21).filter((m) => judge(asCell(a21Rule.cells[m])).sig).length;

// ---------- level 3 end to end ----------
function endToEnd(a) {
  const rows = analysed(a).map((m) => {
    const ids = Object.keys(a.guards[m]);
    const sum = (o) => ids.reduce((t, c) => ({ k: t.k + o[c].k, n: t.n + o[c].n }), { k: 0, n: 0 });
    return { m, base: a.baseline ? sum(a.baseline[m]) : null, skill: sum(a.guards[m]) };
  });
  return rows;
}
const e2e = { iw: endToEnd(iw), ad: endToEnd(ad) };
function e2eFigure() {
  const W = 900, H = 300, left = 60, top = 40, bot = 230, h = bot - top;
  let out = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Pass rate of the level 3 cases without and with each API skill, by model">`;
  [['iw', 'idempotent-writes', 30], ['ad', 'api-design', 480]].forEach(([key, title, x0]) => {
    out += `<text x="${x0 + 10}" y="20" class="ptitle">${title}</text>`;
    out += `<line class="axis" x1="${x0 + left - 20}" y1="${bot}" x2="${x0 + 420}" y2="${bot}"/><line class="axis" x1="${x0 + left - 20}" y1="${top}" x2="${x0 + left - 20}" y2="${bot}"/><line class="grid" x1="${x0 + left - 20}" y1="${top}" x2="${x0 + 420}" y2="${top}"/><line class="grid" x1="${x0 + left - 20}" y1="${top + h / 2}" x2="${x0 + 420}" y2="${top + h / 2}"/>`;
    out += `<text x="${x0 + left - 26}" y="${top + 4}" text-anchor="end">1</text><text x="${x0 + left - 26}" y="${top + h / 2 + 4}" text-anchor="end">.5</text><text x="${x0 + left - 26}" y="${bot + 4}" text-anchor="end">0</text>`;
    e2e[key].forEach((r, i) => {
      const gx = x0 + left + i * 76;
      const r0 = r.base && r.base.n ? r.base.k / r.base.n : 0, r1 = r.skill.n ? r.skill.k / r.skill.n : 0;
      const h0 = Math.max(1, r0 * h), h1 = Math.max(1, r1 * h);
      out += `<rect x="${gx}" y="${bot - h0}" width="26" height="${h0}" fill="var(--without)"/><rect x="${gx + 28}" y="${bot - h1}" width="26" height="${h1}" fill="var(--with)"/>`;
      out += `<text x="${gx + 13}" y="${bot - h0 - 3}" text-anchor="middle" class="v">${pct(r0)}</text><text x="${gx + 41}" y="${bot - h1 - 3}" text-anchor="middle" class="v">${pct(r1)}</text>`;
      out += `<text x="${gx + 27}" y="${bot + 15}" text-anchor="middle" class="m">${short[r.m]}</text>`;
    });
  });
  return `${out}</svg>`;
}
const e2eTable = (rows) => `<table><tr><th>Model</th><th>No skill</th><th>Full skill</th></tr>${rows.map((r) => `<tr><td>${short[r.m]}</td><td>${r.base ? `${r.base.k}/${r.base.n}` : 'n/a'}</td><td>${r.skill.k}/${r.skill.n}</td></tr>`).join('')}</table>`;

// ---------- trigger ----------
const trig = (home) => {
  const t = TRIGGER[home];
  const tune = read(t.tune), hold = read(t.holdout);
  const get = (run, model, variant, scope) => run.cells.find((c) => c.model === model && c.variant === variant && c.scope === scope);
  const models = [...new Set(tune.cells.map((c) => c.model))];
  return { tune, hold, models, shipped: t.shipped, get };
};
const T = { iw: trig('idempotent-writes'), ad: trig('api-design') };
const trigRow = (x, m) => {
  const none = x.get(x.tune, m, 'none', 'all'), sh = x.get(x.tune, m, x.shipped, 'all');
  const hp = x.get(x.hold, m, x.shipped, 'positives'), hn = x.get(x.hold, m, x.shipped, 'negatives'), ha = x.get(x.hold, m, x.shipped, 'all');
  return `<tr><td>${short[m]}</td><td>${pct(none.rate)}</td><td>${pct(sh.rate)}</td><td>${pct(hp.rate)}</td><td>${pct(hn.rate)}</td><td>${pct(ha.rate)}</td></tr>`;
};
const trigTable = (x) => `<table><tr><th>Model</th><th>Tune: name only</th><th>Tune: shipped</th><th>Held-out positives (n=60)</th><th>Held-out negatives (n=60)</th><th>Held-out all (n=120)</th></tr>${x.models.map((m) => trigRow(x, m)).join('')}</table>`;

const html = fs.readFileSync('docs/report-template.html', 'utf8')
  .replace(/\{\{([a-zA-Z0-9_.]+)\}\}/g, (_, key) => {
    const vars = {
      'ef.rules': st.ef.rules, 'ef.cells': st.ef.cells, 'ef.lb': st.ef.lb, 'ef.sig': st.ef.sig, 'ef.bonf': st.ef.bonf, 'ef.withFull': st.ef.withFull,
      'ut.rules': st.ut.rules, 'ut.cells': st.ut.cells, 'ut.lb': st.ut.lb, 'ut.sig': st.ut.sig, 'ut.bonf': st.ut.bonf,
      'iw.rules': st.iw.rules, 'iw.cells': st.iw.cells, 'iw.lb': st.iw.lb, 'iw.sig': st.iw.sig, 'iw.bonf': st.iw.bonf, 'iw.withFull': st.iw.withFull,
      'ad.rules': st.ad.rules, 'ad.cells': st.ad.cells, 'ad.lb': st.ad.lb, 'ad.sig': st.ad.sig, 'ad.bonf': st.ad.bonf, 'ad.withFull': st.ad.withFull,
      'total.rules': st.ef.rules + st.ut.rules + st.iw.rules + st.ad.rules,
      'figure.ef': figure(skills.ef, 'Pass rate without and with each ef-linq rule, per model'),
      'figure.ut': figure(skills.ut, 'Pass rate without and with each unit-testing rule, per model'),
      'figure.iw': figure(skills.iw, 'Pass rate without and with each idempotent-writes rule, per model'),
      'figure.ad': figure(skills.ad, 'Pass rate without and with each api-design rule, per model'),
      'figure.e2e': e2eFigure(),
      'table.ef': table(skills.ef), 'table.ut': table(skills.ut), 'table.iw': table(skills.iw), 'table.ad': table(skills.ad),
      'table.e2e.iw': e2eTable(e2e.iw), 'table.e2e.ad': e2eTable(e2e.ad),
      'table.trigger.iw': trigTable(T.iw), 'table.trigger.ad': trigTable(T.ad),
      'hash.iw': iw.skillHashes.join(', '), 'hash.ad': ad.skillHashes.join(', '), 'hash.a21': a21.skillHashes.join(', '),
      'table.a21': a21Table(), 'a21.sig': a21Sig,
      'hash.a22iw': a22iw.skillHashes.join(', '), 'hash.a22ad': a22ad.skillHashes.join(', '),
      'flash.iw.graded': flashTrials(iw).graded, 'flash.iw.errors': flashTrials(iw).errors,
      'flash.ad.graded': flashTrials(ad).graded, 'flash.ad.errors': flashTrials(ad).errors,
    };
    if (!(key in vars)) throw new Error(`template variable ${key} is not defined`);
    return String(vars[key]);
  });
fs.writeFileSync('docs/skill-progression.html', html);
console.log('stats', JSON.stringify(Object.fromEntries(Object.entries(st).map(([k, v]) => [k, { ...v, perRule: undefined }]))));
for (const [k, v] of Object.entries(st)) console.log(k, v.perRule.map((r) => `${r.id}:${r.sig}/${r.lb}/${r.models}`).join('  '));
console.log('e2e iw', JSON.stringify(e2e.iw));
console.log('e2e ad', JSON.stringify(e2e.ad));
void listNames; void code;
