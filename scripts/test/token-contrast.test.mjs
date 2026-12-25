import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const tokens = JSON.parse(readFileSync('tokens/design-tokens.json', 'utf8'));

const byCssName = new Map();
function indexTokens(node, trail = []) {
  if (!node || typeof node !== 'object') return;
  if ('$value' in node) {
    byCssName.set(`--${trail.join('-')}`, node);
    return;
  }
  for (const [key, val] of Object.entries(node)) {
    if (key.startsWith('$')) continue;
    indexTokens(val, [...trail, key]);
  }
}
indexTokens(tokens);

function resolveHex(refOrHex, mode, depth = 0) {
  assert.ok(depth < 8, `Token cycle while resolving ${refOrHex}`);
  if (typeof refOrHex === 'string' && refOrHex.startsWith('#')) return refOrHex;
  const match = /^\{([^}]+)\}$/.exec(refOrHex ?? '');
  assert.ok(match, `Unsupported token value: ${refOrHex}`);
  const cssName = `--${match[1].replaceAll('.', '-')}`;
  const node = byCssName.get(cssName);
  assert.ok(node, `Missing token ${match[1]} (${cssName})`);
  const raw = node.$extensions?.modes?.[mode] ?? node.$value;
  return resolveHex(raw, mode, depth + 1);
}

function hexToRgb(hex) {
  const clean = hex.slice(1);
  assert.equal(clean.length, 6, `Expected 6-digit hex, got ${hex}`);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a, b) {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const PAIRS = [
  ['on-srf', 'srf', 4.5],
  ['on-srf', 'srf-container-low', 4.5],
  ['on-srf', 'srf-container', 4.5],
  ['on-srf', 'srf-container-high', 4.5],
  ['on-srf-variant', 'srf', 4.5],
  ['on-srf-variant', 'srf-container-low', 4.5],
  ['inverse-on-srf', 'inverse-srf', 4.5],
  ['inverse-on-srf-subtle', 'inverse-srf', 4.5],
  ['on-error-container', 'error-container', 4.5],
  ['link', 'srf', 4.5],
  ['code-ink', 'srf-container-low', 4.5],
  ['error', 'srf', 3.0],
  ['on-srf-subtle', 'srf', 3.0],
  ['on-srf-container-low-subtle', 'srf-container-low', 3.0],
  ['code-ink-muted', 'srf-container-low', 3.0],
];

test('semantic ink/surface token pairs meet WCAG contrast floors in light and dark modes', () => {
  const failures = [];
  for (const mode of ['light', 'dark']) {
    for (const [fg, bg, minRatio] of PAIRS) {
      const fgHex = resolveHex(`{sys.color.${fg}}`, mode);
      const bgHex = resolveHex(`{sys.color.${bg}}`, mode);
      const ratio = contrastRatio(fgHex, bgHex);
      if (ratio < minRatio) {
        failures.push(`${mode}: ${fg} (${fgHex}) on ${bg} (${bgHex}) = ${ratio.toFixed(2)}:1 < ${minRatio}:1`);
      }
    }
  }
  assert.deepEqual(failures, []);
});
