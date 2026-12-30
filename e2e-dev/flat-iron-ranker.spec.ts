import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, viewport: { width: 390, height: 840 } });

test.beforeEach(async ({ page }) => {
  await page.route('https://flatironsteak.co.uk/**', route => route.abort());
  await page.goto('/flat-iron-ranker');
});

test('tap and keyboard moves retain focus, update the summary and persist', async ({ page }) => {
  const items = page.locator('.rank-item');
  const first = items.first();
  const id = await first.getAttribute('data-id');
  await page.locator('#btn-reveal-all').click();
  const name = await items.nth(1).locator('.card__name span').first().innerText();
  await expect(first.locator('[data-move="up"]')).toBeDisabled();
  await first.locator('[data-move="down"]').tap();
  await expect(items.nth(1)).toHaveAttribute('data-id', id!);
  await expect(items.nth(1).locator('[data-move="down"]')).toBeFocused();
  await expect(page.locator('#summary-list li').first()).toContainText(name);
  await page.reload();
  await expect(items.nth(1)).toHaveAttribute('data-id', id!);
  await items.nth(1).locator('[data-move="up"]').press('ArrowUp');
  await expect(first).toHaveAttribute('data-id', id!);
  await expect(first.locator('[data-move="down"]')).toBeFocused();
  await expect(page.locator('#rank-status')).toContainText('rank 1 of');
});

test('a cancelled drag restores scrolling and leaves the next drag usable', async ({ page }) => {
  const root = page.locator('html');
  const handle = page.locator('.drag-handle').first();
  const items = page.locator('.rank-item');
  const id = await items.first().getAttribute('data-id');
  const begin = async () => {
    await handle.hover();
    await page.mouse.down();
    await page.mouse.move(340, 300, { steps: 4 });
    await expect(root).toHaveClass(/is-rank-reorder-dragging/);
  };
  await begin();
  await page.dispatchEvent('html', 'pointercancel', { pointerId: 2 });
  await expect(root).toHaveClass(/is-rank-reorder-dragging/);
  await page.dispatchEvent('html', 'pointercancel', { pointerId: 1 });
  await page.mouse.up();
  await expect(root).not.toHaveClass(/is-rank-reorder-dragging/);
  await expect(items.first()).toHaveAttribute('data-id', id!);
  await begin();
  await page.mouse.up();
  await expect(root).not.toHaveClass(/is-rank-reorder-dragging/);
  await expect(page.locator('.rank-lift-backdrop, .is-rank-lifted-session')).toHaveCount(0);
});
