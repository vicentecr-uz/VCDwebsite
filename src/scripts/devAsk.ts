import { createPageScope, onPageLoad } from '../lib/pageLifecycle';

type Status = 'preparing' | 'working' | 'checking' | 'ready' | 'failed' | 'keeping' | 'kept' | 'reviewing' | 'publishing' | 'published';
type Job = {
  id: string;
  status: Status;
  step: string;
  request: string;
  summary: string;
  notice: string;
  path: string;
  selector: string;
  pullRequest?: string;
  pushed?: boolean;
};
type Review = {
  reviewId: string;
  repository: string;
  account: string;
  branch: string;
  target: string;
  base: string;
  identity: string;
  date: string;
  tree: string;
  title: string;
  description: string;
  files: string[];
  diff: string;
  wording: string[];
};
type Action = 'review' | 'discard' | 'reply' | 'open' | 'keep' | 'close' | 'pull-request';

const POLL_MS = 1000;
const RETRY_MS = 3000;
const SETTLE_MS = 600;
const RESULT_FRAME = 'vcd-ask-result ';
const CARD_ACTIONS: Record<Status, Action[]> = {
  preparing: ['discard'],
  working: ['discard'],
  checking: ['discard'],
  ready: ['discard', 'open'],
  failed: ['discard', 'reply'],
  keeping: [],
  kept: ['discard', 'open', 'review'],
  reviewing: [],
  publishing: [],
  published: ['discard', 'pull-request'],
};
const DISCARD_LABEL: Partial<Record<Status, string>> = { preparing: 'Stop', working: 'Stop', checking: 'Stop', published: 'Close' };
const isRunning = (job: Job) => ['preparing', 'working', 'checking', 'keeping', 'reviewing', 'publishing'].includes(job.status);

const DEV_CHROME = '[data-dev-mode-only], [data-dev-spacing-control], .dev-section-drag-handle, .dev-section-drag-bridge, script, style, template';
const STYLES = ['display', 'width', 'padding', 'margin', 'gap', 'font', 'letter-spacing', 'text-align', 'color', 'background-color', 'border-radius'];

export function selectorFor(element: Element): string {
  const id = element.getAttribute('data-dev-content-id');
  const documentKey = element.getAttribute('data-dev-spacing-document');
  if (id && documentKey) return `[data-dev-content-id="${CSS.escape(id)}"][data-dev-spacing-document="${CSS.escape(documentKey)}"]`;
  if (element.id) return `#${CSS.escape(element.id)}`;
  const parent = element.parentElement;
  if (!parent || element === document.body) return element.tagName.toLowerCase();
  const tag = element.tagName.toLowerCase();
  const index = [...parent.children].filter((child) => child.tagName === element.tagName).indexOf(element) + 1;
  return `${selectorFor(parent)} > ${tag}:nth-of-type(${index})`;
}

export function sourceFilesFor(element: Element): string[] {
  const scopes = new Set<string>();
  const collect = (node: Element) => {
    for (const { name } of node.attributes) if (name.startsWith('data-astro-cid-')) scopes.add(name);
  };
  collect(element);
  element.querySelectorAll('*').forEach(collect);
  for (let node = element.parentElement; node; node = node.parentElement) collect(node);
  const sheets = [...document.querySelectorAll<HTMLStyleElement>('style[data-vite-dev-id]')];
  return [...new Set([...scopes].flatMap((scope) => {
    const sheet = sheets.find((entry) => entry.dataset.viteDevId?.includes('.astro') && entry.textContent?.includes(scope));
    const file = sheet?.dataset.viteDevId?.split('?')[0].match(/\/(src\/.*)$/)?.[1];
    return file ? [file] : [];
  }))].slice(0, 12);
}

const blockName = (type: string) => `${type.replace(/([A-Z])/g, ' $1').toLowerCase()} block`.trim();
const tagOf = (element: Element) => `<${element.tagName.toLowerCase()}${element.classList.length ? ` class="${element.classList}"` : ''}>`;

