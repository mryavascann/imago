// src/ must run in a browser bundle: no Node-only modules or globals. Reference files are imported from src/
// too, so they are checked the same way (only the ones src/ actually loads).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SRC = new URL('../src/', import.meta.url);
const LOADED_REFERENCE = ['../reference/huy-cekirdek.mjs', '../reference/huy-genler.mjs'];
const FORBIDDEN = [/from\s+['"]node:/, /from\s+['"](fs|path|os|url|crypto|child_process)['"]/, /\brequire\(/, /\bprocess\./, /\bBuffer\b/, /\b__dirname\b/];

test('src/ and the reference modules it loads use no Node-only APIs', () => {
  const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.js')).map((f) => new URL(f, SRC));
  files.push(...LOADED_REFERENCE.map((p) => new URL(p, SRC)));
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    for (const re of FORBIDDEN) assert.equal(re.test(text), false, `${f.pathname}: ${re}`);
  }
});
