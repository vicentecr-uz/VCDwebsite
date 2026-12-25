// @ts-check
import { createReadStream, readdirSync, watch } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import sharp from 'sharp';
import { suppressContentHmr } from './content-hmr-gate.mjs';
import { normalizeAssetSrc, assetUrlFromSrc, readImageDimsFromSrc, readMediaDimsFromSrc } from './dev-assets.mjs';
import { PLACEHOLDER_COVER, EMPTY_COVER_FILL, isPlaceholderCoverSrc } from '../src/lib/placeholderCover.mjs';
import { normalizeOutline } from '../src/lib/projectOutline.ts';
import { isHeicUpload, isAcceptedVideoFile, isVideoSrc, uploadFilename } from '../src/lib/imageUpload.mjs';
import { normalizeListingStage, stageVideoUrl } from '../src/lib/listingStage.mjs';
import { standalonePageByKey } from '../src/lib/standalonePages.mjs';
import { applyProjectRailView, isRailDocumentKey, projectRailView, railDocumentSlug } from '../src/lib/projectRail.mjs';
import { applyBlockOps, applyContainerView, containerView, isBlockDocumentKey, isContainerId, parseBlockDocumentKey, validateBlockIds } from '../src/lib/blockTree.mjs';
import {
  ENCODER,
  derivativeKind,
  findOriginal,
  generateDerivativeBuffer,
  isDerivativeToken,
} from './image-derivatives.mjs';

export { suppressContentHmr, contentHmrGate } from './content-hmr-gate.mjs';

const devAuthoringClients = new Set();

export const devAuthoringActive = () => devAuthoringClients.size > 0;

export function devAuthoringState() {
  return {
    name: 'vcd-dev-authoring-state',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/dev-session-state', async (req, res, next) => {
        const send = (status, payload) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(payload));
        };
        if (req.method === 'GET') {
          send(200, { editing: devAuthoringClients.size > 0, clients: devAuthoringClients.size });
          return;
        }
        if (req.method !== 'POST') {
          next();
          return;
        }
        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const id = String(body.id || '').trim();
          if (!/^[A-Za-z0-9_-]{1,80}$/.test(id) || typeof body.active !== 'boolean') {
            send(400, { error: 'Invalid authoring state.' });
            return;
          }
          if (body.active) devAuthoringClients.add(id);
          else devAuthoringClients.delete(id);
          send(200, { editing: devAuthoringClients.size > 0, clients: devAuthoringClients.size });
        } catch {
          send(400, { error: 'Invalid JSON.' });
        }
      });
    },
  };
}

export async function writeAtomicJson(file, data) {
  suppressContentHmr();
  const temporaryFile = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporaryFile, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    await rename(temporaryFile, file);
  } finally {
    await rm(temporaryFile, { force: true }).catch(() => {});
  }
}

async function writeProjectJson(file, data) {
  if (Array.isArray(data.sections)) validateBlockIds(data.sections, path.basename(file));
  await writeAtomicJson(file, data);
}

const MUTATING_AUTHORING_PATHS = new Set([
  '/api/image-crop', '/api/image-grid', '/api/style-token', '/api/content-text',
  '/api/content-batch', '/api/content-section', '/api/content-spacing', '/api/content-nav',
  '/api/project-create', '/api/project-settings', '/api/content-section-order', '/api/content-blocks',
  '/api/gallery-membership', '/api/listing-order', '/api/project-delete', '/api/project-rename',
  '/api/image-description-save',
]);

export function isMutatingAuthoringRequest(req) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(req.method || '').toUpperCase())) return false;
  return MUTATING_AUTHORING_PATHS.has(String(req.url || '').split('?', 1)[0]);
}

export function createSerializedRequestQueue() {
  let tail = Promise.resolve();
  return async function enqueue(req, res, next) {
    const previous = tail;
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    tail = tail.then(() => current);
    await previous;
    if (req.aborted || req.destroyed) {
      release();
      return;
    }
    let released = false;
    const complete = () => {
      if (released) return;
      released = true;
      release();
    };
    const end = res.end;
    res.end = function (...args) {
      complete();
      return end.apply(this, args);
    };
    try {
      next();
    } catch (error) {
      complete();
      throw error;
    }
  };
}

