import { expect, test, type Frame, type Page } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const projectsDir = 'src/content/projects';
const caseStudy = readdirSync(projectsDir)
  .map((file) => JSON.parse(readFileSync(path.join(projectsDir, file), 'utf8')) as { slug?: string; stack?: string; layout?: string; status?: string })
  .find(({ slug, stack, layout, status }) => slug && stack !== 'legacy' && layout === 'case-study' && status === 'published')?.slug;

const firstGap = (frame: Frame) => frame.evaluate(() => {
  const rect = (element: Element | null | undefined) => {
    const box = element?.getBoundingClientRect();
    return box && { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
  };
  const block = document.querySelector('#main-content [data-dev-project-drop-zone] > [data-dev-spacing-document]');
  const control = block?.querySelector<HTMLElement>(':scope > .dev-gap-toolbar');
  const pill = control?.querySelector<HTMLElement>('.dev-gap-toolbar__pill');
  return {
    viewport: innerWidth,
    title: rect(document.querySelector('.case-study__heading')),
    block: rect(block),
    pill: rect(pill),
    overflow: pill ? pill.scrollWidth - pill.clientWidth : Infinity,
    pageTop: control?.dataset.pageTop,
    near: control?.classList.contains('is-near-add') ?? false,
  };
});

const expectFirstGapFits = async (frame: Frame) => {
  const { viewport, title, block, pill, overflow, pageTop } = await firstGap(frame);
  expect(pageTop).toBe('true');
  const pillCenter = (pill!.top + pill!.bottom) / 2;
  expect(pillCenter).toBeGreaterThanOrEqual(title!.bottom);
  expect(pillCenter).toBeLessThanOrEqual(block!.top);
  expect(pill!.left).toBeGreaterThanOrEqual(0);
  expect(pill!.right).toBeLessThanOrEqual(viewport);
  expect(overflow).toBeLessThanOrEqual(0);
};

const hoverFirstGap = async (page: Page, frame: Frame) => {
  const offset = frame === page.mainFrame() ? { x: 0, y: 0 } : (await page.locator('iframe[name="vcd-canvas"]').boundingBox())!;
  const { title, block } = await firstGap(frame);
  const x = offset.x + (block!.left + block!.right) / 2;
  const y = offset.y + (title!.bottom + block!.top) / 2;
  await page.mouse.move(0, 0);
  await expect.poll(async () => (await firstGap(frame)).near).toBe(false);
  await page.mouse.move(x, y, { steps: 8 });
  await page.waitForTimeout(300);
  await page.mouse.move(x + 1, y);
  await expect.poll(async () => (await firstGap(frame)).near).toBe(true);
};

const checkFirstGap = async (page: Page, frame: Frame) => {
  await expectFirstGapFits(frame);
  await hoverFirstGap(page, frame);
  const toolbar = frame.locator('#main-content [data-dev-project-drop-zone] > [data-dev-spacing-document]').first().locator('> .dev-gap-toolbar');
  await toolbar.locator('.dev-spacing-control__btn:not(.is-active)').last().click();
  await expect(toolbar.locator('.dev-spacing-control__reset')).toBeVisible();
  await expectFirstGapFits(frame);
};

const enterEdit = async (frame: Frame) => {
  await frame.evaluate(() => window.dispatchEvent(new CustomEvent('vcd:dev-mode-request', { detail: { active: true } })));
  await expect(frame.locator('html')).toHaveClass(/is-dev-mode/);
};

test.beforeEach(() => expect(caseStudy).toBeTruthy());

test('the first gap sits between the title and the first block and fits from Tablet to Mobile', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 900 });
  await page.goto(`/${caseStudy}/`, { waitUntil: 'networkidle' });
  await enterEdit(page.mainFrame());
  await checkFirstGap(page, page.mainFrame());
  await page.reload({ waitUntil: 'networkidle' });
  await enterEdit(page.mainFrame());
  await page.setViewportSize({ width: 390, height: 844 });
  await checkFirstGap(page, page.mainFrame());
});

test('the first gap sits between the title and the first block and fits in the canvas phone frame', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/dev/canvas/on?to=/${caseStudy}/`, { waitUntil: 'networkidle' });
  const frame = page.frame({ name: 'vcd-canvas' })!;
  await frame.waitForLoadState('networkidle');
  await enterEdit(frame);
  await page.keyboard.press('Alt+Digit2');
  await expect.poll(async () => (await firstGap(frame)).viewport).toBeLessThan(56 * 16);
  await expectFirstGapFits(frame);
  await page.keyboard.press('Alt+Digit3');
  await expect.poll(async () => (await firstGap(frame)).viewport).toBeLessThanOrEqual(40 * 16);
  await checkFirstGap(page, frame);
});
