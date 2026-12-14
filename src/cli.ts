import { appendFileSync, readFileSync } from 'node:fs';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { ApiRunner } from './api.js';
import { cachedComplete } from './cache.js';
import { complete as realComplete } from './providers.js';
import { checksOf, monitor, monitorReport, report, runBaseline, summarize } from './baseline.js';
import { analysisReport, analyzeLines } from './analyze.js';
import { loadCases } from './cases.js';
import { ExecRunner, makeGrader } from './exec.js';
import { NameJudge, agreement, judgeIdentifiers } from './judge.js';
import { runEval } from './runner.js';
import { annotate } from './skill.js';
import { compare, logChange, readJsonl, readRuns, saveRun, table } from './store.js';
import { clauseVerdicts, descriptionOf, holdoutSpent, rates, runTrigger, splitProblems } from './trigger.js';
import type { TriggerSpec } from './trigger.js';
import type { Config, Trial } from './types.js';

const [cmd, ...args] = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const config = JSON.parse(await readFile(flag('config') ?? 'eval.config.json', 'utf8')) as Config;
const home = config.home ?? '.';
const allModels = config.models;
config.models = allModels.filter((m) => !m.judgeOnly);
const judgeId = () => flag('judge') ?? config.judge ?? 'sonnet-5.5';
const skillFile = await readFile(config.skill, 'utf8').catch(() => undefined);
const needSkill = () => {
  if (skillFile === undefined) throw new Error(`skill file ${config.skill} does not exist; only baseline (no-skill) runs work without it`);
  return skillFile;
};
const tagged = () => annotate(needSkill(), JSON.parse(readFileSync(config.ids, 'utf8')) as Record<string, string>);
const apiRunner = () => new ApiRunner(config.apiCli, config.domains, Math.min(Number(flag('concurrency') ?? 2), 4));

const openCache = async () => flag('cache') ? await cachedComplete(flag('cache')!, async (spec, system, prompt) => {
  for (let attempt = 1; ; attempt++) {
    try { return await realComplete(spec, system, prompt); } catch (e) {
      if (attempt >= 3) throw e;
      console.error(`${spec.id}: provider call failed (attempt ${attempt}), retrying`);
    }
  }
}, { retryErrors: args.includes('--retry-errors') }) : undefined;

// Every graded trial is appended to a journal the moment it is graded, so a crash loses nothing that succeeded; --resume reads journals and run files back.
const openJournal = async (name: string) => {
  await mkdir(`${home}/runs`, { recursive: true });
  const file = `${home}/runs/${name}.trials.jsonl`;
  return { file, add: (t: unknown) => appendFileSync(file, `${JSON.stringify(t)}\n`) };
};
const loadTrials = (files: string[]): Trial[] => files.flatMap((f) => f.endsWith('.jsonl')
  ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Trial)
  : (JSON.parse(readFileSync(f, 'utf8')) as { trials: Trial[] }).trials);

