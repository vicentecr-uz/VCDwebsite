import { sabiDocsPages } from './sabi-docs-pages.ts';

export const standalonePages = [
  {
    key: 'sabi',
    label: 'Sabi',
    href: '/sabi',
    routes: ['/sabi/', ...sabiDocsPages.map(({ slug }) => `/sabi/${slug}/`)],
    files: ['sabi-tab.png'],
  },
];

export const standalonePageByKey = (key) => standalonePages.find((page) => page.key === key);

export function hiddenStandalonePages(projects) {
  const live = new Set(
    projects
      .filter((project) => project.layout === 'standalone' && (project.status ?? 'published') === 'published')
      .map((project) => project.page),
  );
  return standalonePages.filter((page) => !live.has(page.key));
}
