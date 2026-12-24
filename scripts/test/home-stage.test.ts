import { afterEach, expect, mock, test } from 'bun:test';
import { Window } from 'happy-dom';
const tracked: Array<[string, Record<string, string> | undefined]> = [];
mock.module('../../src/lib/analytics', () => ({ trackEvent: (name: string, data?: Record<string, string>) => tracked.push([name, data]) }));
const { mountHomeBio } = await import('../../src/scripts/homeBio');
import { currentHomeStage, mountHomeStage } from '../../src/scripts/homeStage';

const globals = ['window', 'document', 'Element', 'Node', 'NodeFilter', 'HTMLElement', 'Event', 'CustomEvent', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle'];
const windows: Window[] = [];
const cleanups: Array<() => void> = [];
let originals: Map<string, PropertyDescriptor | undefined> | undefined;

function fixture(options: { url?: string; desktop?: boolean; from?: string; reduced?: boolean } = {}) {
  originals = new Map(globals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const win = new Window({ url: options.url ?? 'https://vcd.test/' });
  windows.push(win);
  win.matchMedia = ((query: string) => ({
    matches: query.includes('min-width') ? options.desktop !== false : query.includes('reduced-motion') ? options.reduced === true : false,
    addEventListener() {},
    removeEventListener() {},
  })) as never;
  const animations = recordAnimations(win);
  for (const key of ['window', 'document', 'Element', 'Node', 'NodeFilter', 'HTMLElement', 'Event', 'CustomEvent']) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: key === 'window' ? win : (win as never)[key] });
  }
  Object.assign(globalThis, {
    requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
    getComputedStyle: win.getComputedStyle.bind(win),
  });
  const slugs = ['tapico', 'knife', 'sabi-input', 'loader'];
  const hrefs: Record<string, string> = { 'sabi-input': '/sabi' };
  win.document.body.innerHTML = `
    <div data-site-page="home" class="home-columns">
      <main id="main-content" data-site-rail-body>
        <section id="bio" data-home-bio data-expanded="false">
          <div data-bio-stage>
            <div data-bio-summary><div data-bio-text><p>Summary.</p></div><button data-bio-toggle aria-label="Show more">+</button></div>
            <div data-bio-full inert><div data-bio-text><p>One.</p><p>Two.</p></div><button data-bio-toggle aria-label="Show less">−</button></div>
          </div>
        </section>
        <ul>${slugs.map((slug) => `<li data-site-row="${slug}"><a href="${hrefs[slug] ?? `/${slug}`}">${slug}</a></li>`).join('')}</ul>
      </main>
      <div data-home-stage><div data-site-stage><div class="home-stage__stack">
        ${slugs.map((slug, index) => `<div data-stage-slide="${slug}" data-stage-kind="${slug === 'sabi-input' ? 'specimen' : 'cover'}" data-stage-mode="image" data-stage-ratio='{"desktop":"${slug === 'knife' ? '16:9' : '4:3'}","tablet":"16:10","mobile":"16:10"}'${index === 0 ? ' data-active' : ''}><div data-stage-inner></div></div>`).join('')}
      </div></div></div>
    </div>`;
  if (options.from) win.document.documentElement.dataset.siteFrom = options.from;
  const root = win.document.querySelector('[data-site-page="home"]') as unknown as HTMLElement;
  const rows = [...root.querySelectorAll<HTMLElement>('[data-site-row]')];
  rows.forEach((row, index) => {
    row.getBoundingClientRect = () => ({ top: 300 + index * 44, height: 44 }) as DOMRect;
  });
  const frame = root.querySelector<HTMLElement>('[data-site-stage]')!;
  frame.getBoundingClientRect = () => {
    const ratio = Number(root.style.getPropertyValue('--home-stage-ratio-num-desktop')) || 4 / 3;
    const width = Number.parseFloat(frame.style.width) || 800;
    const height = Number.parseFloat(frame.style.height) || 800 / ratio;
    return { top: 32, bottom: 236, width, height } as DOMRect;
  };
  const active = (attribute: string) => [...root.querySelectorAll<HTMLElement>(`[${attribute}][data-active]`)]
    .map((element) => element.getAttribute(attribute));
  return { win, root, rows, frame, active, animations };
}

