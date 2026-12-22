import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const SRC = new URL('../', import.meta.url);
const UNCLAMPED = /\bpow\(\s*1(?:\.0?)?\s*-(?!\s*clamp\()[^,;]*\bdot\(/g;

const unclamped = (code: string) => [...code.matchAll(UNCLAMPED)].map(m => code.slice(0, m.index).split('\n').length);

test('the check tells an unclamped fresnel base from a clamped one', () => {
  assert.deepEqual(unclamped('pow(1.0 - max(dot(n, v), 0.0), 3.0)'), [1]);
  assert.deepEqual(unclamped('\npow(1.-abs(dot(n,v)),3.)'), [2]);
  assert.deepEqual(unclamped('pow(max(1.0 - max(dot(n, v), 0.0), 0.0), 3.0)'), []);
  assert.deepEqual(unclamped('pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0)'), []);
  assert.deepEqual(unclamped('pow(1.0 - r, 1.6) * dot(n, v)'), []);
});

test('no shader raises an unclamped 1.0 - dot() to a power', () => {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  assert.ok(files.includes('world/environmentView.ts'));
  assert.deepEqual(files.flatMap(f => unclamped(readFileSync(new URL(f, SRC), 'utf8')).map(line => `${f}:${line}`)), []);
});
