import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as files from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import ffmpeg from '@ffmpeg-installer/ffmpeg';
import { mock } from 'bun:test';
import sharp from 'sharp';

const { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, utimes, writeFile } = files;
let beforeCopy;
let afterCopy;
mock.module('node:fs/promises', () => ({
  ...files,
  copyFile: async (source, ...rest) => {
    await beforeCopy?.(source);
    await copyFile(source, ...rest);
    await afterCopy?.(source);
  },
}));
const { generateDerivativeBuffer } = await import('../image-derivatives.mjs');
const { mediaDevServer } = await import('../dev-api-plugins.mjs');

let root;
let original;
const cacheDir = () => path.join(root, 'cache');
const paint = (background) => sharp({ create: { width: 900, height: 600, channels: 3, background } }).png().toBuffer();
const entries = async () => (await readdir(cacheDir(), { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => path.join(entry.parentPath, entry.name));
const red = async (image) => (await sharp(image).raw().toBuffer())[0] > 200;
const film = (color) => {
  const file = path.join(root, `${color}.mp4`);
  execFileSync(ffmpeg.path, ['-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=640x360:d=1`, '-pix_fmt', 'yuv420p', file]);
  return file;
};

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'derivative-cache-'));
  process.env.VCD_DERIVATIVE_CACHE = cacheDir();
  original = path.join(root, 'photo.png');
  await writeFile(original, await paint('#ff0000'));
});

afterEach(async () => {
  beforeCopy = undefined;
  afterCopy = undefined;
  delete process.env.VCD_DERIVATIVE_CACHE;
  await rm(root, { recursive: true, force: true });
});

test('a second request returns the stored image', async () => {
  const first = await generateDerivativeBuffer(original, 'thumb');
  const second = await generateDerivativeBuffer(original, 'thumb');
  assert.ok(first.equals(second));
  assert.equal((await entries()).length, 1);
});

test('an edited original never returns the old image', async () => {
  assert.ok(await red(await generateDerivativeBuffer(original, 'thumb')));
  await writeFile(original, await paint('#0000ff'));
  assert.ok(!await red(await generateDerivativeBuffer(original, 'thumb')));
});

test('each size is stored separately', async () => {
  const thumb = await sharp(await generateDerivativeBuffer(original, 'thumb')).metadata();
  const compact = await sharp(await generateDerivativeBuffer(original, 'compact')).metadata();
  assert.deepEqual([thumb.width, compact.width], [640, 900]);
  assert.equal((await entries()).length, 2);
});

test('simultaneous requests share one encode', async () => {
  const images = await Promise.all(Array.from({ length: 6 }, () => generateDerivativeBuffer(original, 'thumb')));
  assert.ok(images.every((image) => image === images[0]));
});

test('a damaged file is encoded again', async () => {
  const good = await generateDerivativeBuffer(original, 'thumb');
  const [file] = await entries();
  const stored = await readFile(file);
  const flipped = Buffer.from(stored);
  flipped[flipped.length - 1] ^= 1;
  for (const damaged of [Buffer.alloc(0), stored.subarray(0, 32), stored.subarray(0, stored.length >> 1), flipped]) {
    await writeFile(file, damaged);
    assert.ok(good.equals(await generateDerivativeBuffer(original, 'thumb')));
    assert.ok(stored.equals(await readFile(file)));
  }
});

test('an unwritable cache still returns the image', async () => {
  await writeFile(cacheDir(), 'not a folder');
  assert.ok(await red(await generateDerivativeBuffer(original, 'thumb')));
  await rm(cacheDir());
  await mkdir(cacheDir());
});

