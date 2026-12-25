// @ts-check
import { isDerivativeToken } from './scripts/image-derivatives.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import { normalizeHref } from './src/lib/normalizeHref.mjs';

import tailwindcss from '@tailwindcss/vite';
import react from '@astrojs/react';
import {
  buildImageCarouselSection,
  buildImageCarouselSectionFromSrcs,
  buildImageGridSection,
  buildImageGridSectionFromSrcs,
  buildImageSection,
  buildImageSectionFromSrcs,
  buildPlaceholderImageSection,
  buildPlaceholderImageGridSection,
  buildPlaceholderImageCarouselSection,
  buildPlaceholderItem,
  mediaDevServer,
  fillPlaceholderImageSection,
  listingOrderDevWriter,
  galleryMembershipDevWriter,
  sectionOrderDevWriter,
  blockOpsDevWriter,
  isDocumentView,
  blockViewId,
  projectCreateDevWriter,
  projectDeleteDevWriter,
  projectRenameDevWriter,
  projectSettingsDevWriter,
  seedProjectListings,
  readDevDocument,
  isRailView,
  resolveDevFieldTarget,
  resolveEditableDocument,
  validateProjectOutline,
  validateProjectOutlineTargets,
  uploadDevWriter,
  videoPosterDevWriter,
  writeDevDocument,
  devAuthoringState,
  devAuthoringRequestQueue,
  writeAtomicJson,
  markAutomaticImageAltIntent,
  projectRouteWatcher,
} from './scripts/dev-api-plugins.mjs';
import { normalizeOutline, outlineFromNav } from './src/lib/projectOutline.ts';
import { branchUpdateDevWriter } from './scripts/dev-branch-update.mjs';
import {
  assetsDevWriter,
  normalizeAssetSrc,
  readMediaDimsFromSrc,
  removeMediaItemFromDocument,
} from './scripts/dev-assets.mjs';
import { contentHmrGate, suppressContentHmr } from './scripts/content-hmr-gate.mjs';
import { publishDevWriter } from './scripts/dev-publish.mjs';
import { issueDevWriter } from './scripts/dev-issue.mjs';
import { commitEngineDevWriter } from './scripts/dev-commit-engine.mjs';
import { mediaCollectorIntegration } from './scripts/collect-shipped-assets.mjs';
import { devCanvasShell } from './scripts/dev-canvas-shell.mjs';
import { productionBoundary } from './scripts/production-boundary.mjs';
import {
  TOKENS_RELATIVE_PATH,
  CSS_RELATIVE_PATH,
  generateTokenBlock,
  applyTokenBlock,
} from './scripts/build-tokens.mjs';
import { homeStageRatioChangeError } from './src/lib/homeStageRatio.mjs';
import { canonicalizeProjectStackSpacing, isProjectStackSpacingPath } from './src/lib/projectStackSpacing.js';
import { awardBlockSizeWriter } from './scripts/award-block-size-writer.mjs';
import { carouselDragTuningWriter } from './scripts/carousel-drag-tuning-writer.mjs';
import { devPanelStateWriter } from './scripts/dev-panel-state-writer.mjs';
import { signupDevApi } from './scripts/signup-dev-api.mjs';
import { localCheckoutDevApi } from './scripts/local-checkout-dev-api.mjs';
import { annotationDevWriter } from './scripts/dev-annotations.mjs';
import { componentNotesDevApi } from './scripts/dev-component-notes.mjs';
import { debugRecordDevApi } from './scripts/dev-debug-record.mjs';
import { createSectionRestoreStore } from './scripts/dev-section-restore.mjs';
import { isSafeContentPath, resolveContentTarget } from './src/lib/devContentTarget.mjs';
import { COLUMN_CHILD_TYPES } from './src/lib/blockTree.mjs';
import { buildProjectListSection, projectListError, supportsProjectList } from './src/lib/projectLists.mjs';
import { buildRailSection, railInsertError } from './src/lib/projectRail.mjs';
import { normalizeImageBackground } from './src/lib/imageBackground.mjs';
import { imageAppearanceChangeError } from './src/lib/imageAppearance.mjs';
import { isVideoSrc } from './src/lib/imageUpload.mjs';
import { isPlaceholderSrc } from './src/lib/projectImageFrame';
import { normalizeImageGridGap } from './src/lib/responsiveImage';
import { imageDescriptionsDevWriter } from './scripts/dev-image-descriptions.mjs';
import { devInspectors, lapseInstalled } from './scripts/dev-inspectors.mjs';

const isSafePathPart = (part) => (
  (typeof part === 'string' || typeof part === 'number') &&
  part !== '__proto__' &&
  part !== 'prototype' &&
  part !== 'constructor'
);

const resolveSavePath = (data, change) => resolveContentTarget(data, change?.path, change?.target);

const normalizeIntroHeight = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(100, Math.max(1, Math.round(number))) : 75;
};

const normalizeCanonicalIntroHeight = (data, value) => {
  const height = normalizeIntroHeight(value);
  if (!Array.isArray(data.sections)) throw new Error('Intro height requires an Intro block.');
  const hasIntro = data.sections.some((section) => (
    section && typeof section === 'object'
    && (section.type === 'bodyText' || section.type === 'sectionTitle')
    && section.intro === true
  ));
  if (!hasIntro) throw new Error('Intro height requires an Intro block.');
  data.introHeight = height;
  for (const section of data.sections) {
    if (section && typeof section === 'object' && section.intro === true) {
      delete section.introHeight;
    }
  }
  return height;
};

const collectRefTokenEntries = (refNode) => {
  /** @type {Map<string, Array<string | number>>} */
  const entries = new Map();
  const walk = (node, pathParts) => {
    if (node && typeof node === 'object' && !Array.isArray(node) && Object.prototype.hasOwnProperty.call(node, '$value')) {
      entries.set(`--${pathParts.join('-')}`, pathParts);
      return;
    }
    if (node && typeof node === 'object' && !Array.isArray(node)) {
      for (const key of Object.keys(node)) walk(node[key], [...pathParts, key]);
    }
  };
  walk(refNode, ['ref']);
  return entries;
};
const IMAGE_VIEWPORTS = new Set(['desktop', 'tablet', 'mobile']);

// known limit: issue #277
const normalizeConstrainValue = (raw) => {
  if (raw === 'text') return 'text';
  if (raw === true) return 80;
  if (raw === false || raw === null || raw === undefined) return 100;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n >= 100) return 100;
  const stepped = Math.round(n / 10) * 10;
  if (stepped < 30 || stepped > 90) return null;
  return stepped;
};
const isAllowedAspectRatio = (value) => {
  if (value === 'original') return true;
  const match = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(String(value));
  if (!match) return false;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
};

const clampRound = (value, min, max, decimals) => {
  const bounded = Math.min(max, Math.max(min, value));
  const factor = 10 ** decimals;
  return Math.round(bounded * factor) / factor;
};

/** @returns {import('vite').Plugin} */
function imageCropDevWriter() {
  return {
    name: 'image-crop-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/image-crop', async (req, res, next) => {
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

          const documentKey = String(body.document || '');
          const fieldPath = body.path;
          if (
            !resolveEditableDocument(documentKey) ||
            !Array.isArray(fieldPath) ||
            fieldPath.length > 8 ||
            !fieldPath.every(isSafePathPart) ||
            fieldPath.length === 0
          ) {
            send(400, { error: 'That image is not editable.' });
            return;
          }

          let targetInfo;
          try {
            targetInfo = resolveDevFieldTarget(documentKey, '', fieldPath);
          } catch (error) {
            send(400, { error: error instanceof Error ? error.message : 'That image is not editable.' });
            return;
          }

          const data = await readDevDocument(targetInfo.relativeFile);
          const result = await applyCropChangeFromSource(data, body);
          if (!result.ok) {
            send(400, { error: result.error });
            return;
          }

          await writeDevDocument(targetInfo.relativeFile, data);
          send(200, {
            ok: true,
            document: documentKey,
            ...(body.clearVariants === true ? { cleared: true } : {}),
            ...(body.variants ? { variants: body.variants } : {}),
            ...(typeof body.constrained === 'boolean' ? { constrained: body.constrained } : {}),
            ...(typeof body.centered === 'boolean' ? { centered: body.centered } : {}),
          });
        } catch {
          send(400, { error: 'Could not parse or write the crop.' });
        }
      });
    },
  };
}

/** @returns {import('vite').Plugin} */
function imageGridDevWriter() {
  return {
    name: 'image-grid-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/image-grid', async (req, res, next) => {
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

                    const documentKey = String(body.document || '');
          const fieldPath = body.path;
          const target = resolveDevFieldTarget(documentKey, '', fieldPath);
          if (
            !target?.relativeFile ||
            !Array.isArray(target.path) ||
            !target.path.length ||
            target.path.length > 8 ||
            !target.path.every(isSafePathPart)
          ) {
            send(400, { error: 'That grid is not editable.' });
            return;
          }

          const requestedColumns = body.columns && typeof body.columns === 'object'
            ? body.columns
            : {};
          /** @type {Record<string, number>} */
          const columns = {};
          for (const viewport of IMAGE_VIEWPORTS) {
            const count = Number(requestedColumns[viewport]);
            if (!Number.isFinite(count) || count < 1 || count > 6) {
              send(400, { error: 'Use 1–6 columns for each display width.' });
              return;
            }
            columns[viewport] = Math.round(count);
          }

          const gap = normalizeImageGridGap(body.gap);
          if (gap === null) {
            send(400, { error: 'Use a half or full gap for each display width.' });
            return;
          }

          const requestedConstrained = body.constrained && typeof body.constrained === 'object'
            ? body.constrained
            : {};
          /** @type {Record<string, number>} */
          const constrained = {};
          for (const viewport of IMAGE_VIEWPORTS) {
            const value = normalizeConstrainValue(requestedConstrained[viewport]);
            if (value === null) {
              send(400, { error: 'Use a constrain width of 30–90% (or None).' });
              return;
            }
            constrained[viewport] = value;
          }

          const defaultAspectRatio = String(body.defaultAspectRatio || '');
          if (!isAllowedAspectRatio(defaultAspectRatio)) {
            send(400, { error: 'Use a supported default aspect ratio.' });
            return;
          }

          const data = await readDevDocument(target.relativeFile);
          let resolvedPath;
          try {
            resolvedPath = resolveContentTarget(data, fieldPath, body.target);
          } catch (error) {
            send(400, { error: error instanceof Error ? error.message : 'That grid is not editable.' });
            return;
          }

          let node = data;
          for (const part of resolvedPath) {
            if (
              node === null ||
              typeof node !== 'object' ||
              !Object.prototype.hasOwnProperty.call(node, part)
            ) {
              send(404, { error: 'That grid path no longer exists.' });
              return;
            }
            node = node[part];
          }
          if (node === null || typeof node !== 'object' || Array.isArray(node)) {
            send(404, { error: 'That path does not point to a grid.' });
            return;
          }

          const itemIds = Array.isArray(node.items)
            ? node.items.map((item, index) => String(item?.id || `item-${index}`))
            : [];
          const knownIds = new Set(itemIds);
          /** @type {Record<string, { visible: string[] }>} */
          const layouts = {};
          const requestedLayouts = body.layouts && typeof body.layouts === 'object'
            ? body.layouts
            : {};
          for (const viewport of IMAGE_VIEWPORTS) {
            const visible = requestedLayouts[viewport]?.visible;
            if (!Array.isArray(visible)) continue;
            const seen = new Set();
            const cleaned = [];
            for (const rawId of visible) {
              const id = String(rawId || '');
              if (!knownIds.has(id) || seen.has(id)) continue;
              seen.add(id);
              cleaned.push(id);
            }
            layouts[viewport] = { visible: cleaned };
          }

          node.columns = columns;
          if (Object.keys(gap).length) {
            node.gap = gap;
          } else {
            delete node.gap;
          }
          node.constrained = constrained;
          node.defaultAspectRatio = defaultAspectRatio;
          if (body.matchHeight === true) {
            node.matchHeight = true;
          } else {
            delete node.matchHeight;
          }
          if (Object.keys(layouts).length) {
            node.layouts = layouts;
          } else {
            delete node.layouts;
          }
          // known limit: issue #275
          if (Array.isArray(node.items)) {
            for (const item of node.items) {
              if (item && typeof item === 'object') delete item.hideOnMobile;
            }
          }
          await writeDevDocument(target.relativeFile, data);
          send(200, {
            ok: true,
            document: documentKey,
            columns,
            gap,
            constrained,
            defaultAspectRatio,
            matchHeight: body.matchHeight === true,
            layouts,
          });
        } catch {
          send(400, { error: 'Could not parse or write the grid settings.' });
        }
      });
    },
  };
}

