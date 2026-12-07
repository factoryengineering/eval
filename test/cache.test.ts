import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cachedComplete } from '../src/cache.js';
import { runEval } from '../src/runner.js';
import type { ModelSpec } from '../src/types.js';

const spec: ModelSpec = { id: 'm', provider: 'mock', model: 'm' };

test('completion cache generates once per model, prompt and trial, and persists across instances', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'cache-')), 'c.jsonl');
  let calls = 0;
  const inner = async (_s: ModelSpec, _sys: string, p: string, n: number) => ({ text: `${p}#${n}#${++calls}`, inputTokens: 1, outputTokens: 1, estimated: true });
  const a = await cachedComplete(file, inner);
  const [x, y, z] = await Promise.all([a(spec, '', 'p', 0), a(spec, '', 'p', 0), a(spec, '', 'p', 1)]);
  assert.equal(x.text, y.text);
  assert.notEqual(x.text, z.text);
  assert.equal(calls, 2);
  const b = await cachedComplete(file, inner);
  assert.equal((await b(spec, '', 'p', 1)).text, z.text);
  await b(spec, '', 'q', 0);
  assert.equal(calls, 3);
  assert.equal(b.hits(), 1);
  assert.equal((await readFile(file, 'utf8')).trim().split('\n').length, 3);
});

test('completion cache records a final failure and replays it instead of retrying', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'cache-')), 'c.jsonl');
  let calls = 0;
  const inner = async (): Promise<never> => { calls++; throw new Error('boom'); };
  const a = await cachedComplete(file, inner);
  await assert.rejects(a(spec, '', 'p', 0), /boom/);
  await new Promise((r) => setTimeout(r, 50));
  const b = await cachedComplete(file, inner);
  await assert.rejects(b(spec, '', 'p', 0), /boom/);
  assert.equal(calls, 1);
});

test('retryErrors ignores a recorded failure, calls again and keeps the earlier line as history', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'cache-')), 'c.jsonl');
  let fail = true;
  const inner = async () => { if (fail) throw new Error('boom'); return { text: 'ok', inputTokens: 1, outputTokens: 1, estimated: true }; };
  const a = await cachedComplete(file, inner);
  await assert.rejects(a(spec, '', 'p', 0), /boom/);
  await new Promise((r) => setTimeout(r, 50));
  fail = false;
  const replay = await cachedComplete(file, inner);
  await assert.rejects(replay(spec, '', 'p', 0), /boom/);
  const retry = await cachedComplete(file, inner, { retryErrors: true });
  assert.equal((await retry(spec, '', 'p', 0)).text, 'ok');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await readFile(file, 'utf8')).trim().split('\n').length, 2);
  const later = await cachedComplete(file, inner, { retryErrors: true });
  assert.equal((await later(spec, '', 'p', 0)).text, 'ok');
  assert.equal(later.misses(), 0);
});

test('runEval reuses graded trials of an earlier run and only runs the rest', async () => {
  let calls = 0;
  const complete = async () => ({ text: 'Alpha', inputTokens: 1, outputTokens: 1, estimated: true, ...(++calls && {}) });
  const config = { skill: '', ids: '', cases: '', trials: 2, minDelta: 0.3, models: [spec] };
  const cases = [{ id: 'k', prompt: 'p', targets: ['a'], must: ['Alpha'] }];
  const skill = '- [a] Use Alpha.\n- [b] Use Beta.\n';
  const first = await runEval(config, skill, cases, complete);
  const done = first.trials.filter((t) => t.variant === 'with');
  const errored = { ...first.trials.find((t) => t.variant === 'without')!, failures: ['provider error: timeout'], pass: false };
  const before = calls;
  const second = await runEval(config, skill, cases, complete, undefined, undefined, 1, [...done, errored]);
  assert.equal(second.trials.length, first.trials.length);
  assert.equal(calls - before, 2, 'the 2 with trials are reused; the errored without trial and the other without trial are run');
});

test('runEval through the completion cache replays every completion of an earlier run', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'cache-')), 'c.jsonl');
  let calls = 0;
  const inner = async (_s: ModelSpec, _sys: string, p: string, n: number) => ({ text: `${p}#${n}#${++calls}`, inputTokens: 1, outputTokens: 1, estimated: true });
  const config = { skill: '', ids: '', cases: '', trials: 2, minDelta: 0.3, models: [spec] };
  const cases = [{ id: 'k', prompt: 'p', targets: ['a'], must: [] as string[] }];
  const first = await runEval(config, '- [a] A.\n- [b] B.\n', cases, await cachedComplete(file, inner));
  const generated = calls;
  assert.equal(generated, 4);
  const cache = await cachedComplete(file, inner);
  const second = await runEval(config, '- [a] A.\n- [b] B.\n', cases, cache);
  assert.equal(calls, generated);
  assert.equal(cache.misses(), 0);
  assert.equal(cache.hits(), generated);
  assert.deepEqual(second.trials.map((t) => t.output), first.trials.map((t) => t.output));
});
