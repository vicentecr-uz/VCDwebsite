// @ts-check
import { createReadStream, readFileSync } from 'node:fs';
import { constants, copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import ffmpeg from '@ffmpeg-installer/ffmpeg';
import { isVideoSrc } from '../src/lib/imageUpload.mjs';

export const THUMB_SIZE = 640;
export const COMPACT_SIZE = 1280;
export const PREVIEW_SIZE = 2560;

const THUMB_SUFFIX = '.thumb.webp';
const COMPACT_SUFFIX = '.compact.webp';
const PREVIEW_SUFFIX = '.preview.webp';
const POSTER_SUFFIX = '.poster.webp';
const execFileAsync = promisify(execFile);

/** @param {string} token */
export function isDerivativeToken(token) {
  const base = path.basename(token);
  return base.endsWith(THUMB_SUFFIX) || base.endsWith(COMPACT_SUFFIX) || base.endsWith(PREVIEW_SUFFIX)
    || (base.endsWith(POSTER_SUFFIX) && isVideoSrc(derivativeStem(token) ?? ''));
}

/** @param {string} token @returns {'thumb' | 'compact' | 'preview' | 'poster' | null} */
export function derivativeKind(token) {
  const base = path.basename(token);
  if (base.endsWith(THUMB_SUFFIX)) return 'thumb';
  if (base.endsWith(COMPACT_SUFFIX)) return 'compact';
  if (base.endsWith(PREVIEW_SUFFIX)) return 'preview';
  if (base.endsWith(POSTER_SUFFIX) && isVideoSrc(derivativeStem(token) ?? '')) return 'poster';
  return null;
}

/** @param {string} token @returns {string | null} */
function derivativeStem(token) {
  const base = path.basename(token);
  if (base.endsWith(THUMB_SUFFIX)) return base.slice(0, -THUMB_SUFFIX.length);
  if (base.endsWith(COMPACT_SUFFIX)) return base.slice(0, -COMPACT_SUFFIX.length);
  if (base.endsWith(PREVIEW_SUFFIX)) return base.slice(0, -PREVIEW_SUFFIX.length);
  if (base.endsWith(POSTER_SUFFIX)) return base.slice(0, -POSTER_SUFFIX.length);
  return null;
}

/** @param {string} token @returns {string[]} */
export function originalCandidates(token) {
  const stem = derivativeStem(token);
  if (!stem) return [];
  const dir = path.dirname(token);
  const prefix = dir === '.' ? '' : `${dir}/`;
  if (derivativeKind(token) === 'poster') {
    return isVideoSrc(stem) ? [`${prefix}${stem}`] : [];
  }
  const extensions = ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.JPG', '.JPEG', '.PNG'];
  return extensions.map((ext) => `${prefix}${stem}${ext}`);
}

/**
 * @param {string} mediaDir
 * @param {string} token
 * @returns {Promise<string | null>}
 */
export async function findOriginal(mediaDir, token) {
  for (const candidate of originalCandidates(token)) {
    const full = path.join(mediaDir, candidate);
    try {
      await stat(full);
      return full;
    } catch {
    }
  }
  return null;
}

const ENCODER = createHash('sha256')
  .update(readFileSync(fileURLToPath(import.meta.url)))
  .update(JSON.stringify([sharp.versions, ffmpeg.version, process.platform, process.arch]))
  .digest('hex');

export function derivativeCacheDir() {
  if (process.env.VCD_DERIVATIVE_CACHE) return path.resolve(process.env.VCD_DERIVATIVE_CACHE);
  if (process.env.CI) return path.resolve('node_modules/.astro/image-derivatives');
  return path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'vcdwebsite', 'image-derivatives');
}

/** @param {string} kind @param {Buffer} digest */
const cacheKey = (kind, digest) => createHash('sha256').update(`${ENCODER}\0${kind}\0`).update(digest).digest('hex');

/** @param {string} file */
async function hashFile(file) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest();
}

/** @param {string} file @returns {Promise<Buffer | null>} */
async function readCached(file) {
  const stored = await readFile(file).catch(() => null);
  if (!stored || stored.length <= 32) return null;
  const image = stored.subarray(32);
  return createHash('sha256').update(image).digest().equals(stored.subarray(0, 32)) ? image : null;
}

/** @param {string} file @param {Buffer} image */
async function writeCached(file, image) {
  const partial = `${file}.${randomUUID()}.tmp`;
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(partial, Buffer.concat([createHash('sha256').update(image).digest(), image]));
    await rename(partial, file);
  } catch (error) {
    await rm(partial, { force: true }).catch(() => {});
    console.warn(`image derivatives: could not cache ${path.basename(file)}: ${error instanceof Error ? error.message : error}`);
  }
}

/** @type {Map<string, Promise<Buffer>>} */
const pending = new Map();

/**
 * @param {string} key
 * @param {() => Promise<{ image: Buffer, store: boolean }>} encode
 * @returns {Promise<Buffer>}
 */
function cached(key, encode) {
  const running = pending.get(key);
  if (running) return running;
  const file = path.join(derivativeCacheDir(), key.slice(0, 2), key);
  const work = (async () => {
    const hit = await readCached(file);
    if (hit) return hit;
    const { image, store } = await encode();
    if (store) await writeCached(file, image);
    return image;
  })().finally(() => pending.delete(key));
  pending.set(key, work);
  return work;
}

/**
 * @param {string | Buffer} input
 * @param {number} size
 * @returns {Promise<Buffer>}
 */
const encodeWebp = (input, size) => sharp(input)
  .rotate()
  .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
  .webp({ quality: 85 })
  .toBuffer();

/**
 * @param {string} originalPath
 * @param {'thumb' | 'compact' | 'preview' | 'poster'} kind
 * @returns {Promise<Buffer>}
 */
export async function generateDerivativeBuffer(originalPath, kind) {
  if (kind === 'poster') return generatePosterBuffer(originalPath);
  const size = { thumb: THUMB_SIZE, compact: COMPACT_SIZE, preview: PREVIEW_SIZE }[kind];
  const original = await readFile(originalPath);
  const digest = createHash('sha256').update(original).digest();
  return cached(cacheKey(kind, digest), async () => ({ image: await encodeWebp(original, size), store: true }));
}

/**
 * @param {string} originalPath
 * @returns {Promise<Buffer>}
 */
export async function generatePosterBuffer(originalPath) {
  const digest = await hashFile(originalPath);
  return cached(cacheKey('poster', digest), async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'vcd-poster-'));
    try {
      const copy = path.join(folder, `video${path.extname(originalPath)}`);
      await copyFile(originalPath, copy, constants.COPYFILE_FICLONE);
      const store = digest.equals(await hashFile(copy));
      const { stdout } = await execFileAsync(ffmpeg.path, [
        '-v', 'error',
        '-i', copy,
        '-frames:v', '1',
        '-f', 'image2pipe',
        '-vcodec', 'png',
        'pipe:1',
      ], { timeout: 15_000, maxBuffer: 16 * 1024 * 1024, encoding: 'buffer' });
      return { image: await encodeWebp(stdout, PREVIEW_SIZE), store };
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
}