/** @returns {import('vite').Plugin} */
function styleTokenDevWriter() {
  return {
    name: 'style-token-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/style-token', async (req, res, next) => {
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
          const token = String(body.token || '');
          const rawValue = String(body.value || '').trim();

          const tokensFile = path.join(process.cwd(), TOKENS_RELATIVE_PATH);
          const tokensJson = JSON.parse(await readFile(tokensFile, 'utf8'));
          const editableTokens = collectRefTokenEntries(tokensJson.ref);
          const tokenPath = editableTokens.get(token);

          if (!tokenPath) {
            send(400, { error: 'That colour token is not editable.' });
            return;
          }

          const shortHex = /^#([0-9a-f]{3})$/i.exec(rawValue);
          const longHex = /^#([0-9a-f]{6})$/i.exec(rawValue);
          if (!shortHex && !longHex) {
            send(400, { error: 'Use a 3- or 6-digit hex colour.' });
            return;
          }

          const value = shortHex
            ? `#${[...shortHex[1]].map((digit) => digit.repeat(2)).join('')}`.toLowerCase()
            : rawValue.toLowerCase();

          let node = tokensJson;
          for (const part of tokenPath.slice(0, -1)) node = node[part];
          node[tokenPath.at(-1)].$value = value;

          const cssFile = path.join(process.cwd(), CSS_RELATIVE_PATH);
          const cssSource = await readFile(cssFile, 'utf8');
          const block = generateTokenBlock(tokensJson);
          const { next: nextCss } = applyTokenBlock(cssSource, block);

          suppressContentHmr();
          await writeAtomicJson(tokensFile, tokensJson);
          await writeFile(cssFile, nextCss, 'utf8');
          send(200, { ok: true, token, value });
        } catch {
          send(400, { error: 'Could not parse or write the colour token.' });
        }
      });
    },
  };
}

/** @returns {import('vite').Plugin} */
function contentTextDevWriter() {
  return {
    name: 'content-text-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/content-text', async (req, res, next) => {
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
            if (size > 100_000) {
              send(413, { error: 'The text update is too large.' });
              return;
            }
            chunks.push(chunk);
          }

          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
                    const changes = Array.isArray(body.changes) ? body.changes : [];
          if (!changes.length) {
            send(400, { error: 'No text changes were provided.' });
            return;
          }

          const grouped = new Map();
          for (const change of changes) {
            const documentKey = String(change.document || '');
            const fieldPath = change.path;
            const value = change.value;
            const valueIsText = typeof value === 'string' && value.length <= 20_000;
            const valueIsParagraphs = (
              Array.isArray(value) &&
              value.every((paragraph) => typeof paragraph === 'string') &&
              value.join('').length <= 20_000
            );
            const target = resolveDevFieldTarget(documentKey, '', fieldPath);
            if (
              !target?.relativeFile ||
              !Array.isArray(target.path) ||
              !target.path.length ||
              target.path.length > 8 ||
              (!valueIsText && !valueIsParagraphs) ||
              !isSafeContentPath(target.path)
            ) {
              send(400, { error: 'One or more text fields are not editable.' });
              return;
            }
            const documentChanges = grouped.get(target.relativeFile) || [];
            documentChanges.push({ path: target.path, target: change.target, value });
            grouped.set(target.relativeFile, documentChanges);
          }

          for (const [relativeFile, documentChanges] of grouped) {
            const data = await readDevDocument(relativeFile);

            for (const change of documentChanges) {
              let resolvedPath;
              try {
                resolvedPath = resolveContentTarget(data, change.path, change.target);
              } catch (error) {
                send(400, { error: error instanceof Error ? error.message : 'An editable text path no longer exists.' });
                return;
              }
              let target = data;
              for (const part of resolvedPath.slice(0, -1)) {
                if (
                  target === null ||
                  typeof target !== 'object' ||
                  !Object.prototype.hasOwnProperty.call(target, part)
                ) {
                  send(400, { error: 'An editable text path no longer exists.' });
                  return;
                }
                target = target[part];
              }

              const field = resolvedPath.at(-1);
              const currentValue = target?.[field];
              if (
                target === null ||
                typeof target !== 'object' ||
                !Object.prototype.hasOwnProperty.call(target, field) ||
                (
                  typeof currentValue !== 'string' &&
                  !(Array.isArray(currentValue) && currentValue.every((item) => typeof item === 'string'))
                ) ||
                (typeof currentValue === 'string') !== (typeof change.value === 'string')
              ) {
                send(400, { error: 'An editable text field no longer exists.' });
                return;
              }
              const isHeaderMenuHref = relativeFile === 'src/content/settings/header.json'
                && resolvedPath[0] === 'menuLinks'
                && field === 'href';
              if (isHeaderMenuHref) {
                const href = normalizeHref(change.value);
                if (!href) {
                  send(400, { error: 'Enter a valid menu link.' });
                  return;
                }
                target[field] = href;
              } else if (target.type === 'award' && field === 'href') {
                const href = normalizeHref(change.value);
                if (change.value.trim() && !href) {
                  send(400, { error: 'Enter a valid award link.' });
                  return;
                }
                target[field] = href || '';
              } else {
                target[field] = change.value;
              }
            }

            await writeDevDocument(relativeFile, data);
          }

          send(200, { ok: true, count: changes.length });
        } catch {
          send(400, { error: 'Could not parse or write the text changes.' });
        }
      });
    },
  };
}


/**
 * @param {unknown} data
 * @param {Array<string | number>} fieldPath
 */
const resolvePathTarget = (data, fieldPath) => {
  let target = data;
  for (const part of fieldPath) {
    if (
      target === null ||
      typeof target !== 'object' ||
      !Object.prototype.hasOwnProperty.call(target, part)
    ) {
      return null;
    }
    target = target[part];
  }
  return target;
};

/**
 * @param {Record<string, unknown>} target
 * @param {Record<string, unknown>} change
 */
const applyImageWidthFlags = (target, change) => {
  let touched = false;
  if (typeof change.mobileInset === 'boolean') {
    if (change.mobileInset) target.mobileInset = true;
    else delete target.mobileInset;
    touched = true;
  }
  if (typeof change.constrained === 'boolean') {
    if (change.constrained) target.constrained = true;
    else delete target.constrained;
    touched = true;
  } else if (change.constrained && typeof change.constrained === 'object' && !Array.isArray(change.constrained)) {
    const constrained = Object.fromEntries(Object.entries(change.constrained)
      .map(([viewport, value]) => [viewport, normalizeConstrainValue(value)]));
    if (Object.keys(constrained).length) target.constrained = constrained;
    else delete target.constrained;
    touched = true;
  }
  if (typeof change.centered === 'boolean') {
    if (change.centered) target.centered = true;
    else delete target.centered;
    touched = true;
  }
  if (Object.prototype.hasOwnProperty.call(change, 'maxVh') || typeof change.max80 === 'boolean') {
    const raw = Object.prototype.hasOwnProperty.call(change, 'maxVh') ? change.maxVh : (change.max80 ? 80 : 0);
    const n = Math.round(Number(raw));
    const allowed = new Set([90, 80, 70, 60, 50, 40, 30]);
    if (allowed.has(n)) {
      target.maxVh = n;
    } else {
      delete target.maxVh;
    }
    delete target.max80;
    touched = true;
  }
  return touched;
};

export async function applyCropChangeFromSource(data, change) {
  const validation = applyCropChange(structuredClone(data), change);
  if (!validation.ok) return validation;
  if (typeof change.src !== 'string') return applyCropChange(data, change);
  const dims = await readMediaDimsFromSrc(change.src);
  if (!dims) {
    const message = isVideoSrc(change.src)
      ? 'Could not read that video file. Ensure it exists and ffprobe is installed, then choose the video again.'
      : 'Could not read that image file. Choose the image again before saving.';
    return { ok: false, error: message };
  }
  return applyCropChange(data, { ...change, ...dims });
}

