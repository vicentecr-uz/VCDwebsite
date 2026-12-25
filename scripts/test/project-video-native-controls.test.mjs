import { expect, mock, test } from 'bun:test';
import { Window } from 'happy-dom';
import { installDom } from './lib/globals.ts';

test('native controls return when media-chrome fails to load', async () => {
  const win = new Window();
  const restore = installDom(win);
  mock.module('media-chrome', () => { throw new Error('chunk'); });
  const { bindProjectVideoControls } = await import('../../src/lib/projectVideoControls.ts');
  win.document.body.innerHTML = '<video data-project-inline-video></video>';
  const video = win.document.querySelector('video');
  expect(video.controls).toBe(false);
  bindProjectVideoControls();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(video.controls).toBe(true);
  restore();
  await win.happyDOM.close();
});
