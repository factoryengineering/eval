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
