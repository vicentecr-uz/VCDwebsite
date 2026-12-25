import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  convertHeicUpload,
  HeicConversionError,
} from '../../scripts/dev-api-plugins.mjs';
import { hoverDarkMeasureSource, isAcceptedImageFile, isHeicUpload, uploadFilename } from '../../src/lib/imageUpload.mjs';

test('recognizes uppercase HEIC with an empty browser MIME', () => {
  assert.equal(isAcceptedImageFile({ name: 'PHOTO.HEIC', type: '' }), true);
  assert.equal(isHeicUpload('PHOTO.HEIC', ''), true);
  assert.equal(uploadFilename('PHOTO.HEIC', ''), 'PHOTO.jpg');
  assert.equal(isAcceptedImageFile({ name: 'photo.txt', type: '' }), false);
  assert.equal(isAcceptedImageFile({ name: 'photo.HEIC', type: 'text/plain' }), false);
});

test('converts with explicit sips arguments and cleans its temporary directory', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'vcd-heic-test-'));
  let invocation;
  try {
    const converted = await convertHeicUpload(Buffer.from('heic bytes'), {
      tmpdir: tempRoot,
      run: async (command, args) => {
        invocation = { command, args };
        await writeFile(args.at(-1), 'jpeg bytes');
      },
    });
    assert.equal(converted.toString(), 'jpeg bytes');
    assert.equal(invocation.command, '/usr/bin/sips');
    assert.deepEqual(invocation.args.slice(0, 6), ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90']);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('uses a stable conversion error without exposing process details', async () => {
  await assert.rejects(
    convertHeicUpload(Buffer.from('heic bytes'), { run: async () => { throw new Error('/tmp/private sips output'); } }),
    (error) => error instanceof HeicConversionError
      && error.code === 'HEIC_CONVERSION_FAILED'
      && error.message === 'Could not convert HEIC image to JPEG.',
  );
});

test('measures hover darkness from the uploaded URL for HEIC or missing files, otherwise from the file', () => {
  const heic = new File(['x'], 'PHOTO.HEIC', { type: '' });
  const heif = new File(['x'], 'photo.jpg', { type: 'image/heif' });
  const jpeg = new File(['x'], 'photo.jpg', { type: 'image/jpeg' });
  assert.equal(hoverDarkMeasureSource(heic, '/images/PHOTO.jpg'), '/images/PHOTO.jpg');
  assert.equal(hoverDarkMeasureSource(heif, '/images/photo.jpg'), '/images/photo.jpg');
  assert.equal(hoverDarkMeasureSource(undefined, '/images/library.jpg'), '/images/library.jpg');
  assert.equal(hoverDarkMeasureSource(jpeg, '/images/photo.jpg'), jpeg);
});
