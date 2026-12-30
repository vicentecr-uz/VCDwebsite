import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 840 } });

test('tapping the first move button reorders the heading without changing spacing', async ({ page }) => {
  await page.goto('/preview/gap-spacing');
  const blocks = page.locator('[data-reorder-demo-block]');
  const heading = page.locator('[data-block-kind="title"]');
  const image = page.locator('[data-block-kind="image"]');
  const gap = await image.evaluate(el => (el as HTMLElement).style.getPropertyValue('--demo-block-gap'));
  await heading.locator('[data-reorder-demo-move="down"]').tap();
  await expect(blocks.nth(1)).toHaveAttribute('data-block-kind', 'title');
  await expect(image).toHaveCSS('margin-top', '0px');
  await heading.locator('[data-reorder-demo-move="up"]').press('Enter');
  await expect(blocks.first()).toHaveAttribute('data-block-kind', 'title');
  expect(await image.evaluate(el => (el as HTMLElement).style.getPropertyValue('--demo-block-gap'))).toBe(gap);
});
