import { expect, test } from '@playwright/test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const projectsDir = 'src/content/projects';
const caseStudy = readdirSync(projectsDir)
  .filter((file) => file.endsWith('.json'))
  .map((file) => JSON.parse(readFileSync(path.join(projectsDir, file), 'utf8')) as { slug?: string; status?: string })
  .find(({ slug, status }) => slug && status === 'published' && existsSync(path.join('dist', slug, 'index.html')))?.slug;

type TraceObject = { layer_id?: number; draw_info?: { is_solid_color?: boolean }; can_have_tilings_state?: { raster_source_solid_color?: boolean } };

for (const colorScheme of ['dark', 'light'] as const) {
  for (const route of ['/', `/${caseStudy}/`]) {
    test(`${colorScheme} ${route} rasterises the page ground instead of drawing flat colour tiles`, async ({ browser }) => {
      const context = await browser.newContext({ colorScheme, viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await browser.startTracing(page, { categories: ['disabled-by-default-cc.debug'] });
      await page.goto(route, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => getComputedStyle(document.getElementById('transition-overlay')!).opacity === '0');
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      for (let y = 0; y <= height; y += 450) {
        await page.evaluate((top) => scrollTo(0, top), y);
        await page.waitForTimeout(100);
      }
      const trace = JSON.parse((await browser.stopTracing()).toString()) as { traceEvents: { args?: { snapshot?: unknown } }[] };
      const cdp = await context.newCDPSession(page);
      const layers = await new Promise<{ layerId: string }[]>((resolve) => {
        cdp.on('LayerTree.layerTreeDidChange', ({ layers }) => layers && resolve(layers));
        void cdp.send('LayerTree.enable');
      });
      const reasons = await Promise.all(layers.map(({ layerId }) => cdp.send('LayerTree.compositingReasons', { layerId })));
      const rootLayer = Number(layers[reasons.findIndex(({ compositingReasons }) => compositingReasons.some((reason) => reason.includes('rootScroller')))]?.layerId);
      expect(rootLayer).toBeGreaterThan(0);

      const root: TraceObject[] = [];
      const collect = (value: unknown) => {
        if (Array.isArray(value)) return value.forEach(collect);
        if (!value || typeof value !== 'object') return;
        if ((value as TraceObject).layer_id === rootLayer) root.push(value as TraceObject);
        Object.values(value).forEach(collect);
      };
      trace.traceEvents.forEach((event) => collect(event.args?.snapshot));
      expect(root.some((entry) => entry.can_have_tilings_state)).toBe(true);
      expect(root.filter((entry) => entry.can_have_tilings_state?.raster_source_solid_color).length).toBe(0);
      expect(root.filter((entry) => entry.draw_info?.is_solid_color).length).toBe(0);
      await context.close();
    });
  }
}