export function devAuthoringRequestQueue() {
  return {
    name: 'vcd-dev-authoring-request-queue',
    apply: 'serve',
    configureServer(server) {
      const enqueue = createSerializedRequestQueue();
      server.middlewares.use(async (req, res, next) => {
        if (!isMutatingAuthoringRequest(req)) {
          next();
          return;
        }
        try {
          await enqueue(req, res, next);
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

const VALID_STATUSES = new Set(['published', 'draft', 'teaser']);
const LISTING_GRIDS = ['home', 'play'];
function validateStatus(status, fallback = 'draft') {
  const value = String(status || fallback);
  return VALID_STATUSES.has(value) ? value : fallback;
}

function invalidateAstroRouteCache(server) {
  for (const name of ['ssr', 'astro']) {
    const env = server.environments?.[name];
    if (env?.hot?.send) env.hot.send('astro:content-changed', {});
  }
}

export function listingCardForGrid(grid, listing, previous = {}) {
  const hoverImage = normalizeAssetSrc(String(listing.hoverImage ?? previous.hoverImage ?? ''));
  const base = {
    order: previous.order ?? 999,
    image: normalizeAssetSrc(String(listing.image || '')),
    bg: String(listing.bg || '#efefef'),
    dark: Boolean(listing.dark),
    full: Boolean(listing.full),
  };
  if (hoverImage) {
    base.hoverImage = hoverImage;
    // known limit: issue #276
    const hoverDark = typeof listing.hoverDark === 'boolean' ? listing.hoverDark : previous.hoverDark;
    if (typeof hoverDark === 'boolean') base.hoverDark = hoverDark;
  }
  const href = String(listing.href ?? previous.href ?? '').trim();
  if (href) base.href = href;
  if ((listing.mobileInset ?? previous.mobileInset) === true) base.mobileInset = true;
  for (const key of ['outline', 'rounded']) {
    const value = typeof listing[key] === 'boolean' ? listing[key] : previous[key];
    if (typeof value === 'boolean') base[key] = value;
  }
  // known limit: issue #276
  const variants = listing.variants ?? previous.variants;
  if (variants && typeof variants === 'object' && !Array.isArray(variants)) {
    base.variants = structuredClone(variants);
  }
  const hoverVariants = listing.hoverVariants ?? previous.hoverVariants;
  if (hoverVariants && typeof hoverVariants === 'object' && !Array.isArray(hoverVariants)) {
    base.hoverVariants = structuredClone(hoverVariants);
  }
  const stage = normalizeListingStage(Object.hasOwn(listing, 'stage') ? listing.stage : previous.stage, normalizeAssetSrc);
  if (stage) base.stage = stage;
  if (previous.stageRatio) base.stageRatio = structuredClone(previous.stageRatio);
  const srcWidth = Number(listing.srcWidth ?? previous.srcWidth);
  const srcHeight = Number(listing.srcHeight ?? previous.srcHeight);
  if (Number.isFinite(srcWidth) && srcWidth > 0) base.srcWidth = Math.round(srcWidth);
  if (Number.isFinite(srcHeight) && srcHeight > 0) base.srcHeight = Math.round(srcHeight);
  if (grid === 'play') {
    return {
      ...base,
      meta: String(listing.meta || listing.year || previous.meta || ''),
    };
  }
  return {
    ...base,
    year: String(listing.year || listing.meta || previous.year || ''),
  };
}

async function assertModernProject(slug) {
  const relativeFile = resolveEditableDocument(slug);
  if (!relativeFile) {
    throw new Error('Project not found.');
  }
  const file = path.join(process.cwd(), relativeFile);
  const data = JSON.parse(await readFile(file, 'utf8'));
  if (data.stack !== 'modern') {
    throw new Error('Only modern projects can be renamed or deleted here.');
  }
  return { relativeFile, file, data };
}

const RAIL_VIEW_SUFFIX = '#rail';
const BLOCK_VIEW_INFIX = '#block:';

export const isRailView = (relativeFile) => typeof relativeFile === 'string' && relativeFile.endsWith(RAIL_VIEW_SUFFIX);
/** @param {unknown} relativeFile @returns {string | undefined} */
export const blockViewId = (relativeFile) => (typeof relativeFile === 'string' && relativeFile.includes(BLOCK_VIEW_INFIX)
  ? relativeFile.slice(relativeFile.indexOf(BLOCK_VIEW_INFIX) + BLOCK_VIEW_INFIX.length) : undefined);
/** @param {unknown} relativeFile */
export const isDocumentView = (relativeFile) => isRailView(relativeFile) || blockViewId(relativeFile) !== undefined;

/** @param {string} relativeFile */
const documentFile = (relativeFile) => path.join(process.cwd(), relativeFile.split('#', 1)[0]);

export async function readDevDocument(relativeFile) {
  const data = JSON.parse(await readFile(documentFile(relativeFile), 'utf8'));
  if (isRailView(relativeFile)) return projectRailView(data);
  const containerId = blockViewId(relativeFile);
  return containerId === undefined ? data : containerView(data, containerId);
}

export async function writeDevDocument(relativeFile, data) {
  const file = documentFile(relativeFile);
  if (!isDocumentView(relativeFile)) {
    await writeProjectJson(file, data);
    return;
  }
  const root = JSON.parse(await readFile(file, 'utf8'));
  await writeProjectJson(file, isRailView(relativeFile) ? applyProjectRailView(root, data) : applyContainerView(root, blockViewId(relativeFile), data));
}

export function resolveDevFieldTarget(slug, _viewId, fieldPath) {
  const relativeFile = resolveEditableDocument(slug);
  if (!relativeFile) throw new Error('Project not found.');
  if (!Array.isArray(fieldPath)) {
    throw new Error('Invalid field path.');
  }
  if (fieldPath.length === 0) {
    throw new Error('Invalid field path.');
  }
  return { relativeFile, path: fieldPath, ensureOverlay: false };
}

const DEFAULT_IMAGE_VARIANTS = {
  desktop: { aspect: 'original', cx: 0.5, cy: 0.5, w: 1 },
};

export const PLACEHOLDER_IMAGE_VARIANTS = {
  desktop: { aspect: '4:3', cx: 0.5, cy: 0.5, w: 1 },
};

const STATIC_EDITABLE_DOCUMENTS = new Map([
  ['the-rams', 'src/content/projects/the-rams.json'],
  ['parentpal', 'src/content/projects/parentpal.json'],
  ['conic-collection', 'src/content/projects/conic-collection.json'],
  ['styles', 'src/content/pages/styles.json'],
  ['header-settings', 'src/content/settings/header.json'],
]);

/** @param {any} documentKey @returns {string | undefined} */
export function resolveEditableDocument(documentKey) {
  if (isBlockDocumentKey(documentKey)) {
    const { rootKey, containerId } = parseBlockDocumentKey(documentKey);
    const file = isContainerId(containerId) ? resolveEditableDocument(rootKey) : undefined;
    return file && !isDocumentView(file) ? `${file}${BLOCK_VIEW_INFIX}${containerId}` : undefined;
  }
  if (isRailDocumentKey(documentKey)) {
    const file = resolveEditableDocument(railDocumentSlug(documentKey));
    return file?.startsWith('src/content/projects/') ? `${file}${RAIL_VIEW_SUFFIX}` : undefined;
  }
  const map = new Map(STATIC_EDITABLE_DOCUMENTS);
  const projectsDir = path.join(process.cwd(), 'src/content/projects');
  try {
    for (const file of readdirSync(projectsDir)) {
      if (!file.endsWith('.json')) continue;
      const key = file.replace(/\.json$/, '');
      map.set(key, `src/content/projects/${file}`);
    }
  } catch {
  }
  const pagesDir = path.join(process.cwd(), 'src/content/pages');
  try {
    for (const file of readdirSync(pagesDir)) {
      if (!file.endsWith('.json')) continue;
      const key = file.replace(/\.json$/, '');
      map.set(key, `src/content/pages/${file}`);
    }
  } catch {
  }
  return map.get(documentKey);
}

function isValidOutlineEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
  if (
    typeof entry.id !== 'string' || entry.id.length === 0 || entry.id.length > 80
    || typeof entry.label !== 'string' || entry.label.length === 0 || entry.label.length > 120
    || (entry.anchor !== undefined && (typeof entry.anchor !== 'string' || entry.anchor.length === 0 || entry.anchor.length > 80))
  ) return false;
  if (entry.kind === 'group') return entry.defaultOpen === undefined || typeof entry.defaultOpen === 'boolean';
  if (entry.kind === 'section') {
    return entry.defaultOpen === undefined || typeof entry.defaultOpen === 'boolean';
  }
  return entry.kind === 'subsection' && entry.defaultOpen === undefined;
}

export function validateProjectOutline(outline) {
  if (!Array.isArray(outline) || outline.length > 120 || !outline.every(isValidOutlineEntry)) return false;
  const identities = new Set();
  for (const entry of outline) {
    const normalizedKind = entry.kind === 'group'
      || (entry.kind === 'section' && Object.prototype.hasOwnProperty.call(entry, 'defaultOpen'))
      ? 'group'
      : 'section';
    const identity = `${normalizedKind}:${entry.id}`;
    if (identities.has(identity)) return false;
    identities.add(identity);
  }
  return true;
}

export function validateProjectOutlineTargets(outline, sections) {
  if (!Array.isArray(outline) || !Array.isArray(sections)) return false;
  const targets = new Set(
    sections
      .filter((section) => section && typeof section === 'object' && !Array.isArray(section))
      .map((section) => String(section.sectionId || section.id || '').trim())
      .filter(Boolean),
  );
  return outline.every((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    return targets.has(String(entry.anchor || entry.id || '').trim());
  });
}

export function sanitizeUploadFilename(filename) {
  const base = path.basename(String(filename || 'image.jpg'))
    .replace(/[^a-zA-Z0-9._ -]+/g, '')
    .trim() || 'image.jpg';
  return base;
}

/**
 * @param {string} directory
 * @param {string} filename
 * @param {Buffer} [contents]
 */
export async function uniqueUploadFilename(directory, filename, contents) {
  const safe = sanitizeUploadFilename(filename);
  const ext = path.extname(safe);
  const stem = path.basename(safe, ext);
  let candidate = safe;
  let index = 2;
  while (true) {
    let existing;
    try {
      existing = await readFile(path.join(directory, candidate));
    } catch {
      return candidate;
    }
    if (contents && existing.equals(contents)) return candidate;
    candidate = `${stem}-${index}${ext}`;
    index += 1;
  }
}

const execFile = promisify(execFileCallback);

export class HeicConversionError extends Error {
  constructor() {
    super('Could not convert HEIC image to JPEG.');
    this.name = 'HeicConversionError';
    this.code = 'HEIC_CONVERSION_FAILED';
  }
}

export async function convertHeicUpload(data, options = {}) {
  const run = options.run || ((...args) => execFile(...args));
  const temporaryDirectory = await mkdtemp(path.join(options.tmpdir || process.env.TMPDIR || '/tmp', 'vcd-heic-'));
  const input = path.join(temporaryDirectory, 'input.heic');
  const output = path.join(temporaryDirectory, 'output.jpg');
  try {
    await writeFile(input, data);
    // known limit: issue #278
    await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', input, '--out', output]);
    return await readFile(output);
  } catch {
    throw new HeicConversionError();
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true }).catch(() => {});
  }
}

export async function buildImageSection(documentKey, filenames) {
  const id = `image-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  return markAutomaticImageAltIntent({
    type: 'image',
    id,
    src: filenames[0],
    alt: '',
    spacing: 'group',
    ...(await readImageDimsFromSrc(filenames[0])),
    variants: structuredClone(DEFAULT_IMAGE_VARIANTS),
  });
}

export async function buildImageSectionFromSrcs(srcs) {
  const src = normalizeAssetSrc(srcs[0]);
  if (!src) throw new Error('An image file is required.');
  const id = `image-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  return markAutomaticImageAltIntent({
    type: 'image',
    id,
    src,
    alt: '',
    spacing: 'group',
    ...(await readImageDimsFromSrc(src)),
    variants: structuredClone(DEFAULT_IMAGE_VARIANTS),
  });
}

export const buildPlaceholderItem = (id) => ({
  id,
  src: 'placeholder.svg',
  alt: 'Placeholder',
  variants: structuredClone(PLACEHOLDER_IMAGE_VARIANTS),
});

export function buildPlaceholderImageSection() {
  const id = `placeholder-${Date.now().toString(36)}`;
  return { type: 'image', id, spacing: 'group', ...buildPlaceholderItem(id) };
}

export function buildPlaceholderImageGridSection() {
  const id = `placeholder-grid-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const items = [
    buildPlaceholderItem(`grid-item-1-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`),
    buildPlaceholderItem(`grid-item-2-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`),
  ];
  const visible = items.map((item) => item.id);
  return {
    type: 'imageGrid', id, columns: 2, defaultAspectRatio: '4:3', spacing: 'group', items,
    layouts: { desktop: { visible: [...visible] }, mobile: { visible: [...visible] } },
  };
}

export function buildPlaceholderImageCarouselSection() {
  const id = `placeholder-carousel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const items = [
    buildPlaceholderItem(`carousel-item-1-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`),
    buildPlaceholderItem(`carousel-item-2-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`),
  ];
  return {
    type: 'imageCarousel', id, orientation: 'horizontal', heightMode: 'dynamic', dotsPlacement: 'outside',
    defaultAspectRatio: 'original', spacing: 'group', items, visible: items.map((item) => item.id),
  };
}

export function isPlaceholderImageSrc(src) {
  const value = String(src || '');
  return value === 'placeholder.svg' || value.endsWith('/placeholder.svg');
}

export function markAutomaticImageAltIntent(section) {
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (typeof node.src === 'string' && /\.(?:jpe?g|png|webp|avif|gif|bmp|tiff?)$/i.test(node.src.split(/[?#]/, 1)[0]) && !String(node.alt || '').trim() && (!node.altIntent || node.altIntent === 'auto')) node.altIntent = 'auto';
    for (const value of Object.values(node)) if (value && typeof value === 'object') visit(value);
  };
  visit(section);
  return section;
}

export async function fillPlaceholderImageSection(section, documentKey, filename, variants, existingSrc) {
  if (!section || typeof section !== 'object' || Array.isArray(section)) {
    throw new Error('That section cannot be filled.');
  }
  if (String(section.type || '') !== 'image' && String(section.type || '') !== 'placeholder') {
    throw new Error('Only image placeholders can be filled.');
  }
  if (!isPlaceholderImageSrc(section.src)) {
    throw new Error('That image is not a placeholder.');
  }

  let src = '';
  /** @type {{ srcWidth: number, srcHeight: number } | null} */
  let dims = null;
  if (existingSrc) {
    src = normalizeAssetSrc(existingSrc);
    if (!src) throw new Error('An image file is required.');
  } else {
    src = normalizeAssetSrc(filename);
    if (!src) throw new Error('An image file is required.');
  }
  dims = await readMediaDimsFromSrc(src);
  if (!dims && isVideoSrc(src)) throw new Error('Could not read that video file. Ensure it is valid and ffprobe is installed.');

  section.type = 'image';
  section.src = src;
  if (dims) {
    section.srcWidth = dims.srcWidth;
    section.srcHeight = dims.srcHeight;
  } else {
    delete section.srcWidth;
    delete section.srcHeight;
  }
  if (variants && typeof variants === 'object' && !Array.isArray(variants) && Object.keys(variants).length) {
    section.variants = structuredClone(variants);
  } else if (
    !section.variants
    || typeof section.variants !== 'object'
    || Array.isArray(section.variants)
    || !Object.keys(section.variants).length
  ) {
    section.variants = structuredClone(PLACEHOLDER_IMAGE_VARIANTS);
  }
  if (String(section.alt || '') === 'Placeholder') section.alt = '';
  return section;
}

export async function buildImageGridSection(documentKey, filenames) {
  const id = `grid-${Date.now().toString(36)}`;
  const items = await Promise.all(filenames.map(async (filename, index) => ({
    id: `item-${index + 1}-${Date.now().toString(36)}`,
    src: filename,
    alt: '',
    ...(await readImageDimsFromSrc(filename)),
    variants: structuredClone(DEFAULT_IMAGE_VARIANTS),
  })));
  const visible = items.map((item) => item.id);
  return markAutomaticImageAltIntent({
    type: 'imageGrid',
    id,
    columns: Math.min(2, Math.max(1, filenames.length)),
    defaultAspectRatio: '4:3',
    spacing: 'group',
    items,
    layouts: {
      desktop: { visible: [...visible] },
      mobile: { visible: [...visible] },
    },
  });
}

export async function buildImageGridSectionFromSrcs(srcs) {
  const tokens = srcs.map((value) => normalizeAssetSrc(value)).filter(Boolean);
  if (!tokens.length) throw new Error('At least one image file is required.');
  const id = `grid-${Date.now().toString(36)}`;
  const items = await Promise.all(tokens.map(async (src, index) => ({
    id: `item-${index + 1}-${Date.now().toString(36)}`,
    src,
    alt: '',
    ...(await readImageDimsFromSrc(src)),
    variants: structuredClone(DEFAULT_IMAGE_VARIANTS),
  })));
  const visible = items.map((item) => item.id);
  return markAutomaticImageAltIntent({
    type: 'imageGrid',
    id,
    columns: Math.min(2, Math.max(1, tokens.length)),
    defaultAspectRatio: '4:3',
    spacing: 'group',
    items,
    layouts: {
      desktop: { visible: [...visible] },
      mobile: { visible: [...visible] },
    },
  });
}

export async function buildImageCarouselSection(documentKey, filenames) {
  const id = `carousel-${Date.now().toString(36)}`;
  const items = await Promise.all(filenames.map(async (filename, index) => ({
    id: `item-${index + 1}-${Date.now().toString(36)}`,
    src: filename,
    alt: '',
    ...(await readImageDimsFromSrc(filename)),
    variants: structuredClone(DEFAULT_IMAGE_VARIANTS),
  })));
  return markAutomaticImageAltIntent({
    type: 'imageCarousel',
    id,
    orientation: 'horizontal',
    heightMode: 'dynamic',
    dotsPlacement: 'outside',
    defaultAspectRatio: 'original',
    spacing: 'group',
    items,
    visible: items.map((item) => item.id),
  });
}

export async function buildImageCarouselSectionFromSrcs(srcs) {
  const tokens = srcs.map((value) => normalizeAssetSrc(value)).filter(Boolean);
  if (!tokens.length) throw new Error('At least one image file is required.');
  const id = `carousel-${Date.now().toString(36)}`;
  const items = await Promise.all(tokens.map(async (src, index) => ({
    id: `item-${index + 1}-${Date.now().toString(36)}`,
    src,
    alt: '',
    ...(await readImageDimsFromSrc(src)),
    variants: structuredClone(DEFAULT_IMAGE_VARIANTS),
  })));
  return markAutomaticImageAltIntent({
    type: 'imageCarousel',
    id,
    orientation: 'horizontal',
    heightMode: 'dynamic',
    dotsPlacement: 'outside',
    defaultAspectRatio: 'original',
    spacing: 'group',
    items,
    visible: items.map((item) => item.id),
  });
}

export function emptyModernProject(slug, title, grid, status = 'draft') {
  const year = `'${new Date().getFullYear().toString().slice(-2)}`;
  const listing = grid === 'play'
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
        year,
        image: '',
        bg: EMPTY_COVER_FILL,
        dark: true,
        full: false,
      };
  return {
    slug,
    title,
    description: '',
    status: validateStatus(status, 'draft'),
    stack: 'modern',
    listings: {
      [grid]: listing,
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

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {{ source: string, variant: string, type: string, render: () => Promise<Buffer> }} image
 */
async function sendImage(req, res, { source, variant, type, render }) {
  const { dev, ino, size, mtimeNs, ctimeNs } = await stat(source, { bigint: true });
  const version = [ENCODER, variant, source, dev, ino, size, mtimeNs, ctimeNs].join('\0');
  const etag = `"${createHash('sha256').update(version).digest('hex')}"`;
  const unchanged = String(req.headers['if-none-match'] ?? '').includes(etag);
  const body = unchanged ? undefined : await render();
  res.statusCode = unchanged ? 304 : 200;
  res.setHeader('cache-control', 'no-cache');
  res.setHeader('etag', etag);
  if (!unchanged) res.setHeader('content-type', type);
  res.end(body);
}

export function mediaDevServer() {
  return {
    name: 'media-dev-server',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/images', async (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          next();
          return;
        }
        const url = new URL(req.url ?? '/', 'http://localhost');
        const relative = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
        if (!relative || relative.includes('..')) {
          res.statusCode = 400;
          res.end('Bad request');
          return;
        }
        if (req.method === 'HEAD' && !isVideoSrc(relative)) {
          next();
          return;
        }
        const mediaDir = path.join(process.cwd(), 'media');
        const filePath = path.join(mediaDir, relative);
        try {
          if (isDerivativeToken(relative)) {
            let derivativeOnDisk = false;
            try {
              await stat(filePath);
              derivativeOnDisk = true;
            } catch {
            }

            if (!derivativeOnDisk) {
              const originalPath = await findOriginal(mediaDir, relative);
              if (!originalPath) {
                next();
                return;
              }
              const kind = derivativeKind(relative);
              if (!kind) {
                next();
                return;
              }
              await sendImage(req, res, {
                source: originalPath,
                variant: kind,
                type: 'image/webp',
                render: () => generateDerivativeBuffer(originalPath, kind),
              });
              return;
            }
          }

          const ext = path.extname(filePath).toLowerCase();
          const isVideo = isVideoSrc(relative);
          if (isVideo) {
            const info = await stat(filePath);
            const total = info.size;
            const type = ext === '.webm' ? 'video/webm' : ext === '.m4v' ? 'video/x-m4v' : 'video/mp4';
            const range = req.headers.range;
            if (range) {
              const match = /^bytes=(\d*)-(\d*)$/.exec(String(range));
              if (!match || (!match[1] && !match[2])) {
                res.statusCode = 416;
                res.setHeader('content-range', `bytes */${total}`);
                res.end();
                return;
              }
              const suffix = !match[1] && match[2] ? Number(match[2]) : 0;
              let start = match[1] ? Number(match[1]) : Math.max(0, total - suffix);
              let end = match[2] && match[1] ? Number(match[2]) : total - 1;
              if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= total) {
                res.statusCode = 416;
                res.setHeader('content-range', `bytes */${total}`);
                res.end();
                return;
              }
              end = Math.min(end, total - 1);
              res.statusCode = 206;
              res.setHeader('content-range', `bytes ${start}-${end}/${total}`);
              res.setHeader('content-length', String(end - start + 1));
              res.setHeader('accept-ranges', 'bytes');
              res.setHeader('content-type', type);
              if (req.method === 'HEAD') {
                res.end();
                return;
              }
              try { await pipeline(createReadStream(filePath, { start, end }), res); } catch {}
              return;
            }
            res.statusCode = 200;
            res.setHeader('content-length', String(total));
            res.setHeader('accept-ranges', 'bytes');
            res.setHeader('content-type', type);
            if (req.method === 'HEAD') {
              res.end();
              return;
            }
            try { await pipeline(createReadStream(filePath), res); } catch {}
            return;
          }
          const widthParam = url.searchParams.get('w');
          const skipResize = !widthParam || ext === '.svg' || ext === '.gif';

          if (!skipResize) {
            const width = Math.min(640, Math.max(32, Number.parseInt(widthParam, 10)));
            if (!Number.isFinite(width)) {
              res.statusCode = 400;
              res.end('Bad request');
              return;
            }
            let pipeline = sharp(filePath).rotate().resize({ width, withoutEnlargement: true });
            if (ext === '.png' || ext === '.webp' || ext === '.avif') {
              pipeline = pipeline.webp({ quality: 80 });
            } else {
              pipeline = pipeline.jpeg({ quality: 80 });
            }
            const type = ext === '.png' || ext === '.webp' || ext === '.avif' ? 'image/webp' : 'image/jpeg';
            await sendImage(req, res, { source: filePath, variant: `w${width}`, type, render: () => pipeline.toBuffer() });
            return;
          }

          const type = ext === '.png'
            ? 'image/png'
            : ext === '.webp'
              ? 'image/webp'
              : ext === '.gif'
                ? 'image/gif'
                : ext === '.svg'
                  ? 'image/svg+xml'
                  : ext === '.avif'
                    ? 'image/avif'
                    : 'image/jpeg';
          await sendImage(req, res, { source: filePath, variant: 'original', type, render: () => readFile(filePath) });
        } catch {
          next();
        }
      });
    },
  };
}

export function uploadDevWriter() {
  return {
    name: 'upload-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/upload', async (req, res, next) => {
        if (req.method !== 'POST') {
          next();
          return;
        }
        const send = (status, payload) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(payload));
        };
        try {
          const chunks = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 50_000_000) {
              send(413, { error: 'Upload is too large.' });
              return;
            }
            chunks.push(chunk);
          }
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const documentKey = String(body.document || '');
          if (!resolveEditableDocument(documentKey)) {
            send(400, { error: 'That document cannot receive uploads.' });
            return;
          }
          const files = Array.isArray(body.files) ? body.files : [];
          if (!files.length) {
            send(400, { error: 'No files were uploaded.' });
            return;
          }
          const directory = path.join(process.cwd(), 'media');
          // known limit: issue #279
          suppressContentHmr();
          await mkdir(directory, { recursive: true });
          const filenames = [];
          for (const file of files) {
            const mimeType = String(file.mimeType || '');
            const filename = String(file.filename || '');
            const mime = mimeType.toLowerCase().split(';', 1)[0].trim();
            const imageUpload = mime.startsWith('image/') || (isHeicUpload(filename, mimeType) && !mime);
            const videoUpload = isAcceptedVideoFile({ name: filename, type: mimeType });
            if (!imageUpload && !videoUpload) {
              send(400, { error: 'Only supported image or video uploads are allowed.' });
              return;
            }
            const data = Buffer.from(String(file.data || ''), 'base64');
            const converted = imageUpload && isHeicUpload(filename, mimeType)
              ? await convertHeicUpload(data)
              : data;
            const outputFilename = await uniqueUploadFilename(directory, uploadFilename(filename, mimeType), converted);
            await writeFile(path.join(directory, outputFilename), converted);
            filenames.push(outputFilename);
          }
          send(200, { ok: true, filenames });
        } catch (error) {
          send(400, {
            error: error?.code === 'HEIC_CONVERSION_FAILED'
              ? 'Could not convert HEIC image to JPEG.'
              : 'Could not save uploaded files.',
          });
        }
      });
    },
  };
}