test('a video swapped and restored during encoding never stores the wrong poster', async () => {
  const [first, second] = [film('red'), film('blue')];
  const video = path.join(root, 'clip.mp4');
  const swap = async (source) => {
    await copyFile(source, `${video}.next`);
    await rename(`${video}.next`, video);
  };
  for (const hold of [5, 10, 15, 20, 25, 30, 35, 10, 15, 20, 25, 30]) {
    await rm(cacheDir(), { recursive: true, force: true });
    await swap(first);
    const encoding = generateDerivativeBuffer(video, 'poster');
    await new Promise((resolve) => { setTimeout(resolve, 4); });
    await swap(second);
    await new Promise((resolve) => { setTimeout(resolve, hold); });
    await swap(first);
    await encoding;
    assert.ok(await red(await generateDerivativeBuffer(video, 'poster')), `restored after ${hold} ms`);
  }
});

test('a video swapped during its poster never changes the poster of an identical video requested at the same time', async () => {
  const edited = path.join(root, 'edited.mp4');
  const untouched = path.join(root, 'untouched.mp4');
  await copyFile(film('red'), edited);
  await copyFile(edited, untouched);
  const replacement = film('blue');
  const copied = Promise.withResolvers();
  const release = Promise.withResolvers();
  beforeCopy = async (source) => {
    if (source === edited) await rename(replacement, edited);
  };
  afterCopy = async (source) => {
    if (source !== edited) return;
    copied.resolve();
    await release.promise;
  };
  const first = generateDerivativeBuffer(edited, 'poster');
  await copied.promise;
  const second = generateDerivativeBuffer(untouched, 'poster');
  await new Promise((resolve) => { setTimeout(resolve, 120); });
  release.resolve();
  const posters = await Promise.all([first, second]);
  beforeCopy = undefined;
  afterCopy = undefined;
  assert.deepEqual(await Promise.all(posters.map(red)), [false, true]);
  assert.ok(await red(await generateDerivativeBuffer(untouched, 'poster')));
  assert.ok(!await red(await generateDerivativeBuffer(edited, 'poster')));
});

test('the dev server revalidates images and sends an edited one again', async () => {
  const media = path.join(root, 'media');
  await mkdir(media);
  const source = path.join(media, 'photo.png');
  await rename(original, source);
  await copyFile(source, path.join(media, 'stored.thumb.webp'));
  const previous = process.cwd();
  process.chdir(root);
  let middleware;
  mediaDevServer().configureServer({ middlewares: { use(_path, handler) { middleware = handler; } } });
  const server = http.createServer((req, res) => middleware(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise((resolve) => { server.listen(0, resolve); });
  const get = (url, etag) => fetch(`http://localhost:${server.address().port}${url}`, { headers: etag ? { 'if-none-match': etag } : {} });
  try {
    const tags = new Set();
    for (const [url, file] of [['/photo.thumb.webp', source], ['/photo.compact.webp', source], ['/photo.png?w=64', source], ['/photo.png', source], ['/stored.thumb.webp', path.join(media, 'stored.thumb.webp')]]) {
      const [before, after] = [await paint('#ff0000'), await paint('#0000ff')];
      assert.equal(before.length, after.length);
      await writeFile(file, before);
      const time = new Date(1_700_000_000_000);
      await utimes(file, time, time);
      const first = await get(url);
      const etag = first.headers.get('etag');
      assert.equal(first.status, 200, url);
      assert.equal(first.headers.get('cache-control'), 'no-cache', url);
      assert.ok(await red(Buffer.from(await first.arrayBuffer())), url);
      tags.add(etag);

      const same = await get(url, `"other", W/${etag}`);
      assert.equal(same.status, 304, url);
      assert.equal((await same.arrayBuffer()).byteLength, 0, url);

      await writeFile(file, after);
      await utimes(file, time, time);
      const changed = await get(url, etag);
      assert.equal(changed.status, 200, url);
      assert.ok(!await red(Buffer.from(await changed.arrayBuffer())), url);
    }
    assert.equal(tags.size, 5);
    const missing = await get('/absent.thumb.webp');
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('etag'), null);
  } finally {
    process.chdir(previous);
    await new Promise((resolve) => { server.close(resolve); });
  }
});