export function captureContext(element: HTMLElement, exact: Element) {
  const clone = element.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(DEV_CHROME).forEach((node) => node.remove());
  clone.querySelectorAll('svg').forEach((node) => { node.innerHTML = ''; });
  for (const node of [clone, ...clone.querySelectorAll('*')]) {
    for (const { name } of [...node.attributes]) {
      if (name.startsWith('data-dev-') || name.startsWith('data-site-') || name.startsWith('data-astro-') || name === 'srcset' || name === 'contenteditable') node.removeAttribute(name);
    }
  }
  const rect = element.getBoundingClientRect();
  const computed = getComputedStyle(element);
  const type = element.dataset.devSectionDeletable ?? '';
  const label = type ? blockName(type) : element.getAttribute('aria-label') || element.tagName.toLowerCase();
  return {
    page: { path: `${location.pathname}${location.search}` },
    viewport: { width: innerWidth, height: innerHeight },
    theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
    target: {
      type,
      label,
      selector: selectorFor(element),
      files: sourceFilesFor(element),
      width: rect.width,
      height: rect.height,
      styles: `${STYLES.map((name) => `${name}: ${computed.getPropertyValue(name)}`).join('; ')}${exact !== element && element.contains(exact) ? `. Opened on ${tagOf(exact)}` : ''}`,
      text: (clone.innerText || clone.textContent || '').slice(0, 1500),
      html: clone.outerHTML.replace(/\s+/g, ' ').slice(0, 6000),
    },
  };
}

export function previewOrigin(port: number, { protocol, hostname } = location): string {
  return hostname.endsWith('.dev.vicentecr.uz') ? `${protocol}//${port}.dev.vicentecr.uz` : `${protocol}//${hostname}:${port}`;
}

function showRequestedChange() {
  const { theme, selector } = JSON.parse(window.name.slice(RESULT_FRAME.length));
  (window as Window & { __vcdApplyTheme?: (theme: string) => void }).__vcdApplyTheme?.(theme);
  document.querySelector(selector)?.scrollIntoView({ block: 'center', behavior: 'instant' });
}

const toast = (message: string, icon: 'info' | 'success' | 'warning' = 'info') => window.dispatchEvent(new CustomEvent('vcd:edit-toast', { detail: { message, icon } }));

