import tlds from 'tlds';
import { createPageScope, onPageLoad } from '../lib/pageLifecycle';
import {
  animateRelease,
  readSignupMotionCfg,
  throwDurationMs,
} from './signupSuccessMotion';
import { waitForSignupViewportSettlement } from '../lib/signupViewport';

const validTlds = new Set(tlds.map((tld) => new URL(`https://${tld}`).hostname));
const bindSignup = (form: HTMLFormElement) => {
  if (form.dataset.bound === 'true') return;
  form.dataset.bound = 'true';
  const scope = createPageScope();
  const motionRoot = form.closest<HTMLElement>('[data-signup-motion]');
  const input = form.querySelector<HTMLInputElement>('[data-signup-email]');
  const field = form.querySelector<HTMLElement>('.project-signup__field');
  const textField = form.querySelector<HTMLElement>('.dev-field__value');
  const button = form.querySelector<HTMLButtonElement>('button[type=submit]');
  let pressTimer: number;
  const shortcut = form.querySelector<HTMLElement>('[data-signup-shortcut]');
  const statusMessage = form.querySelector<HTMLElement>('[data-signup-status-message]');
  const surface = form.querySelector<HTMLElement>('.project-signup__surface');
  let statusTimer: number;
  const labelEl = form.querySelector<HTMLElement>('[data-signup-label]');
  const checkEl = form.querySelector<HTMLElement>('[data-signup-check]');
  let celebrating = false;
  let submitting = false;
  let playId = 0;
  let ghost: HTMLElement | null = null;
  let lastBlurAt = Number.NEGATIVE_INFINITY;
  if (labelEl && labelEl.dataset.split !== 'true') {
    const text = labelEl.textContent ?? '';
    labelEl.textContent = '';
    [...text].forEach((ch) => {
      const span = document.createElement('span');
      span.className = 'project-signup__char';
      span.textContent = ch === ' ' ? '\u00a0' : ch;
      span.dataset.char = '';
      labelEl.append(span);
    });
    labelEl.dataset.split = 'true';
  }
  const waitMs = (ms: number) => new Promise<void>((resolve) => {
    if (scope.signal.aborted) { resolve(); return; }
    const finish = () => { scope.signal.removeEventListener('abort', finish); resolve(); };
    scope.signal.addEventListener('abort', finish, { once: true });
    scope.timeout(finish, ms);
  });
  const settled = (animation: Animation) => animation.finished.catch(() => undefined);
  const waitCheckTransition = (ms: number) => new Promise<void>((resolve) => {
    if (!checkEl) return resolve();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      checkEl.removeEventListener('transitionend', onEnd);
      resolve();
    };
    const onEnd = (event: TransitionEvent) => {
      if (event.target === checkEl && event.propertyName === 'opacity') finish();
    };
    scope.listen(checkEl, 'transitionend', onEnd);
    scope.timeout(finish, ms + 80);
  });
  const teardownGhost = () => {
    ghost?.remove();
    ghost = null;
    input?.classList.remove('is-signup-ghosted');
    textField?.classList.remove('is-signup-fade');
  };
  const mountEmailGhost = (className: string, text: string) => {
    if (!input || !textField) return null;
    const next = document.createElement('span');
    next.className = className;
    next.setAttribute('aria-hidden', 'true');
    const style = getComputedStyle(input);
    const inputRect = input.getBoundingClientRect();
    const fieldRect = textField.getBoundingClientRect();
    next.style.font = style.font;
    next.style.letterSpacing = style.letterSpacing;
    next.style.left = `${inputRect.left - fieldRect.left}px`;
    next.style.top = `${inputRect.top - fieldRect.top}px`;
    next.style.height = `${inputRect.height}px`;
    next.textContent = text;
    textField.append(next);
    ghost = next;
    return next;
  };
  const prepareThrow = (reduce: boolean) => {
    if (!input || !motionRoot) return null;
    const c = readSignupMotionCfg(motionRoot);
    const emailEl = reduce ? null : mountEmailGhost('project-signup__email-ghost', input.value);
    if (emailEl) {
      input.classList.add('is-signup-ghosted');
      textField?.classList.add('is-signup-fade');
    }
    const fadeWidth = Number.parseFloat(
      getComputedStyle(textField ?? document.documentElement)
        .getPropertyValue('--signup-fade-width'),
    ) || 22;
    const travelPx = emailEl && textField
      ? textField.getBoundingClientRect().right - emailEl.getBoundingClientRect().left + fadeWidth
      : 0;
    const throwDistance = Math.max(0, travelPx + c.anticipate);
    const throwMs = reduce || c.accel <= 0 || c.vmax <= 0
      ? c.emailMs
      : throwDurationMs(throwDistance, c.accel, c.vmax, c.emailMs / c.speed) * c.speed;
    const runEmail = async () => {
      if (reduce) {
        input.classList.add('is-signup-ghosted');
        await settled(input.animate(
          [{ opacity: 1 }, { opacity: 0 }],
          { duration: c.emailMs, easing: c.ease, fill: 'forwards' },
        ));
        return;
      }
      if (!emailEl) return;
      if (c.anticipate > 0 && c.anticipateMs > 0) {
        const windup = emailEl.animate(
          [
            { transform: 'translateX(0) scaleX(1) scaleY(1)' },
            { transform: `translateX(${-c.anticipate}px) scaleX(${1 - c.squash}) scaleY(${1 + c.squash})` },
          ],
          { duration: c.anticipateMs, easing: c.anticipateEase, fill: 'forwards' },
        );
        await settled(windup);
        if (scope.signal.aborted) return;
        windup.commitStyles();
        windup.cancel();
        if (c.storeMs > 0) await waitMs(c.storeMs);
        if (scope.signal.aborted) return;
      }
      const release = animateRelease(
        emailEl,
        -c.anticipate,
        travelPx,
        1 - c.squash,
        1 + c.squash,
        1 + c.stretch,
        1 - c.stretch,
        c,
      );
      await release.finished;
    };
    return { c, throwMs, runEmail };
  };
  const finishEmail = () => {
    if (!input) return;
    input.classList.add('is-signup-placeholder-pending');
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.getAnimations().forEach((animation) => animation.cancel());
    teardownGhost();
  };
  const playThrowFirst = async (
    reduce: boolean,
    chars: HTMLElement[],
    token: number,
  ) => {
    if (!labelEl || !motionRoot) return;
    const prepared = prepareThrow(reduce);
    if (!prepared) return;
    const { c, throwMs, runEmail } = prepared;
    const n = chars.length;
    const start = reduce ? 0 : c.anticipateMs + c.storeMs + c.returnAt * throwMs;
    const span = reduce ? Math.max(0, n - 1) * 30 : c.returnSpan * throwMs;
    const lastOutEnd = start + (n <= 1 ? 0 : span) + c.returnMs;
    const checkInAt = Math.max(0, lastOutEnd + c.checkVsLast);
    const emailDone = runEmail();
    const giOut = chars.map((el, i) => el.animate(
      reduce
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [
          { opacity: 1, filter: 'blur(0px)', transform: 'scale(1)' },
          { opacity: 0, filter: `blur(${c.blur}px)`, transform: `scale(${c.scale})` },
        ],
      {
        duration: c.returnMs,
        delay: start + (n <= 1 ? 0 : (i / (n - 1)) * span),
        easing: c.ease,
        fill: 'both',
      },
    ));
    const giOutDone = Promise.all(giOut.map(settled));
    await waitMs(checkInAt);
    if (token !== playId) return;
    if (checkEl) {
      checkEl.hidden = false;
      checkEl.classList.toggle('is-reduced', reduce);
      checkEl.classList.remove('is-in', 'is-out');
      void checkEl.offsetWidth;
      await new Promise<void>((r) => scope.frame(() => scope.frame(() => r())));
      checkEl.classList.add('is-in');
      await waitCheckTransition(c.checkMs);
    }
    if (token !== playId) return;
    await waitMs(c.hold);
    if (token !== playId) return;
    const checkOut = (async () => {
      if (!checkEl) return;
      checkEl.classList.remove('is-in');
      checkEl.classList.add('is-out');
      await waitCheckTransition(c.checkMs);
      checkEl.hidden = true;
      checkEl.classList.remove('is-out', 'is-reduced');
    })();
    await giOutDone;
    if (token !== playId) return;
    chars.forEach((el) => {
      el.getAnimations().forEach((animation) => animation.cancel());
      el.style.cssText = '';
    });
    finishEmail();
    const giIn = labelEl.animate(
      reduce
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
          { opacity: 0, filter: `blur(${c.inBlur}px)`, transform: `scale(${c.scale})` },
          { opacity: 1, filter: 'blur(0px)', transform: 'scale(1)' },
        ],
      { duration: c.inMs, easing: c.ease, fill: 'both' },
    );
    const placeholderIn = revealPlaceholder(token, { duration: c.inMs, blur: c.inBlur });
    await Promise.all([emailDone, checkOut, placeholderIn, settled(giIn)]);
    chars.forEach((el) => {
      el.style.cssText = '';
      el.getAnimations().forEach((animation) => animation.cancel());
    });
    giIn.cancel();
    labelEl.style.cssText = '';
  };
  const revealPlaceholder = async (
    id: number,
    motion?: { duration: number; blur?: number },
  ) => {
    if (!input || !motionRoot || id !== playId) return;
    const c = readSignupMotionCfg(motionRoot);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (input.value.trim()) {
      input.classList.remove('is-signup-placeholder-pending');
      return;
    }
    const next = mountEmailGhost('project-signup__email-ghost is-placeholder', input.placeholder);
    if (!next) {
      input.classList.remove('is-signup-placeholder-pending');
      return;
    }
    const duration = motion?.duration ?? 320 * c.speed;
    const blur = motion?.blur ?? 4;
    await settled(next.animate(
      reduce
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
          { opacity: 0, filter: `blur(${blur}px)` },
          { opacity: 1, filter: 'blur(0px)' },
        ],
      { duration, easing: c.ease, fill: 'forwards' },
    ));
    if (id !== playId) return;
    input.classList.remove('is-signup-placeholder-pending');
    next.remove();
    if (ghost === next) ghost = null;
  };
  const playSuccess = async () => {
    if (!button || !labelEl || !checkEl || !input || !motionRoot || celebrating) return;
    const id = ++playId;
    celebrating = true;
    form.classList.add('is-celebrating');
    button.setAttribute('aria-busy', 'true');
    shortcut?.classList.add('is-inert');
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const chars = [...labelEl.querySelectorAll<HTMLElement>('[data-char]')];
    await playThrowFirst(reduce, chars, id);
    if (id !== playId) return;
    button.removeAttribute('aria-busy');
    celebrating = false;
    form.classList.remove('is-celebrating');
  };
  let shakes: Animation[] = [];
  const dismissStatus = () => {
    clearTimeout(statusTimer);
    form.classList.remove('is-error', 'has-status');
  };
  const showStatus = (message: string, error = false) => {
    dismissStatus();
    if (statusMessage) {
      statusMessage.textContent = message;
      statusMessage.classList.toggle('project-signup__error', error);
    }
    form.classList.add('has-status');
    form.classList.toggle('is-error', error);
    statusTimer = scope.timeout(dismissStatus, 2500);
  };
  const shakeInvalid = () => {
    shakes.forEach((animation) => animation.cancel());
    shakes = [];
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      shakes = [field, surface].filter((element): element is HTMLElement => !!element).map((element) => element.animate(
        [0, -4, 4, -3, 3, 0].map((x) => ({ transform: `translateX(${x}px)` })),
        { duration: 300, easing: 'ease-in-out' },
      ));
    }
  };
  const emailChecker = document.createElement('input');
  emailChecker.type = 'email';
  const updateShortcut = () => {
    if (!input || !shortcut) return;
    input.setCustomValidity('');
    emailChecker.value = input.value;
    if (emailChecker.validity.typeMismatch) {
      input.setCustomValidity('Enter a valid email address.');
    }
    if (input.validity.valid && !validTlds.has(input.value.split('.').at(-1)!.toLowerCase())) {
      input.setCustomValidity('Enter an email with a recognized TLD (like .com, .net, .org, etc...)');
    }
    shortcut.classList.toggle('is-valid', input.validity.valid);
    if (celebrating) {
      shortcut.classList.add('is-inert');
      return;
    }
    shortcut.classList.remove('is-inert');
    shortcut.hidden = input.value.length === 0 || document.activeElement !== input;
  };
  scope.listen(input, 'input', () => {
    updateShortcut();
    dismissStatus();
    input?.removeAttribute('aria-invalid');
  });
  scope.listen(input, 'change', updateShortcut);
  scope.listen(input, 'focus', updateShortcut);
  updateShortcut();
  scope.listen(field, 'pointerdown', () => { if (field) field.dataset.pointerFocus = ''; });
  scope.listen(input, 'blur', (event) => {
    lastBlurAt = performance.now();
    if (field) delete field.dataset.pointerFocus;
    const toSubmit = event.relatedTarget instanceof Node && Boolean(button?.contains(event.relatedTarget));
    if (toSubmit && shortcut) {
      shortcut.classList.add('is-inert');
      return;
    }
    updateShortcut();
  });
  scope.listen(input, 'keydown', (event) => {
    if (event.key === 'Tab' && field) delete field.dataset.pointerFocus;
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      if (event.repeat) return;
      clearTimeout(pressTimer);
      button?.classList.add('is-keyboard-pressed');
      pressTimer = scope.timeout(() => button?.classList.remove('is-keyboard-pressed'), 150);
      form.requestSubmit();
    }
  });
  scope.listen(form, 'submit', async (event) => {
    event.preventDefault();
    if (celebrating || submitting) return;
    updateShortcut();
    dismissStatus();
    if (!input) return;
    if (!input.value.trim()) {
      input.removeAttribute('aria-invalid');
      showStatus('The email address input is empty.');
      return;
    }
    if (!input.validity.valid) {
      input.setAttribute('aria-invalid', 'true');
      showStatus(input.validity.patternMismatch
        ? 'Enter a valid email address.'
        : input.validationMessage, true);
      shakeInvalid();
      return;
    }
    input.removeAttribute('aria-invalid');
    submitting = true;
    button?.setAttribute('aria-busy', 'true');
    const email = input.value.trim();
    const keyboardSettled = waitForSignupViewportSettlement(input, lastBlurAt, scope.signal);
    if (document.activeElement === input) input.blur();
    input.readOnly = true;
    try {
      const response = await fetch('/api/signup', {
        method: 'POST',
        signal: scope.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (scope.signal.aborted) return;
      let errorText = '';
      try {
        const payload = await response.json() as { error?: unknown };
        if (typeof payload?.error === 'string') errorText = payload.error;
      } catch {}
      if (response.status === 200) {
        await keyboardSettled;
        if (!scope.signal.aborted && form.isConnected) await playSuccess();
        return;
      }
      if (response.status === 502 || response.status === 503) {
        showStatus(errorText || 'Signup is not available yet.');
      } else if (response.status >= 400 && response.status < 500) {
        showStatus(errorText || 'Signup is not available yet.', true);
        if (response.status === 400) {
          input.setAttribute('aria-invalid', 'true');
          shakeInvalid();
        }
      } else {
        showStatus(errorText || 'Signup is not available yet.');
      }
    } catch {
      if (scope.signal.aborted) return;
      showStatus('Signup is not available yet.');
    } finally {
      input.readOnly = false;
      submitting = false;
      if (!celebrating) button?.removeAttribute('aria-busy');
    }
  });
  return () => {
    playId++;
    scope.destroy();
    form.getAnimations({ subtree: true }).forEach((animation) => animation.cancel());
    teardownGhost();
    delete form.dataset.bound;
  };
};
export const mountProjectSignup = () => onPageLoad(() => {
  const cleanups = [...document.querySelectorAll<HTMLFormElement>('[data-project-signup-form]')].map(bindSignup);
  return () => cleanups.forEach((cleanup) => cleanup?.());
});
