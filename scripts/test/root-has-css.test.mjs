import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const src = new URL('../../src/', import.meta.url);
const HAS = String.raw`:has\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)`;
const ROOT_HAS_EVERYTHING = new RegExp(String.raw`(?:html|body|:root)(?:[^\s,{}();]|\([^()]*\))*${HAS}[^\s,{}>+~]*\s+\*`, 'g');

const restylesEverything = (css) => css.match(ROOT_HAS_EVERYTHING) ?? [];

test('the check recognises a page-wide rule that hangs off :has() on the root', () => {
  assert.equal(restylesEverything('html:has(.avatar:popover-open) * { cursor: grabbing; }').length, 1);
  assert.equal(restylesEverything('body.is-dev:has(:is(.a, .b:not(.c))) * {}').length, 1);
  assert.equal(restylesEverything('html:has(.avatar:popover-open) .tools {}').length, 0);
  assert.equal(restylesEverything('html[data-dragging] * {}').length, 0);
});

test('no stylesheet restyles every element from :has() on the root', () => {
  const offenders = readdirSync(src, { recursive: true })
    .filter((file) => /\.(css|astro|ts)$/.test(file))
    .flatMap((file) => restylesEverything(readFileSync(new URL(file, src), 'utf8')).map((rule) => `${file}: ${rule}`));
  assert.deepEqual(offenders, []);
});
