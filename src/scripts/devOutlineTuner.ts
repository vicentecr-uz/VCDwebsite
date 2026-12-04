const STORE = 'vcd:outline-crossover';
const LIGHT = 0x42 / 255;
const DEFAULT = 87;

if (!document.getElementById('dev-outline-tuner')) {
  const style = document.createElement('style');
  document.head.append(style);
  const apply = (crossover: number) => {
    const dark = Math.round((LIGHT + (crossover / 100) * (1 - LIGHT)) * 255).toString(16).padStart(2, '0');
    style.textContent = `html .site-shell { --site-image-outline-dark: #${dark.repeat(3)}; }`;
    value.textContent = `${crossover}%`;
  };
  const panel = document.createElement('label');
  panel.id = 'dev-outline-tuner';
  panel.style.cssText = 'position:fixed;left:16px;bottom:calc(16px + env(safe-area-inset-bottom,0px));z-index:2147483647;display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:999px;background:rgb(255 255 255 / .92);color:#111;font:13px/1 system-ui;box-shadow:0 1px 3px rgb(0 0 0 / .16);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)';
  const name = document.createElement('span');
  name.textContent = 'Crossover';
  const input = document.createElement('input');
  input.type = 'range';
  input.min = '50';
  input.max = '100';
  input.step = '1';
  const value = document.createElement('span');
  value.style.cssText = 'min-width:3ch;font-variant-numeric:tabular-nums';
  let initial = DEFAULT;
  try { initial = Number(localStorage.getItem(STORE)) || DEFAULT; } catch {}
  input.value = String(initial);
  input.addEventListener('input', () => {
    apply(Number(input.value));
    try { localStorage.setItem(STORE, input.value); } catch {}
  });
  panel.append(name, input, value);
  document.body.append(panel);
  apply(initial);
  document.addEventListener('astro:after-swap', () => {
    if (!style.isConnected) document.head.append(style);
    if (!panel.isConnected) document.body.append(panel);
  });
}
