import { expect, test, type Page } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const projectsDir = 'src/content/projects';
const caseStudy = readdirSync(projectsDir)
  .map((file) => JSON.parse(readFileSync(path.join(projectsDir, file), 'utf8')) as { slug?: string; stack?: string; layout?: string; status?: string })
  .find(({ slug, stack, layout, status }) => slug && stack !== 'legacy' && layout === 'case-study' && status === 'published')?.slug;

const firstGap = (page: Page) => page.evaluate(() => {
  const rect = (element: Element | null | undefined) => {
    const box = element?.getBoundingClientRect();
    return box && { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
  };
  const block = document.querySelector('#main-content [data-dev-project-drop-zone] > [data-dev-spacing-document]');
  const control = block?.querySelector<HTMLElement>(':scope > .dev-gap-toolbar');
  return {
    title: rect(document.querySelector('.case-study__heading')),
    block: rect(block),
    pill: rect(control?.querySelector('.dev-gap-toolbar__pill')),
    pageTop: control?.dataset.pageTop,
    near: control?.classList.contains('is-near-add') ?? false,
  };
});

const expectFirstGapBetweenTitleAndBlock = async (page: Page) => {
  const { title, block, pill, pageTop } = await firstGap(page);
  expect(pageTop).toBe('true');
  expect(pill!.top).toBeGreaterThanOrEqual(title!.bottom);
  expect(pill!.bottom).toBeLessThanOrEqual(block!.top);
  await page.mouse.move(0, 0);
  await expect.poll(async () => (await firstGap(page)).near).toBe(false);
  const x = (block!.left + block!.right) / 2;
  await page.mouse.move(x, (title!.bottom + block!.top) / 2, { steps: 8 });
  await page.waitForTimeout(300);
  await page.mouse.move(x + 1, (title!.bottom + block!.top) / 2);
  await expect.poll(async () => (await firstGap(page)).near).toBe(true);
};

test('the gap above the first block stays between the title and the block from Tablet to Mobile', async ({ page }) => {
  expect(caseStudy).toBeTruthy();
  await page.setViewportSize({ width: 720, height: 900 });
  await page.goto(`/${caseStudy}/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('vcd:dev-mode-request', { detail: { active: true } })));
  await expect(page.locator('html')).toHaveClass(/is-dev-mode/);
  await expectFirstGapBetweenTitleAndBlock(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectFirstGapBetweenTitleAndBlock(page);
});
