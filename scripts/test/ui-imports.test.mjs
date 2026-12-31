import { parse } from '@astrojs/compiler';
import { is, walkAsync } from '@astrojs/compiler/utils';
import { expect, test } from 'bun:test';
import { dirname, join, normalize } from 'node:path';

const ts = new Bun.Transpiler({ loader: 'ts' });
const tsx = new Bun.Transpiler({ loader: 'tsx' });

async function dependencies(file, source) {
  if (!file.endsWith('.astro')) return (/\.[jt]sx$/.test(file) ? tsx : ts).scanImports(source);
  const { ast } = await parse(source);
  const scripts = [];
  await walkAsync(ast, (node) => {
    if (is.frontmatter(node)) scripts.push(node.value);
    if (is.element(node) && node.name === 'script') {
      const type = node.attributes.find((attr) => attr.name === 'type')?.value.split(';')[0].trim().toLowerCase();
      if (type && !/^(?:module|(?:text|application)\/(?:javascript|ecmascript|typescript))$/.test(type)) return;
      for (const child of node.children) if (is.text(child)) scripts.push(child.value);
    }
  });
  return scripts.flatMap((script) => ts.scanImports(script));
}

async function featureImports(file, source) {
  const problems = [];
  for (const dep of await dependencies(file, source)) {
    const path = dep.path.split(/[?#]/)[0];
    const target = path.startsWith('.') ? join(dirname(file), path) : normalize(path.replace(/^\//, ''));
    if (/^src\/(?:pages|reports|components\/(?:project|reports))(?:\/|$)/.test(target)) {
      problems.push(`${file} imports ${target}. Pass data and actions from the feature instead.`);
    }
  }
  return problems;
}

test('shared controls compose peers without depending on pages, reports or project components', async () => {
  for (const directory of ['ui', 'base-ui']) {
    const files = [...new Bun.Glob(`src/components/${directory}/**/*.{astro,js,ts,jsx,tsx,mjs}`).scanSync()];
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(await featureImports(file, await Bun.file(file).text())).toEqual([]);
  }
});

test('check Astro frontmatter, browser scripts and TSX without matching comments or peer controls', async () => {
  const file = 'src/components/ui/Example.astro';
  const source = `---
import Button from './Button.astro';
import Project from '../project/Project.astro';
---
<Button />
<script type="application/json">{"label":"Ready"}</script>
<script type="module">void import('../../pages/preview?raw')</script>`;
  expect(await featureImports(file, source)).toHaveLength(2);
  expect(await featureImports(file, source.replace('../project/', './').replace('../../pages/', '../../lib/'))).toEqual([]);
  const island = 'src/components/base-ui/Example.tsx';
  expect(await featureImports(island, "export * from '../reports/Chart'")).toHaveLength(1);
  expect(await featureImports(island, "// import '../reports/Chart'\nexport const Child = () => <button />")).toEqual([]);
});
