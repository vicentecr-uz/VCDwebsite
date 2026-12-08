import { expect, test, type Page } from '@playwright/test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const projectsDir = 'src/content/projects';
const published = readdirSync(projectsDir)
  .filter((file) => file.endsWith('.json'))
  .map((file) => JSON.parse(readFileSync(path.join(projectsDir, file), 'utf8')) as { slug?: string; status?: string })
  .filter(({ slug, status }) => slug && status === 'published' && existsSync(path.join('dist', slug, 'index.html')))
  .map(({ slug }) => slug as string)
  .sort();
const caseStudy = published.find((slug) => !slug.includes('legacy')) ?? published[0];

const watchErrors = (page: Page) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
};

const waitSettled = async (page: Page) => {
  await expect
    .poll(async () => page.evaluate(() => {
      const transitioning = document.documentElement.hasAttribute('data-site-transition');
      const overlay = document.getElementById('transition-overlay');
      const overlayOpacity = overlay ? Number(getComputedStyle(overlay).opacity) : 0;
      return { transitioning, overlayOpacity };
    }), { timeout: 10_000 })
    .toEqual({ transitioning: false, overlayOpacity: 0 });
};

test('case study to home via backlink settles veil and transition state without errors', async ({ page }) => {
  expect(caseStudy).toBeTruthy();
  const errors = watchErrors(page);

  await page.goto(`/${caseStudy}/`, { waitUntil: 'load' });
  await page.waitForLoadState('networkidle');
  await waitSettled(page);

  const homeLink = page.locator('a[href="/"]:visible').first();
  await expect(homeLink).toBeVisible();
  await homeLink.click();

  await expect(page).toHaveURL(/\/$/);
  await waitSettled(page);

  const returnLink = page.locator(`a[href="/${caseStudy}"]:visible, a[href="/${caseStudy}/"]:visible`).first();
  if (await returnLink.count()) {
    await returnLink.click();
    await expect(page).toHaveURL(new RegExp(`/${caseStudy}/?$`));
    await waitSettled(page);
  }

  expect(errors).toEqual([]);
});

test('home and case study have no horizontal overflow', async ({ page }) => {
  expect(caseStudy).toBeTruthy();
  for (const route of ['/', `/${caseStudy}/`]) {
    await page.goto(route, { waitUntil: 'load' });
    await waitSettled(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  }
});
