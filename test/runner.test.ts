import assert from 'node:assert/strict';
import { test } from 'node:test';
import { grade } from '../src/grade.js';
import { runEval } from '../src/runner.js';
import { annotate, parseSkill, renderSkill } from '../src/skill.js';
import { compare } from '../src/store.js';
import type { Config, EvalCase } from '../src/types.js';

const skill = '# s\n- [a] Use `Alpha()`.\n- [b] Use `Beta()`.\n';
const cases: EvalCase[] = [{ id: 'c', prompt: 'p', targets: ['a'], must: ['Alpha'] }];
const config: Config = { skill: '', ids: '', cases: '', trials: 2, minDelta: 0.3, models: [{ id: 'm', provider: 'mock', model: 'm' }] };

test('runEval grades trials concurrently, records a provider failure as its own trial and leaves it out of every rate', async () => {
  let running = 0;
  let peak = 0;
  const complete = async (_m: unknown, system: string, _p: string, n: number) => {
    if (n === 1 && !system.includes('Alpha')) throw new Error('timeout after 300 s');
    return { text: system.includes('Alpha') ? 'Alpha' : 'none', inputTokens: 1, outputTokens: 1, estimated: true };
  };
  const gradeFn = async (c: EvalCase, text: string) => {
    peak = Math.max(peak, ++running);
    await new Promise((r) => setTimeout(r, 20));
    running--;
    return grade(c, text);
  };
  const { summary, trials } = await runEval({ ...config, trials: 4 }, skill, cases, complete, undefined, gradeFn, 4);
  assert.ok(peak > 1, 'grading ran concurrently');
  const failed = trials.filter((t) => t.failures[0]?.startsWith('provider error'));
  assert.equal(failed.length, 1);
  assert.equal(failed[0]!.variant, 'without');
  assert.equal(summary.lines[0]!.withoutRate, 0);
  assert.equal(summary.lines[0]!.withRate, 1);
});

test('runEval runs the guards only without --lines, or when asked for next to them', async () => {
  const guard: EvalCase = { id: 'g', prompt: 'q', targets: [], must: ['Alpha'], guard: true };
  const complete = async () => ({ text: 'Alpha', inputTokens: 1, outputTokens: 1, estimated: true });
  const all = await runEval(config, skill, [...cases, guard], complete);
  assert.equal(all.summary.guards!.length, 1);
  const only = await runEval({ ...config, lines: ['a'] }, skill, [...cases, guard], complete);
  assert.equal(only.summary.guards!.length, 0);
  const guardsOnly = await runEval({ ...config, lines: ['none'], guards: true }, skill, [...cases, guard], complete);
  assert.equal(guardsOnly.summary.guards!.length, 1);
  assert.equal(guardsOnly.trials.filter((t) => t.line !== '(guard)').length, 0);
});

test('parseSkill finds ids and renderSkill omits/strips them', () => {
  assert.deepEqual(parseSkill(skill).lines.map((l) => l.id), ['a', 'b']);
  assert.equal(renderSkill(skill, 'a').includes('Alpha'), false);
  assert.equal(renderSkill(skill).includes('[a]'), false);
});

test('runEval with omitGroup runs one without arm per case targeting a group line, with the whole group removed and no guards', async () => {
  const systems: string[] = [];
  const complete = async (_m: unknown, system: string) => {
    systems.push(system);
    return { text: 'x', inputTokens: 1, outputTokens: 1, estimated: true };
  };
  const two: EvalCase[] = [...cases, { id: 'd', prompt: 'q', targets: ['b'], must: [] }, { id: 'e', prompt: 'r', targets: [], must: [], guard: true }];
  const { trials } = await runEval({ ...config, trials: 2, omitGroup: ['a', 'b'] }, skill, two, complete);
  assert.equal(trials.length, 4);
  assert.deepEqual([...new Set(trials.map((t) => `${t.line}/${t.variant}`))], ['group:a+b/without']);
  assert.ok(systems.every((s) => !s.includes('Alpha') && !s.includes('Beta')));
});

test('renderSkill omits several lines given a comma-separated list', () => {
  const out = renderSkill(skill, 'a,b');
  assert.equal(out.includes('Alpha'), false);
  assert.equal(out.includes('Beta'), false);
});

test('annotate tags clean bullets from the sidecar and renders back to the exact shipped text', () => {
  const clean = '# s\n- Use `Alpha()`.\n- Use `Beta()`.\n';
  const ids = { a: 'Use `Alpha()`.', b: 'Use `Beta()`.' };
  const tagged = annotate(clean, ids);
  assert.deepEqual(parseSkill(tagged).lines.map((l) => l.id), ['a', 'b']);
  assert.equal(renderSkill(tagged), clean);
  assert.equal(renderSkill(tagged, 'a'), '# s\n- Use `Beta()`.\n');
});

