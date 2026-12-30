export const desiredPressTickerSets = (viewportWidth: number, columnGap: number, loopWidth: number) => {
  if (viewportWidth <= 0 || loopWidth <= 0) return 2;
  return Math.max(2, Math.ceil((viewportWidth + columnGap) / loopWidth) + 1);
};

function cloneQuote(item: HTMLElement) {
  const clone = item.cloneNode(true) as HTMLElement;
  clone.setAttribute('aria-hidden', 'true');
  clone.querySelectorAll('a').forEach((link) => {
    link.tabIndex = -1;
    link.removeAttribute('aria-label');
  });
  return clone;
}

export function removePressTickerLoop(track: HTMLElement) {
  track.querySelectorAll('[data-press-ticker-item][aria-hidden="true"]').forEach(item => item.remove());
}

export function focusedPressTickerPhase(phase: number, viewportWidth: number, item: HTMLElement) {
  const start = item.offsetLeft;
  const end = start + item.offsetWidth;
  return Math.min(start, Math.max(phase, end - viewportWidth));
}

export function ensurePressTickerLoop(track: HTMLElement) {
  if (track.querySelector('[data-press-ticker-item][aria-hidden]')) return;
  const items = track.querySelectorAll<HTMLElement>('[data-press-ticker-item]');
  items.forEach(item => track.append(cloneQuote(item)));
}

export function measurePressTicker(root: HTMLElement, track: HTMLElement, viewport: HTMLElement) {
  const sourceCount = Number(root.dataset.pressTickerCount) || 0;
  const tickerItems = [...track.querySelectorAll<HTMLElement>('[data-press-ticker-item]')];
  if (sourceCount < 1 || tickerItems.length < sourceCount * 2) return 0;
  const first = tickerItems[0].offsetLeft;
  const mid = tickerItems[sourceCount].offsetLeft;
  const loopWidth = Math.max(0, mid - first);
  if (loopWidth <= 0) return loopWidth;

  const computedGap = getComputedStyle(track).columnGap || getComputedStyle(track).gap;
  const columnGap = Number.parseFloat(computedGap) || 0;
  const desiredSets = desiredPressTickerSets(viewport.clientWidth, columnGap, loopWidth);
  const desiredGeneratedCount = sourceCount * (desiredSets - 2);
  const generatedItems = [...track.querySelectorAll<HTMLElement>('[data-press-ticker-generated]')];
  if (generatedItems.length < desiredGeneratedCount) {
    const sourceItems = tickerItems
      .filter((item) => !item.hasAttribute('data-press-ticker-generated'))
      .slice(0, sourceCount);
    for (let index = generatedItems.length; index < desiredGeneratedCount; index += 1) {
      const clone = cloneQuote(sourceItems[index % sourceCount]);
      clone.dataset.pressTickerGenerated = 'true';
      track.appendChild(clone);
    }
  } else if (generatedItems.length > desiredGeneratedCount) {
    generatedItems.slice(desiredGeneratedCount).forEach((item) => item.remove());
  }
  return loopWidth;
}
