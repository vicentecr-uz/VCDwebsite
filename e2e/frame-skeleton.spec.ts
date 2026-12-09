import { expect, test } from '@playwright/test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const projectsDir = 'src/content/projects';
const caseStudy = readdirSync(projectsDir)
  .filter((file) => file.endsWith('.json'))
  .map((file) => JSON.parse(readFileSync(path.join(projectsDir, file), 'utf8')) as { slug?: string; status?: string })
  .find(({ slug, status }) => slug && status === 'published' && existsSync(path.join('dist', slug, 'index.html')))?.slug;

const frames = [
  { name: 'case-study grid frame', from: [864, 540], to: [424, 318] },
  { name: 'case-study lead frame', from: [424, 318], to: [864, 540] },
  { name: 'desktop stage', from: [100, 60], to: [864, 648] },
  { name: 'mobile stage', from: [864, 648], to: [346, 216] },
  { name: 'tall frame', from: [700, 300], to: [300, 700] },
];
const tolerance = 3;

for (const colorScheme of ['light', 'dark'] as const) {
  test(`${colorScheme} skeleton band sweeps without a seam when its frame resizes mid-sweep`, async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium');
    const context = await browser.newContext({ colorScheme, viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(`/${caseStudy}/`, { waitUntil: 'load' });
    await page.waitForFunction(() => getComputedStyle(document.getElementById('transition-overlay')!).opacity === '0');
    for (const { name, from, to } of frames) {
      await page.evaluate(({ from, to }) => {
        document.getElementById('skeleton-probe')?.remove();
        const host = document.createElement('div');
        host.id = 'skeleton-probe';
        host.style.cssText = 'position: fixed; inset: 0; z-index: 2147483647; background: var(--sys-color-srf)';
        host.innerHTML = `<style>#skeleton-probe .frame-skeleton::before { display: none }</style><div style="position: absolute; left: 0; top: 0; width: ${from[0]}px; height: ${from[1]}px; overflow: hidden"><span class="frame-skeleton" data-instant style="inset: 0"></span></div>`;
        document.body.append(host);
        setTimeout(() => Object.assign((host.lastElementChild as HTMLElement).style, { width: `${to[0]}px`, height: `${to[1]}px` }), 150);
      }, { from, to });
      await page.waitForTimeout(250);
      let sweep = 0;
      for (let sample = 0; sample < 8; sample++) {
        const shot = await page.screenshot({ clip: { x: 0, y: 0, width: to[0], height: to[1] } });
        const { data, info } = await sharp(shot).greyscale().raw().toBuffer({ resolveWithObject: true });
        let [jump, darkest, lightest] = [0, 255, 0];
        for (let y = 0; y < info.height - 1; y++) {
          for (let x = 0; x < info.width - 1; x++) {
            const here = data[y * info.width + x];
            [darkest, lightest] = [Math.min(darkest, here), Math.max(lightest, here)];
            jump = Math.max(jump, Math.abs(here - data[y * info.width + x + 1]), Math.abs(here - data[(y + 1) * info.width + x]));
          }
        }
        sweep = Math.max(sweep, lightest - darkest);
        expect(jump, `${name}, sample ${sample}`).toBeLessThanOrEqual(tolerance);
        await page.waitForTimeout(211);
      }
      expect(sweep, `${name} shows the band`).toBeGreaterThan(8);
    }
    await context.close();
  });
}