export function videoPosterDevWriter() {
  return {
    name: 'video-poster-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/video-poster', async (req, res, next) => {
        if (req.method !== 'POST') {
          next();
          return;
        }
        const send = (status, payload) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(payload));
        };
        try {
          const chunks = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 50_000_000) {
              send(413, { error: 'Upload is too large.' });
              return;
            }
            chunks.push(chunk);
          }
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const filename = String(body.filename || '');
          const file = path.join(process.cwd(), 'media', filename);
          const existing = filename === path.basename(filename) && /\.jpe?g$/i.test(filename)
            ? await stat(file).catch(() => null)
            : null;
          if (!existing?.isFile()) {
            send(400, { error: 'That thumbnail cannot be replaced.' });
            return;
          }
          const poster = await sharp(Buffer.from(String(body.data || ''), 'base64')).jpeg({ quality: 90 }).toBuffer();
          const maxHeightFile = path.join(process.cwd(), 'src/content/settings/video-page.json');
          let maxHeights = null;
          if (body.maxHeights !== undefined) {
            const keys = ['desktop', 'tablet', 'mobile'];
            const valid = body.maxHeights && typeof body.maxHeights === 'object'
              && keys.every((key) => Number.isInteger(body.maxHeights[key]) && body.maxHeights[key] >= 30 && body.maxHeights[key] <= 100);
            if (!valid) {
              send(400, { error: 'Those max heights are invalid.' });
              return;
            }
            maxHeights = Object.fromEntries(keys.map((key) => [key, body.maxHeights[key]]));
          }
          suppressContentHmr();
          await writeFile(file, poster);
          const saved = await readFile(maxHeightFile, 'utf8').then((text) => JSON.parse(text), () => ({}));
          if (maxHeights && JSON.stringify(maxHeights) !== JSON.stringify(saved.maxHeights)) {
            await writeAtomicJson(maxHeightFile, { ...saved, maxHeights });
          }
          send(200, { ok: true });
        } catch {
          send(400, { error: 'Could not save the thumbnail.' });
        }
      });
    },
  };
}

