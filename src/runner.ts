import { withNotes } from './baseline.js';
import { grade, verdict } from './grade.js';
import { complete as realComplete } from './providers.js';
import { hashSkill, parseSkill, renderSkill } from './skill.js';
import type { Completion, Config, EvalCase, GradeNotes, LineResult, ModelSpec, RunSummary, Trial } from './types.js';

type Complete = (spec: ModelSpec, system: string, prompt: string, trial: number) => Promise<Completion>;

const isProviderError = (t: Trial) => t.failures.some((f) => f.startsWith('provider error'));
const rate = (xs: Trial[]) => {
  const answered = xs.filter((t) => !isProviderError(t));
  return answered.length ? answered.filter((t) => t.pass).length / answered.length : 0;
};

async function pool<T>(jobs: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const out = new Array<T>(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(Math.max(limit, 1), jobs.length) }, async () => {
    for (let i = next++; i < jobs.length; i = next++) out[i] = await jobs[i]!();
  }));
  return out;
}

export async function runEval(
  config: Config,
  skillSource: string,
  cases: EvalCase[],
  complete: Complete = realComplete,
  onTrial: (t: Trial) => void = () => {},
  gradeFn: (c: EvalCase, text: string, notes?: GradeNotes) => Promise<string[]> = async (c, text) => grade(c, text),
  concurrency = 1,
  prior: Trial[] = [],
): Promise<{ summary: RunSummary; trials: Trial[] }> {
  const { lines } = parseSkill(skillSource);
  const ids = new Set(lines.map((l) => l.id));
  for (const c of cases) for (const t of c.targets) if (!ids.has(t) && !config.monitorLines?.includes(t)) throw new Error(`case ${c.id} targets unknown line ${t}`);

  const tokens: RunSummary['tokens'] = {};
  const memo = new Map<string, Promise<Completion>>();
  const call = (spec: ModelSpec, c: EvalCase, omit: string | undefined, n: number) => {
    const key = `${spec.id}|${c.prompt}|${omit ?? '*'}|${n}`;
    let p = memo.get(key);
    if (!p) {
      p = complete(spec, renderSkill(skillSource, omit), c.prompt, n).then((r) => {
        const t = (tokens[spec.id] ??= { input: 0, output: 0, estimated: false, calls: 0 });
        t.input += r.inputTokens;
        t.output += r.outputTokens;
        t.estimated ||= r.estimated;
        t.calls++;
        return r;
      });
      p.catch(() => {});
      memo.set(key, p);
    }
    return p;
  };

  // One job per trial: completion (shared by prompt and variant through the memo), then grading. A provider failure is a trial of its own, excluded from every rate.
  const done = new Map<string, Trial>();
  for (const t of prior) if (!isProviderError(t)) done.set(`${t.model}|${t.line}|${t.variant}|${t.caseId}|${t.trial}`, t);
  const trialJob = (spec: ModelSpec, c: EvalCase, line: string, variant: 'with' | 'without', omit: string | undefined, n: number) => async (): Promise<Trial> => {
    const earlier = done.get(`${spec.id}|${line}|${variant}|${c.id}|${n}`);
    if (earlier) return earlier;
    let t: Trial;
    try {
      const r = await call(spec, c, omit, n);
      const notes: GradeNotes = { notes: [] };
      const failures = await gradeFn(c, r.text, notes);
      t = {
        model: spec.id, line, variant, caseId: c.id, trial: n, pass: failures.length === 0, failures,
        inputTokens: r.inputTokens, outputTokens: r.outputTokens, estimated: r.estimated, output: r.text, ...(c.api ? withNotes(notes) : {}),
      };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      t = { model: spec.id, line, variant, caseId: c.id, trial: n, pass: false, failures: [`provider error: ${message.split('\n')[0]!.slice(0, 200)}`], inputTokens: 0, outputTokens: 0, estimated: true, output: '' };
    }
    onTrial(t);
    return t;
  };

  const jobs: (() => Promise<Trial>)[] = [];
  const group = config.omitGroup;
  if (group) for (const g of group) if (!ids.has(g)) throw new Error(`omitGroup names unknown line ${g}`);
  const selected = group ? [] : lines.filter((l) => !config.lines || config.lines.includes(l.id));
  for (const spec of config.models)
    for (const line of selected)
      for (const c of cases.filter((x) => x.targets.includes(line.id)))
        for (let n = 0; n < config.trials; n++)
          for (const variant of ['without', 'with'] as const) jobs.push(trialJob(spec, c, line.id, variant, variant === 'without' ? line.id : undefined, n));
  if (group)
    for (const spec of config.models)
      for (const c of cases.filter((x) => x.targets.some((t) => group.includes(t))))
        for (let n = 0; n < config.trials; n++) jobs.push(trialJob(spec, c, `group:${group.join('+')}`, 'without', group.join(','), n));
  const runGuards = !group && (!config.lines || config.guards);
  if (runGuards)
    for (const spec of config.models)
      for (const c of cases.filter((x) => x.guard))
        for (let n = 0; n < config.trials; n++) jobs.push(trialJob(spec, c, '(guard)', 'with', undefined, n));

  const trials = await pool(jobs, concurrency);

  const guards: NonNullable<RunSummary['guards']> = [];
  if (runGuards)
    for (const spec of config.models)
      for (const c of cases.filter((x) => x.guard)) {
        const mine = trials.filter((t) => t.model === spec.id && t.line === '(guard)' && t.caseId === c.id);
        guards.push({ model: spec.id, caseId: c.id, rate: rate(mine), n: mine.filter((t) => !isProviderError(t)).length });
      }

  const results: LineResult[] = [];
  for (const spec of config.models) {
    for (const line of lines) {
      const mine = trials.filter((t) => t.model === spec.id && t.line === line.id);
      if (!mine.length) continue;
      const withRate = rate(mine.filter((t) => t.variant === 'with'));
      const withoutRate = rate(mine.filter((t) => t.variant === 'without'));
      results.push({
        model: spec.id, line: line.id, withRate, withoutRate, delta: withRate - withoutRate,
        verdict: verdict(withRate, withoutRate, config.minDelta),
      });
    }
  }

  const at = new Date().toISOString();
  const summary: RunSummary = {
    runId: at.replace(/[:.]/g, '-'), at, skillHash: hashSkill(renderSkill(skillSource)), trials: config.trials, lines: results, guards, tokens,
  };
  return { summary, trials };
}