/** @returns {{ ok: true } | { ok: false, error: string }} */
export const applyCropChange = (data, change) => {
  const fieldPath = change.path;
  if (!isSafeContentPath(fieldPath)) {
    return { ok: false, error: 'That image is not editable.' };
  }
  let resolvedPath;
  try { resolvedPath = resolveSavePath(data, change); } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'That image is not editable.' };
  }
  const target = resolvePathTarget(data, resolvedPath);
  if (target === null || typeof target !== 'object' || Array.isArray(target)) {
    return { ok: false, error: 'That image path no longer exists.' };
  }
  const hasAwardBadge = Object.prototype.hasOwnProperty.call(change, 'awardBadge');
  if (hasAwardBadge) {
    const sectionIndex = resolvedPath[0] === 'sections' ? resolvedPath[1] : null;
    const section = resolvedPath[0] === 'sections' && Number.isInteger(sectionIndex)
      ? data.sections?.[sectionIndex]
      : null;
    const directCarouselItem = resolvedPath.length === 4
      && section?.type === 'imageCarousel'
      && resolvedPath[2] === 'items'
      && Number.isInteger(resolvedPath[3]);
    const nestedCarouselItem = resolvedPath.length === 6
      && section?.type === 'imageGrid'
      && resolvedPath[2] === 'items'
      && Number.isInteger(resolvedPath[3])
      && section.items?.[resolvedPath[3]]?.type === 'imageCarousel'
      && resolvedPath[4] === 'items'
      && Number.isInteger(resolvedPath[5]);
    if (!directCarouselItem && !nestedCarouselItem) {
      return { ok: false, error: 'Award badges can only be set on carousel items.' };
    }
    if (change.awardBadge !== null && change.awardBadge !== ''
      && !(typeof change.awardBadge === 'string' && CAROUSEL_AWARD_BADGES.has(change.awardBadge))) {
      return { ok: false, error: 'Use a supported carousel award badge.' };
    }
    if (change.awardBadge && (isVideoSrc(String(target.src ?? target.image ?? ''))
      || isPlaceholderSrc(String(target.src ?? target.image ?? '')))) {
      return { ok: false, error: 'Award badges can only be set on image carousel items.' };
    }
  }
  if (Object.prototype.hasOwnProperty.call(change, 'mobileInset') && typeof change.mobileInset !== 'boolean') {
    return { ok: false, error: 'Mobile inset must be a boolean.' };
  }
  const appearanceError = imageAppearanceChangeError(change);
  if (appearanceError) return { ok: false, error: appearanceError };
  const hasAppearance = typeof change.outline === 'boolean' || typeof change.rounded === 'boolean';
  if (hasAppearance && isVideoSrc(String(change.src ?? target.src ?? target.image ?? ''))) {
    return { ok: false, error: 'Outline and rounded corners apply to images only.' };
  }
  const hasAudio = Object.prototype.hasOwnProperty.call(change, 'audio');
  if (hasAudio && !(
    typeof change.audio === 'boolean'
    || (change.audio && typeof change.audio === 'object' && !Array.isArray(change.audio)
      && Object.entries(change.audio).every(([viewport, value]) => IMAGE_VIEWPORTS.has(viewport) && typeof value === 'boolean'))
  )) return { ok: false, error: 'Video audio settings are invalid.' };

  const requestedSrc = typeof change.src === 'string'
    ? (change.src === 'placeholder.svg' ? 'placeholder.svg' : normalizeAssetSrc(change.src))
    : '';
  if (isDerivativeToken(requestedSrc)) return { ok: false, error: 'Reload this editor before saving the image: its original file reference is missing.' };
  if (isVideoSrc(requestedSrc)) {
    const sectionIndex = resolvedPath[0] === 'sections' ? resolvedPath[1] : null;
    const section = resolvedPath[0] === 'sections' && Number.isInteger(sectionIndex)
      ? data.sections?.[sectionIndex]
      : null;
    const exactImage = resolvedPath.length === 2 && section?.type === 'image';
    const exactItem = resolvedPath.length === 4
      && (section?.type === 'imageGrid' || section?.type === 'imageCarousel')
      && resolvedPath[2] === 'items'
      && Number.isInteger(resolvedPath[3]);
    const nestedItem = resolvedPath.length === 6 && section?.type === 'imageGrid'
      && resolvedPath[2] === 'items' && Number.isInteger(resolvedPath[3])
      && section.items?.[resolvedPath[3]]?.type === 'imageCarousel'
      && resolvedPath[4] === 'items' && Number.isInteger(resolvedPath[5]);
    const allowed = exactImage || exactItem || nestedItem;
    if (!allowed) return { ok: false, error: 'Videos can only be placed in image blocks.' };
  }
  const hasBackground = Object.prototype.hasOwnProperty.call(change, 'background');
  const background = hasBackground ? normalizeImageBackground(change.background) : undefined;
  if (hasBackground && background === null) return { ok: false, error: 'Use a supported hex background colour or transparent.' };

  const parseVariantBlob = (blob) => {
    /** @type {Record<string, Partial<{ aspect: string, cx: number, cy: number, w: number }>>} */
    const variants = {};
    if (Array.isArray(blob) || blob === null || typeof blob !== 'object') {
      return { ok: false, error: 'Use supported viewports, aspect ratios and crop values.' };
    }
    for (const [viewport, requested] of Object.entries(blob)) {
      if (!IMAGE_VIEWPORTS.has(viewport) || requested === null || typeof requested !== 'object' || Array.isArray(requested)) {
        return { ok: false, error: 'Use supported viewports, aspect ratios and crop values.' };
      }
      const next = {};
      for (const key of Object.keys(requested)) {
        if (!['aspect', 'cx', 'cy', 'w'].includes(key)) {
          return { ok: false, error: 'Use supported viewports, aspect ratios and crop values.' };
        }
      }
      if (Object.prototype.hasOwnProperty.call(requested, 'aspect')) {
        if (typeof requested.aspect !== 'string' || !isAllowedAspectRatio(requested.aspect)) {
          return { ok: false, error: 'Use supported viewports, aspect ratios and crop values.' };
        }
        next.aspect = requested.aspect;
      }
      for (const key of ['cx', 'cy', 'w']) {
        if (!Object.prototype.hasOwnProperty.call(requested, key)) continue;
        const value = requested[key];
        if (typeof value !== 'number' || !Number.isFinite(value) || (key === 'w' && value <= 0)) {
          return { ok: false, error: 'Use supported viewports, aspect ratios and crop values.' };
        }
        next[key] = clampRound(value, key === 'w' ? 0.0001 : -100, 100, 6);
      }
      variants[viewport] = next;
    }
    if (!Object.keys(variants).length) {
      return { ok: false, error: 'No crop data was provided.' };
    }
    return { ok: true, variants };
  };

  const hasVariants = Object.prototype.hasOwnProperty.call(change, 'variants');
  const hasHoverVariants = Object.prototype.hasOwnProperty.call(change, 'hoverVariants');
  const parsedVariants = hasVariants ? parseVariantBlob(change.variants) : null;
  const parsedHoverVariants = hasHoverVariants ? parseVariantBlob(change.hoverVariants) : null;
  if (parsedVariants && !parsedVariants.ok) return parsedVariants;
  if (parsedHoverVariants && !parsedHoverVariants.ok) return parsedHoverVariants;
  if (Object.prototype.hasOwnProperty.call(change, 'constrained') && typeof change.constrained !== 'boolean') {
    const widths = change.constrained;
    if (!widths || typeof widths !== 'object' || Array.isArray(widths)
      || Object.entries(widths).some(([viewport, value]) => !IMAGE_VIEWPORTS.has(viewport)
        || !(value === 'text' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)))
        || normalizeConstrainValue(value) === null)) {
      return { ok: false, error: 'Use supported viewports and image widths.' };
    }
  }

  if (change.clearVariants === true) {
    delete target.variants;
    delete target.crop;
  }
  if (change.clearHoverVariants === true) delete target.hoverVariants;
  if (change.clearHoverImage === true) delete target.hoverImage;

  const hoverSlot = change.slot === 'hoverImage';
  if (typeof change.src === 'string' && !requestedSrc) {
    return { ok: false, error: 'That image file is not valid.' };
  }
  if (requestedSrc) {
    if (hoverSlot) {
      target.hoverImage = requestedSrc;
    } else if (
      Object.prototype.hasOwnProperty.call(target, 'image')
      && !Object.prototype.hasOwnProperty.call(target, 'src')
    ) {
      target.image = requestedSrc;
      const srcWidth = Number(change.srcWidth);
      const srcHeight = Number(change.srcHeight);
      if (Number.isFinite(srcWidth) && srcWidth > 0) {
        target.srcWidth = Math.round(srcWidth);
      } else {
        delete target.srcWidth;
      }
      if (Number.isFinite(srcHeight) && srcHeight > 0) {
        target.srcHeight = Math.round(srcHeight);
      } else {
        delete target.srcHeight;
      }
    } else {
      target.src = requestedSrc;
      const srcWidth = Number(change.srcWidth);
      const srcHeight = Number(change.srcHeight);
      if (Number.isFinite(srcWidth) && srcWidth > 0) {
        target.srcWidth = Math.round(srcWidth);
      } else {
        delete target.srcWidth;
      }
      if (Number.isFinite(srcHeight) && srcHeight > 0) {
        target.srcHeight = Math.round(srcHeight);
      } else {
        delete target.srcHeight;
      }
    }
  }
  if (hasAudio) {
    if (change.audio === true) delete target.audio;
    else target.audio = change.audio;
  }

  const hasWidthFlags = typeof change.constrained === 'boolean'
    || (change.constrained && typeof change.constrained === 'object' && !Array.isArray(change.constrained))
    || typeof change.centered === 'boolean'
    || Object.prototype.hasOwnProperty.call(change, 'maxVh')
    || typeof change.max80 === 'boolean'
    || typeof change.mobileInset === 'boolean';

  const applyVariants = (key, variants) => {
    target[key] ||= {};
    for (const [viewport, next] of Object.entries(variants)) {
      if (Object.keys(next).length) target[key][viewport] = next;
      else delete target[key][viewport];
    }
    if (!Object.keys(target[key]).length) delete target[key];
    delete target.crop;
  };
  const syncAspect = (key, viewport, aspect) => {
    if (aspect !== undefined) {
      target[key] ||= {};
      target[key][viewport] ||= {};
      target[key][viewport].aspect = aspect;
    } else if (target[key]?.[viewport]) {
      delete target[key][viewport].aspect;
      if (!Object.keys(target[key][viewport]).length) delete target[key][viewport];
      if (!Object.keys(target[key]).length) delete target[key];
    }
  };

  if (parsedHoverVariants) {
    applyVariants('hoverVariants', parsedHoverVariants.variants);
    for (const [viewport, next] of Object.entries(parsedHoverVariants.variants)) {
      if (!Object.prototype.hasOwnProperty.call(parsedVariants?.variants ?? {}, viewport)) {
        syncAspect('variants', viewport, next.aspect);
      }
    }
  }
  if (parsedVariants) {
    applyVariants('variants', parsedVariants.variants);
    for (const [viewport, next] of Object.entries(parsedVariants.variants)) {
      if (target.hoverVariants?.[viewport]) syncAspect('hoverVariants', viewport, next.aspect);
    }
  } else if (!parsedHoverVariants && !hasWidthFlags && !requestedSrc && !hasBackground && !hasAppearance && !hasAudio && !hasAwardBadge
    && change.clearVariants !== true && change.clearHoverVariants !== true && change.clearHoverImage !== true) {
    return { ok: false, error: 'No crop data was provided.' };
  }

  applyImageWidthFlags(target, change);
  for (const key of ['outline', 'rounded']) {
    if (typeof change[key] === 'boolean') target[key] = change[key];
  }
  if (hasBackground) {
    if (background === 'transparent') delete target.background;
    else target.background = background;
  }
  if (hasAwardBadge) {
    if (change.awardBadge === null || change.awardBadge === '') delete target.awardBadge;
    else target.awardBadge = change.awardBadge;
  }
  return { ok: true };
};

/** @returns {{ ok: true } | { ok: false, error: string }} */
export const applyGridChange = (data, change) => {
  const fieldPath = change.path;
  if (!isSafeContentPath(fieldPath) || !fieldPath.length) {
    return { ok: false, error: 'That grid is not editable.' };
  }
  let resolvedPath;
  try { resolvedPath = resolveSavePath(data, change); } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'That grid is not editable.' };
  }
  const target = resolvePathTarget(data, resolvedPath);
  if (target === null || typeof target !== 'object' || Array.isArray(target)) {
    return { ok: false, error: 'That grid path no longer exists.' };
  }

  const requestedColumns = change.columns && typeof change.columns === 'object'
    ? change.columns
    : {};
  /** @type {Record<string, number>} */
  const columns = {};
  for (const viewport of IMAGE_VIEWPORTS) {
    const count = Number(requestedColumns[viewport]);
    if (!Number.isFinite(count) || count < 1 || count > 6) {
      return { ok: false, error: 'Use 1–6 columns for each display width.' };
    }
    columns[viewport] = Math.round(count);
  }

  const gap = normalizeImageGridGap(change.gap);
  if (gap === null) {
    return { ok: false, error: 'Use a half or full gap for each display width.' };
  }

  const requestedConstrained = change.constrained && typeof change.constrained === 'object'
    ? change.constrained
    : {};
  /** @type {Record<string, number>} */
  const constrained = {};
  for (const viewport of IMAGE_VIEWPORTS) {
    const value = normalizeConstrainValue(requestedConstrained[viewport]);
    if (value === null) {
      return { ok: false, error: 'Use a constrain width of 30–90% (or None).' };
    }
    constrained[viewport] = value;
  }

  const defaultAspectRatio = String(change.defaultAspectRatio || '');
  if (!isAllowedAspectRatio(defaultAspectRatio)) {
    return { ok: false, error: 'Use a supported default aspect ratio.' };
  }

  const itemIds = Array.isArray(target.items)
    ? target.items.map((item, index) => String(item?.id || `item-${index}`))
    : [];
  const knownIds = new Set(itemIds);
  /** @type {Record<string, { visible: string[] }>} */
  const layouts = {};
  const requestedLayouts = change.layouts && typeof change.layouts === 'object'
    ? change.layouts
    : {};
  for (const viewport of IMAGE_VIEWPORTS) {
    const visible = requestedLayouts[viewport]?.visible;
    if (!Array.isArray(visible)) continue;
    const seen = new Set();
    const cleaned = [];
    for (const rawId of visible) {
      const id = String(rawId || '');
      if (!knownIds.has(id) || seen.has(id)) continue;
      seen.add(id);
      cleaned.push(id);
    }
    layouts[viewport] = { visible: cleaned };
  }

  target.columns = columns;
  if (Object.keys(gap).length) {
    Object.assign(target, { gap });
  } else {
    Reflect.deleteProperty(target, 'gap');
  }
  target.constrained = constrained;
  target.defaultAspectRatio = defaultAspectRatio;
  if (change.matchHeight === true) {
    target.matchHeight = true;
  } else {
    delete target.matchHeight;
  }
  if (Object.keys(layouts).length) {
    target.layouts = layouts;
  } else {
    delete target.layouts;
  }
  if (Array.isArray(target.items)) {
    for (const item of target.items) {
      if (item && typeof item === 'object') delete item.hideOnMobile;
    }
  }
  return { ok: true };
};

const CAROUSEL_ORIENTATIONS = new Set(['horizontal', 'vertical']);
const CAROUSEL_HEIGHT_MODES = new Set(['dynamic', 'tallest']);
const CAROUSEL_DOTS_PLACEMENTS = new Set(['outside', 'over', 'hidden']);
// known limit: issue #277
const CAROUSEL_MAX_VH = new Set([90, 80, 70, 60, 50, 40, 30]);
const CAROUSEL_BREAKPOINTS = new Set(['tablet', 'mobile']);
const CAROUSEL_AWARD_BADGES = new Set(['red-dot-2026']);

const sanitizeCarouselVisibleIds = (itemIds, requested) => {
  const knownIds = new Set(itemIds);
  const seen = new Set();
  const visible = [];
  for (const rawId of Array.isArray(requested) ? requested : []) {
    const id = String(rawId || '');
    if (!knownIds.has(id) || seen.has(id)) continue;
    seen.add(id);
    visible.push(id);
  }
  return visible.length ? visible : [...itemIds];
};

const parseCarouselBreakpointOverride = (raw, itemIds) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Use a supported carousel breakpoint override.' };
  }
  const out = {};
  if (Object.prototype.hasOwnProperty.call(raw, 'heightMode')) {
    const heightMode = String(raw.heightMode || '');
    if (!CAROUSEL_HEIGHT_MODES.has(heightMode)) {
      return { ok: false, error: 'Use a supported carousel height mode.' };
    }
    out.heightMode = heightMode;
  }
  if (Object.prototype.hasOwnProperty.call(raw, 'dotsPlacement')) {
    const dotsPlacement = String(raw.dotsPlacement || 'outside');
    if (!CAROUSEL_DOTS_PLACEMENTS.has(dotsPlacement)) {
      return { ok: false, error: 'Use a supported position-dot placement.' };
    }
    out.dotsPlacement = dotsPlacement;
  }
  if (Object.prototype.hasOwnProperty.call(raw, 'maxHeightVh')) {
    const maxHeightVh = Math.round(Number(raw.maxHeightVh));
    if (CAROUSEL_MAX_VH.has(maxHeightVh)) out.maxHeightVh = maxHeightVh;
    else if (raw.maxHeightVh === null || raw.maxHeightVh === 0 || raw.maxHeightVh === '') {
      out.maxHeightVh = null;
    } else {
      return { ok: false, error: 'Use a supported max height.' };
    }
  }
  if (Object.prototype.hasOwnProperty.call(raw, 'scrollPinned')) {
    out.scrollPinned = raw.scrollPinned === true;
  }
  if (Object.prototype.hasOwnProperty.call(raw, 'visible')) {
    out.visible = sanitizeCarouselVisibleIds(itemIds, raw.visible);
  }
  return { ok: true, value: out };
};

