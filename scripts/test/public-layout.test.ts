import { expect, test } from 'bun:test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkPublicLayout } from '../check-production-output.mjs';

async function dist(pages: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), 'public-layout-'));
  for (const [path, html] of Object.entries(pages)) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), html);
  }
  return root;
}

async function check(pages: Record<string, string>) {
  const root = await dist(pages);
  try { return await checkPublicLayout(root); } finally { await rm(root, { recursive: true, force: true }); }
}

const page = '<div data-site-page="writeup"></div>';

test('accepts pages on the site layout and exempt routes', async () => {
  await check({
    'index.html': page,
    'about/index.html': '<meta http-equiv="refresh" content="0;url=/">',
    'preview/demo/index.html': '<main></main>',
    'reports/prototypes/a/index.html': '<main></main>',
    'sabi/index.html': '<header class="site-header"></header>',
  });
});

test('rejects the legacy header', async () => {
  await expect(check({ '404.html': `${page}<header class="site-header site-header--nav-menu"></header>` })).rejects.toThrow(/404\.html: legacy site header/);
});

test('rejects public pages without data-site-page', async () => {
  await expect(check({ 'analytics/index.html': '<main></main>' })).rejects.toThrow(/missing data-site-page/);
});
