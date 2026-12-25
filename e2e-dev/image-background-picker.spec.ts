import { expect, test } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const projectsDir = 'src/content/projects';
const caseStudy = readdirSync(projectsDir)
  .map((file) => JSON.parse(readFileSync(path.join(projectsDir, file), 'utf8')) as { slug?: string; stack?: string; layout?: string; status?: string })
  .find(({ slug, stack, layout, status }) => slug && stack !== 'legacy' && layout === 'case-study' && status === 'published')?.slug;

test('the image background picker keeps its styles in the canvas shell', async ({ page }) => {
  expect(caseStudy).toBeTruthy();
  await page.goto(`/dev/canvas/on?to=/${caseStudy}/`, { waitUntil: 'networkidle' });
  const frame = page.frame({ name: 'vcd-canvas' })!;
  await frame.waitForLoadState('networkidle');
  await frame.evaluate(() => window.dispatchEvent(new CustomEvent('vcd:dev-mode-request', { detail: { active: true } })));

  const panel = page.locator('[data-canvas-chrome] [data-dev-panel-key="image"]');
  await expect(panel).toBeAttached();
  const trigger = frame.locator('[data-dev-image-target]:not([data-dev-listing-cover]) [data-dev-edit-trigger="image"]').first();
  await trigger.evaluate((button: HTMLButtonElement) => button.click());

  const swatch = panel.locator('[data-crop-background-swatch]');
  await expect(swatch).toBeVisible();
  await swatch.evaluate((button: HTMLButtonElement) => button.click());

  const dialog = panel.locator('color-picker dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[part="area"]')).toBeVisible();
  await expect(dialog.locator('[part="area"]')).toHaveCSS('position', 'relative');
  await expect(dialog.locator('[part="info"]')).toHaveCSS('display', 'none');
});