export function projectCreateDevWriter() {
  return {
    name: 'project-create-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/project-create', async (req, res, next) => {
        if (req.method !== 'POST') {
          next();
          return;
        }
        const send = (status, payload) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(payload));
        };
        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const title = String(body.title || '').trim();
          const grid = body.grid === undefined ? 'home' : String(body.grid);
          if (!LISTING_GRIDS.includes(grid)) {
            send(400, { error: 'That grid cannot be used for a new project.' });
            return;
          }
          const status = validateStatus(body.status, 'draft');
          const slug = String(body.slug || '').trim();
          if (!title || !/^[a-z0-9-]+$/.test(slug)) {
            send(400, { error: 'Enter a valid title and slug.' });
            return;
          }
          const file = path.join(process.cwd(), `src/content/projects/${slug}.json`);
          try {
            await readFile(file);
            send(400, { error: 'A project with that slug already exists.' });
            return;
          } catch {
          }
          const pageFile = path.join(process.cwd(), `src/pages/${slug}.astro`);
          try {
            await readFile(pageFile);
            send(400, { error: 'A page with that slug already exists.' });
            return;
          } catch {
          }
          const project = emptyModernProject(slug, title, grid, status);
          await writeProjectJson(file, project);
          invalidateAstroRouteCache(server);
          send(200, { ok: true, slug, status, grid });
        } catch {
          send(400, { error: 'Could not create the project.' });
        }
      });
    },
  };
}

