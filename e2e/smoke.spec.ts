import { expect, test, type Page } from '@playwright/test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const projectsDir = 'src/content/projects';
const caseStudy = readdirSync(projectsDir)
  .filter((file) => file.endsWith('.json'))
  .map((file) => JSON.parse(readFileSync(path.join(projectsDir, file), 'utf8')) as { slug?: string; status?: string })
  .find(({ slug, status }) => slug && status === 'published' && existsSync(path.join('dist', slug, 'index.html')))?.slug;

const watchErrors = (page: Page) => {
  const errors: { text: string; url: string }[] = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push({ text: `console: ${message.text()}`, url: message.location().url }); });
  page.on('pageerror', (error) => errors.push({ text: `pageerror: ${error.message}`, url: '' }));
  return errors;
};

const routes: [string, string, number][] = [
  ['home', '/', 200],
  ['case study', `/${caseStudy}/`, 200],
  ['not found', '/smoke-test-missing-page/', 404],
];

test('a published case study exists in the build', () => {
  expect(caseStudy).toBeTruthy();
});

for (const [name, route, status] of routes) {
  test(`${name} loads with status ${status} and no errors`, async ({ page }) => {
    const errors = watchErrors(page);
    const response = await page.goto(route, { waitUntil: 'load' });
    expect(response?.status()).toBe(status);
    await page.waitForLoadState('networkidle');
    expect(errors.filter(({ url }) => url !== response?.url()).map(({ text, url }) => `${text} ${url}`)).toEqual([]);
  });
}
