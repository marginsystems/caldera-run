import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { REMIX } from './remix.config.ts';

const root = new URL('../', import.meta.url);
const guide = readFileSync(new URL('REMIX.md', root), 'utf8');
/** Everything in backticks outside the code blocks. */
const named = [...guide.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`\n]+)`/g)].map(m => m[1]!);
/** The files the guide tells the reader to create or download. */
const NEW = ['src/world/catModel.ts'];

test('the Arcade controls fit the listing and cover both input methods', () => {
  const { controls } = JSON.parse(readFileSync(new URL('openwebarcade.json', root), 'utf8'));
  assert.ok(controls.length <= 400, `controls exceed the Arcade limit (${controls.length}/400)`);
  for (const label of ['stick', 'WASD', 'arrows', 'orange diamond', 'Drill core', '7 highlands']) {
    assert.ok(controls.toLowerCase().includes(label.toLowerCase()), label);
  }
});

test('every file named in REMIX.md exists', () => {
  const files = named.filter(n => /^(src|public|build|cad|blender)\/[\w./-]*$/.test(n) || /^(LICENSE|[\w.-]+\.(md|html|jpg|json))$/.test(n));
  assert.ok(files.length > 25, `only ${files.length} files found in the guide`);
  assert.deepEqual(files.filter(f => !NEW.includes(f) && !existsSync(new URL(f, root))), []);
});

test('REMIX.md and the config file name the same values', () => {
  const inConfig = Object.entries(REMIX).flatMap(([part, values]) => Object.keys(values).map(key => `${part}.${key}`));
  const parts = Object.keys(REMIX).join('|');
  const inGuide = new Set(named.filter(n => new RegExp(`^(${parts})\\.\\w+$`).test(n)));
  assert.deepEqual([...inGuide].filter(n => !inConfig.includes(n)), [], 'named in the guide, missing in the config');
  assert.deepEqual(inConfig.filter(n => !inGuide.has(n)), [], 'in the config, missing in the guide');
});

test('the loading screen says who built the game and links there', () => {
  const page = readFileSync(new URL('index.html', root), 'utf8');
  const screen = page.slice(page.indexOf('<div id="boot-overlay">'), page.indexOf('<script>'));
  const maker = screen.match(/<a id="maker"[^>]*>[\s\S]*?<\/a>/)?.[0];
  assert.ok(maker, '#maker is gone from the loading screen in index.html');
  assert.equal(maker.replace(/<[^>]*>/g, ''), 'Built by Mergestorm');
  assert.match(maker, /href="https:\/\/mergestorm\.ai\//);
});
