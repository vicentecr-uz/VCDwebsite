const VIEWBOX = 24;
const BEAN_RADIUS = 12 - 5.4696 / 2;
const DURATION = 900;
const STAGGER = 0.18;
const STEPS = 32;

let lastBeanTimer = 0;

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const easeIn = (t: number) => t * t * t;
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);

export function tugSpinner(spinner: SVGSVGElement, target: Element) {
  const box = spinner.getBoundingClientRect();
  const goal = target.getBoundingClientRect();
  if (!box.width || !goal.width) return;
  const unit = box.width / VIEWBOX;
  const dx = (goal.x + goal.width / 2 - (box.x + box.width / 2)) / unit;
  const dy = (goal.y + goal.height / 2 - (box.y + box.height / 2)) / unit;
  const distance = Math.hypot(dx, dy);
  if (!distance) return;
  const ux = dx / distance;
  const uy = dy / distance;
  const pull = Math.atan2(uy, ux);
  const beans = [...spinner.querySelectorAll<SVGGElement>(':scope > g')];
  const glow = beans.map((bean) => Number(getComputedStyle(bean.firstElementChild!).opacity));
  const head = glow.indexOf(Math.max(...glow));
  beans.forEach((bean, index) => {
    const angle = ((index * 45 - 90) * Math.PI) / 180;
    const px = BEAN_RADIUS * Math.cos(angle);
    const py = BEAN_RADIUS * Math.sin(angle);
    const along = px * ux + py * uy;
    const across = px * -uy + py * ux;
    const lag = (((index - head + beans.length) % beans.length) / (beans.length - 1)) * STAGGER;
    let turn = ((pull - angle) * 180) / Math.PI;
    turn = ((((turn + 90) % 180) + 180) % 180) - 90;
    const keyframes = Array.from({ length: STEPS + 1 }, (_, step) => {
      const t = clamp((step / STEPS - lag) / (1 - STAGGER));
      const travel = (distance - along) * easeIn(t);
      const collapse = -across * easeInOut(clamp(t / 0.6));
      const x = travel * ux + collapse * -uy;
      const y = travel * uy + collapse * ux;
      return { transform: `translate(${x}px, ${y}px) rotate(${turn * easeInOut(clamp(t / 0.6))}deg)` };
    });
    bean.style.transformBox = 'fill-box';
    bean.style.transformOrigin = 'center';
    bean.animate(keyframes, { duration: DURATION, easing: 'linear', fill: 'forwards' });
  });
  spinner.toggleAttribute('data-tugging', true);
  clearTimeout(lastBeanTimer);
  lastBeanTimer = window.setTimeout(() => spinner.removeAttribute('data-tugging'), STAGGER * DURATION);
}

export function releaseSpinnerTug(spinner: SVGSVGElement) {
  clearTimeout(lastBeanTimer);
  spinner.removeAttribute('data-tugging');
  spinner.querySelectorAll<SVGGElement>(':scope > g').forEach((bean) => bean.getAnimations().forEach((animation) => animation.cancel()));
}