function resolvedStage(stage) {
  const normalized = normalizeListingStage(stage, normalizeAssetSrc);
  if (!normalized) return undefined;
  return normalized.video ? { ...normalized, video: stageVideoUrl(normalized.video, assetUrlFromSrc) } : normalized;
}

export function projectSettingsDevWriter() {
  return {
    name: 'project-settings-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/project-settings', async (req, res, next) => {
        const send = (status, payload) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(payload));
        };

        if (req.method === 'GET') {
          try {
            const url = new URL(req.url ?? '/', 'http://localhost');
            const slug = String(url.searchParams.get('slug') || '');
            const relativeFile = resolveEditableDocument(slug);
            if (!relativeFile) {
              send(404, { error: 'Project not found.' });
              return;
            }
            const data = JSON.parse(await readFile(path.join(process.cwd(), relativeFile), 'utf8'));
            const grid = LISTING_GRIDS.find((key) => data.listings?.[key]) ?? 'home';
            const listing = data.listings?.[grid] ?? {};
            const resolvedListings = {};
            for (const [key, value] of Object.entries(data.listings ?? {})) {
              resolvedListings[key] = {
                ...value,
                image: value.image ? assetUrlFromSrc(value.image) : '',
                ...(value.hoverImage ? { hoverImage: assetUrlFromSrc(value.hoverImage) } : {}),
                ...(value.stage ? { stage: resolvedStage(value.stage) } : {}),
              };
            }
            send(200, {
              slug,
              title: data.title,
              description: data.description ?? '',
              status: data.status ?? 'draft',
              stack: data.stack === 'legacy' ? 'legacy' : 'modern',
              // known limit: issue #277
              layout: data.layout === 'standalone' ? 'standalone' : data.stack !== 'legacy' && (data.layout === 'writeup' || (data.layout !== 'case-study' && Boolean(data.listings?.play)))
                ? 'writeup'
                : 'case-study',
              page: data.page ?? '',
              listings: resolvedListings,
              listing: {
                image: listing.image ? assetUrlFromSrc(listing.image) : '',
                hoverImage: listing.hoverImage ? assetUrlFromSrc(listing.hoverImage) : '',
                hoverDark: typeof listing.hoverDark === 'boolean' ? listing.hoverDark : undefined,
                bg: listing.bg ?? '#efefef',
                dark: Boolean(listing.dark),
                full: Boolean(listing.full),
                subtitle: listing.year ?? listing.meta ?? '',
                ...(listing.stage ? { stage: resolvedStage(listing.stage) } : {}),
              },
              teaser: {
                ...data.teaser,
                coverImage: data.teaser?.coverImage ? assetUrlFromSrc(data.teaser.coverImage) : '',
              },
            });
          } catch {
            send(400, { error: 'Could not load project settings.' });
          }
          return;
        }

        if (req.method !== 'POST') {
          next();
          return;
        }

        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          if (body.grid !== undefined && !LISTING_GRIDS.includes(String(body.grid))) {
            send(400, { error: 'That gallery cannot be updated.' });
            return;
          }
          const slug = String(body.slug || '').trim();
          const relativeFile = resolveEditableDocument(slug);
          if (!relativeFile) {
            send(404, { error: 'Project not found.' });
            return;
          }
          const file = path.join(process.cwd(), relativeFile);
          const data = JSON.parse(await readFile(file, 'utf8'));
          const submittedGrids = Object.keys(body.listings ?? {});
          if (submittedGrids.some((grid) => !LISTING_GRIDS.includes(grid))) {
            send(400, { error: 'That gallery cannot be updated.' });
            return;
          }
          data.title = String(body.title || data.title || '').trim();
          data.description = String(body.description || '').trim();
          data.status = validateStatus(body.status, validateStatus(data.status));
          data.slug = slug;
          if (body.layout === 'standalone') {
            if (!standalonePageByKey(body.page)) {
              send(400, { error: 'Choose a page.' });
              return;
            }
            data.layout = 'standalone';
            data.page = body.page;
          } else if (body.layout === 'case-study' || body.layout === 'writeup') {
            data.layout = body.layout;
            delete data.page;
          }
          const previousListings = data.listings ?? {};
          data.listings = { ...previousListings };
          for (const grid of LISTING_GRIDS) {
            const listing = body.listings?.[grid];
            if (!listing || !previousListings[grid]) continue;
            data.listings[grid] = listingCardForGrid(grid, listing, previousListings[grid] ?? {});
          }
          data.teaser = {
            label: String(body.teaser?.label || ''),
            coverImage: normalizeAssetSrc(String(body.teaser?.coverImage || '')),
          };
          await writeProjectJson(file, data);
          invalidateAstroRouteCache(server);
          send(200, { ok: true });
        } catch {
          send(400, { error: 'Could not save project settings.' });
        }
      });
    },
  };
}

