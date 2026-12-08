import { expect, test } from 'bun:test';
import { cssRules, sourceFiles, subjects, type Rule } from './lib/devChromeSource';

const LABEL_SELECTOR = /(?:^|[\s>+~])label(?![\w-])|\.dev-field__label(?:__row|-row)?(?![\w-])/;
const DISABLED_SELECTOR = /(?::disabled|\[disabled\]|\[aria-disabled=['"]?true['"]?\]|\.is-disabled)/;
const NEUTRAL_BG = /^(?:transparent|none|inherit|initial|unset)(?:\s*!important)?$/i;
const PAGE_GROUND_SELECTOR = /^(?:html|body|\.site-header__bg|\.nav-panel|\.dev-menu)(?:$|[\s.:[>+~])/;
const LITERAL_WHITE = /(?:^|[\s,(])(?:#fff(?:fff)?(?![0-9a-f])|white(?![\w-])|rgb\(\s*255\s*,\s*255\s*,\s*255\s*\))/i;

const FADE_MASK_BASELINE = new Set<string>([
  'src/styles/project.css img[data-preview-thumb]',
  'src/styles/project.css img[data-preview-reveal]',
  'src/components/ui/ToastStack.astro .toast-stack:not(.toast-stack--fixed)',
  'src/lib/stageshow/stage.css .ss-fade-b',
  'src/lib/stageshow/stage.css .ss-fade-r',
  'src/lib/stageshow/stage.css .ss-fade-br',
]);

const stripNegations = (selector: string): string => {
  let out = '';
  let i = 0;
  while (i < selector.length) {
    if (selector.startsWith(':not(', i)) {
      let depth = 1;
      i += 5;
      while (i < selector.length && depth > 0) {
        if (selector[i] === '(') depth++;
        else if (selector[i] === ')') depth--;
        i++;
      }
      continue;
    }
    out += selector[i];
    i++;
  }
  return out;
};

const splitTopLevelCommas = (input: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = input.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
};

const extractLinearGradients = (value: string): string[] => {
  const results: string[] = [];
  const token = 'linear-gradient(';
  let index = 0;
  while (index < value.length) {
    const found = value.indexOf(token, index);
    if (found === -1) break;
    let depth = 1;
    let cursor = found + token.length;
    while (cursor < value.length && depth > 0) {
      if (value[cursor] === '(') depth++;
      else if (value[cursor] === ')') depth--;
      cursor++;
    }
    results.push(value.slice(found + token.length, cursor - 1).trim());
    index = cursor;
  }
  return results;
};

const gradientStops = (inner: string): string[] => {
  const args = splitTopLevelCommas(inner);
  if (args.length === 0) return [];
  const first = args[0].toLowerCase();
  const hasDirection = first.startsWith('to ') || /^-?\d+(?:\.\d+)?(?:deg|grad|rad|turn)$/.test(first);
  return hasDirection ? args.slice(1) : args;
};

const disabledLabelCursorOffences = (rules: Rule[]) => {
  const offences: string[] = [];
  for (const rule of rules) {
    const setsNotAllowed = rule.declarations.some(([prop, val]) => prop === 'cursor' && /\bnot-allowed\b/.test(val));
    if (!setsNotAllowed) continue;
    for (const { selector, subject } of subjects(rule.selectors)) {
      if (LABEL_SELECTOR.test(subject)) {
        offences.push(`${rule.file}:${rule.line} — ${selector} sets cursor: not-allowed on a label`);
      }
    }
  }
  return offences;
};

const disabledHoverTintOffences = (rules: Rule[]) => {
  const offences: string[] = [];
  for (const rule of rules) {
    const bgDecls = rule.declarations.filter(
      ([prop, val]) => (prop === 'background' || prop === 'background-color') && !NEUTRAL_BG.test(val.trim()),
    );
    if (bgDecls.length === 0) continue;
    for (const { selector } of subjects(rule.selectors)) {
      const positive = stripNegations(selector);
      if (DISABLED_SELECTOR.test(positive) && /:hover\b/.test(positive)) {
        const declSummary = bgDecls.map(([p, v]) => `${p}: ${v}`).join('; ');
        offences.push(`${rule.file}:${rule.line} — ${selector} sets ${declSummary} on disabled hover`);
      }
    }
  }
  return offences;
};

const twoStopMaskFadeOffences = (rules: Rule[]) => {
  const offences: Array<{ key: string; message: string }> = [];
  for (const rule of rules) {
    for (const [prop, val] of rule.declarations) {
      if (prop !== 'mask-image' && prop !== '-webkit-mask-image') continue;
      for (const inner of extractLinearGradients(val)) {
        const stops = gradientStops(inner);
        if (stops.length !== 2) continue;
        const normalized = stops.map((s) => s.toLowerCase());
        if (normalized[0] === normalized[1]) continue;
        for (const { subject } of subjects(rule.selectors)) {
          const key = `${rule.file} ${subject}`;
          offences.push({
            key,
            message: `${rule.file}:${rule.line} — ${subject} uses a 2-stop linear-gradient mask; use multi-stop eased stops`,
          });
        }
      }
    }
  }
  return offences;
};

const LITERAL_WHITE_GROUND_BASELINE = new Set<string>([
  'src/layouts/Layout.astro html',
  'src/layouts/Layout.astro body',
]);

const literalWhiteGroundOffences = (rules: Rule[]) => {
  const offences: Array<{ key: string; message: string }> = [];
  for (const rule of rules) {
    const whiteDecls = rule.declarations.filter(
      ([prop, val]) => (prop === 'background' || prop === 'background-color') && LITERAL_WHITE.test(val.trim()),
    );
    if (whiteDecls.length === 0) continue;
    for (const { selector, subject } of subjects(rule.selectors)) {
      if (PAGE_GROUND_SELECTOR.test(subject)) {
        const declSummary = whiteDecls.map(([p, v]) => `${p}: ${v}`).join('; ');
        offences.push({
          key: `${rule.file} ${subject}`,
          message: `${rule.file}:${rule.line} — ${selector} sets literal white (${declSummary}); use var(--sys-color-srf)`,
        });
      }
    }
  }
  return offences;
};

const allRules = () => sourceFiles(undefined, /\.(astro|css)$/).flatMap(cssRules);

test('page-ground surfaces use surface tokens instead of literal white', () => {
  const offences = literalWhiteGroundOffences(allRules())
    .filter((o) => !LITERAL_WHITE_GROUND_BASELINE.has(o.key))
    .map((o) => o.message);
  expect(offences).toEqual([]);
});

test('disabled controls never put cursor: not-allowed on labels', () => {
  expect(disabledLabelCursorOffences(allRules())).toEqual([]);
});

test('disabled controls never add a background tint on hover', () => {
  expect(disabledHoverTintOffences(allRules())).toEqual([]);
});

test('mask-image fade gradients use multi-stop easing instead of raw 2-stop linear fades', () => {
  const offences = twoStopMaskFadeOffences(allRules())
    .filter((o) => !FADE_MASK_BASELINE.has(o.key))
    .map((o) => o.message);
  expect(offences).toEqual([]);
});

test('every fade-mask baseline entry still matches a 2-stop mask', () => {
  const keys = new Set(twoStopMaskFadeOffences(allRules()).map((o) => o.key));
  expect([...FADE_MASK_BASELINE].filter((entry) => !keys.has(entry))).toEqual([]);
});

test('ui invariant guards catch sample violations', () => {
  const sample: Rule[] = [
    {
      file: 'src/sample.css',
      line: 1,
      selectors: '.dev-field[data-disabled] .dev-field__label',
      declarations: [['cursor', 'not-allowed']],
    },
    {
      file: 'src/sample.css',
      line: 2,
      selectors: '.dev-btn:disabled:hover',
      declarations: [['background', 'var(--comp-button-hover)']],
    },
    {
      file: 'src/sample.css',
      line: 3,
      selectors: '.dev-btn:hover:not(:disabled)',
      declarations: [['background', 'var(--comp-button-hover)']],
    },
    {
      file: 'src/sample.css',
      line: 4,
      selectors: '.scroll-edge',
      declarations: [['mask-image', 'linear-gradient(to right, transparent, #000 24px)']],
    },
  ];
  expect(disabledLabelCursorOffences(sample)).toHaveLength(1);
  expect(disabledHoverTintOffences(sample)).toHaveLength(1);
  expect(twoStopMaskFadeOffences(sample)).toHaveLength(1);
});