/** @returns {{ ok: true } | { ok: false, error: string }} */
const applyCarouselChange = (data, change) => {
  const fieldPath = change.path;
  if (!isSafeContentPath(fieldPath) || !fieldPath.length) {
    return { ok: false, error: 'That carousel is not editable.' };
  }
  let resolvedPath;
  try { resolvedPath = resolveSavePath(data, change); } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'That carousel is not editable.' };
  }
  const target = resolvePathTarget(data, resolvedPath);
  if (target === null || typeof target !== 'object' || Array.isArray(target)) {
    return { ok: false, error: 'That carousel path no longer exists.' };
  }

  const itemIds = Array.isArray(target.items)
    ? target.items.map((item, index) => String(item?.id || `item-${index}`))
    : [];

  const orientation = String(change.orientation || '');
  if (!CAROUSEL_ORIENTATIONS.has(orientation)) {
    return { ok: false, error: 'Use a horizontal or vertical carousel.' };
  }

  const heightMode = String(change.heightMode || 'dynamic');
  if (!CAROUSEL_HEIGHT_MODES.has(heightMode)) {
    return { ok: false, error: 'Use a supported carousel height mode.' };
  }

  const dotsPlacement = String(change.dotsPlacement || 'outside');
  if (!CAROUSEL_DOTS_PLACEMENTS.has(dotsPlacement)) {
    return { ok: false, error: 'Use a supported position-dot placement.' };
  }

  target.orientation = orientation;
  if (heightMode === 'dynamic') delete target.heightMode;
  else target.heightMode = heightMode;
  if (dotsPlacement === 'outside') delete target.dotsPlacement;
  else target.dotsPlacement = dotsPlacement;

  const maxHeightVh = Math.round(Number(change.maxHeightVh));
  if (CAROUSEL_MAX_VH.has(maxHeightVh)) {
    target.maxHeightVh = maxHeightVh;
  } else if (change.maxHeightVh && change.maxHeightVh !== 0) {
    return { ok: false, error: 'Use a supported max height.' };
  } else {
    delete target.maxHeightVh;
  }

  if (change.scrollPinned === true) target.scrollPinned = true;
  else delete target.scrollPinned;

  if (Object.prototype.hasOwnProperty.call(change, 'visible')) {
    const visible = sanitizeCarouselVisibleIds(itemIds, change.visible);
    const isDefault = visible.length === itemIds.length
      && visible.every((id, index) => id === itemIds[index]);
    if (isDefault) delete target.visible;
    else target.visible = visible;
  }

  if (Object.prototype.hasOwnProperty.call(change, 'breakpoints')) {
    const rawBreakpoints = change.breakpoints;
    if (rawBreakpoints == null) {
      delete target.breakpoints;
    } else if (typeof rawBreakpoints !== 'object' || Array.isArray(rawBreakpoints)) {
      return { ok: false, error: 'Use a supported carousel breakpoints map.' };
    } else {
      const next = {};
      for (const key of Object.keys(rawBreakpoints)) {
        if (!CAROUSEL_BREAKPOINTS.has(key)) {
          return { ok: false, error: 'Use tablet or mobile carousel breakpoints.' };
        }
        const parsed = parseCarouselBreakpointOverride(rawBreakpoints[key], itemIds);
        if (!parsed.ok) return parsed;
        if (Object.keys(parsed.value).length) next[key] = parsed.value;
      }
      if (Object.keys(next).length) target.breakpoints = next;
      else delete target.breakpoints;
    }
  }

  if (change.constrained !== undefined) {
    const requestedConstrained = change.constrained && typeof change.constrained === 'object'
      ? change.constrained
      : {};
    /** @type {Record<string, number | 'text'>} */
    const constrained = {};
    for (const viewport of IMAGE_VIEWPORTS) {
      const value = normalizeConstrainValue(requestedConstrained[viewport]);
      if (value === null) {
        return { ok: false, error: 'Use a constrain width of 30–90% (or None).' };
      }
      constrained[viewport] = value;
    }
    if ([...IMAGE_VIEWPORTS].every((v) => constrained[v] === 100)) {
      delete target.constrained;
    } else {
      target.constrained = constrained;
    }
  }

  return { ok: true };
};

const MULTI_IMAGE_LAYOUTS = new Set(['grid', 'carousel']);

/** @param {any} carousel */
const withoutCarouselVisibility = (carousel) => {
  const { visible: _visible, breakpoints, ...rest } = carousel;
  if (!breakpoints || typeof breakpoints !== 'object' || Array.isArray(breakpoints)) return { ...rest, breakpoints };
  return {
    ...rest,
    breakpoints: Object.fromEntries(Object.entries(breakpoints).map(([key, value]) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return [key, value];
      const { visible: _hidden, ...override } = value;
      return [key, override];
    })),
  };
};

/**
 * @param {any} data
 * @param {any} change
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
export const applyMultiImageChange = (data, change) => {
  const fieldPath = change.path;
  if (!isSafeContentPath(fieldPath) || !fieldPath.length) {
    return { ok: false, error: 'That image set is not editable.' };
  }
  let resolvedPath;
  try { resolvedPath = resolveSavePath(data, change); } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'That image set is not editable.' };
  }
  const target = /** @type {any} */ (resolvePathTarget(data, resolvedPath));
  if (target === null || typeof target !== 'object' || Array.isArray(target)
    || (target.type !== 'imageGrid' && target.type !== 'imageCarousel')) {
    return { ok: false, error: 'That image set path no longer exists.' };
  }
  const isGridType = target.type === 'imageGrid';

  /** @type {Record<string, string>} */
  const layout = {};
  if (change.layout != null) {
    if (typeof change.layout !== 'object' || Array.isArray(change.layout)) {
      return { ok: false, error: 'Use grid or carousel for each display width.' };
    }
    for (const [viewport, value] of Object.entries(change.layout)) {
      if (!IMAGE_VIEWPORTS.has(viewport) || !MULTI_IMAGE_LAYOUTS.has(value)) {
        return { ok: false, error: 'Use grid or carousel for each display width.' };
      }
      layout[viewport] = value;
    }
  }
  const holdsCarousel = isGridType && Array.isArray(target.items)
    && target.items.some((/** @type {any} */ item) => item?.type === 'imageCarousel' && Array.isArray(item.items));
  if (holdsCarousel && Object.values(layout).includes('carousel')) {
    return { ok: false, error: 'This grid contains a carousel' };
  }

  const ownPart = isGridType ? change.grid : change.carousel;
  if (!ownPart || typeof ownPart !== 'object') {
    return { ok: false, error: `Send the ${isGridType ? 'grid' : 'carousel'} settings for this image set.` };
  }
  const shared = { path: change.path, target: change.target, constrained: change.constrained };
  const otherPart = isGridType ? change.carousel : change.grid;
  if (otherPart && typeof otherPart === 'object') {
    const result = isGridType
      ? applyCarouselChange(data, { ...withoutCarouselVisibility(otherPart), path: change.path, target: change.target })
      : applyGridChange(data, { ...otherPart, ...shared, layouts: undefined, defaultAspectRatio: change.defaultAspectRatio });
    if (!result.ok) return result;
  }
  const result = isGridType
    ? applyGridChange(data, { ...ownPart, ...shared, defaultAspectRatio: change.defaultAspectRatio })
    : applyCarouselChange(data, { ...ownPart, ...shared });
  if (!result.ok) return result;

  if (!isGridType && change.defaultAspectRatio !== undefined) {
    const defaultAspectRatio = String(change.defaultAspectRatio || '');
    if (!isAllowedAspectRatio(defaultAspectRatio)) {
      return { ok: false, error: 'Use a supported default aspect ratio.' };
    }
    if (defaultAspectRatio !== (target.defaultAspectRatio ?? 'original')) target.defaultAspectRatio = defaultAspectRatio;
  }

  if (Object.keys(layout).length) target.layout = layout;
  else delete target.layout;
  return { ok: true };
};

/** @returns {{ ok: true } | { ok: false, error: string }} */
const applyCaptionChange = (data, change) => {
  const fieldPath = change.path;
  if (!isSafeContentPath(fieldPath) || !fieldPath.length) {
    return { ok: false, error: 'That image is not editable.' };
  }
  let resolvedPath;
  try { resolvedPath = resolveSavePath(data, change); } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'That image is not editable.' };
  }
  const target = /** @type {Record<string, unknown> | null} */ (resolvePathTarget(data, resolvedPath));
  if (target === null || typeof target !== 'object' || Array.isArray(target)) {
    return { ok: false, error: 'That image path no longer exists.' };
  }

  if (change.clear === true) {
    delete target.caption;
    delete target.captions;
    delete target.captionStyle;
    delete target.captionInk;
    delete target.captionPosition;
    delete target.captionReveal;
    return { ok: true };
  }

  const CAPTION_STYLES = new Set(['blur', 'scrim', 'tint', 'plain', 'below', 'white', 'black', 'default']);
  const CAPTION_INKS = new Set(['auto', 'light', 'dark']);
  const CAPTION_POSITIONS = new Set([
    'left',
    'center',
    'right',
    'bottom-left',
    'top-left',
    'bottom-right',
    'top-right',
  ]);
  const normalizeCaptionPosition = (value, style) => {
    if (style === 'below') {
      switch (value) {
        case 'left':
        case 'center':
        case 'right':
          return value;
        case 'bottom-left':
        case 'top-left':
          return 'left';
        case 'bottom-right':
        case 'top-right':
          return 'right';
        default:
          return 'left';
      }
    }
    switch (value) {
      case 'bottom-left':
      case 'top-left':
      case 'bottom-right':
      case 'top-right':
        return value;
      case 'left':
        return 'bottom-left';
      case 'right':
        return 'bottom-right';
      case 'center':
        return 'bottom-left';
      default:
        return 'bottom-left';
    }
  };
  const CAPTION_REVEALS = new Set(['hover', 'always']);
  const rawStyle = String(change.captionStyle || 'blur');
  let captionStyle = rawStyle;
  if (!CAPTION_STYLES.has(captionStyle)) {
    return { ok: false, error: 'Use a supported caption style.' };
  }
  if (captionStyle === 'white' || captionStyle === 'black' || captionStyle === 'default') captionStyle = 'blur';
  const captionInk = String(change.captionInk || 'auto');
  if (!CAPTION_INKS.has(captionInk)) {
    return { ok: false, error: 'Use a supported caption ink.' };
  }
  const defaultRawPosition = captionStyle === 'below' ? 'left' : 'bottom-left';
  const rawCaptionPosition = String(change.captionPosition || defaultRawPosition);
  if (!CAPTION_POSITIONS.has(rawCaptionPosition)) {
    return { ok: false, error: 'Use a supported caption position.' };
  }
  const captionPosition = normalizeCaptionPosition(rawCaptionPosition, captionStyle);

  const requested = change.captions && typeof change.captions === 'object'
    ? change.captions
    : {};
  /** @type {Record<string, string>} */
  const captions = {};
  for (const viewport of IMAGE_VIEWPORTS) {
    const text = String(requested[viewport] ?? '');
    if (text.length > 500) {
      return { ok: false, error: 'Caption text is too long.' };
    }
    captions[viewport] = text.replaceAll('\u00a0', ' ');
  }
  if (![...IMAGE_VIEWPORTS].some((viewport) => captions[viewport].trim())) {
    delete target.caption;
    delete target.captions;
    delete target.captionStyle;
    delete target.captionInk;
    delete target.captionPosition;
    delete target.captionReveal;
    return { ok: true };
  }

  const requestedReveal = change.captionReveal;
  /** @type {Record<string, string>} */
  const captionReveal = {};
  if (typeof requestedReveal === 'string' && CAPTION_REVEALS.has(requestedReveal)) {
    for (const viewport of IMAGE_VIEWPORTS) {
      captionReveal[viewport] = requestedReveal;
    }
  } else if (requestedReveal && typeof requestedReveal === 'object') {
    let previous = 'hover';
    for (const viewport of IMAGE_VIEWPORTS) {
      const value = String(requestedReveal[viewport] || previous);
      if (!CAPTION_REVEALS.has(value)) {
        return { ok: false, error: 'Use hover or always for caption reveal.' };
      }
      captionReveal[viewport] = value;
      previous = value;
    }
  } else {
    captionReveal.desktop = 'hover';
    captionReveal.tablet = 'always';
    captionReveal.mobile = 'always';
  }

  target.captions = captions;
  // known limit: issue #275
  target.caption = captions.desktop;
  target.captionReveal = captionReveal;
  if (captionStyle === 'blur') {
    delete target.captionStyle;
  } else {
    target.captionStyle = captionStyle;
  }
  if (captionInk === 'auto' || captionStyle === 'below') {
    delete target.captionInk;
  } else {
    target.captionInk = captionInk;
  }
  const defaultPosition = captionStyle === 'below' ? 'left' : 'bottom-left';
  if (captionPosition === defaultPosition) {
    delete target.captionPosition;
  } else {
    target.captionPosition = captionPosition;
  }
  return { ok: true };
};

