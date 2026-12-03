import { expect, test } from 'bun:test';
import {
  clampStageDelay,
  normalizeListingStage,
  normalizeStageVideo,
  stageDraft,
  stageDraftsMatch,
  stageMediaError,
  stagePayload,
  stageVideoUrl,
} from '../../src/lib/listingStage.mjs';
import { listingCardForGrid } from '../dev-api-plugins.mjs';

const token = (value: string) => value.replace(/^\/images\//, '');

test('delay snaps to half seconds inside 0.5–4.5 and falls back to 2', () => {
  expect(clampStageDelay(0.1)).toBe(0.5);
  expect(clampStageDelay(9)).toBe(4.5);
  expect(clampStageDelay('3.3')).toBe(3.5);
  expect(clampStageDelay('')).toBe(2);
  expect(clampStageDelay('abc')).toBe(2);
  expect(clampStageDelay(0)).toBe(2);
});

test('video sources keep URLs and site paths and turn media URLs into tokens', () => {
  expect(normalizeStageVideo('https://cdn.test/clip.mp4', token)).toBe('https://cdn.test/clip.mp4');
  expect(normalizeStageVideo('/videos/clip.mp4', token)).toBe('/videos/clip.mp4');
  expect(normalizeStageVideo(' /images/clip.mp4 ', token)).toBe('clip.mp4');
  expect(normalizeStageVideo('clip.mp4', token)).toBe('clip.mp4');
  expect(stageVideoUrl('clip.mp4', (value: string) => `/images/${value}`)).toBe('/images/clip.mp4');
  expect(stageVideoUrl('https://cdn.test/clip.mp4', () => 'wrong')).toBe('https://cdn.test/clip.mp4');
});

test('stage normalisation validates mode, keeps the video for later and drops an empty image stage', () => {
  expect(normalizeListingStage(undefined)).toBeUndefined();
  expect(normalizeListingStage([])).toBeUndefined();
  expect(normalizeListingStage({ mode: 'image' })).toBeUndefined();
  expect(normalizeListingStage({ mode: 'slideshow', video: 'a.mp4' })).toEqual({ mode: 'image', video: 'a.mp4' });
  expect(normalizeListingStage({ mode: 'video' })).toBeUndefined();
  expect(normalizeListingStage({ mode: 'image', video: 'a.mp4' })).toEqual({ mode: 'image', video: 'a.mp4' });
  expect(normalizeListingStage({ mode: 'sequence', video: '/images/a.mp4', delay: 7 }, token)).toEqual({ mode: 'sequence', video: 'a.mp4', delay: 4.5 });
});

test('a video mode without a source is an error and stages nothing new', () => {
  const draft = stageDraft({ mode: 'image' });
  const video = { ...draft, mode: 'video' };
  expect(stageMediaError(video)).toBe('Add a video');
  expect(stageMediaError(draft)).toBe('');
  expect(stageDraftsMatch(video, draft)).toBe(true);
  expect(stageMediaError({ ...video, video: 'a.mp4' })).toBe('');
});

test('payload is null for the default image stage and carries delay for a sequence', () => {
  expect(stagePayload(stageDraft(null))).toBeNull();
  expect(stagePayload({ mode: 'sequence', video: '/images/a.mp4', delay: 3, delaySet: false })).toEqual({ mode: 'sequence', video: '/images/a.mp4', delay: 3 });
  expect(stagePayload({ mode: 'video', video: 'a.mp4', delay: 2, delaySet: false })).toEqual({ mode: 'video', video: 'a.mp4' });
  const restored = stageDraft({ mode: 'image', video: 'a.mp4', delay: 1.5 });
  expect(restored).toEqual({ mode: 'image', video: 'a.mp4', delay: 1.5, delaySet: true });
  expect(stagePayload({ ...restored, mode: 'video' })).toEqual({ mode: 'video', video: 'a.mp4', delay: 1.5 });
});

test('listing saves keep, replace or clear the stage', () => {
  const previous = { image: 'cover.jpg', stage: { mode: 'sequence', video: 'a.mp4', delay: 3 } };
  expect(listingCardForGrid('home', { image: 'cover.jpg' }, previous).stage).toEqual(previous.stage);
  expect(listingCardForGrid('home', { image: 'cover.jpg', stage: { mode: 'video', video: '/images/b.mp4' } }, previous).stage)
    .toEqual({ mode: 'video', video: 'b.mp4' });
  expect(listingCardForGrid('home', { image: 'cover.jpg', stage: null }, previous).stage).toBeUndefined();
  expect(listingCardForGrid('play', { image: 'cover.jpg', stage: { mode: 'sequence', video: 'a.mp4', delay: 0.1 } }, {}).stage)
    .toEqual({ mode: 'sequence', video: 'a.mp4', delay: 0.5 });
});

test('listing saves keep the per-slide stage ratio', () => {
  const stageRatio = { desktop: '1:1', tablet: '16:10', mobile: '16:10' };
  expect(listingCardForGrid('home', { image: 'cover.jpg', stage: null }, { image: 'cover.jpg', stageRatio }).stageRatio).toEqual(stageRatio);
  expect(listingCardForGrid('home', { image: 'cover.jpg' }, {})).not.toHaveProperty('stageRatio');
});
