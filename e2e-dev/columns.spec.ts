import { expect, test, type Page } from '@playwright/test';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const slug = 'sample-modern';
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

function sampleEditor(page: Page) {
  const block = (id: string) => page.locator(`[data-dev-content-id="${id}"]`).first();
  const field = (id: string) => block(id).locator('[data-dev-text-document]').first();
  const holdResponse = async (url: string) => {
    const held = Promise.withResolvers<void>();
    const ready = Promise.withResolvers<void>();
    await page.route(url, async (route) => {
      const response = await route.fetch();
      ready.resolve();
      await held.promise;
      await route.fulfill({ response });
    }, { times: 1 });
    return { pending: ready.promise, resume: held.resolve };
  };
  return { block, field, holdResponse };
}

async function withSample(page: Page, run: (editor: ReturnType<typeof sampleEditor>) => Promise<void>) {
  const file = path.join(projectsDir, `${slug}.json`);
  const original = readFileSync(`scripts/test/fixtures/content/${file}`, 'utf8');
  test.skip(!existsSync(file) || readFileSync(file, 'utf8') !== original, 'Requires the unmodified sample project.');
  const fixture = JSON.parse(original);
  fixture.sections.splice(2, 0, { type: 'bodyText', id: 'second', paragraphs: ['Second paragraph'] });
  writeFileSync(file, JSON.stringify(fixture));
  try {
    await page.setViewportSize({ width: 1280, height: 1800 });
    await page.goto(`/${slug}/`, { waitUntil: 'networkidle' });
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vcd:dev-mode-request', { detail: { active: true } })));
    await run(sampleEditor(page));
  } finally {
    writeFileSync(file, original);
  }
}

test('typing through a drop and its undo follows the block and survives Save', async ({ page }) => {
  await withSample(page, async ({ block, field, holdResponse }) => {
    const drop = await holdResponse('**/api/content-blocks');
    await block('copy').hover();
    await block('copy').locator('> .dev-section-drag-handle').hover();
    await page.mouse.down();
    await page.waitForTimeout(350);
    const box = (await block('second').boundingBox())!;
    await page.mouse.move(box.x + box.width - 4, box.y + box.height / 2);
    await expect(page.locator('.dev-block-drop-slot')).toBeVisible();
    await page.mouse.up();
    await drop.pending;
    await field('row-copy').fill('New typing');
    await field('second').fill('Another edit');
    await page.keyboard.press('End');
    drop.resume();
    await expect(page.locator('.project-columns')).toHaveCount(2);
    await expect(field('row-copy')).toHaveText('New typing');
    await expect(field('second')).toBeFocused();
    await page.keyboard.type('!');
    await expect(field('second')).toHaveText('Another edit!');
    await expect(field('row-copy')).toHaveClass(/is-dev-text-dirty/);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(field('second')).toHaveText('Another edit');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(field('row-copy')).toHaveText('Left column.');
    await expect(field('second')).toHaveText('Second paragraph');

    const refresh = await holdResponse(`**/${slug}/`);
    await page.keyboard.press('ControlOrMeta+z');
    await refresh.pending;
    await field('second').fill('Keep typing');
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    refresh.resume();
    await expect(page.locator('.project-columns')).toHaveCount(1);
    await expect(field('second')).toBeFocused();
    expect(await page.evaluate(() => window.getSelection()?.anchorOffset)).toBe(10);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(field('second')).toHaveText('Second paragraph');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(field('second')).toHaveText('Keep typing');
    await page.keyboard.type(' here');
    await expect(field('second')).toHaveText('Keep typing here');
    await page.keyboard.press('Alt+s');
    await expect(field('second')).not.toHaveClass(/is-dev-text-dirty/);
    await page.reload({ waitUntil: 'networkidle' });
    await expect(field('second')).toHaveText('Keep typing here');
    await expect(field('row-copy')).toHaveText('Left column.');
  });
});

test('Redo restores typing in a duplicate removed by a pending Undo', async ({ page }) => {
  await withSample(page, async ({ block, field, holdResponse }) => {
    await block('row').evaluate((element) => window.dispatchEvent(new CustomEvent('vcd:dev-section-duplicate-request', { detail: element })));
    const rows = page.locator('.project-columns');
    await expect(rows).toHaveCount(2);
    const copy = rows.nth(1).locator('[data-dev-text-document]').first();
    const id = await copy.evaluate((element) => element.closest<HTMLElement>('[data-dev-content-id]')!.dataset.devContentId!);
    expect(id).not.toBe('row-copy');

    const undo = await holdResponse('**/api/content-blocks');
    await page.keyboard.press('ControlOrMeta+z');
    await undo.pending;
    await field(id).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Draft');
    await expect(field(id)).toHaveText('Left column. Draft');
    undo.resume();
    await expect(rows).toHaveCount(1);
    await expect(field('row-copy')).toHaveText('Left column.');

    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(field(id)).toHaveText('Left column. Draft');
    await expect(field(id)).toHaveClass(/is-dev-text-dirty/);
    await expect(field('row-copy')).toHaveText('Left column.');
    await page.keyboard.press('Alt+s');
    await expect(field(id)).not.toHaveClass(/is-dev-text-dirty/);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(field(id)).toHaveText('Left column.');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(field(id)).toHaveText('Left column. Draft');
    await expect(field(id)).not.toHaveClass(/is-dev-text-dirty/);

    await field('row-copy').fill('Original edited independently');
    await page.keyboard.press('Alt+s');
    await expect(field('row-copy')).not.toHaveClass(/is-dev-text-dirty/);
    await page.reload({ waitUntil: 'networkidle' });
    await expect(field(id)).toHaveText('Left column. Draft');
    await expect(field('row-copy')).toHaveText('Original edited independently');
  });
});