/** @returns {import('vite').Plugin} */
function contentBatchDevWriter() {
  return {
    name: 'content-batch-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/content-batch', async (req, res, next) => {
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
            if (size > 500_000) {
              send(413, { error: 'The batch update is too large.' });
              return;
            }
            chunks.push(chunk);
          }

          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
                    const crops = Array.isArray(body.crops) ? body.crops : [];
          const multiImages = Array.isArray(body.multiImages) ? body.multiImages : [];
          const captions = Array.isArray(body.captions) ? body.captions : [];
          const textChanges = Array.isArray(body.text) ? body.text : [];
          const spacingChanges = Array.isArray(body.spacing) ? body.spacing : [];
          const listChanges = Array.isArray(body.lists) ? body.lists : [];
          if (
            !listChanges.length &&
            !crops.length &&
            !multiImages.length &&
            !captions.length &&
            !textChanges.length &&
            !spacingChanges.length
          ) {
            send(400, { error: 'No changes were provided.' });
            return;
          }

          /** @type {Map<string, { crops: any[], multiImages: any[], captions: any[], text: any[], spacing: any[] }>} */
          const grouped = new Map();
          const resolveBatchChange = (documentKey, fieldPath, stableTarget) => {
            let target;
            try {
              target = resolveDevFieldTarget(documentKey, '', fieldPath);
            } catch {
              return null;
            }
            if (!target?.relativeFile) return null;
            let group = grouped.get(target.relativeFile);
            if (!group) {
              group = { crops: [], multiImages: [], captions: [], text: [], spacing: [] };
              grouped.set(target.relativeFile, group);
            }
            return { group, path: target.path, target: stableTarget };
          };

          for (const change of crops) {
            const documentKey = String(change?.document || '');
            const resolved = resolveBatchChange(documentKey, change?.path, change?.target);
            if (!resolved) {
              send(400, { error: 'That image is not editable.' });
              return;
            }
            resolved.group.crops.push({ ...change, path: resolved.path, target: resolved.target });
          }
          for (const change of multiImages) {
            const documentKey = String(change?.document || '');
            const resolved = resolveBatchChange(documentKey, change?.path, change?.target);
            if (!resolved) {
              send(400, { error: 'That image set is not editable.' });
              return;
            }
            resolved.group.multiImages.push({ ...change, path: resolved.path, target: resolved.target });
          }
          for (const change of captions) {
            const documentKey = String(change?.document || '');
            const resolved = resolveBatchChange(documentKey, change?.path, change?.target);
            if (!resolved) {
              send(400, { error: 'That image is not editable.' });
              return;
            }
            resolved.group.captions.push({ ...change, path: resolved.path, target: resolved.target });
          }
          for (const change of textChanges) {
            const documentKey = String(change?.document || '');
            const fieldPath = change?.path;
            const value = change?.value;
            const valueIsText = typeof value === 'string' && value.length <= 20_000;
            const valueIsParagraphs = (
              Array.isArray(value) &&
              value.every((paragraph) => typeof paragraph === 'string') &&
              value.join('').length <= 20_000
            );
            const resolved = resolveBatchChange(documentKey, fieldPath, change?.target);
            if (
              !resolved ||
              !Array.isArray(resolved.path) ||
              !resolved.path.length ||
              resolved.path.length > 8 ||
              (!valueIsText && !valueIsParagraphs) ||
              !isSafeContentPath(resolved.path)
            ) {
              send(400, { error: 'One or more text fields are not editable.' });
              return;
            }
            resolved.group.text.push({ ...change, path: resolved.path, target: resolved.target });
          }
          for (const change of spacingChanges) {
            const documentKey = String(change?.document || '');
            const fieldPath = change?.path;
            const value = change?.value;
            const resolved = resolveBatchChange(documentKey, fieldPath, change?.target);
            const field = resolved?.path?.at(-1);
            let canonicalSpacing;
            try {
              canonicalSpacing = isProjectStackSpacingPath(fieldPath) ? canonicalizeProjectStackSpacing(value) : null;
            } catch {
              canonicalSpacing = null;
            }
            const validSpacing = isProjectStackSpacingPath(resolved?.path) && canonicalSpacing !== null;
            const validIntroHeight = field === 'introHeight'
              && Number.isInteger(value)
              && value >= 1
              && value <= 100;
            const validMaxLines = field === 'maxLines'
              && Number.isInteger(value)
              && value >= 0
              && value <= 1000;
            const validDisplay = field === 'display' && (value === 'carousel' || value === 'list');
            const validStageRatio = field === 'stageRatio'
              && !homeStageRatioChangeError(value)
              && (documentKey === 'home-index'
                ? resolved?.path?.length === 1
                : resolved?.path?.length === 3
                  && resolved.path[0] === 'listings'
                  && (resolved.path[1] === 'home' || resolved.path[1] === 'play'));
            if (
              !resolved ||
              !Array.isArray(resolved.path) ||
              resolved.path.length > 8 ||
              (!validSpacing && !validIntroHeight && !validMaxLines && !validDisplay && !validStageRatio) ||
              !isSafeContentPath(resolved.path)
            ) {
              send(400, { error: 'One or more layout fields are not editable.' });
              return;
            }
            resolved.group.spacing.push({
              ...change,
              value: validSpacing ? canonicalSpacing : value,
              path: resolved.path,
              target: resolved.target,
            });
          }

          const listTargets = [];
          for (const change of listChanges) {
            const relativeFile = resolveEditableDocument(String(change?.document || ''));
            const sectionId = change?.target?.sectionId;
            const known = new Set(
              (change && Array.isArray(change.projects) ? change.projects : [])
                .filter((slug) => typeof slug === 'string' && resolveEditableDocument(slug)?.startsWith('src/content/projects/') && !isDocumentView(resolveEditableDocument(slug))),
            );
            const error = projectListError(change?.projects, known);
            if (error) {
              send(400, { error });
              return;
            }
            const section = relativeFile?.startsWith('src/content/pages/') && typeof sectionId === 'string'
              ? (await readDevDocument(relativeFile)).sections?.find((entry) => entry?.type === 'projectList' && entry.id === sectionId)
              : null;
            if (!section) {
              send(400, { error: 'That project list no longer exists.' });
              return;
            }
            listTargets.push({ relativeFile, sectionId, projects: change.projects });
          }

          for (const [relativeFile, group] of grouped) {
            const data = await readDevDocument(relativeFile);

            for (const change of group.crops) {
              const result = await applyCropChangeFromSource(data, change);
              if (!result.ok) {
                send(400, { error: result.error });
                return;
              }
            }
            for (const change of group.multiImages) {
              const result = applyMultiImageChange(data, change);
              if (!result.ok) {
                send(400, { error: result.error });
                return;
              }
            }
            for (const change of group.captions) {
              const result = applyCaptionChange(data, change);
              if (!result.ok) {
                send(400, { error: result.error });
                return;
              }
            }
            for (const change of group.text) {
              let resolvedPath;
              try { resolvedPath = resolveContentTarget(data, change.path, change.target); } catch (error) {
                send(400, { error: error instanceof Error ? error.message : 'An editable text path no longer exists.' });
                return;
              }
              let target = data;
              for (const part of resolvedPath.slice(0, -1)) {
                if (
                  target === null ||
                  typeof target !== 'object' ||
                  !Object.prototype.hasOwnProperty.call(target, part)
                ) {
                  send(400, { error: 'An editable text path no longer exists.' });
                  return;
                }
                target = target[part];
              }
              const field = resolvedPath.at(-1);
              const currentValue = target?.[field];
              if (
                target === null ||
                typeof target !== 'object' ||
                !Object.prototype.hasOwnProperty.call(target, field) ||
                (
                  typeof currentValue !== 'string' &&
                  !(Array.isArray(currentValue) && currentValue.every((item) => typeof item === 'string'))
                ) ||
                (typeof currentValue === 'string') !== (typeof change.value === 'string')
              ) {
                send(400, { error: 'An editable text field no longer exists.' });
                return;
              }
              const isHeaderMenuHref = relativeFile === 'src/content/settings/header.json'
                && resolvedPath[0] === 'menuLinks'
                && field === 'href';
              if (isHeaderMenuHref) {
                const href = normalizeHref(change.value);
                if (!href) {
                  send(400, { error: 'Enter a valid menu link.' });
                  return;
                }
                target[field] = href;
              } else if (target.type === 'award' && field === 'href') {
                const href = normalizeHref(change.value);
                if (change.value.trim() && !href) {
                  send(400, { error: 'Enter a valid award link.' });
                  return;
                }
                target[field] = href || '';
              } else {
                target[field] = change.value;
              }
            }
            for (const change of group.spacing) {
              let resolvedPath;
              try { resolvedPath = resolveContentTarget(data, change.path, change.target); } catch (error) {
                send(400, { error: error instanceof Error ? error.message : 'A layout path no longer exists.' });
                return;
              }
              let target = data;
              for (const part of resolvedPath.slice(0, -1)) {
                if (
                  target === null ||
                  typeof target !== 'object' ||
                  !Object.prototype.hasOwnProperty.call(target, part)
                ) {
                  send(400, { error: 'A layout path no longer exists.' });
                  return;
                }
                target = target[part];
              }
              if (target === null || typeof target !== 'object' || Array.isArray(target)) {
                send(400, { error: 'A layout path no longer exists.' });
                return;
              }
              const field = resolvedPath.at(-1);
              if (field === 'introHeight' && resolvedPath.length === 1) {
                normalizeCanonicalIntroHeight(data, change.value);
              } else {
                if (field === 'introHeight' && target.intro !== true) {
                  send(400, { error: 'Intro height is only editable on Intro blocks.' });
                  return;
                }
                if (field === 'maxLines' && target.type !== 'codeBlock') {
                  send(400, { error: 'A line limit is only editable on code blocks.' });
                  return;
                }
                if (field === 'display' && target.type !== 'projectList') {
                  send(400, { error: 'Display is only editable on project lists.' });
                  return;
                }
                if (field === 'maxLines' && change.value === 0) delete target.maxLines;
                else if (field === 'display' && change.value === 'carousel') delete target.display;
                else target[field] = change.value;
                if (field === 'spacing' && Object.prototype.hasOwnProperty.call(target, 'tightTop')) {
                  delete target.tightTop;
                }
              }
            }

            await writeDevDocument(relativeFile, data);
          }

          for (const { relativeFile, sectionId, projects } of listTargets) {
            const data = await readDevDocument(relativeFile);
            const section = data.sections.find((entry) => entry?.type === 'projectList' && entry.id === sectionId);
            section.projects = projects;
            await writeDevDocument(relativeFile, data);
            await seedProjectListings(section.grid === 'play' ? 'play' : 'home', projects);
          }

          send(200, {
            ok: true,
            lists: listChanges.length,
            crops: crops.length,
            multiImages: multiImages.length,
            captions: captions.length,
            text: textChanges.length,
            spacing: spacingChanges.length,
          });
        } catch (error) {
          console.error('[content-batch] save failed', error);
          send(400, { error: 'Could not parse or write the batch changes.' });
        }
      });
    },
  };
}

/** @returns {import('vite').Plugin} */
const INSERTABLE_SECTION_TYPES = new Set([
  'bodyText',
  'sectionTitle',
  'projectDetails',
  'divider',
  'quote',
  'sidenotes',
  'award',
  'projectList',
  'image',
  'imageGrid',
  'imageCarousel',
  'placeholder',
  'placeholderImageGrid',
  'placeholderImageCarousel',
]);

const outlineAnchorId = (entry) => {
  if (!entry || typeof entry !== 'object') return '';
  const anchor = typeof entry.anchor === 'string' ? entry.anchor.trim() : '';
  if (anchor) return anchor;
  return typeof entry.id === 'string' ? entry.id : '';
};

export const syncOutlineForSectionMutation = (data, { action, section, index }) => {
  if (!data || typeof data !== 'object') return;
  if (!Array.isArray(data.outline)) data.outline = [];

  if (action === 'insert' && section?.type === 'sectionTitle') {
    const anchor = String(section.sectionId || section.id || '').trim();
    if (!anchor) return;
    section.sectionId = section.sectionId || anchor;
    const label = String(section.title || 'Section title').trim() || 'Section title';
    data.outline = data.outline.filter((entry) => {
      const isLegacyGroup = entry?.kind === 'group'
        || (entry?.kind === 'section' && Object.prototype.hasOwnProperty.call(entry, 'defaultOpen'));
      return isLegacyGroup || outlineAnchorId(entry) !== anchor;
    });

    const pageIndexForId = (id) => {
      if (!id || !Array.isArray(data.sections)) return Number.POSITIVE_INFINITY;
      const idx = data.sections.findIndex((entry) => {
        const sid = String(entry?.sectionId || entry?.id || '').trim();
        return sid === id;
      });
      return idx >= 0 ? idx : Number.POSITIVE_INFINITY;
    };

    const blockPage = typeof index === 'number' ? index : pageIndexForId(anchor);
    const entry = {
      kind: 'section',
      id: anchor,
      label,
      anchor,
    };
    let insertAt = data.outline.length;
    for (let i = 0; i < data.outline.length; i += 1) {
      if (pageIndexForId(outlineAnchorId(data.outline[i])) > blockPage) {
        insertAt = i;
        break;
      }
    }
    data.outline.splice(insertAt, 0, entry);
    return;
  }

  if (action === 'delete' && section) {
    const anchors = new Set(
      [String(section.sectionId || ''), String(section.id || '')]
        .map((value) => value.trim())
        .filter(Boolean),
    );
    if (!anchors.size) return;
    data.outline = data.outline.filter((entry) => !anchors.has(outlineAnchorId(entry)));
  }
};

const writeContentJson = async (file, data) => {
  await writeAtomicJson(file, data);
};