export function sectionOrderDevWriter() {
  return {
    name: 'section-order-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/content-section-order', async (req, res, next) => {
        if (req.method !== 'POST') {
          next();
          return;
        }
        const send = (status, payload) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(payload));
        };
        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const documentKey = String(body.document || '').trim();
          const relativeFile = resolveEditableDocument(documentKey);
          if (!relativeFile) {
            send(400, { error: 'That document cannot be updated.' });
            return;
          }
          const hasOrderIds = Object.prototype.hasOwnProperty.call(body, 'orderIds');
          const orderIds = body.orderIds;
          const order = Array.isArray(body.order) ? body.order : [];
          const data = await readDevDocument(relativeFile);
          const sections = Array.isArray(data.sections) ? data.sections : [];
          if (hasOrderIds && (!Array.isArray(orderIds) || orderIds.length !== sections.length
            || orderIds.some((id) => typeof id !== 'string' || !id.trim()))) {
            send(400, { error: 'Invalid section order IDs.' });
            return;
          }
          if (!hasOrderIds && order.length !== sections.length) {
            send(400, { error: 'Section order does not match the document.' });
            return;
          }
          const used = new Set();
          const reordered = [];
          for (const raw of (hasOrderIds ? orderIds : order)) {
            const index = hasOrderIds
              ? sections.findIndex((section) => section && typeof section === 'object' && section.id === raw)
              : Number(raw);
            if (
              !Number.isInteger(index)
              || index < 0
              || index >= sections.length
              || used.has(index)
            ) {
              send(400, { error: 'Invalid section order.' });
              return;
            }
            used.add(index);
            reordered.push(sections[index]);
          }
          data.sections = reordered;
          if (!isDocumentView(relativeFile) && Object.prototype.hasOwnProperty.call(body, 'outline')) {
            if (!validateProjectOutline(body.outline)) {
              send(400, { error: 'The section outline is invalid.' });
              return;
            }
            if (relativeFile.startsWith('src/content/projects/')
              && !validateProjectOutlineTargets(body.outline, sections)) {
              send(400, { error: 'The section outline contains an orphan target.' });
              return;
            }
            data.outline = normalizeOutline(body.outline);
            delete data.nav;
          }
          await writeDevDocument(relativeFile, data);
          send(200, { ok: true, ...(!isDocumentView(relativeFile) && Object.prototype.hasOwnProperty.call(body, 'outline') ? { outline: data.outline } : {}) });
        } catch {
          send(400, { error: 'Could not save section order.' });
        }
      });
    },
  };
}

/** @returns {import('vite').Plugin} */
export function blockOpsDevWriter() {
  return {
    name: 'block-ops-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/content-blocks', async (req, res, next) => {
        if (req.method !== 'POST') {
          next();
          return;
        }
        /** @param {number} status @param {unknown} payload */
        const send = (status, payload) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(payload));
        };
        try {
          const chunks = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 2_000_000) {
              send(413, { error: 'The block update is too large.' });
              return;
            }
            chunks.push(chunk);
          }
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const relativeFile = resolveEditableDocument(String(body.document || '').trim());
          if (!relativeFile || isDocumentView(relativeFile)) {
            send(400, { error: 'That document cannot be updated.' });
            return;
          }
          const data = await readDevDocument(relativeFile);
          const snapshot = () => structuredClone({ sections: data.sections, outline: data.outline });
          const before = snapshot();
          if (Object.prototype.hasOwnProperty.call(body, 'restore')) {
            if (!Array.isArray(body.restore?.sections) || JSON.stringify(body.expect) !== JSON.stringify(before)) {
              send(409, { error: 'The page changed since that move. Reload and try again.' });
              return;
            }
            data.sections = body.restore.sections;
            if (body.restore.outline === undefined) delete data.outline;
            else data.outline = body.restore.outline;
          } else {
            try {
              applyBlockOps(data, body.ops);
            } catch (error) {
              send(400, { error: error instanceof Error ? error.message : 'Could not move that block.' });
              return;
            }
          }
          const { validatePageDocument, validateProjectDocument } = await server.ssrLoadModule('/src/lib/content-schema.ts');
          try {
            (relativeFile.startsWith('src/content/projects/') ? validateProjectDocument : validatePageDocument)(data, relativeFile);
          } catch (error) {
            send(400, { error: error instanceof Error ? error.message : 'That change would break the page.' });
            return;
          }
          await writeDevDocument(relativeFile, data);
          send(200, { ok: true, before, after: snapshot() });
        } catch {
          send(400, { error: 'Could not move that block.' });
        }
      });
    },
  };
}

