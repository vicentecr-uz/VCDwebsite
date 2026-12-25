type UmamiWindow = Window & {
  __vcdTrackedEvents?: Set<string>;
  umami?: { track?: (name: string, data?: Record<string, string>) => void | Promise<unknown> };
};

export function trackEvent(name: string, data?: Record<string, string>) {
  const win = window as UmamiWindow;
  const script = document.querySelector<HTMLScriptElement>('script[data-website-id]');
  const domains = script?.dataset.domains?.split(/[\s,]+/).filter(Boolean) ?? [];
  const pathname = location.pathname.replace(/\/+$/, '') || '/';
  if (!script || !domains.includes(location.hostname) || pathname === '/analytics' ||
    pathname === '/dev' || pathname.startsWith('/dev/')) return;
  const track = win.umami?.track;
  if (typeof track !== 'function') {
    script.addEventListener('load', () => trackEvent(name, data), { once: true });
    return;
  }
  try {
    if (window.localStorage.getItem('umami.disabled')) return;
  } catch {
    return;
  }
  const tracked = win.__vcdTrackedEvents ??= new Set<string>();
  const key = data ? `${name} ${JSON.stringify(data)}` : name;
  if (tracked.has(key)) return;
  tracked.add(key);
  try {
    const result = track.call(win.umami, name, data);
    if (result && typeof result.then === 'function') result.catch(() => {});
  } catch {
  }
}
