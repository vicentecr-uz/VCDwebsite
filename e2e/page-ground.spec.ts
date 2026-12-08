import { expect, test } from '@playwright/test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const projectsDir = 'src/content/projects';
const caseStudy = readdirSync(projectsDir)
  .filter((file) => file.endsWith('.json'))
  .map((file) => JSON.parse(readFileSync(path.join(projectsDir, file), 'utf8')) as { slug?: string; status?: string })
  .find(({ slug, status }) => slug && status === 'published' && existsSync(path.join('dist', slug, 'index.html')))?.slug;

type TraceObject = { layer_id?: number; layer_name?: string; compositing_reason_ids?: string[]; bounds?: { width: number; height: number }; draw_info?: { is_solid_color?: boolean }; can_have_tilings_state?: { raster_source_solid_color?: boolean } };

for (const colorScheme of ['dark', 'light'] as const) {
  for (const route of ['/', `/${caseStudy}/`]) {
    test(`${colorScheme} ${route} paints the ground from a rasterised layer that covers the bounce area`, async ({ browser }) => {
      const context = await browser.newContext({ colorScheme, viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await browser.startTracing(page, { categories: ['disabled-by-default-cc.debug'] });
      await page.goto(route, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => getComputedStyle(document.getElementById('transition-overlay')!).opacity === '0');
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(300);
      const trace = JSON.parse((await browser.stopTracing()).toString()) as { traceEvents: { args?: { snapshot?: unknown } }[] };
      const objects: TraceObject[] = [];
      const collect = (value: unknown) => {
        if (Array.isArray(value)) return value.forEach(collect);
        if (!value || typeof value !== 'object') return;
        if ('layer_id' in value) objects.push(value as TraceObject);
        Object.values(value).forEach(collect);
      };
      trace.traceEvents.forEach((event) => collect(event.args?.snapshot));
      const groundLayer = objects.find(({ layer_name, compositing_reason_ids }) => layer_name?.endsWith(' ::before') && compositing_reason_ids?.includes('WillChangeTransform'));
      expect(groundLayer?.bounds?.height).toBeGreaterThan(900);
      const ground = objects.filter(({ layer_id }) => layer_id === groundLayer?.layer_id);
      expect(ground.some((entry) => entry.can_have_tilings_state)).toBe(true);
      expect(ground.filter((entry) => entry.can_have_tilings_state?.raster_source_solid_color).length).toBe(0);
      expect(ground.filter((entry) => entry.draw_info?.is_solid_color).length).toBe(0);
      await context.close();
    });
  }
}