function seedListingCard(grid, data, order) {
  const previous = data.listings && typeof data.listings === 'object' ? data.listings : {};
  const sibling = LISTING_GRIDS.map((key) => previous[key]).find(Boolean) ?? {};
  const year = `'${new Date().getFullYear().toString().slice(-2)}`;
  const image = String(
    sibling.image
    || data.teaser?.coverImage
    || 'black-token.svg',
  );
  const base = {
    order,
    image,
    bg: String(sibling.bg || '#efefef'),
    dark: Boolean(sibling.dark),
    full: false,
  };
  const hoverImage = String(sibling.hoverImage || '').trim();
  if (hoverImage) base.hoverImage = hoverImage;
  if (grid === 'play') {
    return {
      ...base,
      meta: String(sibling.meta || sibling.year || ''),
    };
  }
  return {
    ...base,
    year: String(sibling.year || sibling.meta || year),
  };
}

export async function seedProjectListings(grid, slugs) {
  const projectsDir = path.join(process.cwd(), 'src/content/projects');
  const files = readdirSync(projectsDir).filter((file) => file.endsWith('.json') && !file.endsWith('-old.json'));
  const docs = new Map();
  let maxOrder = 0;
  for (const file of files) {
    try {
      const data = JSON.parse(await readFile(path.join(projectsDir, file), 'utf8'));
      docs.set(file.replace(/\.json$/, ''), { file: path.join(projectsDir, file), data });
      const order = Number(data.listings?.[grid]?.order);
      if (Number.isFinite(order) && order > maxOrder) maxOrder = order;
    } catch {
    }
  }
  for (const slug of slugs) {
    const doc = docs.get(slug);
    if (!doc || doc.data.listings?.[grid]) continue;
    if (!doc.data.listings || typeof doc.data.listings !== 'object' || Array.isArray(doc.data.listings)) doc.data.listings = {};
    maxOrder += 1;
    doc.data.listings[grid] = seedListingCard(grid, doc.data, maxOrder);
    await writeProjectJson(doc.file, doc.data);
  }
}

function coverForGalleryPage(data, grid) {
  const listings = data.listings && typeof data.listings === 'object' ? data.listings : {};
  const onGallery = Boolean(listings[grid]);
  const listing = listings[grid]
    ?? LISTING_GRIDS.map((key) => listings[key]).find(Boolean)
    ?? {};
  const isTeaser = data.status === 'teaser';
  const rawImage = isTeaser
    ? (data.teaser?.coverImage || listing.image || '')
    : (listing.image || data.teaser?.coverImage || '');
  const hasCover = !isPlaceholderCoverSrc(rawImage);
  const image = hasCover ? String(rawImage) : PLACEHOLDER_COVER;
  const order = onGallery ? Number(listings[grid].order) : Number.POSITIVE_INFINITY;
  const variants = listing.variants
    && typeof listing.variants === 'object'
    && !Array.isArray(listing.variants)
    ? structuredClone(listing.variants)
    : structuredClone(PLACEHOLDER_IMAGE_VARIANTS);
  /** @type {Record<string, unknown>} */
  const cover = {
    onGallery,
    hasCover,
    image,
    coverUrl: hasCover ? assetUrlFromSrc(image) : '',
    bg: String(listing.bg || '#efefef'),
    dark: Boolean(listing.dark),
    full: Boolean(listing.full),
    subtitle: String(grid === 'play' ? (listing.meta || listing.year || '') : (listing.year || listing.meta || '')),
    mobileInset: listing.mobileInset === true,
    ...(typeof listing.outline === 'boolean' ? { outline: listing.outline } : {}),
    ...(typeof listing.rounded === 'boolean' ? { rounded: listing.rounded } : {}),
    hoverImage: String(listing.hoverImage || ''),
    order: Number.isFinite(order) ? order : Number.POSITIVE_INFINITY,
    variants,
  };
  const hoverVariants = listing.hoverVariants
    && typeof listing.hoverVariants === 'object'
    && !Array.isArray(listing.hoverVariants)
    ? structuredClone(listing.hoverVariants)
    : undefined;
  if (hoverVariants) {
    cover.hoverVariants = hoverVariants;
  }
  if (typeof listing.hoverDark === 'boolean') {
    cover.hoverDark = listing.hoverDark;
  }
  const srcWidth = Number(listing.srcWidth);
  const srcHeight = Number(listing.srcHeight);
  if (Number.isFinite(srcWidth) && srcWidth > 0) cover.srcWidth = Math.round(srcWidth);
  if (Number.isFinite(srcHeight) && srcHeight > 0) cover.srcHeight = Math.round(srcHeight);
  return cover;
}

