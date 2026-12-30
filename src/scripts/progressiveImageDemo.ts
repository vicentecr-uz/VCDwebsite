import { imageLensBounds } from '../lib/imageLensBounds';
import { createEaseOut, inWall, LENS_INERTIA, stepContact } from '../lib/imageLensInertia';
import { LiquidGlass } from '@ybouane/liquidglass';
import { createDemoIndicatorLayer } from '../lib/demoIndicatorLayer';
import { createImagePreviewUpgrade } from '../lib/imagePreviewUpgrade';

export function initializeDemo(host: HTMLElement) {
  const isDev = import.meta.env.DEV && !!host.querySelector('#lens-controls');
  const root = host.querySelector<HTMLElement>('.glass-root')!;
  const source = host.querySelector<HTMLCanvasElement>('.glass-source')!;
  const stack = host.querySelector<HTMLElement>('[data-image-root]')!;
  const lowBadge = stack.querySelector<HTMLElement>('.image-quality-badge--low')!;
  const highBadge = stack.querySelector<HTMLElement>('.image-quality-badge--high')!;
  const lens = host.querySelector<HTMLElement>('.lens')!;
  const load = host.querySelector<HTMLButtonElement>('[data-load]')!;
  const lensTooltip = host.querySelector<HTMLElement>('#progressive-image-lens-tooltip')!;
  const tooltipSvg = lensTooltip.querySelector<SVGSVGElement>('svg')!;
  const tooltipShape = lensTooltip.querySelector<SVGPathElement>('[data-tooltip-shape]')!;
  document.body.append(lensTooltip);
  const status = host.querySelector<HTMLElement>('.status')!;
  const toolbar = host.querySelector<HTMLElement>('.actions')!;
  const widthControl = host.querySelector<HTMLSelectElement>('#lens-frame-width');
  const widthValue = host.querySelector<HTMLOutputElement>('#lens-frame-width-value');
  const breakpointValue = host.querySelector<HTMLOutputElement>('#lens-breakpoint-value');
  const copyButton = host.querySelector<HTMLButtonElement>('[data-copy-presets]');
  const copyStatus = host.querySelector<HTMLElement>('.lens-copy-status');
  const coordinates = host.querySelector<HTMLOutputElement>('#lens-coordinates');
  const useLensPosition = host.querySelector<HTMLButtonElement>('[data-use-lens-position]');
  const replayHint = host.querySelector<HTMLButtonElement>('[data-replay-hint]');
  const configControls = [...host.querySelectorAll<HTMLInputElement>('[data-config]')];
  const template = host.querySelector<HTMLTemplateElement>('template')!;
  const thumbnail = stack.querySelector<HTMLImageElement>('img[data-progressive-image]')!;
  const hint = host.querySelector<HTMLElement>('[data-hint]');
  const hintPointer = host.querySelector<HTMLElement>('[data-hint-pointer]');
  const indicators = createDemoIndicatorLayer(host);
  if (hint) indicators.element.append(hint);
  const context = source.getContext('2d');
  const mask = document.createElement('canvas');
  const maskContext = mask.getContext('2d');
  const badgeCanvas = document.createElement('canvas');
  const badgeContext = badgeCanvas.getContext('2d');
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  let glass: Awaited<ReturnType<typeof LiquidGlass.init>> | undefined;
  let upgrade: ReturnType<typeof createImagePreviewUpgrade> | undefined;
  let generation = 0;
  let loading = false;
  let activeImage = thumbnail;
  let frame = 0;
  let intersecting = false;
  let hintPending = true;
  const visible = () => intersecting && !document.hidden && !signal.aborted;
  type Breakpoint = 'mobile' | 'tablet' | 'desktop';
  type LensConfig = { diameter: number; zoom: number; zRadius: number; bevelWidth: number; rimWidth: number; sheen: number; sheenInset: number; sheenWidth: number; colourPickup: number; glowStrength: number; glowSpread: number; refraction: number; edgeHighlight: number; specular: number; shadowOpacity: number; hintX: number; hintY: number };
  const presetDefaults: Record<Breakpoint, LensConfig> = {
    mobile: { diameter: 124, refraction: 0.5, edgeHighlight: 0.05, specular: 0.25, shadowOpacity: 0.17, zoom: 5.0, zRadius: 25, bevelWidth: 22, rimWidth: 0.8, sheen: 0.5, sheenInset: 0.8, sheenWidth: 1.5, colourPickup: 0.77, glowStrength: 0.24, glowSpread: 12, hintX: 5.2, hintY: 11.0 },
    tablet: { diameter: 180, refraction: 0.5, edgeHighlight: 0.05, specular: 0.25, shadowOpacity: 0.17, zoom: 3.5, zRadius: 30, bevelWidth: 27, rimWidth: 1.0, sheen: 0.5, sheenInset: 0.8, sheenWidth: 1.5, colourPickup: 0.77, glowStrength: 0.24, glowSpread: 14, hintX: 5.8, hintY: 10.5 },
    desktop: { diameter: 180, refraction: 0.5, edgeHighlight: 0.05, specular: 0.25, shadowOpacity: 0.17, zoom: 3.5, zRadius: 36, bevelWidth: 32, rimWidth: 1.2, sheen: 0.5, sheenInset: 0.8, sheenWidth: 1.5, colourPickup: 0.77, glowStrength: 0.24, glowSpread: 17, hintX: 5.2, hintY: 11.0 },
  };
  const presetsStorageKey = 'vcd-progressive-lens-presets-v4';
  let presets = Object.fromEntries(Object.entries(presetDefaults).map(([key, value]) => [key, { ...value }])) as Record<Breakpoint, LensConfig>;
  let config: LensConfig = { ...presets.desktop };
  let activeBreakpoint: Breakpoint = 'desktop';
  if (isDev) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(presetsStorageKey) || 'null');
      for (const key of ['mobile', 'tablet', 'desktop'] as Breakpoint[]) {
        const candidate = saved?.[key];
        if (!candidate) continue;
        for (const control of configControls) {
          const field = control.dataset.config as keyof LensConfig;
          const value = Number(candidate[field]);
          if (Number.isFinite(value) && value >= Number(control.min) && value <= Number(control.max)) presets[key][field] = value;
        }
      }
    } catch {}
  }
  let position = { x: 0, y: 0 };
  type Point = { x: number; y: number };
  let pointer: {
    id: number; x: number; y: number; lastX: number; lastY: number; origin: Point;
    time: number; startTime: number; maxDistance: number; velocity: Point; samples: Array<{ t: number; x: number; y: number }>;
  } | undefined;
  let lastTap: { time: number; x: number; y: number } | undefined;
  let hintFrame = 0;
  let hintTimer = 0;
  let hinting = false;
  let springFrame = 0;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let geometry = { width: 0, height: 0, diameter: 180, padding: 54, scale: 2, radii: [0, 0, 0, 0], background: '#fff' };
  let limit = { min: 0, x: 0, y: 0 };
  let elasticReach = 1;
  const bounds = () => limit;
  const clamp = (value: number, max: number) => Math.max(limit.min, Math.min(max, value));
  const resistance = (value: number, max: number) => {
    const edge = clamp(value, max);
    const distance = value - edge;
    const reach = elasticReach;
    return edge + distance / (1 + Math.abs(distance) / reach);
  };
  const unresist = (value: number, max: number) => {
    const edge = clamp(value, max);
    const distance = value - edge;
    return edge + distance / Math.max(0.01, 1 - Math.abs(distance) / elasticReach);
  };
  const breakpointForWidth = (width: number): Breakpoint => width < 480 ? 'mobile' : width < 768 ? 'tablet' : 'desktop';
  const breakpointLabel = (breakpoint: Breakpoint) => breakpoint === 'mobile' ? 'Phone · <480px' : breakpoint === 'tablet' ? 'Tablet · 480–767px' : 'Desktop · ≥768px';
  const formatValue = (key: keyof LensConfig, value: number) => {
    if (key === 'hintX' || key === 'hintY') return `${value.toFixed(1)}%`;
    if (['diameter', 'zRadius', 'bevelWidth', 'glowSpread'].includes(key)) return `${value}px`;
    if (key === 'rimWidth' || key === 'sheenInset' || key === 'sheenWidth') return `${value.toFixed(1)}px`;
    if (key === 'zoom') return `${value.toFixed(1)}×`;
    return value.toFixed(2);
  };
  const updateControls = () => {
    const preset = presets[activeBreakpoint];
    config = { ...preset };
    if (!isDev || !breakpointValue) return;
    breakpointValue.textContent = breakpointLabel(activeBreakpoint);
    for (const control of configControls) {
      const key = control.dataset.config as keyof LensConfig;
      const value = preset[key];
      control.value = String(value);
      control.setAttribute('aria-valuetext', formatValue(key, value));
      const output = control.closest('.lens-control')?.querySelector('output');
      if (output) output.textContent = formatValue(key, value);
    }
  };
  function stopSpring() {
    cancelAnimationFrame(springFrame);
    springFrame = 0;
    lens.style.willChange = '';
  }
  function startCoast(velocity: Point) {
    stopSpring();
    lens.style.willChange = 'transform';
    let stepper = createEaseOut(velocity, LENS_INERTIA.friction);
    let contacting = inWall(position, bounds());
    let last = performance.now();
    const tick = (now: number) => {
      if (signal.aborted) return;
      const dt = Math.min(0.032, Math.max(0, (now - last) / 1000));
      last = now;
      if (dt > 0) {
        const limit = bounds();
        if (!contacting && !inWall(position, limit)) {
          const result = stepper.step(dt, LENS_INERTIA.friction);
          velocity = result.velocity;
          position = { x: position.x + velocity.x * dt, y: position.y + velocity.y * dt };
          if (inWall(position, limit)) contacting = true;
          else if (result.done) { settle({ x: 0, y: 0 }); return; }
        } else {
          const next = stepContact(position, velocity, dt, limit, elasticReach, LENS_INERTIA.stiffness, LENS_INERTIA.restitution);
          position = next.position;
          velocity = next.velocity;
          if (!inWall(position, limit)) {
            contacting = false;
            if (Math.hypot(velocity.x, velocity.y) < LENS_INERTIA.threshold) { settle({ x: 0, y: 0 }); return; }
            stepper = createEaseOut(velocity, LENS_INERTIA.friction);
          } else {
            contacting = true;
          }
        }
        place();
      }
      springFrame = requestAnimationFrame(tick);
    };
    springFrame = requestAnimationFrame(tick);
  }
  function settle(velocity = { x: 0, y: 0 }) {
    stopSpring();
    const limit = bounds();
    const target = { x: clamp(position.x, limit.x), y: clamp(position.y, limit.y) };
    const offset = { x: position.x - target.x, y: position.y - target.y };
    if (reducedMotion.matches || (!offset.x && !offset.y)) { position = target; place(); return; }
    const start = performance.now();
    const tick = (now: number) => {
      const t = (now - start) / 1000;
      let complete = true;
      for (const axis of ['x', 'y'] as const) {
        let speed = offset[axis] ? Math.max(-600, Math.min(600, velocity[axis])) : 0;
        if (speed * offset[axis] > 0) speed = Math.sign(speed) * Math.min(Math.abs(speed), Math.max(0, elasticReach - Math.abs(offset[axis])) * 14);
        const delta = Math.exp(-22 * t) * (offset[axis] * Math.cos(14 * t) + (speed + 22 * offset[axis]) / 14 * Math.sin(14 * t));
        position[axis] = target[axis] + delta;
        if (Math.abs(delta) > 0.05) complete = false;
      }
      place();
      if ((complete && t > 0.15) || t >= 0.65) { position = target; place(); springFrame = 0; }
      else springFrame = requestAnimationFrame(tick);
    };
    springFrame = requestAnimationFrame(tick);
  }

  function currentImage() { return activeImage; }

  function syncBadges(reveal: Element | null = stack.querySelector('[data-preview-reveal]')) {
    const high = Boolean(reveal || currentImage()?.dataset.imageUpgraded);
    const setMask = (badge: HTMLElement, value: string) => {
      badge.style.maskImage = value;
      badge.style.setProperty('-webkit-mask-image', value);
    };
    if (!reveal) {
      lowBadge.style.opacity = high ? '0' : '1';
      highBadge.style.opacity = high ? '1' : '0';
      setMask(lowBadge, '');
      setMask(highBadge, '');
      return;
    }
    const stackRect = stack.getBoundingClientRect();
    const revealStyle = getComputedStyle(reveal);
    const progress = Number.parseFloat(revealStyle.getPropertyValue('--preview-reveal-y')) / 100;
    const feather = Number.parseFloat(revealStyle.getPropertyValue('--preview-reveal-feather')) / 100;
    const mask = `linear-gradient(to bottom, #000 ${(progress - feather) * 100}%, transparent ${(progress + feather) * 100}%)`;
    const inverse = `linear-gradient(to bottom, transparent ${(progress - feather) * 100}%, #000 ${(progress + feather) * 100}%)`;
    const position = (badge: HTMLElement) => {
      const rect = badge.getBoundingClientRect();
      badge.style.maskSize = `${rect.width}px ${stackRect.height}px`;
      badge.style.maskPosition = `0px -${rect.top - stackRect.top}px`;
      badge.style.setProperty('-webkit-mask-size', badge.style.maskSize);
      badge.style.setProperty('-webkit-mask-position', badge.style.maskPosition);
    };
    if (reducedMotion.matches) {
      lowBadge.style.opacity = String(1 - Number.parseFloat(getComputedStyle(reveal).opacity));
      highBadge.style.opacity = getComputedStyle(reveal).opacity;
      setMask(lowBadge, '');
      setMask(highBadge, '');
    } else {
      lowBadge.style.opacity = highBadge.style.opacity = '1';
      setMask(lowBadge, inverse);
      setMask(highBadge, mask);
      position(lowBadge);
      position(highBadge);
    }
  }

  function drawBadge(target: CanvasRenderingContext2D, badge: HTMLElement, imageWidth: number, imageHeight: number, alpha = 1) {
    const rect = badge.getBoundingClientRect();
    const stackRect = stack.getBoundingClientRect();
    const scaleX = imageWidth / stackRect.width;
    const scaleY = imageHeight / stackRect.height;
    const x = (rect.left - stackRect.left) * scaleX;
    const y = (rect.top - stackRect.top) * scaleY;
    const width = rect.width * scaleX;
    const height = rect.height * scaleY;
    const style = getComputedStyle(badge);
    if (!alpha || !width || !height) return;
    target.globalAlpha = alpha;
    target.fillStyle = style.backgroundColor;
    target.beginPath();
    target.roundRect(x, y, width, height, parseFloat(style.borderTopLeftRadius) * scaleX);
    target.fill();
    target.fillStyle = style.color;
    target.font = style.font;
    target.textAlign = 'center';
    target.textBaseline = 'middle';
    target.fillText(badge.textContent?.trim() || '', x + width / 2, y + height / 2);
    target.globalAlpha = 1;
    target.textAlign = 'start';
    target.textBaseline = 'alphabetic';
  }

  function drawSource() {
    if (signal.aborted || !context || !maskContext) return;
    const current = currentImage();
    const reveal = stack.querySelector<HTMLImageElement>('[data-preview-reveal]');
    const image = !reveal && current.dataset.imageUpgraded && current.complete && current.naturalWidth ? current : thumbnail;
    if (!image.complete || !image.naturalWidth) return;
    const { width: imageWidth, height: imageHeight, diameter, padding, scale, radii, background } = geometry;
    if (!imageWidth || !imageHeight) return;
    source.style.transform = `translate(${position.x - padding}px, ${position.y - padding}px)`;
    context.resetTransform();
    context.clearRect(0, 0, source.width, source.height);
    context.save();
    const zoomScale = scale * config.zoom;
    const offsetX = source.width / 2 - (position.x + diameter / 2) * zoomScale;
    const centerY = position.y + diameter / 2;
    const offsetY = source.height / 2 - centerY * zoomScale;
    const revealY = (fraction: number) => centerY + (fraction * imageHeight - centerY) / config.zoom;
    context.setTransform(zoomScale, 0, 0, zoomScale, offsetX, offsetY);
    context.beginPath();
    context.roundRect(0, 0, imageWidth, imageHeight, radii);
    context.clip();
    context.drawImage(image, 0, 0, imageWidth, imageHeight);
    if (reveal?.complete && reveal.naturalWidth) {
      const revealStyle = getComputedStyle(reveal);
      const progress = parseFloat(revealStyle.getPropertyValue('--preview-reveal-y')) / 100;
      const feather = parseFloat(revealStyle.getPropertyValue('--preview-reveal-feather')) / 100;
      maskContext.resetTransform();
      maskContext.clearRect(0, 0, mask.width, mask.height);
      maskContext.globalCompositeOperation = 'source-over';
      maskContext.setTransform(zoomScale, 0, 0, zoomScale, offsetX, offsetY);
      maskContext.drawImage(reveal, 0, 0, imageWidth, imageHeight);
      maskContext.globalCompositeOperation = 'destination-in';
      if (reducedMotion.matches) {
        maskContext.fillStyle = `rgba(0, 0, 0, ${revealStyle.opacity})`;
      } else {
        const gradient = maskContext.createLinearGradient(0, revealY(progress - feather), 0, revealY(progress + feather));
        gradient.addColorStop(0, '#000');
        gradient.addColorStop(1, 'transparent');
        maskContext.fillStyle = gradient;
      }
      context.globalCompositeOperation = 'destination-out';
      context.fillStyle = maskContext.fillStyle;
      context.fillRect(0, 0, imageWidth, imageHeight);
      maskContext.fillRect(0, 0, imageWidth, imageHeight);
      maskContext.globalCompositeOperation = 'source-over';
      context.resetTransform();
      context.globalCompositeOperation = 'lighter';
      context.drawImage(mask, 0, 0);
      context.globalCompositeOperation = 'source-over';
    }
    if (badgeContext) {
      const renderBadge = (badge: HTMLElement, gradient: CanvasGradient | null, alpha = 1) => {
        badgeContext.resetTransform();
        badgeContext.clearRect(0, 0, badgeCanvas.width, badgeCanvas.height);
        badgeContext.setTransform(zoomScale, 0, 0, zoomScale, offsetX, offsetY);
        drawBadge(badgeContext, badge, imageWidth, imageHeight, alpha);
        if (gradient) {
          badgeContext.globalCompositeOperation = 'destination-in';
          badgeContext.fillStyle = gradient;
          badgeContext.fillRect(0, 0, imageWidth, imageHeight);
          badgeContext.globalCompositeOperation = 'source-over';
        }
        context.resetTransform();
        context.drawImage(badgeCanvas, 0, 0);
      };
      const badgeReveal = reveal && reveal.getAttribute('data-preview-reveal') !== null ? getComputedStyle(reveal) : null;
      if (badgeReveal && !reducedMotion.matches) {
        const progress = Number.parseFloat(badgeReveal.getPropertyValue('--preview-reveal-y')) / 100;
        const feather = Number.parseFloat(badgeReveal.getPropertyValue('--preview-reveal-feather')) / 100;
        badgeContext.setTransform(zoomScale, 0, 0, zoomScale, offsetX, offsetY);
        const highGradient = badgeContext.createLinearGradient(0, revealY(progress - feather), 0, revealY(progress + feather));
        highGradient.addColorStop(0, '#000'); highGradient.addColorStop(1, 'transparent');
        const lowGradient = badgeContext.createLinearGradient(0, revealY(progress - feather), 0, revealY(progress + feather));
        lowGradient.addColorStop(0, 'transparent'); lowGradient.addColorStop(1, '#000');
        renderBadge(lowBadge, lowGradient);
        renderBadge(highBadge, highGradient);
      } else if (badgeReveal) {
        const alpha = Number.parseFloat(badgeReveal.opacity);
        renderBadge(lowBadge, null, 1 - alpha);
        renderBadge(highBadge, null, alpha);
      } else {
        renderBadge(lowBadge, null, currentImage()?.dataset.imageUpgraded ? 0 : 1);
        renderBadge(highBadge, null, currentImage()?.dataset.imageUpgraded ? 1 : 0);
      }
    }
    context.restore();
    context.resetTransform();
    context.globalCompositeOperation = 'destination-over';
    context.fillStyle = background;
    context.fillRect(0, 0, source.width, source.height);
    context.globalCompositeOperation = 'source-over';
    glass?.markChanged(source);
  }

  function followReveal() {
    if (signal.aborted) return;
    const reveal = stack.querySelector('[data-preview-reveal]');
    syncBadges(reveal);
    if (currentImage()?.dataset.imageUpgraded && status.textContent !== 'High-resolution image loaded') status.textContent = 'High-resolution image loaded';
    if (!visible()) return;
    drawSource();
    if (!frame && [reveal, lowBadge, highBadge].some(element =>
      element?.getAnimations().some(animation => animation.playState === 'running'))) {
      frame = requestAnimationFrame(() => {
        frame = 0;
        followReveal();
      });
    }
  }

  function place() {
    lens.style.transform = `translate(${position.x}px, ${position.y}px)`;
    if (geometry.width && geometry.height && coordinates) coordinates.textContent = `${((position.x + geometry.diameter / 2) / geometry.width * 100).toFixed(1)}%, ${((position.y + geometry.diameter / 2) / geometry.height * 100).toFixed(1)}%`;
    drawSource();
    glass?.markChanged();
  }

  let tooltipTimer = 0;
  let tooltipHideTimer = 0;
  const tooltipVertices = (width: number, height: number, tailHeight: number, tailHalfWidth: number) => {
    const bodyHeight = height - tailHeight;
    const center = width / 2;
    return [[0, 0], [width, 0], [width, bodyHeight], [center + tailHalfWidth, bodyHeight], [center, height], [center - tailHalfWidth, bodyHeight], [0, bodyHeight]];
  };
  const tooltipPath = (vertices: number[][], radii: number[]) => {
    const points = vertices.map((vertex, index) => {
      const previous = vertices[(index + vertices.length - 1) % vertices.length];
      const next = vertices[(index + 1) % vertices.length];
      const incomingLength = Math.hypot(vertex[0] - previous[0], vertex[1] - previous[1]);
      const outgoingLength = Math.hypot(next[0] - vertex[0], next[1] - vertex[1]);
      const trim = Math.min(radii[index], incomingLength / 2, outgoingLength / 2);
      return {
        incoming: [vertex[0] + (previous[0] - vertex[0]) * trim / incomingLength, vertex[1] + (previous[1] - vertex[1]) * trim / incomingLength],
        outgoing: [vertex[0] + (next[0] - vertex[0]) * trim / outgoingLength, vertex[1] + (next[1] - vertex[1]) * trim / outgoingLength],
      };
    });
    let path = `M ${points[0].outgoing.join(' ')}`;
    for (let index = 1; index < points.length; index++) path += ` L ${points[index].incoming.join(' ')} Q ${vertices[index].join(' ')} ${points[index].outgoing.join(' ')}`;
    path += ` L ${points[0].incoming.join(' ')} Q ${vertices[0].join(' ')} ${points[0].outgoing.join(' ')} Z`;
    return path;
  };
  const hideTooltip = () => {
    window.clearTimeout(tooltipTimer);
    window.clearTimeout(tooltipHideTimer);
    tooltipTimer = 0;
    tooltipHideTimer = 0;
    lensTooltip.hidden = true;
    lensTooltip.removeAttribute('open');
    lensTooltip.removeAttribute('data-instant');
  };
  const scheduleHideTooltip = () => {
    window.clearTimeout(tooltipHideTimer);
    tooltipHideTimer = window.setTimeout(hideTooltip, 120);
  };
  const positionTooltip = (target: HTMLElement, instant = false) => {
    lensTooltip.hidden = false;
    if (instant) lensTooltip.setAttribute('data-instant', '');
    const targetRect = target.getBoundingClientRect();
    lensTooltip.removeAttribute('data-placement');
    const width = lensTooltip.offsetWidth;
    const height = lensTooltip.offsetHeight;
    const frame = (host.closest('.project-interactive-demo') ?? host.closest('.demo-page') ?? host).getBoundingClientRect();
    const availableTop = Math.max(frame.top, 0) + 8;
    const gap = 6;
    const below = targetRect.top - height - gap < availableTop;
    if (below) lensTooltip.setAttribute('data-placement', 'bottom');
    const style = getComputedStyle(lensTooltip);
    const tailHeight = parseFloat(style.getPropertyValue('--tooltip-tail-height'));
    const tailHalfWidth = parseFloat(style.getPropertyValue('--tooltip-tail-half-width'));
    const radii = [
      parseFloat(style.getPropertyValue('--tooltip-rect-radius')),
      parseFloat(style.getPropertyValue('--tooltip-rect-radius')),
      parseFloat(style.getPropertyValue('--tooltip-rect-radius')),
      parseFloat(style.getPropertyValue('--tooltip-shoulder-radius')),
      parseFloat(style.getPropertyValue('--tooltip-tip-radius')),
      parseFloat(style.getPropertyValue('--tooltip-shoulder-radius')),
      parseFloat(style.getPropertyValue('--tooltip-rect-radius')),
    ];
    tooltipSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const vertices = tooltipVertices(width, height, tailHeight, tailHalfWidth);
    tooltipShape.setAttribute('d', tooltipPath(below ? vertices.map(([x, y]) => [x, height - y]) : vertices, radii));
    const leftBound = Math.max(8, frame.left + 8);
    const rightBound = Math.min(window.innerWidth - 8, frame.right - 8);
    const left = Math.max(leftBound, Math.min(rightBound - width, targetRect.left + targetRect.width / 2 - width / 2));
    const top = below ? targetRect.bottom + gap : targetRect.top - height - gap;
    lensTooltip.style.left = `${left}px`;
    lensTooltip.style.top = `${top}px`;
    void lensTooltip.offsetWidth;
    lensTooltip.setAttribute('open', '');
  };
  const showTooltip = (target: HTMLElement, instant = false) => {
    hideTooltip();
    tooltipTimer = window.setTimeout(() => {
      if (signal.aborted) return;
      positionTooltip(target, instant);
    }, 1000);
  };
  lens.addEventListener('pointerenter', (event) => { if (event.pointerType !== 'touch') showTooltip(lens); }, { signal });
  lens.addEventListener('focus', () => showTooltip(lens, true), { signal });
  lens.addEventListener('pointerleave', scheduleHideTooltip, { signal });
  lens.addEventListener('blur', hideTooltip, { signal });
  lensTooltip.addEventListener('pointerenter', () => { window.clearTimeout(tooltipHideTimer); }, { signal });
  lensTooltip.addEventListener('pointerleave', scheduleHideTooltip, { signal });
  window.addEventListener('resize', hideTooltip, { signal });
  document.addEventListener('scroll', hideTooltip, { signal, capture: true });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') hideTooltip(); }, { signal });

  function stopHint() {
    hintPending = false;
    const running = hinting || hintFrame || hintTimer;
    cancelAnimationFrame(hintFrame);
    clearTimeout(hintTimer);
    hintFrame = 0;
    hintTimer = 0;
    hinting = false;
    if (!running) return;
    if (hint) {
      hint.hidden = true;
      hint.classList.remove('is-visible');
    }
    if (hintPointer) {
      hintPointer.style.willChange = '';
      hintPointer.style.opacity = '';
      hintPointer.style.transform = '';
    }
  }

  function playHint() {
    if (!hint || !hintPointer || !visible() || !glass || pointer) return;
    stopHint();
    hint.hidden = false;
    const start = { ...position };
    const diameter = geometry.diameter;
    const end = {
      x: geometry.width * config.hintX / 100 - diameter / 2,
      y: geometry.height * config.hintY / 100 - diameter / 2,
    };
    const grip = {
      x: (0.3 + Math.random() * 0.4) * diameter,
      y: (0.3 + Math.random() * 0.4) * diameter,
    };
    const origin = { left: 0, top: 0 };
    const rootBox = root.getBoundingClientRect();
    const overlayOf = (pos: Point) => ({
      x: pos.x + grip.x + rootBox.left - origin.left,
      y: pos.y + grip.y + rootBox.top - origin.top,
    });
    const controlPoint = (el: Element) => {
      const box = el.getBoundingClientRect();
      return { x: box.left + box.width / 2 - origin.left, y: box.top + box.height / 2 - origin.top };
    };
    const startAt = overlayOf(start);
    const cubicBezier = (x1: number, y1: number, x2: number, y2: number) => (x: number) => {
      let t = x;
      for (let i = 0; i < 6; i++) {
        const u = 1 - t;
        const current = 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t;
        const derivative = 3 * u * u * x1 + 6 * u * t * (x2 - x1) + 3 * t * t * (1 - x2);
        if (Math.abs(derivative) < 1e-6) break;
        t -= (current - x) / derivative;
      }
      const u = 1 - t;
      return 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t;
    };
    const easeOut = cubicBezier(0.32, 0.72, 0, 1);
    const easeInOut = cubicBezier(0.645, 0.045, 0.355, 1);
    const mix = (from: Point, to: Point, t: number) => ({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t });
    let cursor = { x: 0, y: 0, scale: 1, opacity: 0 };
    const paintCursor = () => {
      hintPointer.style.opacity = String(cursor.opacity);
      hintPointer.style.transform = `translate(${cursor.x}px, ${cursor.y}px) scale(${cursor.scale})`;
    };
    const wait = (ms: number) => new Promise((resolve) => { hintTimer = window.setTimeout(resolve, ms); });
    const animate = (duration: number, easing: (t: number) => number, update: (t: number) => void) => new Promise<void>((resolve) => {
      const t0 = performance.now();
      const tick = (now: number) => {
        if (!hinting) { resolve(); return; }
        const t = Math.min(1, (now - t0) / duration);
        update(easing(t));
        if (t < 1) hintFrame = requestAnimationFrame(tick);
        else resolve();
      };
      hintFrame = requestAnimationFrame(tick);
    });
    const moveCursor = (to: Point & { scale?: number; opacity?: number }, duration: number, easing = easeInOut) => {
      const from = { ...cursor };
      return animate(duration, easing, (t: number) => {
        cursor.x = from.x + (to.x - from.x) * t;
        cursor.y = from.y + (to.y - from.y) * t;
        if (to.scale !== undefined) cursor.scale = from.scale + (to.scale - from.scale) * t;
        if (to.opacity !== undefined) cursor.opacity = from.opacity + (to.opacity - from.opacity) * t;
        paintCursor();
      });
    };
    const tap = async (target: Point, action: () => void) => {
      await moveCursor({ x: target.x, y: target.y, scale: 1 }, 320);
      if (!hinting) return;
      await wait(100);
      if (!hinting) return;
      await moveCursor({ ...cursor, scale: 0.88 }, 120, easeOut);
      if (!hinting) return;
      action?.();
      await wait(120);
      if (!hinting) return;
      await moveCursor({ ...cursor, scale: 1 }, 120, easeOut);
    };
    hinting = true;
    hintPointer.style.willChange = 'transform, opacity';
    void (async () => {
      if (reducedMotion.matches) {
        hint.classList.add('is-visible');
        cursor = { x: startAt.x, y: startAt.y, scale: 1, opacity: 0 };
        paintCursor();
        await moveCursor({ ...cursor, opacity: 1 }, 280, easeOut);
        if (!hinting) return;
        await wait(700);
        if (!hinting) return;
        await moveCursor({ ...cursor, opacity: 0 }, 280, easeOut);
        if (hinting) stopHint();
        return;
      }
      cursor = { x: startAt.x + 20, y: startAt.y - 64, scale: 1, opacity: 0 };
      paintCursor();
      await wait(400);
      if (!hinting) return;
      hint.classList.add('is-visible');
      await moveCursor({ x: startAt.x, y: startAt.y, scale: 1, opacity: 1 }, 420);
      if (!hinting) return;
      await wait(100);
      if (!hinting) return;
      await moveCursor({ ...cursor, scale: 0.88 }, 120, easeOut);
      if (!hinting) return;
      await wait(120);
      if (!hinting) return;
      await animate(800, easeInOut, (t: number) => {
        position = mix(start, end, t);
        const next = overlayOf(position);
        cursor.x = next.x;
        cursor.y = next.y;
        paintCursor();
        place();
      });
      if (!hinting) return;
      await moveCursor({ ...cursor, scale: 1 }, 120, easeOut);
      if (!hinting) return;
      await tap(controlPoint(load), () => load.click());
      if (!hinting) return;
      await wait(1100);
      if (!hinting) return;
      const away = controlPoint(load);
      hint.classList.remove('is-visible');
      await moveCursor({ x: away.x + 28, y: away.y + 40, opacity: 0 }, 260);
      if (hinting) stopHint();
    })();
  }

  function configure() {
    if (signal.aborted) return;
    const width = host.clientWidth;
    const viewportBreakpoint = breakpointForWidth(width);
    activeBreakpoint = viewportBreakpoint;
    updateControls();
    const wasSpringing = Boolean(springFrame);
    const imageRect = root.getBoundingClientRect();
    if (imageRect.width <= 16 || imageRect.height <= 16) return;
    const frameRect = host.getBoundingClientRect();
    const toolbarRect = toolbar.getBoundingClientRect();
    const diameter = Math.min(config.diameter, imageRect.width - 16, imageRect.height - 16);
    const radius = diameter / 2;
    const gap = Math.min(imageRect.left - frameRect.left, frameRect.right - imageRect.right,
      imageRect.top - frameRect.top, frameRect.bottom - imageRect.bottom, toolbarRect.top - imageRect.bottom);
    const nextBounds = imageLensBounds({ width: imageRect.width, height: imageRect.height,
      diameter, depth: config.zRadius, edgeWidth: config.bevelWidth, refraction: config.refraction, zoom: config.zoom, gap });
    const { padding, boundaryRadius } = nextBounds;
    const boundsChanged = limit.min !== nextBounds.min || limit.x !== nextBounds.x || limit.y !== nextBounds.y;
    elasticReach = nextBounds.reach;
    limit = nextBounds;
    const imageStyle = getComputedStyle(stack);
    const size = diameter + padding * 2;
    const pixels = Math.round(size * Math.min(devicePixelRatio, 2));
    geometry = { width: imageRect.width, height: imageRect.height, diameter, padding, scale: pixels / size,
      radii: [imageStyle.borderTopLeftRadius, imageStyle.borderTopRightRadius, imageStyle.borderBottomRightRadius, imageStyle.borderBottomLeftRadius].map(parseFloat),
      background: getComputedStyle(host).getPropertyValue('--comp-demo-frame-container').trim() };
    source.style.backgroundColor = 'var(--comp-demo-frame-container)';
    geometry.background = getComputedStyle(source).backgroundColor;
    source.style.position = 'absolute';
    source.style.left = source.style.top = '0';
    source.style.width = source.style.height = `${size}px`;
    if (source.width !== pixels || source.height !== pixels) source.width = source.height = pixels;
    if (mask.width !== pixels || mask.height !== pixels) mask.width = mask.height = pixels;
    if (badgeCanvas.width !== pixels || badgeCanvas.height !== pixels) badgeCanvas.width = badgeCanvas.height = pixels;
    host.dataset.boundaryCircle = (boundaryRadius / radius * 100).toFixed(1);
    host.dataset.elasticReach = elasticReach.toFixed(1);
    lens.style.width = lens.style.height = `${diameter}px`;
    lens.dataset.config = JSON.stringify({
      floating: false, blurAmount: 0, refraction: config.refraction,
      cornerRadius: diameter / 2, zRadius: config.zRadius,
      bevelMode: 2,
      bevelWidth: config.bevelWidth, rimWidth: config.rimWidth, sheen: config.sheen, sheenInset: config.sheenInset, sheenWidth: config.sheenWidth,
      colourPickup: config.colourPickup, glowStrength: config.glowStrength, glowSpread: config.glowSpread,
      edgeHighlight: config.edgeHighlight, specular: config.specular, shadowOpacity: config.shadowOpacity,
      chromAberration: 0.025, shadowSpread: 10,
    });
    if (pointer) {
      pointer.origin = { x: unresist(position.x, limit.x), y: unresist(position.y, limit.y) };
      pointer.x = pointer.lastX;
      pointer.y = pointer.lastY;
    } else if (!wasSpringing && !hinting) {
      position = { x: clamp(position.x, limit.x), y: clamp(position.y, limit.y) };
    }
    place();
    if (hinting && boundsChanged) stopHint();
    if (wasSpringing && boundsChanged) settle();
  }

  lens.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    if (pointer) return;
    stopHint();
    hideTooltip();
    stopSpring();
    const limit = bounds();
    const now = performance.now();
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY,
      origin: { x: unresist(position.x, limit.x), y: unresist(position.y, limit.y) },
      time: now, startTime: now, maxDistance: 0, velocity: { x: 0, y: 0 }, samples: [{ t: now, x: position.x, y: position.y }] };
    lens.setPointerCapture(event.pointerId);
    lens.style.cursor = 'grabbing';
    event.preventDefault();
  }, { signal });
  lens.addEventListener('pointermove', (event) => {
    if (!pointer || pointer.id !== event.pointerId) return;
    pointer.lastX = event.clientX;
    pointer.lastY = event.clientY;
    pointer.maxDistance = Math.max(pointer.maxDistance, Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y));
    const limit = bounds();
    const next = { x: resistance(pointer.origin.x + event.clientX - pointer.x, limit.x), y: resistance(pointer.origin.y + event.clientY - pointer.y, limit.y) };
    const now = performance.now();
    const elapsed = Math.max(1, now - pointer.time) / 1000;
    pointer.velocity = { x: (next.x - position.x) / elapsed, y: (next.y - position.y) / elapsed };
    pointer.time = now;
    pointer.samples.push({ t: now, x: next.x, y: next.y });
    if (pointer.samples.length > 16) pointer.samples.shift();
    position = next;
    place();
  }, { signal });
  const release = (event: PointerEvent) => {
    if (!pointer || pointer.id !== event.pointerId) return;
    const now = performance.now();
    pointer.maxDistance = Math.max(pointer.maxDistance, Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y));
    let velocity = { x: 0, y: 0 };
    if (event.type === 'pointerup') {
      const samples = pointer.samples.filter((sample) => now - sample.t <= 80);
      if (samples.length >= 2) {
        const first = samples[0];
        const last = samples[samples.length - 1];
        const elapsed = Math.max(1, last.t - first.t) / 1000;
        velocity = { x: (last.x - first.x) / elapsed, y: (last.y - first.y) / elapsed };
      }
    }
    const id = pointer.id;
    const tapDuration = now - pointer.startTime;
    const isTap = event.type === 'pointerup' && tapDuration <= 300 && pointer.maxDistance <= 6;
    const wasDoubleTap = isTap && lastTap && now - lastTap.time <= 350 && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) <= 24;
    if (isTap) lastTap = wasDoubleTap ? undefined : { time: now, x: event.clientX, y: event.clientY };
    else lastTap = undefined;
    pointer = undefined;
    if (lens.hasPointerCapture(id)) lens.releasePointerCapture(id);
    lens.style.cursor = 'grab';
    if (wasDoubleTap) toggleLoading();
    const speed = Math.hypot(velocity.x, velocity.y);
    if (reducedMotion.matches || event.type !== 'pointerup' || speed < LENS_INERTIA.threshold) {
      settle(speed < LENS_INERTIA.threshold ? { x: 0, y: 0 } : velocity);
      return;
    }
    const max = 2400;
    if (speed > max) velocity = { x: velocity.x / speed * max, y: velocity.y / speed * max };
    startCoast(velocity);
  };
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) lens.addEventListener(event, release, { signal });
  host.addEventListener('pointerdown', () => { hideTooltip(); stopHint(); }, { signal });
  host.addEventListener('keydown', stopHint, { signal });
  lens.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (event.repeat) return;
      hideTooltip();
      toggleLoading();
      return;
    }
    const directions: Record<string, number[]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direction = directions[event.key];
    if (!direction) return;
    event.preventDefault();
    if (pointer) return;
    stopHint();
    stopSpring();
    const limit = bounds();
    const step = event.shiftKey ? 20 : 8;
    position.x = clamp(position.x + direction[0] * step, limit.x);
    position.y = clamp(position.y + direction[1] * step, limit.y);
    place();
  }, { signal });

  const setFrameWidth = () => {
    if (widthControl && widthValue) {
      host.style.setProperty('--progressive-demo-host-width', widthControl.value === 'auto' ? '100%' : `${widthControl.value}px`);
      widthValue.textContent = `${Math.round(host.clientWidth)}px`;
    }
    configure();
  };
  if (isDev && widthControl) widthControl.addEventListener('change', setFrameWidth, { signal });

  if (isDev && copyButton && copyStatus) copyButton.addEventListener('click', async () => {
    const formatPreset = (key: Breakpoint) => {
      const preset = presets[key];
      return `${breakpointLabel(key)} · diameter: ${preset.diameter}px · refraction: ${preset.refraction.toFixed(2)} · rim: ${preset.edgeHighlight.toFixed(2)} · highlights: ${preset.specular.toFixed(2)} · shadow: ${preset.shadowOpacity.toFixed(2)} · zoom: ${preset.zoom.toFixed(1)}× · depth: ${preset.zRadius}px · edge width: ${preset.bevelWidth}px · rim width: ${preset.rimWidth.toFixed(1)}px · sheen: ${preset.sheen.toFixed(2)} · sheen inset: ${preset.sheenInset.toFixed(1)}px · sheen width: ${preset.sheenWidth.toFixed(1)}px · colour pickup: ${preset.colourPickup.toFixed(2)} · glow: ${preset.glowStrength.toFixed(2)} · glow spread: ${preset.glowSpread}px · lens X: ${preset.hintX.toFixed(1)}% · lens Y: ${preset.hintY.toFixed(1)}%`;
    };
    const text = (['mobile', 'tablet', 'desktop'] as Breakpoint[]).map(formatPreset).join('\n');
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else { const area = document.createElement('textarea'); area.value = text; area.style.position = 'fixed'; area.style.opacity = '0'; document.body.append(area); area.select(); const copied = document.execCommand('copy'); area.remove(); if (!copied) throw new Error('Copy failed'); }
      copyStatus.textContent = 'Copied';
    } catch { copyStatus.textContent = 'Copy failed'; }
    window.setTimeout(() => { copyStatus.textContent = ''; }, 1200);
  }, { signal });

  for (const control of configControls) {
    control.addEventListener('input', () => {
      const key = control.dataset.config as keyof LensConfig;
      presets[activeBreakpoint][key] = Number(control.value);
      const output = control.closest('.lens-control')?.querySelector('output');
      if (output) output.textContent = formatValue(key, Number(control.value));
      config = { ...presets[activeBreakpoint] };
      try { sessionStorage.setItem(presetsStorageKey, JSON.stringify(presets)); } catch {}
      configure();
      drawSource();
    }, { signal });
  }
  if (isDev && useLensPosition) useLensPosition.addEventListener('click', () => {
    if (!geometry.width || !geometry.height) return;
    stopHint();
    const preset = presets[activeBreakpoint];
    preset.hintX = Math.max(0, Math.min(100, Math.round((position.x + geometry.diameter / 2) / geometry.width * 1000) / 10));
    preset.hintY = Math.max(0, Math.min(100, Math.round((position.y + geometry.diameter / 2) / geometry.height * 1000) / 10));
    updateControls();
    try { sessionStorage.setItem(presetsStorageKey, JSON.stringify(presets)); } catch {}
  }, { signal });
  if (isDev && replayHint) replayHint.addEventListener('click', () => { if (!lens.hidden) playHint(); }, { signal });

  if (isDev) {
  const controlsPanel = host.querySelector<HTMLDetailsElement>('#lens-controls')!;
  controlsPanel.open = matchMedia('(min-width: 40.01em)').matches;
  const panelSummary = controlsPanel.querySelector('summary')!;
  let drag: { id: number; startX: number; startY: number; left: number; top: number; moved: boolean } | undefined;
  const clampPanel = (left: number, top: number) => ({
    left: Math.max(8, Math.min(left, window.innerWidth - controlsPanel.offsetWidth - 8)),
    top: Math.max(8, Math.min(top, window.innerHeight - controlsPanel.offsetHeight - 8)),
  });
  const reclampPanel = () => {
    if (!controlsPanel.style.left) return;
    const rect = controlsPanel.getBoundingClientRect();
    const next = clampPanel(rect.left, rect.top);
    controlsPanel.style.left = `${next.left}px`;
    controlsPanel.style.top = `${next.top}px`;
  };
  controlsPanel.addEventListener('toggle', reclampPanel, { signal });
  window.addEventListener('resize', reclampPanel, { signal });
  try {
    const saved = JSON.parse(sessionStorage.getItem('vcd-progressive-lens-panel') || 'null');
    if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
      const position = clampPanel(saved.left, saved.top);
      controlsPanel.style.left = `${position.left}px`;
      controlsPanel.style.top = `${position.top}px`;
      controlsPanel.style.right = 'auto';
      controlsPanel.style.bottom = 'auto';
    }
  } catch {}
  let suppressDragClick = false;
  panelSummary.addEventListener('click', (event) => {
    if (!suppressDragClick) return;
    suppressDragClick = false;
    event.preventDefault();
  }, { signal });
  panelSummary.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    const rect = controlsPanel.getBoundingClientRect();
    drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY, left: rect.left, top: rect.top, moved: false };
    panelSummary.setPointerCapture(event.pointerId);
  }, { signal });
  panelSummary.addEventListener('pointermove', (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    const position = clampPanel(drag.left + dx, drag.top + dy);
    controlsPanel.style.left = `${position.left}px`;
    controlsPanel.style.top = `${position.top}px`;
    controlsPanel.style.right = 'auto';
    controlsPanel.style.bottom = 'auto';
    event.preventDefault();
  }, { signal });
  const releasePanel = (event: PointerEvent) => {
    if (!drag || drag.id !== event.pointerId) return;
    const moved = drag.moved;
    if (panelSummary.hasPointerCapture(event.pointerId)) panelSummary.releasePointerCapture(event.pointerId);
    drag = undefined;
    if (moved) {
      const rect = controlsPanel.getBoundingClientRect();
      try { sessionStorage.setItem('vcd-progressive-lens-panel', JSON.stringify({ left: rect.left, top: rect.top })); } catch {}
      suppressDragClick = true;
      window.setTimeout(() => { suppressDragClick = false; }, 0);
    }
  };
  panelSummary.addEventListener('pointerup', releasePanel, { signal });
  panelSummary.addEventListener('pointercancel', releasePanel, { signal });
  }
  setFrameWidth();

  function setLoadingState(value: boolean) {
    loading = value;
    toolbar.toggleAttribute('data-loading', value);
    load.setAttribute('aria-label', value ? 'Unload' : 'Load');
    load.querySelector<HTMLElement>('[data-load-label="load"]')?.setAttribute('aria-hidden', value ? 'true' : 'false');
    load.querySelector<HTMLElement>('[data-load-label="unload"]')?.setAttribute('aria-hidden', value ? 'false' : 'true');
  }

  function startLoad() {
    const run = ++generation;
    upgrade?.destroy();
    if (activeImage !== thumbnail) activeImage.remove();
    const incoming = template.content.cloneNode(true) as DocumentFragment;
    const image = incoming.querySelector<HTMLImageElement>('[data-progressive-image]');
    if (!image) throw new Error('Progressive image template is missing its image');
    image.setAttribute('data-frame-ready', '');
    thumbnail.insertAdjacentElement('afterend', image);
    activeImage = image;
    setLoadingState(true);
    status.textContent = '';
    activeImage.dataset.imagePreview = host.dataset.imagePreviewUrl;
    upgrade = createImagePreviewUpgrade({ onError: () => {
      if (run !== generation || signal.aborted) return;
      upgrade?.destroy();
      setLoadingState(false);
      status.textContent = 'Image unavailable. Try Load again.';
      drawSource();
    } });
    upgrade.bind(stack);
    upgrade.open();
  }

  function restoreLow() {
    if (!thumbnail.complete || !thumbnail.naturalWidth) {
      status.textContent = 'Low-resolution image unavailable. Try Unload again.';
      return;
    }
    ++generation;
    upgrade?.destroy();
    cancelAnimationFrame(frame);
    frame = 0;
    setLoadingState(false);
    if (activeImage !== thumbnail) activeImage.remove();
    activeImage = thumbnail;
    syncBadges();
    drawSource();
    status.textContent = 'Low-resolution image shown';
  }

  function toggleLoading() {
    hintPending = false;
    hideTooltip();
    if (loading) restoreLow();
    else startLoad();
  }
  load.addEventListener('click', toggleLoading, { signal });

  reducedMotion.addEventListener('change', () => { if (reducedMotion.matches && springFrame) settle(); }, { signal });
  const observer = new MutationObserver(followReveal);
  observer.observe(stack, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'data-image-upgraded', 'class'] });
  const resize = new ResizeObserver(() => { configure(); });
  resize.observe(root);
  resize.observe(host);
  resize.observe(toolbar);
  const theme = new MutationObserver(configure);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });

  const glassUnavailable = 'Glass unavailable in this browser. Load and Unload still work.';
  let positioned = false;
  let starting = false;
  let revision = 0;

  function releaseGlass() {
    revision++;
    glass?.destroy();
    glass = undefined;
    delete lens.dataset.ready;
  }

  async function initialize() {
    if (!visible() || glass || starting) return;
    starting = true;
    const run = revision;
    try {
      if (!positioned) {
        await thumbnail.decode();
        await document.fonts.ready;
        if (!visible() || run !== revision) return;
        if (!context || !maskContext) throw new Error('Canvas unavailable');
        configure();
        position = { x: root.clientWidth * 0.76 - config.diameter / 2, y: root.clientHeight * 0.31 - config.diameter / 2 };
        positioned = true;
      }
      lens.hidden = false;
      configure();
      const instance = await LiquidGlass.init({ root, glassElements: [lens] });
      if (!visible() || run !== revision) {
        instance.destroy();
        return;
      }
      glass = instance;
      drawSource();
      lens.dataset.ready = '';
      if (status.textContent === glassUnavailable) status.textContent = '';
      if (hintPending) playHint();
    } catch (error) {
      if (!visible() || run !== revision) return;
      glass?.destroy();
      glass = undefined;
      lens.hidden = true;
      status.textContent = glassUnavailable;
      console.error('Image magnifier:', error);
    } finally {
      starting = false;
      if (run !== revision && visible()) void initialize();
    }
  }

  function syncVisibility() {
    if (signal.aborted) return;
    if (visible()) {
      followReveal();
      void initialize();
    } else {
      if (hinting) stopHint();
      stopSpring();
      cancelAnimationFrame(frame);
      frame = 0;
      releaseGlass();
    }
  }
  const visibility = new IntersectionObserver(entries => {
    intersecting = entries[entries.length - 1].isIntersecting;
    syncVisibility();
  });
  visibility.observe(host);
  document.addEventListener('visibilitychange', syncVisibility, { signal });

  function watchDensity() {
    const density = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
    density.addEventListener('change', () => {
      watchDensity();
      releaseGlass();
      configure();
      void initialize();
    }, { once: true, signal });
  }
  watchDensity();

  function dispose() {
    if (signal.aborted) return;
    stopHint();
    stopSpring();
    const pointerId = pointer?.id;
    pointer = undefined;
    if (pointerId !== undefined && lens.hasPointerCapture(pointerId)) lens.releasePointerCapture(pointerId);
    lifecycle.abort();
    generation += 1;
    visibility.disconnect();
    observer.disconnect();
    resize.disconnect();
    theme.disconnect();
    hideTooltip();
    host.append(lensTooltip);
    if (hint) host.append(hint);
    indicators.destroy();
    cancelAnimationFrame(frame);
    upgrade?.destroy();
    releaseGlass();
  }
  window.addEventListener('pagehide', (event) => { if (!event.persisted) dispose(); }, { signal });
  return dispose;
}