/** @returns {import('vite').Plugin} */
export function contentSectionDevWriter() {
  const restoreStore = createSectionRestoreStore();
  const carouselUndoStore = new Map();
  const rememberCarouselUndo = (entry) => {
    const token = randomUUID();
    carouselUndoStore.set(token, entry);
    while (carouselUndoStore.size > 128) carouselUndoStore.delete(carouselUndoStore.keys().next().value);
    return token;
  };
  return {
    name: 'content-section-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/content-section', async (req, res, next) => {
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
            if (size > 10_000) {
              send(413, { error: 'The section update is too large.' });
              return;
            }
            chunks.push(chunk);
          }

          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const documentKey = String(body.document || '');
          const relativeFile = resolveEditableDocument(documentKey);
          const action = body.action === 'restore'
            ? 'restore'
            : body.action === 'duplicate'
            ? 'duplicate'
            : body.action === 'delete'
            ? 'delete'
            : body.action === 'fillPlaceholder'
              ? 'fillPlaceholder'
              : body.action === 'appendMediaItems'
                ? 'appendMediaItems'
              : body.action === 'removeMediaItem'
                ? 'removeMediaItem'
              : body.action === 'convertImageToCarousel'
                ? 'convertImageToCarousel'
              : body.action === 'undoImageToCarousel'
                ? 'undoImageToCarousel'
              : body.action === 'convertCarouselToImage'
                ? 'convertCarouselToImage'
              : body.action === 'updateProjectDetailsRows'
                ? 'updateProjectDetailsRows'
                : body.action === 'convert'
                  ? 'convert'
                  : 'insert';
          let index = Number(body.index);

          if (!relativeFile) {
            send(400, { error: 'That section cannot be updated.' });
            return;
          }

          const data = await readDevDocument(relativeFile);
          if (!Array.isArray(data.sections)) {
            send(400, { error: 'The sections list is out of date. Refresh and try again.' });
            return;
          }

          const stableSectionActions = new Set(['delete', 'convert', 'fillPlaceholder', 'updateProjectDetailsRows']);
          if (body.target !== undefined && (action === 'insert' || action === 'restore' || action === 'duplicate')) {
            send(400, { error: 'Stable targets cannot be used for section placement.' });
            return;
          }
          if (body.after !== undefined && (action === 'insert' || action === 'restore' || action === 'duplicate')) {
            try {
              index = resolveContentTarget(data, ['sections', 0], body.after)[1] + 1;
            } catch (error) {
              send(400, { error: error instanceof Error ? error.message : 'The block before this one no longer exists.' });
              return;
            }
          }
          if (body.target !== undefined && stableSectionActions.has(action)) {
            try {
              index = resolveContentTarget(data, ['sections', index], body.target)[1];
            } catch (error) {
              send(400, { error: error instanceof Error ? error.message : 'That section no longer exists.' });
              return;
            }
          }

          if (action === 'updateProjectDetailsRows') {
            if (!Number.isInteger(index) || index < 0 || index >= data.sections.length) {
              send(400, { error: 'That section cannot be updated.' });
              return;
            }
            const section = data.sections[index];
            const rows = body.rows;
            const validRows = Array.isArray(rows)
              && rows.length >= 1 && rows.length <= 100
              && rows.every((row) => row && typeof row === 'object' && !Array.isArray(row)
                && typeof row.label === 'string' && row.label.length <= 500
                && typeof row.value === 'string' && row.value.length <= 20_000);
            if (!section || typeof section !== 'object' || Array.isArray(section) || section.type !== 'projectDetails' || !validRows) {
              send(400, { error: 'That details block is out of date.' });
              return;
            }
            const previousRows = Array.isArray(section.rows) ? structuredClone(section.rows) : [];
            section.rows = rows.map((row) => ({ label: row.label, value: row.value }));
            await writeDevDocument(relativeFile, data);
            send(200, { ok: true, action, index, previousRows, rows: section.rows, section });
            return;
          }

          if (action === 'duplicate') {
            let source;
            try {
              const sourceIndex = resolveContentTarget(data, ['sections', Number(body.sourceIndex)], body.source)[1];
              source = data.sections[sourceIndex];
            } catch (error) {
              send(400, { error: error instanceof Error ? error.message : 'The block to duplicate no longer exists.' });
              return;
            }
            if (!source || typeof source !== 'object' || Array.isArray(source)
              || !Number.isInteger(index) || index < 0 || index > data.sections.length) {
              send(400, { error: 'That block cannot be duplicated.' });
              return;
            }
            const { annotations: _annotations, ...copy } = structuredClone(source);
            const ids = new Set(data.sections.map((entry) => entry?.id).filter(Boolean));
            const prefix = String(source.id || source.type || 'block').replace(/-[a-z0-9]+$/, '') || 'block';
            let id = `${prefix}-${Date.now().toString(36)}`;
            for (let n = 2; ids.has(id); n += 1) id = `${prefix}-${Date.now().toString(36)}${n}`;
            copy.id = id;
            if (copy.sectionId !== undefined) copy.sectionId = id;
            data.sections.splice(index, 0, copy);
            syncOutlineForSectionMutation(data, { action: 'insert', section: copy, index });
            await writeDevDocument(relativeFile, data);
            send(200, { ok: true, action, index, id: copy.id, type: copy.type, section: copy });
            return;
          }

          if (action === 'restore') {
            const restoreData = structuredClone(data);
            try {
              const section = restoreStore.restore(documentKey, body.restoreToken, restoreData, index);
              restoreData.sections.splice(index, 0, section);
              restoreStore.restoreOutline(restoreData, body.restoreToken);
              await writeDevDocument(relativeFile, restoreData);
              restoreStore.commit(documentKey, body.restoreToken);
              send(200, {
                ok: true,
                action: 'restore',
                index,
                id: section.id,
                type: section.type,
                section,
              });
            } catch (error) {
              restoreStore.release(documentKey, body.restoreToken);
              send(400, { error: error instanceof Error ? error.message : 'Could not restore that section.' });
            }
            return;
          }

          if (action === 'removeMediaItem') {
            const itemId = String(body.itemId || '').trim();
            const fieldPath = Array.isArray(body.path) ? body.path : [];
            try {
              const resolvedPath = resolveContentTarget(data, fieldPath, body.target);
              const section = removeMediaItemFromDocument(data, resolvedPath, itemId);
              await writeDevDocument(relativeFile, data);
              send(200, {
                ok: true,
                action: 'removeMediaItem',
                itemId,
                path: fieldPath,
                index: resolvedPath[1],
                section,
              });
            } catch (error) {
              send(400, {
                error: error instanceof Error ? error.message : 'Could not remove that image.',
              });
            }
            return;
          }

          if (action === 'undoImageToCarousel') {
            const token = typeof body.undoToken === 'string' ? body.undoToken : '';
            const undo = carouselUndoStore.get(token);
            if (!undo || undo.document !== documentKey) {
              send(400, { error: 'That carousel conversion can no longer be undone.' });
              return;
            }
            try {
              const resolvedPath = resolveContentTarget(data, undo.path, undo.target);
              const [list, sectionIndex, itemsKey, itemIndex] = resolvedPath;
              const section = list === 'sections' ? data.sections[sectionIndex] : undefined;
              const current = resolvedPath.length === 4 && itemsKey === 'items' && section?.type === 'imageGrid'
                ? section.items?.[itemIndex]
                : resolvedPath.length === 2 ? data.sections[sectionIndex] : undefined;
              if (!isDeepStrictEqual(current, undo.carousel)) throw new Error('That image changed after conversion.');
              if (resolvedPath.length === 4 && itemsKey === 'items' && section?.type === 'imageGrid') section.items[itemIndex] = structuredClone(undo.original);
              else data.sections[sectionIndex] = structuredClone(undo.original);
              await writeDevDocument(relativeFile, data);
              carouselUndoStore.delete(token);
              send(200, { ok: true, action, index: sectionIndex, section: data.sections[sectionIndex] });
            } catch (error) {
              send(400, { error: error instanceof Error ? error.message : 'Could not undo that carousel conversion.' });
            }
            return;
          }

          if (action === 'appendMediaItems') {
            const fieldPath = Array.isArray(body.path) ? body.path : [];
            const filenames = Array.isArray(body.filenames)
              ? body.filenames.map((value) => String(value || '').trim()).filter(Boolean)
              : [];
            const srcs = Array.isArray(body.srcs)
              ? body.srcs.map((value) => String(value || '').trim()).filter(Boolean)
              : [];
            if (!fieldPath.length || !fieldPath.every(isSafePathPart)) {
              send(400, { error: 'That media block path is invalid.' });
              return;
            }
            let resolvedPath;
            try {
              resolvedPath = resolveContentTarget(data, fieldPath, body.target);
            } catch (error) {
              send(400, { error: error instanceof Error ? error.message : 'That media block path is invalid.' });
              return;
            }
            const placeholder = body.placeholder === true;
            if (placeholder && (srcs.length || filenames.length)) {
              send(400, { error: 'Placeholder append cannot include image files.' });
              return;
            }
            if (!placeholder && !filenames.length && !srcs.length) {
              send(400, { error: 'At least one image file is required.' });
              return;
            }

            let target = data;
            for (const part of resolvedPath) {
              if (!target || typeof target !== 'object') {
                target = null;
                break;
              }
              target = target[part];
            }
            if (
              !target
              || typeof target !== 'object'
              || Array.isArray(target)
              || (target.type !== 'imageCarousel' && target.type !== 'imageGrid')
              || !Array.isArray(target.items)
            ) {
              send(400, { error: 'That media block path no longer exists.' });
              return;
            }
            try {
              const built = placeholder
                ? { items: [buildPlaceholderItem(`${target.type === 'imageGrid' ? 'grid' : 'carousel'}-item-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`)] }
                : target.type === 'imageGrid'
                  ? (srcs.length
                    ? await buildImageGridSectionFromSrcs(srcs)
                    : await buildImageGridSection(documentKey, filenames))
                  : (srcs.length
                    ? await buildImageCarouselSectionFromSrcs(srcs)
                    : await buildImageCarouselSection(documentKey, filenames));
              const appendedItems = Array.isArray(built.items) ? built.items : [];
              const appendedIds = appendedItems.map((item) => String(item.id || '')).filter(Boolean);
              if (!appendedItems.length || appendedItems.length !== appendedIds.length) {
                throw new Error('Could not build those images.');
              }

              const existingIds = target.items
                .map((item) => String(item?.id || ''))
                .filter(Boolean);
              target.items.push(...appendedItems);
              if (target.type === 'imageCarousel') target.visible = [
                ...(Array.isArray(target.visible) ? target.visible.map(String) : existingIds), ...appendedIds,
              ];
              if (target.breakpoints && typeof target.breakpoints === 'object' && !Array.isArray(target.breakpoints)) {
                for (const breakpoint of Object.values(target.breakpoints)) {
                  if (!breakpoint || typeof breakpoint !== 'object' || Array.isArray(breakpoint)) continue;
                  if (!Array.isArray(breakpoint.visible)) continue;
                  breakpoint.visible.push(...appendedIds);
                }
              }
              if (target.type === 'imageGrid' && target.layouts && typeof target.layouts === 'object' && !Array.isArray(target.layouts)) {
                for (const layout of Object.values(target.layouts)) {
                  if (layout && typeof layout === 'object' && Array.isArray(layout.visible)) layout.visible.push(...appendedIds);
                }
              }

              const sectionIndex = resolvedPath[0] === 'sections' && Number.isInteger(resolvedPath[1])
                ? resolvedPath[1]
                : -1;
              if (sectionIndex < 0 || sectionIndex >= data.sections.length) {
                throw new Error('That media block no longer exists.');
              }
              await writeDevDocument(relativeFile, data);
              send(200, {
                ok: true,
                action: 'appendMediaItems',
                path: fieldPath,
                index: sectionIndex,
                section: data.sections[sectionIndex],
              });
            } catch (error) {
              send(400, {
                error: error instanceof Error ? error.message : 'Could not add images to that media block.',
              });
            }
            return;
          }

          if (action === 'convertImageToCarousel') {
            const fieldPath = Array.isArray(body.path) ? body.path : [];
            let resolvedPath;
            try {
              resolvedPath = resolveContentTarget(data, fieldPath, body.target);
            } catch (error) {
              send(400, { error: error instanceof Error ? error.message : 'That image path is invalid.' });
              return;
            }
            const [list, sectionIndex, itemsKey, itemIndex] = resolvedPath;
            const section = list === 'sections' ? data.sections[sectionIndex] : undefined;
            const nested = resolvedPath.length === 4 && itemsKey === 'items' && section?.type === 'imageGrid';
            const image = nested ? section.items?.[itemIndex] : resolvedPath.length === 2 && section?.type === 'image' ? section : undefined;
            if (!image || typeof image.src !== 'string' || !image.src || isVideoSrc(image.src) || image.type === 'imageCarousel') {
              send(400, { error: 'That image cannot become a carousel.' });
              return;
            }
            const imageId = String(image.id || '');
            if (nested && !imageId) {
              send(400, { error: 'That grid image has no stable ID.' });
              return;
            }
            const slideId = imageId ? `${imageId}-slide` : 'slide-1';
            const {
              id, sectionId, spacing, annotations, intro, constrained, maxVh, maxHeightVh,
              ...slide
            } = image;
            const carousel = {
              ...(!nested && { sectionId, spacing, annotations, intro, constrained, maxHeightVh: maxHeightVh ?? maxVh }),
              type: 'imageCarousel',
              id,
              orientation: 'horizontal',
              heightMode: 'dynamic',
              dotsPlacement: 'outside',
              defaultAspectRatio: nested ? section.defaultAspectRatio || 'original' : 'original',
              ...(image.mobileInset === true ? { mobileInset: true } : {}),
              ...(image.hideOnMobile === true ? { hideOnMobile: true } : {}),
              items: [{ ...(nested ? image : slide), id: slideId, ...(nested ? {} : { type: undefined }) }],
              visible: [slideId],
            };
            if (nested) section.items[itemIndex] = carousel;
            else data.sections[sectionIndex] = carousel;
            await writeDevDocument(relativeFile, data);
            const undoToken = rememberCarouselUndo({
              document: documentKey,
              path: resolvedPath,
              target: body.target,
              original: structuredClone(image),
              carousel: JSON.parse(JSON.stringify(carousel)),
            });
            send(200, {
              ok: true,
              action: 'convertImageToCarousel',
              path: fieldPath,
              index: resolvedPath[1],
              section: data.sections[resolvedPath[1]],
              undoToken,
            });
            return;
          }

          if (action === 'convertCarouselToImage') {
            const fieldPath = Array.isArray(body.path) ? body.path : [];
            let resolvedPath;
            try {
              resolvedPath = resolveContentTarget(data, fieldPath, body.target);
            } catch (error) {
              send(400, { error: error instanceof Error ? error.message : 'That carousel path is invalid.' });
              return;
            }
            const [list, sectionIndex, itemsKey, itemIndex] = resolvedPath;
            const section = list === 'sections' ? data.sections[sectionIndex] : undefined;
            const nested = resolvedPath.length === 4 && itemsKey === 'items' && section?.type === 'imageGrid';
            const carousel = nested ? section.items?.[itemIndex] : resolvedPath.length === 2 && section?.type === 'imageCarousel' ? section : undefined;
            const slides = carousel && Array.isArray(carousel.items) ? carousel.items : [];
            const slide = slides.length === 1 ? slides[0] : undefined;
            if (!carousel || carousel.type !== 'imageCarousel' || !slide || typeof slide.src !== 'string'
              || !slide.src || isVideoSrc(slide.src) || isPlaceholderSrc(slide.src)) {
              send(400, { error: 'Only a single non-placeholder image carousel can become a single image.' });
              return;
            }
            const { type: _slideType, id: _slideId, ...slideImage } = slide;
            const image = {
              ...slideImage,
              type: 'image',
              id: String(carousel.id || slide.id || ''),
              ...(!nested && {
                sectionId: carousel.sectionId,
                spacing: carousel.spacing,
                annotations: carousel.annotations,
                intro: carousel.intro,
                constrained: carousel.constrained,
                maxVh: carousel.maxHeightVh ?? carousel.maxVh,
              }),
            };
            if (!image.id) {
              send(400, { error: 'That carousel has no stable ID.' });
              return;
            }
            if (nested) section.items[itemIndex] = image;
            else data.sections[sectionIndex] = image;
            await writeDevDocument(relativeFile, data);
            const undoToken = rememberCarouselUndo({
              document: documentKey,
              path: resolvedPath,
              target: body.target,
              original: structuredClone(carousel),
              carousel: JSON.parse(JSON.stringify(image)),
            });
            send(200, {
              ok: true,
              action: 'convertCarouselToImage',
              path: fieldPath,
              index: resolvedPath[1],
              section: data.sections[resolvedPath[1]],
              undoToken,
            });
            return;
          }

          if (!Number.isInteger(index) || index < 0) {
            send(400, { error: 'That section cannot be updated.' });
            return;
          }

          if (action === 'delete') {
            if (index >= data.sections.length) {
              send(400, { error: 'The sections list is out of date. Refresh and try again.' });
              return;
            }
            const existing = data.sections[index];
            const existingType =
              existing && typeof existing === 'object' && !Array.isArray(existing)
                ? String(existing.type || '')
                : '';
            if (existingType === 'projectGrid') {
              const gridCount = data.sections.filter(
                (s) => s && typeof s === 'object' && !Array.isArray(s) && s.type === 'projectGrid',
              ).length;
              if (gridCount <= 1) {
                send(400, { error: 'The gallery grid cannot be removed.' });
                return;
              }
            }
            if (existing?.intro === true) {
              const legacyHeight = data.introHeight
                ?? data.sections.find((section) => section?.intro === true && Number.isFinite(Number(section.introHeight)))?.introHeight;
              normalizeCanonicalIntroHeight(data, legacyHeight);
            }
            const outlineEntries = Array.isArray(data.outline)
              ? data.outline.flatMap((entry, outlineIndex) => {
                const anchors = new Set([String(existing.sectionId || ''), String(existing.id || '')].map((value) => value.trim()).filter(Boolean));
                return anchors.has(outlineAnchorId(entry)) ? [{ entry, index: outlineIndex }] : [];
              })
              : [];
            const restoreToken = restoreStore.remember(documentKey, existing, outlineEntries);
            syncOutlineForSectionMutation(data, { action: 'delete', section: existing });
            data.sections.splice(index, 1);
            await writeDevDocument(relativeFile, data);
            send(200, { ok: true, action: 'delete', index, type: existingType, section: existing, restoreToken });
            return;
          }

          const type = String(body.type || '');
          const filenames = Array.isArray(body.filenames)
            ? body.filenames.map((value) => String(value || '').trim()).filter(Boolean)
            : [];
          const srcs = Array.isArray(body.srcs)
            ? body.srcs.map((value) => String(value || '').trim()).filter(Boolean)
            : [];

          if (action === 'fillPlaceholder') {
            if (index >= data.sections.length) {
              send(400, { error: 'The sections list is out of date. Refresh and try again.' });
              return;
            }
            if (!filenames.length && !srcs.length) {
              send(400, { error: 'An image file is required.' });
              return;
            }
            const existing = data.sections[index];
            const variants = (
              body.variants
              && typeof body.variants === 'object'
              && !Array.isArray(body.variants)
            )
              ? body.variants
              : undefined;
            try {
              await fillPlaceholderImageSection(
                existing,
                documentKey,
                filenames[0] || '',
                variants,
                srcs[0] || '',
              );
              markAutomaticImageAltIntent(existing);
            } catch (error) {
              send(400, {
                error: error instanceof Error ? error.message : 'Could not fill that placeholder.',
              });
              return;
            }
            await writeDevDocument(relativeFile, data);
            send(200, {
              ok: true,
              action: 'fillPlaceholder',
              index,
              id: existing.id,
              type: existing.type,
              section: existing,
            });
            return;
          }

          if (action === 'convert') {
            if (index >= data.sections.length) {
              send(400, { error: 'The sections list is out of date. Refresh and try again.' });
              return;
            }
            const existing = data.sections[index];
            if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
              send(400, { error: 'That section cannot be converted.' });
              return;
            }
            const existingType = String(existing.type || '');
            if (existingType !== 'bodyText' && existingType !== 'sectionTitle') {
              send(400, { error: 'That section cannot be converted.' });
              return;
            }
            if (type !== 'bodyText' && type !== 'sectionTitle') {
              send(400, { error: 'That section cannot be converted.' });
              return;
            }

            const existingLevel = existingType === 'sectionTitle'
              ? (Number(existing.level) === 3 ? 3 : 2)
              : null;

            if (existingType === 'bodyText' && type === 'sectionTitle') {
              const paragraphs = Array.isArray(existing.paragraphs)
                ? existing.paragraphs.map((value) => String(value ?? ''))
                : [''];
              const level = Number(body.level) === 3 ? 3 : 2;
              const next = {
                ...existing,
                type: 'sectionTitle',
                title: paragraphs.join('\n'),
                level,
              };
              delete next.paragraphs;
              if (level === 2 && !next.sectionId) {
                next.sectionId = `title-${Date.now().toString(36)}`;
              }
              data.sections[index] = next;
              if (level === 2) {
                syncOutlineForSectionMutation(data, { action: 'insert', section: next, index });
              }
            } else if (existingType === 'sectionTitle' && type === 'bodyText') {
              if (existingLevel === 2) {
                syncOutlineForSectionMutation(data, { action: 'delete', section: existing });
              }
              const title = String(existing.title ?? '');
              const next = {
                ...existing,
                type: 'bodyText',
                paragraphs: title.split('\n'),
              };
              delete next.title;
              delete next.level;
              data.sections[index] = next;
            } else if (existingType === 'sectionTitle' && type === 'sectionTitle') {
              const nextLevel = Number(body.level) === 3 ? 3 : 2;
              if (existingLevel === 2 && nextLevel === 3) {
                syncOutlineForSectionMutation(data, { action: 'delete', section: existing });
              } else if (existingLevel === 3 && nextLevel === 2) {
                if (!existing.sectionId) {
                  existing.sectionId = `title-${Date.now().toString(36)}`;
                }
                syncOutlineForSectionMutation(data, { action: 'insert', section: existing, index });
              }
              existing.level = nextLevel;
            }

            await writeDevDocument(relativeFile, data);
            send(200, {
              ok: true,
              action: 'convert',
              index,
              type,
              section: data.sections[index],
            });
            return;
          }

          const railView = isRailView(relativeFile);
          const railError = railView ? railInsertError(data.sections, type) : '';
          if (railError) {
            send(400, { error: railError });
            return;
          }
          const columnTypes = [...COLUMN_CHILD_TYPES, 'placeholderImageGrid', 'placeholderImageCarousel'];
          if (blockViewId(relativeFile) !== undefined && !columnTypes.includes(type)) {
            send(400, { error: 'That block cannot go in a column.' });
            return;
          }
          if ((!railView && !INSERTABLE_SECTION_TYPES.has(type)) || index > data.sections.length) {
            send(400, { error: 'That section cannot be inserted.' });
            return;
          }
          if (type === 'sidenotes' && data.stack === 'legacy') {
            send(400, { error: 'Sidenotes are available only on modern pages.' });
            return;
          }

          let section;
          let insertSpacing;
          try {
            insertSpacing = canonicalizeProjectStackSpacing(body.spacing);
          } catch {
            insertSpacing = index === 0 ? 'none' : 'section';
          }
          const intro = body.intro === true || body.intro === 'true';
          if (railView && type !== 'divider') {
            section = buildRailSection(type, insertSpacing);
          } else if (type === 'sectionTitle') {
            const id = `title-${Date.now().toString(36)}`;
            const level = Number(body.level) === 3 ? 3 : 2;
            section = {
              type: 'sectionTitle',
              id,
              sectionId: id,
              title: 'Section title',
              spacing: insertSpacing,
              tightBottom: false,
              ...(level === 3 ? { level: 3 } : {}),
              ...(intro ? { intro: true } : {}),
            };
          } else if (type === 'bodyText') {
            const id = `body-${Date.now().toString(36)}`;
            section = {
              type: 'bodyText',
              id,
              spacing: insertSpacing,
              paragraphs: [''],
              ...(intro ? { intro: true } : {}),
            };
          } else if (type === 'quote') {
            section = {
              type: 'quote',
              id: `quote-${Date.now().toString(36)}`,
              spacing: insertSpacing,
              paragraphs: [''],
            };
          } else if (type === 'sidenotes') {
            const id = `sidenotes-${Date.now().toString(36)}`;
            section = {
              type: 'sidenotes',
              id,
              spacing: insertSpacing,
              items: [{ paragraph: '', continuation: '', note: '' }],
            };
          } else if (type === 'divider') {
            section = {
              type: 'divider',
              id: `divider-${Date.now().toString(36)}`,
              spacing: body.spacing === undefined ? 'group' : insertSpacing,
            };
          } else if (type === 'projectDetails') {
            const id = `details-${Date.now().toString(36)}`;
            section = {
              type: 'projectDetails',
              id,
              title: 'Project details & credits',
              rows: [{ label: 'Role', value: '' }],
              spacing: insertSpacing,
            };
          } else if (type === 'projectList') {
            if (!supportsProjectList(documentKey)) {
              send(400, { error: 'Project lists are available only on Home.' });
              return;
            }
            section = buildProjectListSection(`projects-${Date.now().toString(36)}`, insertSpacing);
          } else if (type === 'award') {
            const id = `award-${Date.now().toString(36)}`;
            section = {
              type: 'award',
              id,
              src: '/awards/if-design-2026.png',
              alt: 'iF Design Award 2026',
              href: '',
              spacing: insertSpacing,
            };
          } else if (type === 'image') {
            if (!srcs.length && !filenames.length) {
              send(400, { error: 'An image file is required.' });
              return;
            }
            section = srcs.length
              ? await buildImageSectionFromSrcs(srcs.slice(0, 1))
              : await buildImageSection(documentKey, filenames.slice(0, 1));
            if (section && typeof section === 'object') section.spacing = insertSpacing;
          } else if (type === 'imageGrid') {
            if (!srcs.length && !filenames.length) {
              send(400, { error: 'At least one image file is required.' });
              return;
            }
            section = srcs.length
              ? await buildImageGridSectionFromSrcs(srcs)
              : await buildImageGridSection(documentKey, filenames);
            if (section && typeof section === 'object') section.spacing = insertSpacing;
          } else if (type === 'imageCarousel') {
            if (!srcs.length && !filenames.length) {
              send(400, { error: 'At least one image file is required.' });
              return;
            }
            section = srcs.length
              ? await buildImageCarouselSectionFromSrcs(srcs)
              : await buildImageCarouselSection(documentKey, filenames);
            if (section && typeof section === 'object') section.spacing = insertSpacing;
          } else if (type === 'placeholder') {
            section = buildPlaceholderImageSection();
          } else if (type === 'placeholderImageGrid') {
            section = buildPlaceholderImageGridSection();
          } else if (type === 'placeholderImageCarousel') {
            section = buildPlaceholderImageCarouselSection();
          }
          if (type === 'placeholder' || type === 'placeholderImageGrid' || type === 'placeholderImageCarousel') {
            if (section && typeof section === 'object') section.spacing = insertSpacing;
          }

          if (!section) {
            send(400, { error: 'That section cannot be inserted.' });
            return;
          }

          data.sections.splice(index, 0, section);

          await writeDevDocument(relativeFile, data);
          send(200, { ok: true, action: 'insert', index, id: section.id, type: section.type, section });
        } catch {
          send(400, { error: 'Could not parse or write the section update.' });
        }
      });
    },
  };
}

