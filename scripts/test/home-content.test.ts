import assert from 'node:assert/strict';
import { test } from 'bun:test';
import { validatePageDocument, validateProjectDocument } from '../../src/lib/content-schema';

test('accepts the home rail blocks', () => {
  validatePageDocument({
    sections: [
      { type: 'homeBio', id: 'bio', spacing: 'none', summary: ['One <a href="/x">link</a>.'], paragraphs: ['First.', 'Second.'] },
      { type: 'projectList', id: 'physical', title: 'Physical', grid: 'home', spacing: { desktop: 'group', mobile: 'related' } },
      { type: 'projectList', id: 'digital', title: 'Digital', grid: 'play', display: 'carousel' },
      { type: 'projectList', id: 'writing', title: 'Writing', grid: 'play', display: 'list' },
    ],
  }, 'home-index.json');
});

test('rejects malformed home rail blocks with their field path', () => {
  assert.throws(() => validatePageDocument({ sections: [{ type: 'homeBio', summary: 'One.', paragraphs: [] }] }, 'home-index.json'), /home-index\.json: sections\[0\]\.summary/);
  assert.throws(() => validatePageDocument({ sections: [{ type: 'homeBio', summary: ['One.'] }] }, 'home-index.json'), /home-index\.json: sections\[0\]\.paragraphs/);
  assert.throws(() => validatePageDocument({ sections: [{ type: 'projectList', title: 'Work', grid: 'work' }] }, 'home-index.json'), /home-index\.json: sections\[0\]\.grid/);
  assert.throws(() => validatePageDocument({ sections: [{ type: 'projectList', grid: 'home' }] }, 'home-index.json'), /home-index\.json: sections\[0\]\.title/);
  assert.throws(() => validatePageDocument({ sections: [{ type: 'projectList', title: 'Work', grid: 'home', display: 'grid' }] }, 'home-index.json'), /home-index\.json: sections\[0\]\.display/);
});

test('an owned project list needs a duplicate-free array of slugs', () => {
  validatePageDocument({ sections: [{ type: 'projectList', title: 'Projects', grid: 'home', projects: [] }] }, 'home-index.json');
  validatePageDocument({ sections: [{ type: 'projectList', title: 'Projects', grid: 'home', projects: ['a', 'b'] }] }, 'home-index.json');
  assert.throws(() => validatePageDocument({ sections: [{ type: 'projectList', title: 'Projects', grid: 'home', projects: ['a', 'a'] }] }, 'home-index.json'), /home-index\.json: sections\[0\]\.projects/);
  assert.throws(() => validatePageDocument({ sections: [{ type: 'projectList', title: 'Projects', grid: 'home', projects: 'a' }] }, 'home-index.json'), /home-index\.json: sections\[0\]\.projects/);
});

test('validates the optional stage media of a listing', () => {
  const project = (stage: unknown) => ({
    title: 'Sample',
    listings: { home: { image: 'cover.png', bg: '#fff', dark: false, ...(stage === undefined ? {} : { stage }) } },
    sections: [],
  });
  validateProjectDocument(project(undefined), 'sample.json');
  validateProjectDocument(project({ mode: 'image' }), 'sample.json');
  validateProjectDocument(project({ mode: 'video', video: 'clip.mp4' }), 'sample.json');
  validateProjectDocument(project({ mode: 'sequence', video: 'clip.mp4', delay: 4.5 }), 'sample.json');
  assert.throws(() => validateProjectDocument(project({ mode: 'slideshow' }), 'sample.json'), /sample\.json: listings\.home\.stage\.mode/);
  assert.throws(() => validateProjectDocument(project({ mode: 'sequence', video: 'clip.mp4', delay: 5 }), 'sample.json'), /sample\.json: listings\.home\.stage\.delay/);
  assert.throws(() => validateProjectDocument(project({ mode: 'sequence', video: 'clip.mp4', delay: 0.2 }), 'sample.json'), /sample\.json: listings\.home\.stage\.delay/);
});

test('validates the optional page stage ratio', () => {
  validatePageDocument({ sections: [], stageRatio: { desktop: '16:9' } }, 'home-index.json');
  assert.throws(() => validatePageDocument({ sections: [], stageRatio: { desktop: 'wide' } }, 'home-index.json'), /home-index\.json: stageRatio\.desktop/);
});

test('validates the optional per-listing stage ratio', () => {
  const project = (stageRatio: unknown) => ({ title: 'Sample', listings: { home: { image: 'cover.png', bg: '#fff', dark: false, stageRatio } }, sections: [] });
  validateProjectDocument(project({ desktop: '16:9', mobile: '1:1' }), 'sample.json');
  assert.throws(() => validateProjectDocument(project({ desktop: 'original' }), 'sample.json'), /sample\.json: listings\.home\.stageRatio\.desktop/);
});

test('listing cards carry the saved stage ratio to the home stage', async () => {
  const source = await Bun.file(new URL('../../src/lib/projects.ts', import.meta.url)).text();
  assert.match(source, /stageRatio: listing\.stageRatio,/);
});
