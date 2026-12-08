import { createPageScope, onPageLoad } from './pageLifecycle';

export type ThemeMode = 'system' | 'light' | 'dark';

type ThemeWindow = Window & { __vcdApplyTheme?: (mode: ThemeMode) => void };

export const currentThemeMode = (): ThemeMode => {
  const mode = document.documentElement.dataset.themeMode;
  return mode === 'light' || mode === 'dark' ? mode : 'system';
};

export const setThemeMode = (mode: ThemeMode) => {
  try {
    localStorage.setItem('vcd:theme', mode);
  } catch {}
  const frames = [...document.querySelectorAll('iframe')].map((frame) => frame.contentWindow);
  new Set<Window | null>([window, window.parent, ...frames]).forEach((target) => {
    try {
      (target as ThemeWindow | null)?.__vcdApplyTheme?.(mode);
    } catch {}
  });
};

type TokenNode = { $value?: unknown; [key: string]: unknown };

export const resolveToken = (tokens: unknown, path: string, seen = new Set<string>()): string => {
  if (seen.has(path)) throw new Error(`Token alias cycle at ${path}`);
  seen.add(path);
  const node = path.split('.').reduce<unknown>((value, key) =>
    value && typeof value === 'object' ? (value as TokenNode)[key] : undefined,
    tokens,
  );
  const token = node && typeof node === 'object' ? node as TokenNode : undefined;
  const value = token?.$extensions && typeof token.$extensions === 'object'
    ? ((token.$extensions as TokenNode).modes as TokenNode | undefined)?.light ?? token.$value
    : token?.$value;
  if (typeof value !== 'string') throw new Error(`Token value is missing at ${path}`);
  const alias = value.match(/^\{([^}]+)\}$/)?.[1];
  return alias ? resolveToken(tokens, alias, seen) : value;
};

export const bindBrowserThemeColor = () => onPageLoad(() => {
  const scope = createPageScope();
  const root = document.documentElement;
  const themeMeta = document.head.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  const schemeMeta = document.head.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (!themeMeta || !schemeMeta) return scope.destroy;

  const sync = () => {
    const styles = getComputedStyle(root);
    const background = styles.backgroundColor.trim();
    const colorScheme = (styles.colorScheme || styles.getPropertyValue('color-scheme')).trim();
    if (background) themeMeta.content = background;
    if (colorScheme) schemeMeta.content = colorScheme;
  };

  sync();
  const observer = new MutationObserver(sync);
  observer.observe(root, { attributes: true, attributeFilter: ['data-theme', 'style'] });
  scope.add(() => observer.disconnect());
  const media = window.matchMedia?.('(prefers-color-scheme: dark)');
  if (media) scope.listen(media, 'change', sync);
  return scope.destroy;
});
