import { expect, test } from 'bun:test';
import { slicingSinks } from '../check-test-slicing.mjs';

const scriptUrl = ['data', 'text/javascript'].join(':');

test('flags every way a test can run code built from text', () => {
  const code = [
    "import vm from 'node:vm';",
    "const a = new Function('return 1');",
    "const b = Function('return 2');",
    "eval('3');",
    `const c = \`${scriptUrl},\${a}\`;`,
    'await import(`blob:${b}`);',
  ].join('\n');
  expect(slicingSinks(code, 'x.test.ts')).toEqual([
    '1: node:vm',
    '2: Function()',
    '3: Function()',
    '4: eval()',
    '5: a JavaScript data: URL',
    '6: import() of a blob: URL',
  ]);
});

test('leaves real imports and ordinary data URLs alone', () => {
  const code = [
    "import { mount } from '../../src/scripts/header';",
    "const mod = await import('../../src/lib/crop');",
    "const img = 'data:image/svg+xml,<svg/>';",
    'const jsx = <div />;',
  ].join('\n');
  expect(slicingSinks(code, 'x.test.jsx')).toEqual([]);
});