function contentSpacingDevWriter() {
  return {
    name: 'content-spacing-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/content-spacing', async (req, res, next) => {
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
            if (size > 20_000) {
              send(413, { error: 'The layout update is too large.' });
              return;
            }
            chunks.push(chunk);
          }

          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const changes = Array.isArray(body.changes) ? body.changes : [];
          if (!changes.length) {
            send(400, { error: 'No layout changes were provided.' });
            return;
          }

          const grouped = new Map();
          for (const change of changes) {
            const documentKey = String(change.document || '');
            const fieldPath = change.path;
            const value = change.value;
            const target = resolveDevFieldTarget(documentKey, '', fieldPath);
            const field = target?.path?.at(-1);
            let canonicalSpacing;
            try {
              canonicalSpacing = isProjectStackSpacingPath(fieldPath) ? canonicalizeProjectStackSpacing(value) : null;
            } catch {
              canonicalSpacing = null;
            }
            const validSpacing = isProjectStackSpacingPath(target?.path) && canonicalSpacing !== null;
            const validIntroHeight = field === 'introHeight'
              && Number.isInteger(value)
              && value >= 1
              && value <= 100;
            const validBoardHeight = field === 'viewportMaxEm'
              && target.path.length === 3
              && target.path[0] === 'sections'
              && value && typeof value === 'object' && !Array.isArray(value)
              && Object.keys(value).every((key) => ['desktop', 'tablet', 'mobile'].includes(key))
              && Object.values(value).every((height) => height === null || (Number.isInteger(height) && height >= 8 && height <= 60));
            if (
              !target?.relativeFile ||
              !Array.isArray(target.path) ||
              target.path.length > 8 ||
              (!validSpacing && !validIntroHeight && !validBoardHeight) ||
              target.path.some((part) => !isSafePathPart(part))
            ) {
              send(400, { error: 'One or more layout fields are not editable.' });
              return;
            }
            const documentChanges = grouped.get(target.relativeFile) || [];
            documentChanges.push({
              path: target.path,
              target: change.target,
              value: validSpacing ? canonicalSpacing : value,
            });
            grouped.set(target.relativeFile, documentChanges);
          }

          for (const [relativeFile, documentChanges] of grouped) {
            const data = await readDevDocument(relativeFile);

            for (const change of documentChanges) {
              let resolvedPath;
              try { resolvedPath = resolveContentTarget(data, change.path, change.target); } catch (error) {
                send(400, { error: error instanceof Error ? error.message : 'A layout path no longer exists.' });
                return;
              }
              let target = data;
              for (const part of resolvedPath.slice(0, -1)) {
                if (
                  target === null ||
                  typeof target !== 'object' ||
                  !Object.prototype.hasOwnProperty.call(target, part)
                ) {
                  send(400, { error: 'A layout path no longer exists.' });
                  return;
                }
                target = target[part];
              }

              const field = resolvedPath.at(-1);
              if (target === null || typeof target !== 'object' || Array.isArray(target)) {
                send(400, { error: 'A layout path no longer exists.' });
                return;
              }
              if (field === 'viewportMaxEm' && target.type !== 'redditCommentCarousel') {
                send(400, { error: 'Board height is only editable on Reddit comment carousels.' });
                return;
              }
              if (field === 'introHeight' && resolvedPath.length === 1) {
                normalizeCanonicalIntroHeight(data, change.value);
              } else {
                if (field === 'introHeight' && target.intro !== true) {
                  send(400, { error: 'Intro height is only editable on Intro blocks.' });
                  return;
                }
                target[field] = isProjectStackSpacingPath(resolvedPath)
                  ? canonicalizeProjectStackSpacing(change.value)
                  : change.value;
              }
              if (field === 'spacing' && Object.prototype.hasOwnProperty.call(target, 'tightTop')) {
                delete target.tightTop;
              }
            }

            await writeDevDocument(relativeFile, data);
          }

          send(200, { ok: true, count: changes.length });
        } catch {
          send(400, { error: 'Could not parse or write the layout changes.' });
        }
      });
    },
  };
}