export function mountDevAsk() {
  return onPageLoad(() => {
    if (window.name.startsWith(RESULT_FRAME)) { showRequestedChange(); return; }
    const region = document.querySelector<HTMLElement>('[data-dev-ask]');
    const template = document.querySelector<HTMLTemplateElement>('[data-dev-ask-card]');
    const dialog = document.querySelector<HTMLDialogElement>('[data-dev-ask-result]');
    const bar = dialog?.querySelector<HTMLElement>('.dev-ask-result__bar');
    const reviewDialog = document.querySelector<HTMLDialogElement>('[data-dev-ask-review]');
    const resultCard = bar?.querySelector<HTMLElement>('.dev-ask-result__card');
    if (!region || !template || !dialog || !bar || !resultCard || !reviewDialog) return;
    const scope = createPageScope();
    const root = document.documentElement;
    const cards = new Map<string, HTMLElement>();
    let jobs: Job[] = [];
    let token = '';
    let polling = 0;
    let offline = false;
    let shown = '';
    let opening = '';
    const drafts = new Map<string, string>();

    const post = async (action: string, body: object = {}, retried = false): Promise<any> => {
      const response = await fetch(`/api/dev-ask/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vcd-ask': token },
        body: JSON.stringify(body),
        signal: scope.signal,
      });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 403 && action !== 'session' && !retried) {
        token = (await post('session')).token;
        return post(action, body, true);
      }
      if (!response.ok) throw new Error(payload.error || 'This Mac didn’t answer. Try again.');
      return payload;
    };

    const paint = (card: HTMLElement, job: Job, actions: Action[]) => {
      card.querySelector('[data-task-title]')!.textContent = job.request;
      const message = opening === job.id ? 'Opening' : isRunning(job) ? job.step || 'Working' : job.status === 'published' ? 'Pull request opened' : job.notice || (card === resultCard ? job.summary : job.status !== 'kept' ? 'Ready' : job.pushed ? 'On GitHub without a pull request' : 'Saved on this Mac');
      const line = card.querySelector<HTMLElement>('[data-task-message]')!;
      if (line.textContent !== message) line.textContent = message;
      card.querySelector<HTMLElement>('[data-task-busy]')!.hidden = !isRunning(job) && opening !== job.id;
      const replying = !card.querySelector<HTMLElement>('[data-task-reply]')!.hidden;
      card.querySelector<HTMLElement>('[data-task-actions]')!.hidden = replying || !actions.length;
      card.querySelectorAll<HTMLButtonElement>('[data-task-action]').forEach((button) => {
        const key = button.dataset.taskAction as Action;
        button.hidden = !actions.includes(key);
        if (key === 'discard') button.textContent = DISCARD_LABEL[job.status] ?? 'Discard';
      });
    };

    const render = () => {
      for (const [id, card] of cards) if (!jobs.some((job) => job.id === id)) { card.remove(); cards.delete(id); }
      for (const job of jobs) {
        let card = cards.get(job.id);
        if (!card) {
          card = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
          card.dataset.devAskItem = job.id;
          cards.set(job.id, card);
          region.append(card);
        }
        paint(card, job, CARD_ACTIONS[job.status]);
      }
      const current = jobs.find((job) => job.id === shown);
      if (current?.status === 'ready') paint(resultCard, current, ['close', 'discard', 'reply', 'keep']);
      else if (current?.status === 'kept') paint(resultCard, current, ['close', 'discard', 'reply', 'review']);
      else if (shown) closeResult();
    };

    const poll = () => {
      window.clearTimeout(polling);
      if (!jobs.some(isRunning) && !offline) return;
      polling = scope.timeout(async () => {
        const before = new Map(jobs.map((job) => [job.id, job.status]));
        try {
          jobs = (await post('list')).jobs;
          for (const job of jobs) {
            const was = before.get(job.id);
            if (was === job.status || !root.classList.contains('is-dev-mode')) continue;
            if (job.status === 'ready' && was !== 'keeping') toast('Change ready', 'success');
            if (job.status === 'published') toast('Pull request opened', 'success');
          }
          offline = false;
          render();
        } catch (error) {
          offline = error instanceof TypeError;
        }
        poll();
      }, offline ? RETRY_MS : POLL_MS);
    };

    const connect = async () => {
      try {
        const session = await post('session');
        token = session.token;
        jobs = session.jobs;
        root.toggleAttribute('data-dev-ask-ready', true);
        offline = false;
        render();
      } catch (error) {
        offline = error instanceof TypeError;
        if (!offline) root.removeAttribute('data-dev-ask-ready');
      }
    };

    const accept = (job: Job) => {
      jobs = [...jobs.filter((entry) => entry.id !== job.id), job];
      render();
      poll();
    };

    const closeResult = () => {
      const card = cards.get(shown);
      if (shown) drafts.set(shown, resultCard.querySelector<HTMLTextAreaElement>('[data-task-reply-text]')!.value);
      shown = '';
      dialog.querySelector('iframe')?.remove();
      if (!dialog.open) return;
      dialog.close();
      card?.focus({ preventScroll: true });
    };

    const setVersion = (version: string) => {
      dialog.dataset.version = version;
      bar.querySelectorAll<HTMLElement>('[data-dev-ask-version]').forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset.devAskVersion === version));
        button.classList.toggle('is-selected', button.dataset.devAskVersion === version);
      });
    };

    const openResult = async (job: Job) => {
      if (job.path !== `${location.pathname}${location.search}`) {
        sessionStorage.setItem('vcd:ask-open', job.id);
        location.assign(job.path);
        return;
      }
      if (opening) return;
      opening = job.id;
      render();
      const pressedIn = document.activeElement;
      const { port, path } = await post('open', { id: job.id }).finally(() => { opening = ''; render(); });
      if (document.activeElement !== pressedIn && document.activeElement?.closest('[contenteditable], input, textarea')) return toast('Ready to see');
      closeResult();
      shown = job.id;
      const frame = document.createElement('iframe');
      frame.title = 'After';
      frame.name = RESULT_FRAME + JSON.stringify({ theme: root.dataset.theme, selector: job.selector });
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
      frame.referrerPolicy = 'no-referrer';
      frame.addEventListener('load', () => frame.setAttribute('data-loaded', ''));
      frame.src = previewOrigin(port) + path;
      dialog.prepend(frame);
      document.querySelector(job.selector)?.scrollIntoView({ block: 'center', behavior: 'instant' });
      setVersion('after');
      setReplying(resultCard, false);
      resultCard.querySelector<HTMLTextAreaElement>('[data-task-reply-text]')!.value = drafts.get(job.id) ?? '';
      render();
      bar.inert = true;
      dialog.showModal();
      dialog.focus({ preventScroll: true });
      scope.timeout(() => {
        bar.inert = false;
        bar.querySelector<HTMLElement>('[data-dev-ask-version="after"]')?.focus({ preventScroll: true });
      }, SETTLE_MS);
    };

    const setReplying = (card: HTMLElement, replying: boolean) => {
      card.querySelector<HTMLElement>('[data-task-reply]')!.hidden = !replying;
      card.querySelector<HTMLElement>('[data-task-actions]')!.hidden = replying;
      if (replying) card.querySelector<HTMLTextAreaElement>('[data-task-reply-text]')!.focus({ preventScroll: true });
    };

    const stopReplying = (card: HTMLElement) => {
      setReplying(card, false);
      card.querySelector<HTMLElement>('[data-task-action="reply"]')?.focus({ preventScroll: true });
    };

    let approving: { id: string; reviewId: string; tree: string } | null = null;
    const reviewPart = <T extends HTMLElement = HTMLElement>(name: string) => reviewDialog.querySelector<T>(`[data-review-${name}]`)!;
    const closeReview = () => {
      const card = approving && cards.get(approving.id);
      approving = null;
      if (!reviewDialog.open) return;
      reviewDialog.close();
      card?.focus({ preventScroll: true });
    };
    const openReview = async (job: Job) => {
      closeResult();
      job.status = 'reviewing';
      job.step = 'Comparing with GitHub';
      render();
      const { review, job: changed } = await post('review', { id: job.id }) as { review?: Review; job?: Job };
      if (changed) return accept(changed);
      await refresh();
      if (!review || reviewDialog.open) return;
      if (document.activeElement?.closest('[contenteditable], input, textarea')) return toast('Pull request ready to check');
      approving = { id: job.id, reviewId: review.reviewId, tree: review.tree };
      reviewPart<HTMLInputElement>('title').value = review.title;
      reviewPart('description').textContent = review.description;
      reviewPart('repository').textContent = `${review.repository} as @${review.account}`;
      reviewPart('target').textContent = `${review.branch} → ${review.target}`;
      reviewPart('commit').textContent = [
        `Author and committer  ${review.identity}`,
        `Authored and committed  ${review.date}`,
        `Parent  ${review.base}`,
        `Tree  ${review.tree}`,
      ].join('\n');
      reviewPart('files').textContent = review.files.join('\n');
      reviewPart('diff').textContent = review.diff;
      reviewPart('warning').hidden = !review.wording.length;
      reviewPart('warning').textContent = review.wording.length ? `Contains words from your pages: “${review.wording.join('”, “')}”` : '';
      const form = reviewPart('form');
      form.inert = true;
      reviewDialog.showModal();
      reviewDialog.scrollTop = 0;
      reviewDialog.focus({ preventScroll: true });
      scope.timeout(() => { form.inert = false; }, SETTLE_MS);
    };

    const run: Record<Action, (job: Job, card: HTMLElement) => unknown> = {
      open: openResult,
      review: openReview,
      close: closeResult,
      reply: (_job, card) => setReplying(card, true),
      keep: async (job) => accept((await post('keep', { id: job.id })).job),
      discard: async (job) => {
        await post('discard', { id: job.id });
        jobs = jobs.filter((entry) => entry.id !== job.id);
        drafts.delete(job.id);
        render();
        region.focus({ preventScroll: true });
      },
      'pull-request': (job) => window.open(job.pullRequest, '_blank', 'noopener'),
    };

    const jobOf = (card: HTMLElement) => jobs.find((job) => job.id === (card === resultCard ? shown : card.dataset.devAskItem));
    const cardOf = (event: Event) => (event.target as Element).closest<HTMLElement>('.dev-task-card');

    const onClick = async (event: Event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button');
      if (!button) return;
      if (button.dataset.devAskVersion) return setVersion(button.dataset.devAskVersion);
      const card = cardOf(event);
      const job = card && jobOf(card);
      if (!card || !job) return;
      if (button.matches('[data-task-reply-cancel]')) return stopReplying(card);
      const action = button.dataset.taskAction as Action | undefined;
      if (!action) return;
      button.disabled = true;
      try { await run[action](job, card); }
      catch (error) { if (!scope.signal.aborted) report(error, card); }
      finally { button.disabled = false; }
    };

    const report = (error: unknown, card?: HTMLElement) => {
      const message = error instanceof Error ? error.message : 'Try again.';
      if (card === resultCard) card.querySelector('[data-task-message]')!.textContent = message;
      else toast(message, 'warning');
      void refresh();
    };

    const onSubmit = async (event: Event) => {
      event.preventDefault();
      const card = cardOf(event);
      const job = card && jobOf(card);
      const field = card?.querySelector<HTMLTextAreaElement>('[data-task-reply-text]');
      const text = field?.value.trim();
      if (!card || !job || !field || !text) return;
      try {
        const reply = await post('reply', { id: job.id, text });
        field.value = '';
        drafts.delete(job.id);
        setReplying(card, false);
        accept(reply.job);
        cards.get(job.id)?.focus({ preventScroll: true });
      } catch (error) { report(error, card); }
    };

    const onKeydown = (event: Event) => {
      const key = event as KeyboardEvent;
      const field = (event.target as Element).closest?.('[data-task-reply-text]');
      if (field && key.key === 'Enter' && !key.shiftKey && !key.isComposing) {
        key.preventDefault();
        field.closest('form')?.requestSubmit();
      }
      if (field && key.key === 'Escape') {
        key.preventDefault();
        stopReplying(cardOf(event)!);
      }
      event.stopPropagation();
    };

    for (const surface of [region, dialog]) {
      scope.listen(surface, 'click', onClick);
      scope.listen(surface, 'submit', onSubmit);
      scope.listen(surface, 'keydown', onKeydown);
    }
    scope.listen(reviewDialog, 'keydown', (event) => event.stopPropagation());
    scope.listen(reviewDialog, 'cancel', (event) => { event.preventDefault(); closeReview(); });
    scope.listen(reviewDialog, 'click', async (event) => {
      const target = event.target as Element;
      if (target.closest('[data-review-cancel]')) return closeReview();
      if (!approving || !target.closest('[data-review-publish]')) return;
      const { id, reviewId, tree } = approving;
      const title = reviewPart<HTMLInputElement>('title').value;
      if (!title.trim()) return reviewPart('title').focus();
      closeReview();
      try { accept((await post('publish', { id, reviewId, tree, title })).job); }
      catch (error) { report(error); }
    });
    scope.listen(dialog, 'cancel', (event) => { event.preventDefault(); closeResult(); });

    scope.listen(window, 'vcd:dev-ask-send', (async (event: CustomEvent<{ element: HTMLElement; exact: Element; text: string; failed: () => void }>) => {
      const { element, exact, text, failed } = event.detail;
      try {
        const { job } = await post('start', { request: text, context: captureContext(element, exact) });
        accept(job);
        if (document.activeElement === document.body) cards.get(job.id)?.focus({ preventScroll: true });
      } catch (error) {
        failed();
        report(error);
      }
    }) as unknown as EventListener);

    const refresh = async () => {
      if (!root.classList.contains('is-dev-mode') || scope.signal.aborted) return;
      await connect();
      poll();
    };

    const enter = async () => {
      if (!root.classList.contains('is-dev-mode')) return;
      await refresh();
      const wanted = jobs.find((job) => job.id === sessionStorage.getItem('vcd:ask-open'));
      sessionStorage.removeItem('vcd:ask-open');
      if (wanted && ['ready', 'kept'].includes(wanted.status)) await openResult(wanted).catch(report);
    };
    root.removeAttribute('data-dev-ask-ready');
    scope.listen(window, 'vcd:dev-mode-change', () => void enter());
    scope.listen(window, 'focus', () => void refresh());
    void enter();

    return () => {
      closeResult();
      closeReview();
      cards.clear();
      root.removeAttribute('data-dev-ask-ready');
      scope.destroy();
    };
  });
}