test('a bullet may carry an indented block that is parsed, tagged, omitted and rendered with it', () => {
  const clean = '# s\n- Use `Alpha()`; copy this helper:\n  ```csharp\n  static int Beta() => 1;\n  ```\n- Use `Gamma()`.\n';
  const ids = { a: 'Use `Alpha()`; copy this helper:\n```csharp\nstatic int Beta() => 1;\n```', g: 'Use `Gamma()`.' };
  const tagged = annotate(clean, ids);
  assert.deepEqual(parseSkill(tagged).lines.map((l) => [l.id, l.text]), [['a', ids.a], ['g', ids.g]]);
  assert.equal(renderSkill(tagged), clean);
  assert.equal(renderSkill(tagged, 'a'), '# s\n- Use `Gamma()`.\n');
  assert.equal(renderSkill(tagged, 'g'), '# s\n- Use `Alpha()`; copy this helper:\n  ```csharp\n  static int Beta() => 1;\n  ```\n');
  assert.throws(() => annotate(clean, { a: 'Use `Alpha()`; copy this helper:', g: ids.g }), /no id for skill line/);
});

test('annotate fails loudly when the skill and sidecar drift apart', () => {
  assert.throws(() => annotate('- Use X.\n- Extra.\n', { x: 'Use X.' }), /no id for skill line: Extra\./);
  assert.throws(() => annotate('- Use X.\n', { x: 'Use X.', y: 'Gone.' }), /id y not found in skill/);
});

test('grade reports missing and forbidden patterns', () => {
  const c: EvalCase = { id: 'x', prompt: '', targets: [], must: ['A'], mustNot: ['B'] };
  assert.deepEqual(grade(c, 'AB'), ['forbidden /B/']);
  assert.deepEqual(grade(c, ''), ['missing /A/']);
});

test('grade checks only fenced code when present, so prose mentions do not count', () => {
  const c: EvalCase = { id: 'x', prompt: '', targets: [], must: ['A'], mustNot: ['B'] };
  assert.deepEqual(grade(c, 'I avoided B.\n```csharp\nA\n```'), []);
  assert.deepEqual(grade(c, 'text\n```csharp\nA B\n```'), ['forbidden /B/']);
  assert.deepEqual(grade(c, 'A\nB'), ['forbidden /B/']);
});

test('runEval marks a line load-bearing when removing it breaks the case', async () => {
  const fake = async (_s: unknown, system: string) => ({
    text: system.includes('Alpha') ? 'Alpha' : 'nope', inputTokens: 10, outputTokens: 2, estimated: false,
  });
  const { summary } = await runEval(config, skill, cases, fake);
  assert.equal(summary.lines.length, 1);
  assert.equal(summary.lines[0]!.verdict, 'load-bearing');
  assert.equal(summary.lines[0]!.delta, 1);
  assert.equal(summary.tokens.m!.calls, 4);
});

test('guard cases run with the full skill and never affect line deltas', async () => {
  const fake = async (_s: unknown, system: string) => ({
    text: system.includes('Alpha') ? 'Alpha' : 'nope', inputTokens: 10, outputTokens: 2, estimated: false,
  });
  const guard: EvalCase = { id: 'g', prompt: 'p', targets: [], guard: true, must: ['Alpha'] };
  const { summary, trials } = await runEval(config, skill, [...cases, guard], fake);
  assert.equal(summary.lines[0]!.delta, 1);
  assert.deepEqual(summary.guards, [{ model: 'm', caseId: 'g', rate: 1, n: 2 }]);
  assert.equal(trials.filter((t) => t.line === '(guard)').length, 2);
  const filtered = await runEval({ ...config, lines: ['a'] }, skill, [...cases, guard], fake);
  assert.equal(filtered.summary.guards?.length ?? 0, 0);
});

test('runEval rejects cases targeting unknown lines', async () => {
  await assert.rejects(runEval(config, skill, [{ ...cases[0]!, targets: ['zzz'] }]), /unknown line/);
});

test('compare reports token deltas', async () => {
  const fake = async () => ({ text: '', inputTokens: 10, outputTokens: 2, estimated: false });
  const a = (await runEval(config, skill, cases, fake)).summary;
  const b = structuredClone(a);
  b.tokens.m!.input += 5;
  assert.match(compare(a, b), /input \+5/);
});
