import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { ImageVariants } from './responsiveImage';
import { standalonePageByKey } from './standalonePages.mjs';
import { validateContentVersion, validatePageDocument, validateProjectDocument, type StylesExamples } from './content-schema';
import { projectWithSingleListing } from './singleListing.mjs';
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
  date?: string;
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
  listing?: ProjectListingCard;
  teaser?: ProjectTeaserConfig;
  trailingSpacing?: ProjectStackSpacing;
  outline?: Array<Record<string, unknown>>;
  sections: Array<Record<string, unknown>>;
  rail?: Array<Record<string, unknown>>;
  railTrailingSpacing?: ProjectStackSpacing;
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
  project.stack !== 'legacy' && project.layout === 'writeup';

const projectModules = import.meta.glob<{ default: ProjectDocument }>(
  '../content/projects/*.json',
  { eager: true },
);

export type PageDocumentKey = 'home-index' | 'about' | 'styles' | 'analytics' | 'sabi' | 'sabi-getting-started' | 'sabi-installation' | 'sabi-web-components' | 'sabi-react-nextjs' | 'sabi-vue-nuxt' | 'sabi-svelte-sveltekit' | 'sabi-astro' | 'sabi-api' | 'sabi-styling' | 'sabi-email-and-number-fields' | 'sabi-prefix-and-suffix';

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

function normalizeProject(slug: string, raw: ProjectDocument): ProjectDocument {
  validateProjectDocument(raw, `src/content/projects/${slug}.json`);
  const doc = projectWithSingleListing(slug, raw, loadPageDocument('home-index').sections) as ProjectDocument;
  return {
    ...doc,
    slug: doc.slug ?? slug,
    status: doc.status ?? 'published',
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

function listingCard(project: ProjectDocument, listing: ProjectListingCard): ProjectGridListing | undefined {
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
    subtitle: listing.date,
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

export function getProjectGridListings(): ProjectGridListing[] {
  return loadAllProjects()
    .flatMap((project) => {
      const item = project.listing && listingCard(project, project.listing);
      return item ? [item] : [];
    })
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
}

export function getEditableProjectDocuments(): Map<string, string> {
  const map = new Map<string, string>();
  for (const project of loadAllProjects()) {
    map.set(project.slug, `src/content/projects/${project.slug}.json`);
  }
  map.set('styles', 'src/content/pages/styles.json');
  return map;
}
