const KERN_MAX_PASSES = 3;
const KERN_TOLERANCE_PX = 0.02;

const measureShapedOffsets = (wordmark: HTMLElement, text: string) => {
  const style = getComputedStyle(wordmark);
  const probe = document.createElement('span');
  Object.assign(probe.style, {
    position: 'absolute',
    top: '-9999px',
    left: '0',
    visibility: 'hidden',
    whiteSpace: 'nowrap',
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    fontKerning: style.fontKerning,
    fontFeatureSettings: style.fontFeatureSettings,
    letterSpacing: style.letterSpacing,
  });
  probe.textContent = text;
  document.body.appendChild(probe);

  const textNode = probe.firstChild;
  const origin = probe.getBoundingClientRect().left;
  const offsets: number[] = [];
  if (textNode) {
    for (let i = 0; i < text.length; i++) {
      const range = document.createRange();
      range.setStart(textNode, i);
      range.setEnd(textNode, i + 1);
      offsets.push(range.getBoundingClientRect().left - origin);
    }
  }
  probe.remove();
  return offsets;
};

export const applyWordmarkKerning = () => {
  document.querySelectorAll<HTMLElement>('.header-trigger__wordmark').forEach((wordmark) => {
    const chars = [...wordmark.querySelectorAll<HTMLElement>('.header-trigger__char')];
    if (chars.length < 2) return;

    const rect = wordmark.getBoundingClientRect();
    const layoutWidth = parseFloat(getComputedStyle(wordmark).width);
    if (!Number.isFinite(rect.width) || rect.width <= 0 || !Number.isFinite(layoutWidth) || layoutWidth <= 0) return;

    const text = chars.map((char) => char.textContent ?? '').join('');
    const target = measureShapedOffsets(wordmark, text);
    if (target.length !== chars.length) return;

    const fontSize = parseFloat(getComputedStyle(wordmark).fontSize) || 1;
    const applied = chars.map((char) => parseFloat(getComputedStyle(char).marginLeft) || 0);

    for (let pass = 0; pass < KERN_MAX_PASSES; pass++) {
      const liveRect = wordmark.getBoundingClientRect();
      const liveLayoutWidth = parseFloat(getComputedStyle(wordmark).width);
      const horizontalScale = liveRect.width / liveLayoutWidth;
      if (!Number.isFinite(horizontalScale) || horizontalScale <= 0) return;
      const origin = liveRect.left;
      const residual = chars.map(
        (char, i) => target[i] - (char.getBoundingClientRect().left - origin) / horizontalScale,
      );
      let settled = true;
      for (let i = 1; i < chars.length; i++) {
        const correction = residual[i] - residual[i - 1];
        if (Math.abs(correction) < KERN_TOLERANCE_PX) continue;
        applied[i] += correction;
        settled = false;
      }
      if (settled) break;

      for (let i = 1; i < chars.length; i++) {
        chars[i].style.marginLeft = applied[i] ? `${applied[i] / fontSize}em` : '';
      }
    }
  });
};
