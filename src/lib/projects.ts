import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { ImageVariants } from './responsiveImage';
import { EMPTY_COVER_FILL } from './placeholderCover.mjs';
import { normalizeStandaloneProject, standalonePageByKey } from './standalonePages.mjs';
import { validateContentVersion, validatePageDocument, validateProjectDocument, type StylesExamples } from './content-schema';
import type { ProjectStackSpacing } from './projectStack';

export type ProjectStatus = 'published' | 'draft' | 'teaser';
export type ProjectStack = 'modern' | 'legacy';

export type ProjectListingStage = {
  mode: 'image' | 'video' | 'sequence';
  video?: string;
  delay?: number;
};

export type ProjectListingCard = {
  order?: number;
  year?: string;
  meta?: string;
  image: string;
  hoverImage?: string;
  hoverDark?: boolean;
  bg: string;
  dark: boolean;
  full?: boolean;
  href?: string;
  variants?: ImageVariants;
  hoverVariants?: ImageVariants;
  srcWidth?: number;
  srcHeight?: number;
  mobileInset?: boolean;
  outline?: boolean;
  rounded?: boolean;
  stage?: ProjectListingStage;
  stageRatio?: Partial<Record<'desktop' | 'tablet' | 'mobile', string>>;
};

export type ProjectTeaserConfig = {
  label?: string;
  coverImage?: string;
};

export type ProjectDocument = {
  slug: string;
  title: string;
  description?: string;
  status?: ProjectStatus;
  stack?: ProjectStack;
  layout?: 'case-study' | 'writeup' | 'standalone';
  page?: string;
  listings?: Partial<Record<'home' | 'play', ProjectListingCard>>;
  teaser?: ProjectTeaserConfig;
  trailingSpacing?: ProjectStackSpacing;
  scrollFinale?: boolean;
  outline?: Array<Record<string, unknown>>;
  sections: Array<Record<string, unknown>>;
};

export type ProjectGridListing = {
  slug: string;
  title: string;
  subtitle?: string;
  image: string;
  hoverImage?: string;
  hoverDark?: boolean;
  bg: string;
  dark: boolean;
  full?: boolean;
  href?: string;
  status: ProjectStatus;
  teaser?: boolean;
  teaserLabel?: string;
  order?: number;
  variants?: ImageVariants;
  hoverVariants?: ImageVariants;
  srcWidth?: number;
  srcHeight?: number;
  mobileInset?: boolean;
  outline?: boolean;
  rounded?: boolean;
  writeup?: boolean;
  standalone?: boolean;
  stage?: ProjectListingStage;
  stageRatio?: Partial<Record<'desktop' | 'tablet' | 'mobile', string>>;
};

export const isWriteupProject = (project: ProjectDocument) =>
  project.stack !== 'legacy' && (project.layout === 'writeup' || (project.layout !== 'case-study' && Boolean(project.listings?.play)));

const projectModules = import.meta.glob<{ default: ProjectDocument }>(
  '../content/projects/*.json',
  { eager: true },
);

export type PageDocumentKey = 'home' | 'home-index' | 'play' | 'about' | 'styles' | 'analytics' | 'sabi' | 'sabi-getting-started' | 'sabi-installation' | 'sabi-web-components' | 'sabi-react-nextjs' | 'sabi-vue-nuxt' | 'sabi-svelte-sveltekit' | 'sabi-astro' | 'sabi-api' | 'sabi-styling' | 'sabi-email-and-number-fields' | 'sabi-prefix-and-suffix';

export type PageDocument = {
  examples?: StylesExamples;
  title?: string;
  description?: string;
  subtitle?: string;
  introHeight?: number;
  introParagraphs?: string[];
  trailingSpacing?: ProjectStackSpacing;
  stageRatio?: Partial<Record<'desktop' | 'tablet' | 'mobile', string>>;
  sections: Array<Record<string, unknown>>;
  outline?: Array<Record<string, unknown>>;
};

const pageModules = import.meta.glob<{ default: PageDocument }>(
  '../content/pages/*.json',
  { eager: true },
);

const versionModules = import.meta.glob<{ default: unknown }>('../content/settings/schema.json', { eager: true });
const versionPath = 'src/content/settings/schema.json';

function readDocument(file: string): unknown {
  let raw: string;
  try {
    raw = readFileSync(path.join(process.cwd(), file), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`${file}: invalid JSON`, { cause: error });
  }
}

function validateVersion(): void {
  validateContentVersion(import.meta.env.DEV
    ? readDocument(versionPath)
    : versionModules['../content/settings/schema.json']?.default, versionPath);
}

if (import.meta.env.PROD) {
  validateVersion();
  for (const [file, module] of Object.entries(projectModules)) {
    validateProjectDocument(module.default, file.replace('../', 'src/'));
  }
  for (const [file, module] of Object.entries(pageModules)) {
    validatePageDocument(module.default, file.replace('../', 'src/'));
  }
}

function projectPathToSlug(filePath: string): string {
  return filePath.replace('../content/projects/', '').replace('.json', '');
}

function normalizeProject(slug: string, doc: ProjectDocument): ProjectDocument {
  validateProjectDocument(doc, `src/content/projects/${slug}.json`);
  const normalized = normalizeStandaloneProject(doc) as ProjectDocument;
  return {
    ...normalized,
    slug: doc.slug ?? slug,
    status: normalized.status ?? 'published',
    stack: doc.stack ?? 'modern',
  };
}

function loadProjectFromDisk(slug: string): ProjectDocument | undefined {
  if (!import.meta.env.DEV) return undefined;
  validateVersion();
  const doc = readDocument(`src/content/projects/${slug}.json`);
  return doc === undefined ? undefined : normalizeProject(slug, doc as ProjectDocument);
}

