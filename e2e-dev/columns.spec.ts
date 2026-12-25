import { expect, test } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const projectsDir = 'src/content/projects';
const pageWithColumns = readdirSync(projectsDir)
  .map((file) => JSON.parse(readFileSync(path.join(projectsDir, file), 'utf8')) as { slug?: string; stack?: string; sections?: Array<{ type: string }> })
  .find(({ slug, stack, sections }) => slug && stack !== 'legacy' && sections?.some(({ type }) => type === 'columns'))?.slug;

test('a row and the first block inside it each have a drag handle of their own', async ({ page }) => {
  test.skip(!pageWithColumns, 'No local page uses columns.');
  await page.setViewportSize({ width: 1280, height: 1600 });
  await page.goto(`/${pageWithColumns}/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('vcd:dev-mode-request', { detail: { active: true } })));
  const row = page.locator('.project-columns').first();
  const block = row.locator('[data-block-container] > [data-dev-content-id]').first();
  await expect(block.locator('> .dev-section-drag-handle')).toBeAttached();
  await block.hover();
  for (const owner of [block, row]) {
    const handle = owner.locator('> .dev-section-drag-handle');
    await expect(handle).toHaveCSS('opacity', '1');
    expect(await handle.evaluate((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })).toBe(true);
  }
});