/** @returns {import('vite').Plugin} */
export function contentNavDevWriter() {

  const isValidNavLink = (item) => (
    item &&
    typeof item === 'object' &&
    typeof item.id === 'string' &&
    item.id.length > 0 &&
    item.id.length <= 80 &&
    typeof item.label === 'string' &&
    item.label.length > 0 &&
    item.label.length <= 120
  );

  const isValidNavGroup = (item) => (
    item &&
    typeof item === 'object' &&
    typeof item.label === 'string' &&
    item.label.length > 0 &&
    item.label.length <= 120 &&
    Array.isArray(item.children) &&
    item.children.length <= 40 &&
    item.children.every(isValidNavLink) &&
    (item.defaultOpen === undefined || typeof item.defaultOpen === 'boolean')
  );

  const isValidNav = (nav) => (
    Array.isArray(nav) &&
    nav.length <= 60 &&
    nav.every((item) => isValidNavLink(item) || isValidNavGroup(item))
  );

  const isValidShowTitle = (value) => (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    ['desktop', 'tablet', 'mobile'].every((key) => typeof value[key] === 'boolean') &&
    Object.keys(value).every((key) => key === 'desktop' || key === 'tablet' || key === 'mobile')
  );

  return {
    name: 'content-nav-dev-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/content-nav', async (req, res, next) => {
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
            if (size > 100_000) {
              send(413, { error: 'The nav update is too large.' });
              return;
            }
            chunks.push(chunk);
          }

          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const documentKey = String(body.document || '');
          const relativeFile = resolveEditableDocument(documentKey);
          const nav = body.nav;
          const hasOutline = Object.prototype.hasOwnProperty.call(body, 'outline');
          const outlineInput = body.outline;
          const hasSectionIds = Object.prototype.hasOwnProperty.call(body, 'sectionIds');
          const hasShowTitles = Object.prototype.hasOwnProperty.call(body, 'showTitles');
          if ((hasSectionIds && (!body.sectionIds || typeof body.sectionIds !== 'object' || Array.isArray(body.sectionIds)))
            || (hasShowTitles && (!body.showTitles || typeof body.showTitles !== 'object' || Array.isArray(body.showTitles)))) {
            send(400, { error: 'A section patch is invalid.' });
            return;
          }
          const sectionIds = hasSectionIds ? body.sectionIds : null;
          const showTitles = hasShowTitles ? body.showTitles : null;

          let outline = null;
          if (hasOutline && validateProjectOutline(outlineInput)) {
            outline = normalizeOutline(outlineInput);
          } else if (!hasOutline && isValidNav(nav)) {
            outline = outlineFromNav(nav);
          }

          if (!relativeFile || isDocumentView(relativeFile) || !outline) {
            send(400, { error: 'That section outline cannot be updated.' });
            return;
          }

          const file = path.join(process.cwd(), relativeFile);
          const data = JSON.parse(await readFile(file, 'utf8'));
          if (!Array.isArray(data.sections)) {
            send(400, { error: 'The project content is out of date. Refresh and try again.' });
            return;
          }

          data.outline = outline;
          if (documentKey === 'styles') data.outlineConfigured = true;
          delete data.nav;

          if (sectionIds) {
            for (const [rawIndex, rawId] of Object.entries(sectionIds)) {
              const index = Number(rawIndex);
              if (!Number.isInteger(index) || index < 0 || index >= data.sections.length) {
                send(400, { error: 'A section id target is out of date.' });
                return;
              }
              const section = data.sections[index];
              if (!section || typeof section !== 'object' || Array.isArray(section)) {
                send(400, { error: 'A section id target is invalid.' });
                return;
              }
              if (rawId === null || rawId === '') {
                delete section.sectionId;
              } else if (typeof rawId === 'string' && rawId.length > 0 && rawId.length <= 80) {
                section.sectionId = rawId;
              } else {
                send(400, { error: 'A section id value is invalid.' });
                return;
              }
            }
          }

          if (showTitles) {
            for (const [rawIndex, value] of Object.entries(showTitles)) {
              const index = Number(rawIndex);
              if (!Number.isInteger(index) || index < 0 || index >= data.sections.length) {
                send(400, { error: 'A title visibility target is out of date.' });
                return;
              }
              const section = data.sections[index];
              if (
                !section ||
                typeof section !== 'object' ||
                Array.isArray(section) ||
                section.type !== 'sectionTitle' ||
                !isValidShowTitle(value)
              ) {
                send(400, { error: 'A title visibility value is invalid.' });
                return;
              }
              section.showTitle = value;
              delete section.hideWhenSidebarVisible;
            }
          }

          if (relativeFile.startsWith('src/content/projects/')
            && !validateProjectOutlineTargets(data.outline, data.sections)) {
            send(400, { error: 'The section outline contains an orphan target.' });
            return;
          }

          await writeContentJson(file, data);
          send(200, { ok: true, outline: data.outline });
        } catch {
          send(400, { error: 'Could not parse or write the nav update.' });
        }
      });
    },
  };
}

export function stubLapseWhenUnavailable() {
  const PREFIX = '\0vcd-lapse-stub:';
  const stubbed = new Set(['@aiforui/lapse/install', '@aiforui/lapse/panel']);
  let command = 'serve';
  return {
    name: 'vcd-stub-lapse',
    enforce: 'pre',
    configResolved(config) {
      command = config.command;
    },
    resolveId(id) {
      if (!stubbed.has(id)) return null;
      return command === 'build' || !lapseInstalled ? PREFIX + id : null;
    },
    load(id) {
      if (!id.startsWith(PREFIX)) return null;
      return 'export const getSharedEngine = () => ({ registerGSAP() {} });\n'
        + 'export const mountLapse = () => {};\n';
    },
  };
}

const isolatedViteCommandCache = () => ({
  name: 'isolated-vite-command-cache',
  hooks: {
    'astro:config:setup': ({ config, command, updateConfig }) => {
      updateConfig({
        vite: {
          cacheDir: fileURLToPath(new URL(`./node_modules/.vite-${command}/`, config.root)),
        },
      });
    },
  },
});

export default defineConfig({
  site: process.env.PUBLIC_SITE_URL || 'https://vicentecr.uz',
  devToolbar: { enabled: false },
  prefetch: {
    prefetchAll: true,
    defaultStrategy: process.env.NODE_ENV === 'production' ? 'viewport' : 'hover',
  },
  integrations: [
    // known limit: issue #274
    react({ babel: () => ({}) }),
    mediaCollectorIntegration(),
    devInspectors(),
    isolatedViteCommandCache(),
  ],
  server: {
    host: true,
    allowedHosts: true,
  },
  vite: {
    define: {
      'import.meta.env.PUBLIC_TEASER_PASSWORD': JSON.stringify(process.env.PUBLIC_TEASER_PASSWORD || 'preview'),
    },
    plugins: [
      tailwindcss(),
      productionBoundary(),
      devAuthoringState(),
      devCanvasShell(),
      devAuthoringRequestQueue(),
      branchUpdateDevWriter(),
      stubLapseWhenUnavailable(),
      contentHmrGate(),
      mediaDevServer(),
      uploadDevWriter(),
      videoPosterDevWriter(),
      imageDescriptionsDevWriter(),
      assetsDevWriter(),
      projectCreateDevWriter(),
      projectDeleteDevWriter(),
      projectRenameDevWriter(),
      projectRouteWatcher(),
      listingOrderDevWriter(),
      galleryMembershipDevWriter(),
      sectionOrderDevWriter(),
      blockOpsDevWriter(),
      projectSettingsDevWriter(),
      publishDevWriter(),
      issueDevWriter(),
      debugRecordDevApi(),
      commitEngineDevWriter(),
      imageCropDevWriter(),
      imageGridDevWriter(),
      styleTokenDevWriter(),
      contentTextDevWriter(),
      annotationDevWriter(),
      componentNotesDevApi(),
      contentSpacingDevWriter(),
      contentSectionDevWriter(),
      contentBatchDevWriter(),
      contentNavDevWriter(),
      awardBlockSizeWriter(),
      signupDevApi(),
      localCheckoutDevApi(),
      ...(process.env.NODE_ENV === 'production' ? [] : [carouselDragTuningWriter(), devPanelStateWriter()]),
    ],
    optimizeDeps: {
      include: [
        'gsap', 'gsap/SplitText', 'gsap/CustomEase', 'sabi-input/core', 'color-dialog-box', 'drawesome', 'media-chrome', '@ybouane/liquidglass',
        'astro/virtual-modules/transitions-router.js',
        'astro/virtual-modules/transitions-types.js',
        'astro/virtual-modules/transitions-events.js',
        'astro/virtual-modules/transitions-swap-functions.js',
      ],
    },
    server: {
      watch: {
        ignored: [
          fileURLToPath(new URL('./.claude/worktrees/', import.meta.url)) + '**',
          '**/ROADMAP.md',
          '**/sitemap/**',
          '**/src/content/**',
          '**/media/**',
        ],
      }
    }
  }
});
