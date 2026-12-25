import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import ffmpeg from '@ffmpeg-installer/ffmpeg';
import sharp from 'sharp';
import { generateDerivativeBuffer } from '../image-derivatives.mjs';

let root;
let original;
const cacheDir = () => path.join(root, 'cache');
const paint = (background) => sharp({ create: { width: 900, height: 600, channels: 3, background } }).png().toBuffer();
const entries = async () => (await readdir(cacheDir(), { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => path.join(entry.parentPath, entry.name));
const red = async (image) => (await sharp(image).raw().toBuffer())[0] > 200;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'derivative-cache-'));
  process.env.VCD_DERIVATIVE_CACHE = cacheDir();
  original = path.join(root, 'photo.png');
  await writeFile(original, await paint('#ff0000'));
});

afterEach(async () => {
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
  const film = (color) => {
    const file = path.join(root, `${color}.mp4`);
    execFileSync(ffmpeg.path, ['-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=640x360:d=1`, '-pix_fmt', 'yuv420p', file]);
    return file;
  };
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
