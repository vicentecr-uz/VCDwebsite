import { expect, test, type Page } from '@playwright/test';

const opacity = { value: 60, min: 0, max: 100 };

async function track(page: Page) {
  await page.goto('/dev/range-field', { waitUntil: 'networkidle' });
  const input = page.locator('#probe-range-opacity');
  await input.scrollIntoViewIfNeeded();
  await expect(input).toHaveAttribute('aria-valuetext', `${opacity.value}%`);
  const box = (await input.boundingBox())!;
  const perPixel = (opacity.max - opacity.min) / (box.width - 16);
  const y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, at = y) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: at }] });
  return { input, box, perPixel, y, touch };
}

test('a mouse click keeps the value, a drag moves it by distance, and clicking the value opens typing', async ({ page }) => {
  const { input, box, perPixel, y } = await track(page);
  await page.mouse.click(box.x + box.width * 0.3, y);
  await expect(input).toHaveValue(String(opacity.value));
  await expect(input).toBeFocused();
  const start = box.x + box.width * 0.8;
  await page.mouse.move(start, y);
  await page.mouse.down();
  await page.mouse.move(start - 60, y, { steps: 6 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  const dragged = Math.round(opacity.value - 60 * perPixel);
  await expect(input).toHaveValue(String(dragged));
  await page.mouse.click(box.x + 20, y);
  await page.keyboard.type('41');
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('41');
});

test.describe('touch at 390px', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('a tap keeps the value', async ({ page }) => {
    const { input, box, y } = await track(page);
    await page.touchscreen.tap(box.x + box.width * 0.3, y);
    await page.waitForTimeout(300);
    await expect(input).toHaveValue(String(opacity.value));
  });

  test('a swipe moves the value by distance from where it was', async ({ page }) => {
    const { input, box, perPixel, touch } = await track(page);
    const start = box.x + box.width * 0.8;
    await touch('touchStart', start);
    for (let i = 1; i <= 6; i++) await touch('touchMove', start - i * 10);
    await page.waitForTimeout(150);
    await touch('touchEnd', start - 60);
    await page.waitForTimeout(300);
    await expect(input).toHaveValue(String(Math.round(opacity.value - 60 * perPixel)));
    await expect(input).toHaveAttribute('aria-valuetext', `${Math.round(opacity.value - 60 * perPixel)}%`);
  });

  test('a flick coasts on after release', async ({ page }) => {
    const { input, box, perPixel, touch } = await track(page);
    const start = box.x + box.width * 0.8;
    await touch('touchStart', start);
    for (let i = 1; i <= 5; i++) {
      await touch('touchMove', start - i * 10);
      await page.waitForTimeout(16);
    }
    await touch('touchEnd', start - 50);
    const resting = Math.round(opacity.value - 50 * perPixel);
    await expect.poll(async () => Number(await input.inputValue())).toBeLessThan(resting - 3);
  });

  test('a vertical swipe over the slider scrolls the page and keeps the value', async ({ page }) => {
    const { input, box, y, touch } = await track(page);
    const x = box.x + box.width * 0.5;
    const before = await page.evaluate(() => scrollY);
    await touch('touchStart', x, y);
    for (let i = 1; i <= 8; i++) await touch('touchMove', x, y - i * 20);
    await touch('touchEnd', x, y - 160);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before + 50);
    await expect(input).toHaveValue(String(opacity.value));
  });

  test('the keyboard still moves the slider', async ({ page }) => {
    const { input } = await track(page);
    await input.focus();
    await page.keyboard.press('ArrowRight');
    await expect(input).toHaveValue(String(opacity.value + 1));
    await page.keyboard.press('Shift+ArrowLeft');
    await expect(input).toHaveValue(String(opacity.value - 9));
  });
});