function loadAllProjectsFromDisk(): ProjectDocument[] {
  validateVersion();
  const dir = path.join(process.cwd(), 'src/content/projects');
  return readdirSync(dir)
    .filter((file) => file.endsWith('.json') && !file.endsWith('-old.json'))
    .map((file) => {
      const slug = file.replace(/\.json$/, '');
      const doc = readDocument(`src/content/projects/${file}`) as ProjectDocument;
      return normalizeProject(slug, doc);
    });
}

export function loadAllProjects(): ProjectDocument[] {
  if (import.meta.env.DEV) {
    return loadAllProjectsFromDisk();
  }
  return Object.entries(projectModules)
    .filter(([filePath]) => !filePath.endsWith('-old.json'))
    .map(([filePath, module]) => normalizeProject(projectPathToSlug(filePath), module.default));
}

export function loadProjectBySlug(slug: string): ProjectDocument | undefined {
  return loadProjectFromDisk(slug) ?? loadAllProjects().find((project) => project.slug === slug);
}

function loadPageFromDisk(key: PageDocumentKey): PageDocument | undefined {
  if (!import.meta.env.DEV) return undefined;
  validateVersion();
  const file = `src/content/pages/${key}.json`;
  const doc = readDocument(file);
  return doc === undefined ? undefined : validatePageDocument(doc, file) as PageDocument;
}

export function loadPageDocument(key: PageDocumentKey): PageDocument {
  if (import.meta.env.DEV) return loadPageFromDisk(key) ?? { sections: [] };
  const module = pageModules[`../content/pages/${key}.json`];
  return module?.default ?? { sections: [] };
}

export function shouldIncludeProjectInBuild(
  project: ProjectDocument,
  options: { dev?: boolean } = {},
): boolean {
  const dev = options.dev ?? import.meta.env.DEV;
  const status = project.status ?? 'published';
  if (project.layout === 'standalone') return false;
  if (dev) return true;
  return status === 'published';
}

export function getProjectSlugsForBuild(options: { dev?: boolean } = {}): string[] {
  return loadAllProjects()
    .filter((project) => shouldIncludeProjectInBuild(project, options))
    .map((project) => project.slug);
}

function listingCardForGrid(
  project: ProjectDocument,
  listing: ProjectListingCard,
  grid: 'home' | 'play',
): ProjectGridListing | undefined {
  const dev = import.meta.env.DEV;
  const status = project.status ?? 'published';

  if (!dev && status === 'draft') return undefined;

  const isTeaser = status === 'teaser';
  const standalone = project.layout === 'standalone';
  const image = isTeaser
    ? (project.teaser?.coverImage ?? listing.image)
    : listing.image;

  const defaultHref = standalone
    ? (standalonePageByKey(project.page)?.href ?? listing.href)
    : (listing.href ?? `/${project.slug}`);

  return {
    slug: project.slug,
    title: project.title,
    subtitle: grid === 'play' ? listing.meta : listing.year,
    image,
    hoverImage: listing.hoverImage,
    hoverDark: listing.hoverDark,
    bg: listing.bg,
    dark: listing.dark,
    full: listing.full,
    href: isTeaser && !dev ? undefined : defaultHref,
    status,
    teaser: isTeaser,
    teaserLabel: project.teaser?.label ?? 'Coming soon',
    order: listing.order,
    variants: listing.variants,
    hoverVariants: listing.hoverVariants,
    srcWidth: listing.srcWidth,
    srcHeight: listing.srcHeight,
    mobileInset: listing.mobileInset,
    outline: listing.outline,
    rounded: listing.rounded,
    writeup: isWriteupProject(project),
    standalone,
    stage: listing.stage,
    stageRatio: listing.stageRatio,
  };
}

export function getProjectGridListings(grid: 'home' | 'play'): ProjectGridListing[] {
  const projects = loadAllProjects();
  const listings: ProjectGridListing[] = [];

  for (const project of projects) {
    const listing = project.listings?.[grid];
    if (!listing) continue;
    const item = listingCardForGrid(project, listing, grid);
    if (item) listings.push(item);
  }

  return listings.sort((a, b) => {
    const projectA = projects.find((item) => item.slug === a.slug);
    const projectB = projects.find((item) => item.slug === b.slug);
    const orderA = projectA?.listings?.[grid]?.order ?? 999;
    const orderB = projectB?.listings?.[grid]?.order ?? 999;
    return orderA - orderB;
  });
}

export function emptyModernProjectDocument(
  slug: string,
  title: string,
  grid: 'home' | 'play',
): ProjectDocument {
  return {
    slug,
    title,
    description: '',
    status: 'draft',
    stack: 'modern',
    listings: {
      [grid]: grid === 'play'
        ? {
            order: 999,
            meta: '',
            image: '',
            bg: EMPTY_COVER_FILL,
            dark: true,
            full: false,
          }
        : {
            order: 999,
            year: new Date().getFullYear().toString().slice(-2).padStart(2, "'"),
            image: '',
            bg: EMPTY_COVER_FILL,
            dark: true,
            full: false,
          },
    },
    outline: [],
    sections: [
      {
        type: 'bodyText',
        id: 'body-1',
        spacing: 'none',
        paragraphs: [''],
      },
    ],
  };
}

export function getEditableProjectDocuments(): Map<string, string> {
  const map = new Map<string, string>();
  for (const project of loadAllProjects()) {
    map.set(project.slug, `src/content/projects/${project.slug}.json`);
  }
  map.set('styles', 'src/content/pages/styles.json');
  return map;
}