afterEach(async () => {
  tracked.length = 0;
  cleanups.splice(0).forEach((cleanup) => cleanup());
  await Promise.all(windows.splice(0).map((win) => win.happyDOM.close()));
  for (const [key, descriptor] of originals ?? []) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Recorded = { target: HTMLElement; keyframes: Keyframe[]; options: KeyframeAnimationOptions; cancelled: boolean; onfinish: (() => void) | null };

function recordAnimations(win: Window) {
  const recorded: Recorded[] = [];
  (win.HTMLElement.prototype as unknown as { animate: unknown }).animate = function animate(
    this: HTMLElement,
    keyframes: Keyframe[],
    options: KeyframeAnimationOptions,
  ) {
    const entry: Recorded = { target: this, keyframes, options, cancelled: false, onfinish: null };
    recorded.push(entry);
    return {
      cancel() { entry.cancelled = true; },
      set onfinish(handler: (() => void) | null) { entry.onfinish = handler; },
    };
  };
  return recorded;
}

test('mounts on the server-rendered slide and exposes the controller to other modules', () => {
  const { root, active } = fixture();
  const stage = mountHomeStage(root);
  cleanups.push(stage.destroy);
  expect(currentHomeStage()).toBe(stage);
  expect(stage.activeSlug).toBe('tapico');
  expect(active('data-site-row')).toEqual(['tapico']);
  expect(active('data-stage-slide')).toEqual(['tapico']);
  stage.destroy();
  expect(currentHomeStage()).toBeNull();
});

test('activate switches the row and the slide together and ignores unknown projects', () => {
  const { root, active } = fixture();
  const stage = mountHomeStage(root);
  cleanups.push(stage.destroy);
  stage.activate('knife');
  expect(stage.activeSlug).toBe('knife');
  expect(active('data-site-row')).toEqual(['knife']);
  expect(active('data-stage-slide')).toEqual(['knife']);
  stage.activate('missing');
  expect(stage.activeSlug).toBe('knife');
});

test('returning from a project page shows that project straight away', () => {
  const { root, active, animations } = fixture({ from: '/sabi/' });
  const stage = mountHomeStage(root);
  cleanups.push(stage.destroy);
  expect(stage.activeSlug).toBe('sabi-input');
  expect(active('data-stage-slide')).toEqual(['sabi-input']);
  expect(animations).toEqual([]);
});

test('crossfades on a rising layer, holds the outgoing slide, then buries it when the incoming fade ends', () => {
  const { root, animations } = fixture();
  const stage = mountHomeStage(root);
  cleanups.push(stage.destroy);
  const slide = (slug: string) => root.querySelector<HTMLElement>(`[data-stage-slide="${slug}"]`)!;
  stage.activate('knife');

  const of = (target: HTMLElement) => animations.filter((entry) => entry.target === target);
  const opacityOf = (target: HTMLElement) => of(target).filter((entry) => entry.keyframes.some((frame) => 'opacity' in frame));
  const [leave] = opacityOf(slide('tapico'));
  const [leaveInner] = of(slide('tapico').firstElementChild as HTMLElement);
  const [enter] = opacityOf(slide('knife'));
  const [enterInner] = of(slide('knife').firstElementChild as HTMLElement);
  expect(leave.keyframes).toEqual([{ opacity: 1, offset: 0 }, { opacity: 1, offset: 0.45 }, { opacity: 0, offset: 1 }]);
  expect(leave.options).toEqual({ duration: 468, easing: 'ease-out', fill: 'forwards' });
  expect(leaveInner.keyframes).toEqual([{ transform: 'scale(1)', filter: 'blur(0px)' }, { transform: 'scale(0.985)', filter: 'blur(8px)' }]);
  expect(enter.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  expect(enter.options).toEqual({ duration: 442, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
  expect(enterInner.keyframes).toEqual([
    { transform: 'scale(1.03)', filter: 'blur(12px) brightness(1.18) contrast(0.86)' },
    { transform: 'scale(1)', filter: 'blur(0px) brightness(1) contrast(1)' },
  ]);
  expect(enterInner.options).toEqual({ duration: 520, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
  expect(slide('tapico').hasAttribute('data-leaving')).toBe(true);
  const firstLayer = Number(slide('knife').style.zIndex);

  stage.activate('loader');
  expect(Number(slide('loader').style.zIndex)).toBeGreaterThan(firstLayer);
  enter.onfinish?.();
  expect(slide('tapico').hasAttribute('data-leaving')).toBe(true);

  opacityOf(slide('loader'))[0].onfinish?.();
  expect([slide('tapico'), slide('knife')].map((element) => [element.hasAttribute('data-leaving'), element.style.zIndex])).toEqual([[false, ''], [false, '']]);
  expect(leave.cancelled && leaveInner.cancelled && enter.cancelled).toBe(true);
  expect(opacityOf(slide('loader'))[0].cancelled).toBe(false);
});

test('reduced motion crossfades opacity only and keeps instant switches instant', () => {
  const { root, animations } = fixture({ reduced: true });
  const stage = mountHomeStage(root);
  cleanups.push(stage.destroy);
  const slide = (slug: string) => root.querySelector<HTMLElement>(`[data-stage-slide="${slug}"]`)!;
  stage.activate('knife');
  expect(animations.map((entry) => [entry.target, entry.keyframes, entry.options])).toEqual([
    [slide('tapico'), [{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: 'ease-out', fill: 'forwards' }],
    [slide('knife'), [{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' }],
  ]);
  animations.splice(0);
  stage.activate('loader', { instant: true });
  expect(animations).toEqual([]);
  expect(slide('knife').hasAttribute('data-leaving')).toBe(false);
});

test('keyboard focus follows the row until an editor pins the stage', () => {
  const { win, root, rows } = fixture();
  const stage = mountHomeStage(root);
  cleanups.push(stage.destroy);
  const focus = (index: number) => rows[index].querySelector('a')!.dispatchEvent(new win.Event('focusin', { bubbles: true }) as never);
  focus(1);
  expect(stage.activeSlug).toBe('knife');
  stage.pin('loader');
  expect(stage.activeSlug).toBe('loader');
  focus(0);
  expect(stage.activeSlug).toBe('loader');
  stage.pin(null);
  focus(0);
  expect(stage.activeSlug).toBe('tapico');
});

test('mouse hover waits for intent, then regroups instantly, and yields while the bio moves the layout', async () => {
  const { win, root, rows } = fixture();
  const stage = mountHomeStage(root);
  cleanups.push(stage.destroy);
  const over = (index: number) => {
    const event = new win.Event('pointerover', { bubbles: true });
    Object.assign(event, { pointerType: 'mouse' });
    rows[index].querySelector('a')!.dispatchEvent(event as never);
  };
  over(1);
  expect(stage.activeSlug).toBe('tapico');
  await wait(110);
  expect(stage.activeSlug).toBe('knife');
  over(3);
  expect(stage.activeSlug).toBe('loader');

  const bio = root.querySelector<HTMLElement>('[data-home-bio]')!;
  cleanups.push(mountHomeBio(bio));
  bio.querySelector<HTMLElement>('[data-bio-toggle]')!.dispatchEvent(new win.Event('click', { bubbles: true }) as never);
  const rail = root.querySelector<HTMLElement>('[data-site-rail-body]')!;
  expect(rail.hasAttribute('data-hover-suspended')).toBe(true);
  over(0);
  await wait(110);
  expect(stage.activeSlug).toBe('loader');
  expect(rail.hasAttribute('data-hover-suspended')).toBe(true);
  bio.dataset.animating = 'true';
  over(1);
  await wait(110);
  expect(stage.activeSlug).toBe('loader');
  expect(rail.hasAttribute('data-hover-suspended')).toBe(true);
  delete bio.dataset.animating;
  await wait(700);
  over(1);
  expect(rail.hasAttribute('data-hover-suspended')).toBe(true);
  over(2);
  expect(rail.hasAttribute('data-hover-suspended')).toBe(false);
  await wait(110);
  expect(stage.activeSlug).toBe('sabi-input');
});

test('below the desktop breakpoint the row under the stage drives it', () => {
  const { win, root, rows } = fixture({ desktop: false });
  const stage = mountHomeStage(root);
  cleanups.push(stage.destroy);
  expect(stage.activeSlug).toBe('tapico');
  rows.forEach((row, index) => {
    row.getBoundingClientRect = () => ({ top: 150 + index * 44, height: 44 }) as DOMRect;
  });
  win.dispatchEvent(new win.Event('resize') as never);
  expect(stage.activeSlug).toBe('sabi-input');
});

test('below the desktop breakpoint the stage rotates until it nears the top, then the row under it takes over', () => {
  const { win, root, rows } = fixture({ desktop: false });
  const sticky = root.querySelector<HTMLElement>('[data-home-stage]')!;
  let stickyTop = 320;
  sticky.getBoundingClientRect = () => ({ top: stickyTop, bottom: stickyTop + 240, height: 240 }) as DOMRect;
  rows.forEach((row, index) => {
    row.getBoundingClientRect = () => ({ top: 150 + index * 44, height: 44 }) as DOMRect;
  });
  const stage = mountHomeStage(root);
  cleanups.push(stage.destroy);
  expect(stage.activeSlug).toBe('tapico');
  expect(root.hasAttribute('data-stage-focus')).toBe(false);
  win.dispatchEvent(new win.Event('resize') as never);
  expect(stage.activeSlug).toBe('tapico');

  stickyTop = 0;
  win.dispatchEvent(new win.Event('resize') as never);
  expect(root.hasAttribute('data-stage-focus')).toBe(true);
  expect(stage.activeSlug).toBe('sabi-input');
});

test('refresh re-reads the stage media of the active slide', async () => {
  const { root } = fixture();
  const stage = mountHomeStage(root);
  cleanups.push(stage.destroy);
  const slide = root.querySelector<HTMLElement>('[data-stage-slide="tapico"]')!;
  slide.dataset.stageMode = 'video';
  slide.dataset.stageVideo = '/images/clip.mp4';
  slide.dataset.stagePoster = '/images/clip.mp4.poster.webp';
  stage.refresh('tapico');
  const video = slide.querySelector('video')!;
  expect(video.getAttribute('src')).toBe('/images/clip.mp4');
  expect(video.muted && video.loop && video.hasAttribute('playsinline')).toBe(true);
  expect(video.parentElement?.hasAttribute('data-stage-inner')).toBe(true);
  expect(video.poster).toContain('/images/clip.mp4.poster.webp');
  expect(video.hasAttribute('data-visible')).toBe(true);
  slide.dataset.stageMode = 'image';
  stage.refresh('tapico');
  expect(slide.querySelector('video')?.hasAttribute('data-visible')).toBe(false);
  await wait(460);
  expect(slide.querySelector('video')).toBeNull();
});

test('an outgoing video covers its cover until the slide fades, and video mode keeps it on screen after', () => {
  const { root, animations } = fixture();
  const stage = mountHomeStage(root);
  cleanups.push(stage.destroy);
  const slide = (slug: string) => root.querySelector<HTMLElement>(`[data-stage-slide="${slug}"]`)!;
  const finishEnter = (slug: string) => animations
    .filter((entry) => entry.target === slide(slug) && entry.keyframes.some((frame) => 'opacity' in frame))
    .at(-1)!.onfinish?.();
  const playVideo = (slug: string, mode: string) => {
    slide(slug).dataset.stageMode = mode;
    slide(slug).dataset.stageVideo = '/images/clip.mp4';
    stage.refresh(slug);
    const video = slide(slug).querySelector('video')!;
    video.dataset.visible = 'true';
    return video;
  };

  const sequence = playVideo('tapico', 'sequence');
  stage.activate('knife');
  expect(slide('tapico').hasAttribute('data-leaving')).toBe(true);
  expect(sequence.hasAttribute('data-visible')).toBe(true);
  finishEnter('knife');
  expect(sequence.hasAttribute('data-visible')).toBe(false);

  const video = playVideo('knife', 'video');
  stage.activate('loader');
  expect(video.hasAttribute('data-visible')).toBe(true);
  finishEnter('loader');
  expect(video.hasAttribute('data-visible')).toBe(true);
});

test('a browser that forces video fullscreen falls back to covers for the session', () => {
  const { win, root } = fixture();
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: win.sessionStorage });
  cleanups.push(() => Reflect.deleteProperty(globalThis, 'sessionStorage'));
  const stage = mountHomeStage(root);
  cleanups.push(stage.destroy);
  const slide = root.querySelector<HTMLElement>('[data-stage-slide="tapico"]')!;
  slide.dataset.stageMode = 'video';
  slide.dataset.stageVideo = '/images/clip.mp4';
  stage.refresh('tapico');
  const video = slide.querySelector('video')!;
  expect(video.disablePictureInPicture && video.disableRemotePlayback).toBe(true);
  video.dispatchEvent(new win.Event('webkitbeginfullscreen'));
  expect(slide.querySelector('video')).toBeNull();
  expect(win.sessionStorage.getItem('vcd:stage-inline-video-blocked')).toBe('1');
  stage.refresh('tapico');
  expect(slide.querySelector('video')).toBeNull();
});

test('the bio opens from its hash with the collapsed pane inert, and toggles back', () => {
  const { win, root } = fixture({ url: 'https://vcd.test/#bio' });
  const bio = root.querySelector<HTMLElement>('[data-home-bio]')!;
  cleanups.push(mountHomeBio(bio));
  const summary = bio.querySelector<HTMLElement>('[data-bio-summary]')!;
  const full = bio.querySelector<HTMLElement>('[data-bio-full]')!;
  expect(bio.dataset.expanded).toBe('true');
  expect(bio.dataset.animating).toBeUndefined();
  expect([summary.inert, full.inert]).toEqual([true, false]);
  full.querySelector<HTMLElement>('[data-bio-toggle]')!.dispatchEvent(new win.Event('click', { bubbles: true }) as never);
  expect(bio.dataset.expanded).toBe('false');
  expect(bio.dataset.animating).toBe('true');
  expect([summary.inert, full.inert]).toEqual([false, true]);
});

test('a hovered project counts as previewed only after the pointer settles on it', async () => {
  const { win, root, rows } = fixture();
  const stage = mountHomeStage(root);
  cleanups.push(stage.destroy);
  const over = (index: number) => {
    const event = new win.Event('pointerover', { bubbles: true });
    Object.assign(event, { pointerType: 'mouse' });
    rows[index].querySelector('a')!.dispatchEvent(event as never);
  };
  over(1);
  await wait(110);
  over(2);
  await wait(30);
  over(3);
  await wait(700);
  expect(tracked).toEqual([['home-project-preview', { project: 'loader' }]]);
});

test('opening the bio is tracked with its source, closing is not', () => {
  const { win, root } = fixture();
  const bio = root.querySelector<HTMLElement>('[data-home-bio]')!;
  cleanups.push(mountHomeBio(bio));
  const click = (pane: string) => bio.querySelector<HTMLElement>(`${pane} [data-bio-toggle]`)!.dispatchEvent(new win.Event('click', { bubbles: true }) as never);
  click('[data-bio-summary]');
  click('[data-bio-full]');
  expect(tracked).toEqual([['home-bio-open', { source: 'toggle' }]]);
});

test('arriving on the bio link tracks a link open', () => {
  const { root } = fixture({ url: 'https://vcd.test/#bio' });
  cleanups.push(mountHomeBio(root.querySelector<HTMLElement>('[data-home-bio]')!));
  expect(tracked).toEqual([['home-bio-open', { source: 'link' }]]);
});

test('a renamed active slide stays the active slug for editors', () => {
  const { root } = fixture();
  const stage = mountHomeStage(root);
  cleanups.push(stage.destroy);
  root.querySelector<HTMLElement>('[data-stage-slide="tapico"]')!.dataset.stageSlide = 'tapico-renamed';
  root.querySelector<HTMLElement>('[data-site-row="tapico"]')!.dataset.siteRow = 'tapico-renamed';
  expect(stage.activeSlug).toBe('tapico-renamed');
});

test('a specimen slide previews its first cover and reverts to the specimen', async () => {
  const { root } = fixture();
  const { previewStageCover } = await import('../../src/scripts/stageMediaEditor');
  const slide = root.querySelector<HTMLElement>('[data-stage-slide="sabi-input"]')!;
  slide.innerHTML = '<div class="home-stage__media"><div class="home-stage__inner home-stage__specimen" data-stage-inner></div></div>';
  const specimen = slide.querySelector<HTMLElement>('.home-stage__media')!;
  expect(previewStageCover(slide, '')).toBe(false);
  expect(previewStageCover(slide, '/images/cover.png')).toBe(true);
  expect(slide.dataset.stageKind).toBe('cover');
  expect(specimen.hidden).toBe(true);
  expect(slide.querySelector('[data-stage-inner]')!.querySelector('img')!.getAttribute('src')).toBe('/images/cover.png');
  expect(previewStageCover(slide, '/images/cover.png')).toBe(false);
  expect(previewStageCover(slide, '')).toBe(true);
  expect(slide.dataset.stageKind).toBe('specimen');
  expect(specimen.hidden).toBe(false);
  expect(slide.querySelector('[data-stage-cover-preview]')).toBeNull();
});

test('a cover slide previews a background colour on its media and a specimen slide ignores it', async () => {
  const { root } = fixture();
  const { writeStageBackground } = await import('../../src/scripts/stageMediaEditor');
  const slide = root.querySelector<HTMLElement>('[data-stage-slide="sabi-input"]')!;
  slide.innerHTML = '<div class="home-stage__media"></div>';
  const media = slide.querySelector<HTMLElement>('.home-stage__media')!;
  slide.dataset.stageKind = 'specimen';
  writeStageBackground(slide, 'rgb(255, 0, 0)');
  expect(media.style.backgroundColor).toBe('');
  slide.dataset.stageKind = 'cover';
  writeStageBackground(slide, 'rgb(255, 0, 0)');
  expect(media.style.backgroundColor).toBe('rgb(255, 0, 0)');
  writeStageBackground(slide, '');
  expect(media.style.backgroundColor).toBe('rgb(255, 0, 0)');
});

test('activating a slide morphs a resizing window instead of a clip-path, or just sets the ratio when motion is reduced', () => {
  const { root, frame, animations } = fixture();
  const stage = mountHomeStage(root);
  cleanups.push(stage.destroy);
  const win = root.querySelector<HTMLElement>('.home-stage__stack')!;
  expect(root.style.getPropertyValue('--home-stage-ratio-desktop')).toBe('4 / 3');
  stage.activate('knife');
  expect(root.style.getPropertyValue('--home-stage-ratio-desktop')).toBe('16 / 9');
  expect(frame.hasAttribute('data-morphing')).toBe(true);
  const flip = animations.find((entry) => entry.target === win && entry.keyframes.some((kf) => 'width' in kf));
  expect(flip?.options.duration).toBe(520);
  expect(flip?.keyframes).toEqual([
    { width: '800px', height: '600px', borderRadius: '0px' },
    { width: '800px', height: '450px', borderRadius: '0px' },
  ]);
  expect(animations.some((entry) => entry.keyframes.some((kf) => 'clipPath' in kf))).toBe(false);
  const incoming = root.querySelector<HTMLElement>('[data-stage-slide="knife"]')!;
  const outgoing = root.querySelector<HTMLElement>('[data-stage-slide="tapico"]')!;
  expect(animations.some((entry) => (entry.target === incoming || entry.target === outgoing) && entry.keyframes.some((kf) => 'transform' in kf && !('filter' in kf)))).toBe(false);
  expect(incoming.style.width).toBe('');
  expect(incoming.style.height).toBe('');
  expect(outgoing.style.width).toBe('');
  expect(outgoing.style.height).toBe('');
  win.style.width = '800px';
  win.style.height = '500px';
  stage.activate('tapico');
  expect(flip?.cancelled).toBe(true);
  expect(root.style.getPropertyValue('--home-stage-ratio-desktop')).toBe('4 / 3');
  const next = animations.filter((entry) => entry.target === win && entry.keyframes.some((kf) => 'width' in kf)).at(-1);
  expect(next?.keyframes).toEqual([
    { width: '800px', height: '500px', borderRadius: '0px' },
    { width: '800px', height: '600px', borderRadius: '0px' },
  ]);
  next?.onfinish?.();
  expect(frame.hasAttribute('data-morphing')).toBe(false);
  expect(frame.hasAttribute('data-morph-settle')).toBe(true);
});

test('the window carries the radius and keeps the outline across a morph between rounded, outlined slides', () => {
  const { root, animations } = fixture();
  const stage = mountHomeStage(root);
  cleanups.push(stage.destroy);
  const win = root.querySelector<HTMLElement>('.home-stage__stack')!;
  for (const slug of ['tapico', 'knife']) {
    const media = root.ownerDocument.createElement('div');
    media.className = 'home-stage__media';
    media.setAttribute('data-image-rounded', 'true');
    media.setAttribute('data-image-outline', 'true');
    media.style.borderTopLeftRadius = '24px';
    root.querySelector(`[data-stage-slide="${slug}"]`)!.prepend(media);
  }
  stage.activate('knife');
  const flip = animations.find((entry) => entry.target === win && entry.keyframes.some((kf) => 'width' in kf));
  expect(flip?.keyframes.map((kf) => kf.borderRadius)).toEqual(['24px', '24px']);
  const outline = animations.find((entry) => entry.target === win && (entry.options as { pseudoElement?: string }).pseudoElement === '::after');
  expect(outline?.keyframes).toEqual([{ opacity: 1 }, { opacity: 1 }]);
});

test('reduced motion sets the slide ratio without a frame animation', () => {
  const { root, frame, animations } = fixture({ reduced: true });
  const stage = mountHomeStage(root);
  cleanups.push(stage.destroy);
  stage.activate('knife');
  expect(root.style.getPropertyValue('--home-stage-ratio-desktop')).toBe('16 / 9');
  expect(animations.some((entry) => entry.target === frame)).toBe(false);
});

test('the bio keeps authored breaks and fades the whole text if wrapping changes', () => {
  const { win, root } = fixture({ url: 'https://vcd.test/#bio' });
  const bio = root.querySelector<HTMLElement>('[data-home-bio]')!;
  const summary = bio.querySelector<HTMLElement>('[data-bio-summary]')!;
  const text = summary.querySelector<HTMLElement>('[data-bio-text]')!;
  text.innerHTML = '<p>First<br><a>Second</a></p>';
  const createRange = win.document.createRange.bind(win.document);
  win.document.createRange = () => {
    const range = createRange();
    Object.defineProperty(range, 'getClientRects', {
      value: () => [{ width: 8, top: range.startContainer.textContent === 'Second' ? 24 : 0 }],
    });
    return range;
  };
  const full = bio.querySelector<HTMLElement>('[data-bio-full]')!;
  full.getBoundingClientRect = () => new win.DOMRect(0, 0, 300, full.querySelector('.home-bio__line') ? 80 : 60);
  const destroy = mountHomeBio(bio);
  full.querySelector('button')!.click();
  expect(text.querySelectorAll('br')).toHaveLength(1);
  expect([...text.querySelectorAll<HTMLElement>('.home-bio__line')].map((line) => line.style.opacity)).toEqual(['0', '0']);
  const fullText = full.querySelector<HTMLElement>('[data-bio-text]')!;
  expect(fullText.style.opacity).toBe('1');
  destroy();
  expect(fullText.style.opacity).toBe('');
  expect(text.innerHTML).toBe('<p>First<br><a>Second</a></p>');
});

test('bio shifts the following list on the browser timeline and clears it on reversal and resize', () => {
  const { win, root, animations } = fixture();
  const bio = root.querySelector<HTMLElement>('[data-home-bio]')!;
  const summary = bio.querySelector<HTMLElement>('[data-bio-summary]')!;
  const full = bio.querySelector<HTMLElement>('[data-bio-full]')!;
  bio.parentElement!.classList.add('home-rail-body');
  summary.getBoundingClientRect = () => new win.DOMRect(0, 0, 300, 50);
  full.getBoundingClientRect = () => new win.DOMRect(0, 0, 300, 250);
  cleanups.push(mountHomeBio(bio));
  summary.querySelector('button')!.click();
  const shift = animations.find((entry) => entry.target === root.querySelector('ul'))!;
  const stage = bio.querySelector<HTMLElement>('[data-bio-stage]')!;
  expect(stage.style.height).toBe('250px');
  expect(stage.style.getPropertyValue('--bio-clip')).toBe('200px');
  expect(shift.keyframes[0].translate).toBe('0 -200px');
  expect(shift.keyframes.at(-1)?.translate).toBe('0 0px');
  expect(shift.options.duration).toBeGreaterThan(560);
  full.querySelector('button')!.click();
  expect(shift.cancelled).toBe(true);
  win.dispatchEvent(new win.Event('resize'));
  expect(animations.every((entry) => entry.cancelled)).toBe(true);
  expect(stage.style.height).toBe('');
  expect(stage.style.getPropertyValue('--bio-clip')).toBe('');
  expect(bio.hasAttribute('data-animating')).toBe(false);
});