export function galleryMembershipDevWriter() {
  return {
    name: 'gallery-membership-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/gallery-membership', async (req, res, next) => {
        const send = (status, payload) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(payload));
        };

        if (req.method === 'GET') {
          try {
            const url = new URL(req.url ?? '/', 'http://localhost');
            const grid = String(url.searchParams.get('grid') || '');
            if (!LISTING_GRIDS.includes(grid)) {
              send(400, { error: 'That gallery cannot be edited.' });
              return;
            }
            const projectsDir = path.join(process.cwd(), 'src/content/projects');
            const files = readdirSync(projectsDir)
              .filter((file) => file.endsWith('.json') && !file.endsWith('-old.json'));
            /** @type {Array<Record<string, unknown>>} */
            const pages = [];
            for (const file of files) {
              const slug = file.replace(/\.json$/, '');
              try {
                const data = JSON.parse(await readFile(path.join(projectsDir, file), 'utf8'));
                const cover = coverForGalleryPage(data, grid);
                pages.push({
                  slug,
                  title: String(data.title || slug),
                  status: validateStatus(data.status, 'published'),
                  standalone: data.layout === 'standalone',
                  ...cover,
                });
              } catch {
                pages.push({
                  slug,
                  title: slug,
                  status: 'draft',
                  onGallery: false,
                  hasCover: false,
                  image: PLACEHOLDER_COVER,
                  coverUrl: '',
                  bg: '#efefef',
                  dark: false,
                  full: false,
                  subtitle: '',
                  hoverImage: '',
                  order: Number.POSITIVE_INFINITY,
                  variants: structuredClone(PLACEHOLDER_IMAGE_VARIANTS),
                });
              }
            }
            pages.sort((a, b) => {
              if (Boolean(a.onGallery) !== Boolean(b.onGallery)) {
                return a.onGallery ? -1 : 1;
              }
              if (a.onGallery && b.onGallery && a.order !== b.order) {
                return a.order - b.order;
              }
              return String(a.title).localeCompare(String(b.title));
            });
            send(200, { grid, pages });
          } catch {
            send(400, { error: 'Could not load gallery pages.' });
          }
          return;
        }

        if (req.method !== 'POST') {
          next();
          return;
        }

        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const grid = String(body.grid || '');
          if (!LISTING_GRIDS.includes(grid)) {
            send(400, { error: 'That gallery cannot be updated.' });
            return;
          }
          const wanted = Array.isArray(body.slugs)
            ? [...new Set(body.slugs.map((value) => String(value || '').trim()).filter(Boolean))]
            : [];
          const wantedSet = new Set(wanted);
          const projectsDir = path.join(process.cwd(), 'src/content/projects');
          const files = readdirSync(projectsDir)
            .filter((file) => file.endsWith('.json') && !file.endsWith('-old.json'));

          let maxOrder = 0;
          for (const file of files) {
            try {
              const data = JSON.parse(await readFile(path.join(projectsDir, file), 'utf8'));
              const order = Number(data.listings?.[grid]?.order);
              if (Number.isFinite(order) && order > maxOrder) maxOrder = order;
            } catch {
            }
          }

          if (grid === 'play') {
            try {
              const playDir = path.join(process.cwd(), 'src/content/play');
              for (const file of readdirSync(playDir).filter((name) => name.endsWith('.json'))) {
                const data = JSON.parse(await readFile(path.join(playDir, file), 'utf8'));
                const order = Number(data.order);
                if (Number.isFinite(order) && order > maxOrder) maxOrder = order;
              }
            } catch {
            }
          }

          let nextOrder = maxOrder;
          for (const file of files) {
            const slug = file.replace(/\.json$/, '');
            const filePath = path.join(projectsDir, file);
            const data = JSON.parse(await readFile(filePath, 'utf8'));
            if (!data.listings || typeof data.listings !== 'object' || Array.isArray(data.listings)) {
              data.listings = {};
            }
            const hasListing = Boolean(data.listings[grid]);
            const shouldHave = wantedSet.has(slug);
            let changed = false;
            if (hasListing && !shouldHave) {
              delete data.listings[grid];
              changed = true;
            }
            if (!hasListing && shouldHave) {
              nextOrder += 1;
              data.listings[grid] = seedListingCard(grid, data, nextOrder);
              changed = true;
            }
            if (!Object.keys(data.listings).length) delete data.listings;
            if (changed) await writeProjectJson(filePath, data);
          }

          const items = Array.isArray(body.items) ? body.items : [];
          for (const entry of items) {
            const order = Number(entry.order);
            if (!Number.isInteger(order) || order < 1) continue;
            if (entry.type === 'project') {
              const slug = String(entry.slug || '').trim();
              const relativeFile = resolveEditableDocument(slug);
              if (!relativeFile) continue;
              const file = path.join(process.cwd(), relativeFile);
              const data = JSON.parse(await readFile(file, 'utf8'));
              if (!data.listings?.[grid]) continue;
              data.listings[grid].order = order;
              if (typeof entry.full === 'boolean') {
                data.listings[grid].full = entry.full;
              }
              await writeProjectJson(file, data);
            }
          }

          send(200, { ok: true });
        } catch {
          send(400, { error: 'Could not save gallery membership.' });
        }
      });
    },
  };
}

export function listingOrderDevWriter() {
  return {
    name: 'listing-order-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/listing-order', async (req, res, next) => {
        if (req.method !== 'POST') {
          next();
          return;
        }
        const send = (status, payload) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(payload));
        };
        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const grid = String(body.grid || '');
          if (!LISTING_GRIDS.includes(grid)) {
            send(400, { error: 'That grid cannot be updated.' });
            return;
          }
          const items = Array.isArray(body.items) ? body.items : [];
          for (const entry of items) {
            const order = Number(entry.order);
            if (!Number.isInteger(order) || order < 1) continue;
            if (entry.type === 'project') {
              const slug = String(entry.slug || '').trim();
              const relativeFile = resolveEditableDocument(slug);
              if (!relativeFile) continue;
              const file = path.join(process.cwd(), relativeFile);
              const data = JSON.parse(await readFile(file, 'utf8'));
              if (!data.listings?.[grid]) continue;
              data.listings[grid].order = order;
              if (typeof entry.full === 'boolean') {
                data.listings[grid].full = entry.full;
              }
              await writeProjectJson(file, data);
            }
          }

          send(200, { ok: true });
        } catch {
          send(400, { error: 'Could not save listing order.' });
        }
      });
    },
  };
}

export function projectDeleteDevWriter() {
  return {
    name: 'project-delete-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/project-delete', async (req, res, next) => {
        if (req.method !== 'POST') {
          next();
          return;
        }
        const send = (status, payload) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(payload));
        };
        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const slug = String(body.slug || '').trim();
          if (!/^[a-z0-9-]+$/.test(slug)) {
            send(400, { error: 'Enter a valid slug.' });
            return;
          }
          const { file } = await assertModernProject(slug);
          await rm(file, { force: true });
          invalidateAstroRouteCache(server);
          send(200, { ok: true });
        } catch (error) {
          send(400, { error: error instanceof Error ? error.message : 'Could not delete the project.' });
        }
      });
    },
  };
}

export function projectRenameDevWriter() {
  return {
    name: 'project-rename-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/project-rename', async (req, res, next) => {
        if (req.method !== 'POST') {
          next();
          return;
        }
        const send = (status, payload) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(payload));
        };
        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const slug = String(body.slug || '').trim();
          const newSlug = String(body.newSlug || '').trim();
          if (!/^[a-z0-9-]+$/.test(slug) || !/^[a-z0-9-]+$/.test(newSlug) || slug === newSlug) {
            send(400, { error: 'Enter a valid new slug.' });
            return;
          }
          const newFile = path.join(process.cwd(), `src/content/projects/${newSlug}.json`);
          try {
            await readFile(newFile);
            send(400, { error: 'A project with that slug already exists.' });
            return;
          } catch {
          }
          const pageFile = path.join(process.cwd(), `src/pages/${newSlug}.astro`);
          try {
            await readFile(pageFile);
            send(400, { error: 'A page with that slug already exists.' });
            return;
          } catch {
          }

          const { file, data } = await assertModernProject(slug);
          data.slug = newSlug;
          await writeProjectJson(newFile, data);
          await rm(file, { force: true });
          invalidateAstroRouteCache(server);
          send(200, { ok: true, slug: newSlug });
        } catch (error) {
          send(400, { error: error instanceof Error ? error.message : 'Could not rename the project.' });
        }
      });
    },
  };
}

export function projectRouteWatcher() {
  return {
    name: 'project-route-watcher',
    apply: 'serve',
    configureServer(server) {
      const dir = path.resolve(server.config.root, 'src/content/projects');
      let watcher;
      try {
        watcher = watch(dir, (event, file) => {
          if (event === 'rename' && file?.endsWith('.json')) invalidateAstroRouteCache(server);
        });
      } catch {
        return;
      }
      server.httpServer?.once('close', () => watcher.close());
    },
  };
}
