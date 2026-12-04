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

export function normalizeStandaloneProject(project) {
  if (project.status !== 'image' && project.layout !== 'standalone') return project;
  const href = project.listings?.home?.href ?? project.listings?.play?.href;
  const page = project.page ?? standalonePages.find((entry) => entry.href === href)?.key;
  return {
    ...project,
    layout: 'standalone',
    ...(page ? { page } : {}),
    status: project.status === 'image' ? 'published' : project.status,
  };
}

export function hiddenStandalonePages(projects) {
  const live = new Set(
    projects
      .map(normalizeStandaloneProject)
      .filter((project) => project.layout === 'standalone' && (project.status ?? 'published') === 'published')
      .map((project) => project.page),
  );
  return standalonePages.filter((page) => !live.has(page.key));
}
