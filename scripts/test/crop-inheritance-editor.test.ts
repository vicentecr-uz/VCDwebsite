import { expect, test } from 'bun:test';
import { applyCropChange } from '../../astro.config.mjs';
import { createCropAuthorship, imageVariantsSavePayload } from '../../src/lib/imageVariantInheritance';
import type { ImageVariants, ImageViewport } from '../../src/lib/responsiveImage';

const desktop = { aspect: '4:3', cx: 0.4, cy: 0.6, w: 1.2 };
const dims = { width: 1600, height: 1200 };

function editor(cover: ImageVariants = { desktop }, constrained: Record<string, number> = { desktop: 80 }) {
  const authorship = createCropAuthorship({ cover: structuredClone(cover), hover: {}, constrained: structuredClone(constrained) as any });
  const resolved = () => authorship.resolveCover('original', dims);
  let viewport: ImageViewport = 'desktop';
  let draft = { ...resolved()[viewport] };
  const commit = () => { if (authorship.hasPending) authorship.commit('cover', viewport, draft, false); };
  return {
    authorship,
    resolved,
    get draft() { return draft; },
    switchViewport(next: ImageViewport) { commit(); viewport = next; draft = { ...resolved()[next] }; },
    editCrop(crop: Partial<typeof desktop>) { authorship.mark('crop'); Object.assign(draft, crop); commit(); },
    reset(setting: 'aspect' | 'crop' | 'width') {
      commit();
      if (authorship.source('cover', viewport, setting) !== viewport) return;
      authorship.reset('cover', viewport, setting, false);
      draft = { ...resolved()[viewport] };
    },
    save() {
      commit();
      authorship.markSaved();
      return { path: ['sections', 0], variants: imageVariantsSavePayload(authorship.authored.cover), constrained: { ...authorship.authored.constrained } };
    },
  };
}

test('opening and switching viewports never creates overrides or clamps inherited unlocked crops', () => {
  const h = editor();
  h.switchViewport('tablet');
  h.switchViewport('mobile');
  expect(h.authorship.authored.cover).toEqual({ desktop });
  expect(h.draft.w).toBe(1.2);
  expect(h.authorship.hasPending).toBe(false);
});

test('Save keeps inherited crops sparse after a desktop edit', () => {
  const h = editor();
  h.editCrop({ cx: 0.7 });
  expect(h.resolved().mobile.cx).toBe(0.7);
  const payload = h.save();
  expect(payload.variants).toEqual({ desktop: { ...desktop, cx: 0.7 }, tablet: {}, mobile: {} });
  expect(h.authorship.saved).toEqual(h.authorship.authored);
  const document = { sections: [{ src: 'image.jpg', variants: { desktop } }] };
  expect(applyCropChange(document, payload).ok).toBe(true);
  const reopened = editor(JSON.parse(JSON.stringify(document)).sections[0].variants);
  reopened.editCrop({ cy: 0.2 });
  expect(reopened.resolved().mobile).toEqual({ ...desktop, cx: 0.7, cy: 0.2 });
});

test('tablet crop override cascades to mobile and its reset preserves the tablet aspect', () => {
  const h = editor({ desktop, tablet: { aspect: '1:1' } });
  h.switchViewport('tablet');
  h.editCrop({ cx: 0.3, w: 0.8 });
  expect(h.resolved().mobile).toEqual({ ...desktop, aspect: '1:1', cx: 0.3, w: 0.8 });
  h.reset('crop');
  expect(h.authorship.authored.cover.tablet).toEqual({ aspect: '1:1' });
  expect(h.resolved().mobile).toEqual({ ...desktop, aspect: '1:1' });
  h.reset('aspect');
  expect(h.resolved().mobile).toEqual(desktop);
});

test('width reset deletes its override without changing crop zoom', () => {
  const h = editor({ desktop }, { desktop: 80, tablet: 60, mobile: 30 });
  h.switchViewport('mobile');
  h.reset('width');
  expect(h.authorship.resolveConstrained().mobile).toBe(60);
  expect(h.draft.w).toBe(desktop.w);
  h.switchViewport('tablet');
  h.reset('width');
  expect(h.authorship.resolveConstrained()).toEqual({ desktop: 80, tablet: 80, mobile: 80 });
  expect(h.save().constrained).toEqual({ desktop: 80 });
});

test('undo and redo restore override ownership independently of matching values', () => {
  const h = editor();
  h.switchViewport('tablet');
  h.editCrop(desktop);
  const explicit = structuredClone(h.authorship.authored);
  h.reset('crop');
  const inherited = structuredClone(h.authorship.authored);
  expect(h.resolved().mobile).toEqual(desktop);
  h.authorship.restore(explicit);
  expect(h.authorship.authored.cover.tablet).toEqual({ cx: desktop.cx, cy: desktop.cy, w: desktop.w });
  h.authorship.restore(inherited);
  expect(h.authorship.authored.cover).toEqual({ desktop });
  h.switchViewport('desktop');
  h.editCrop({ cx: 0.9 });
  expect(h.resolved().mobile.cx).toBe(0.9);
});

test('mobile width defaults to text, preserves full bleed across Save and returns to text on reset', () => {
  const h = editor({}, {});
  expect(h.authorship.resolveConstrained()).toEqual({ desktop: 100, tablet: 100, mobile: 'text' });
  expect(h.authorship.resolveConstrained(true).mobile).toBe(100);
  h.authorship.setWidth('mobile', 100);
  const document = { sections: [{ type: 'image', src: 'image.jpg' }] };
  expect(applyCropChange(document, h.save()).ok).toBe(true);
  const reopened = editor({}, JSON.parse(JSON.stringify(document)).sections[0].constrained);
  expect(reopened.authorship.resolveConstrained().mobile).toBe(100);
  reopened.switchViewport('mobile');
  reopened.reset('width');
  expect(reopened.authorship.resolveConstrained().mobile).toBe('text');
  expect(applyCropChange(document, reopened.save()).ok).toBe(true);
  expect(document.sections[0]).not.toHaveProperty('constrained');
});

test('Save keeps explicit full bleed on a lead and an older boolean width on an inline image', () => {
  const document = { sections: [{ type: 'heroImage', src: 'lead.jpg' }, { type: 'image', src: 'image.jpg' }] };
  expect(applyCropChange(document, { path: ['sections', 0], mobileInset: false }).ok).toBe(true);
  expect(applyCropChange(document, { path: ['sections', 1], constrained: false }).ok).toBe(true);
  expect(document.sections[0]).toHaveProperty('mobileInset', false);
  expect(document.sections[1]).toHaveProperty('constrained', false);
});