switch (cmd) {
  case 'run': {
    const judgeSpec = allModels.find((m) => m.id === judgeId());
    if (!judgeSpec) throw new Error('unknown judge model');
    const only = flag('models')?.split(',');
    if (only) config.models = config.models.filter((m) => only.includes(m.id));
    if (flag('lines')) config.lines = flag('lines')!.split(',');
    if (flag('omit-group')) config.omitGroup = flag('omit-group')!.split(',');
    if (args.includes('--guards')) config.guards = true;
    if (flag('trials')) config.trials = Number(flag('trials'));
    const cases = await loadCases(config.cases);
    const runner = new ExecRunner();
    const api = apiRunner();
    const judge = await NameJudge.open(config.judgeVerdicts ?? 'evals/name-verdicts.json', judgeSpec);
    const cache = await openCache();
    const journal = await openJournal(new Date().toISOString().replace(/[:.]/g, '-'));
    const prior = flag('resume') ? loadTrials(flag('resume')!.split(',')) : [];
    if (prior.length) console.error(`resuming: ${prior.filter((t) => !t.failures.some((f) => f.startsWith('provider error'))).length} graded trials are reused, the rest are run`);
    const { summary, trials } = await runEval(config, tagged(), cases, cache, (t) => {
      journal.add(t);
      console.error(`${t.model} ${t.line} ${t.variant} ${t.caseId}#${t.trial} ${t.failures[0]?.startsWith('provider error') ? 'ERROR' : t.pass ? 'pass' : 'FAIL'}`);
    }, makeGrader(runner, judge, api), Number(flag('concurrency') ?? 1), prior)
      .finally(async () => { runner.close(); api.close(); await judge.save(); });
    await saveRun(summary, trials, home);
    if (cache) console.error(`completion cache ${flag('cache')}: ${cache.hits()} reused, ${cache.misses()} generated`);
    console.log(`\nrun ${summary.runId} skill ${summary.skillHash}\n${table(summary)}`);
    break;
  }
  case 'baseline': {
    const only = flag('models')?.split(',');
    if (only) config.models = config.models.filter((m) => only.includes(m.id));
    if (flag('trials')) config.trials = Number(flag('trials'));
    const caseFilter = flag('cases') ? new RegExp(flag('cases')!) : undefined;
    const cases = (await loadCases(config.cases)).filter((c) => !caseFilter || caseFilter.test(c.id));
    if (!cases.length) throw new Error(`--cases ${flag('cases')} matches no case`);
    const runner = new ExecRunner();
    const api = apiRunner();
    const cache = await openCache();
    const journal = await openJournal(`baseline-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    const trials = await runBaseline(config, cases, makeGrader(runner, undefined, api), cache, (t) => {
      journal.add(t);
      console.error(`${t.model} ${t.caseId}#${t.trial} ${t.pass ? 'pass' : `FAIL ${t.failures.slice(0, 3).map((f) => f.slice(0, 60)).join(' | ')}${t.failures.length > 3 ? ` (+${t.failures.length - 3} more)` : ''}`}`);
    }, Number(flag('concurrency') ?? 4))
      .finally(() => { runner.close(); api.close(); });
    const at = new Date().toISOString();
    const runId = at.replace(/[:.]/g, '-');
    const cells = summarize(trials);
    await mkdir(`${home}/runs`, { recursive: true });
    await mkdir(`${home}/logs`, { recursive: true });
    await writeFile(`${home}/runs/baseline-${runId}.json`, JSON.stringify({ runId, at, trialsPerCell: config.trials, cells, trials }, null, 2));
    const rows = monitor(trials, checksOf(cases));
    await appendFile(`${home}/logs/baseline.jsonl`, JSON.stringify({ runId, at, trials: config.trials, cells, monitor: rows }) + '\n');
    if (cache) console.error(`completion cache ${flag('cache')}: ${cache.hits()} reused, ${cache.misses()} generated`);
    console.log(`\nbaseline ${runId}\n${report(cells)}\n\n${monitorReport(rows)}`);
    break;
  }
  case 'analyze': {
    const { readdirSync } = await import('node:fs');
    const file = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'))
      ?? `${home}/runs/${readdirSync(`${home}/runs`).filter((f) => f.endsWith('.json') && !f.startsWith('baseline') && !f.startsWith('trigger')).sort().at(-1)}`;
    const run = JSON.parse(await readFile(file, 'utf8')) as { trials: import('./types.js').Trial[] };
    console.log(`${file}\n${analysisReport(analyzeLines(run.trials), 0.05, config.minDelta)}`);
    break;
  }
  case 'calibrate-names': {
    const spec = allModels.find((m) => m.id === judgeId());
    if (!spec) throw new Error('unknown judge model');
    const labels = JSON.parse(await readFile('evals/name-labels.json', 'utf8')) as Record<string, boolean>;
    const verdicts = await judgeIdentifiers(Object.keys(labels), {}, spec);
    const a = agreement(labels, verdicts);
    console.log(`judge ${spec.id}: ${a.agree}/${a.n} agree (${((a.agree / a.n) * 100).toFixed(0)}%)${a.disagreements.length ? `; disagreements: ${a.disagreements.map((d) => `${d} (judge ${verdicts[d]}, label ${labels[d]})`).join(', ')}` : ''}`);
    break;
  }
  case 'trigger': {
    const only = flag('models')?.split(',');
    if (only) config.models = config.models.filter((m) => only.includes(m.id));
    if (flag('trials')) config.trials = Number(flag('trials'));
    const spec = JSON.parse(await readFile(config.trigger ?? 'evals/trigger.json', 'utf8')) as TriggerSpec;
    const split = flag('split') as 'tune' | 'holdout' | undefined;
    const variantIds = flag('variants')?.split(',');
    const description = descriptionOf(needSkill());
    if (split) {
      const problems = splitProblems(spec);
      if (problems.length) throw new Error(`trigger split is invalid: ${problems.join('; ')}`);
      const history = await readJsonl<{ split?: string; description?: string }>(`${home}/logs/trigger.jsonl`);
      if (split === 'holdout' && holdoutSpent(history, description) && !args.includes('--rerun'))
        throw new Error('the held-out set was already run for this description; change the description or pass --rerun and record why');
    }
    const cache = await openCache();
    const journal = await openJournal(`trigger-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    const { trials, variants } = await runTrigger(spec, config.models, config.trials, description, cache, Number(flag('concurrency') ?? 6), (t) => {
      journal.add(t);
      console.error(`${t.model} ${t.variant} ${t.caseId}#${t.trial} ${t.error ? `ERROR ${t.error}` : t.pass ? 'pass' : 'FAIL'}`);
    }, { split, variantIds });
    const failedCalls = trials.filter((t) => t.error).length;
    if (failedCalls) console.error(`${failedCalls} trial(s) failed with a provider error and are excluded from every rate`);
    if (cache) console.error(`completion cache ${flag('cache')}: ${cache.hits()} reused, ${cache.misses()} generated`);
    const cells = rates(trials, spec);
    const verdicts = clauseVerdicts(cells, spec, config.minDelta);
    const at = new Date().toISOString();
    const runId = at.replace(/[:.]/g, '-');
    await mkdir(`${home}/runs`, { recursive: true });
    await mkdir(`${home}/logs`, { recursive: true });
    await writeFile(`${home}/runs/trigger-${runId}.json`, JSON.stringify({ runId, at, variants, cells, verdicts, trials }, null, 2));
    await appendFile(`${home}/logs/trigger.jsonl`, JSON.stringify({ runId, at, split, description, trials: config.trials, variants, cells, verdicts }) + '\n');
    console.log(`\ntrigger run ${runId}`);
    for (const v of variants) console.log(`${v.id.padEnd(14)} ${JSON.stringify(v.description)}`);
    console.log('');
    for (const c of cells.filter((x) => ['all', 'positives', 'negatives'].includes(x.scope)))
      console.log(`${c.model.padEnd(12)} ${c.variant.padEnd(14)} ${c.scope.padEnd(10)} ${c.rate.toFixed(2)} (n=${c.n})`);
    console.log('');
    for (const v of verdicts)
      console.log(`${v.model.padEnd(12)} ${v.clause.padEnd(11)} without ${v.withoutRate.toFixed(2)}  with ${v.withRate.toFixed(2)}  delta ${v.delta.toFixed(2)}  ${v.verdict}`);
    break;
  }
  case 'change': {
    const note = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')).join(' ');
    if (!note) throw new Error('usage: change <note describing the skill edit>');
    console.log(`logged change for skill ${await logChange(note, needSkill(), home)}`);
    break;
  }
  case 'compare': {
    const runs = await readRuns(home);
    if (runs.length < 2) throw new Error('need at least two runs to compare');
    console.log(compare(runs.at(-2)!, runs.at(-1)!));
    break;
  }
  default:
    console.log('usage: cli <analyze [runfile] | baseline [--models a,b] [--cases regex] [--trials n] [--cache file] | run [--models a,b] [--lines x,y] [--trials n] | trigger [--split tune|holdout] [--variants a,b] [--models a,b] [--trials n] | change <note> | compare>');
}
