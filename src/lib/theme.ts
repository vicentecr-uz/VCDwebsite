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
