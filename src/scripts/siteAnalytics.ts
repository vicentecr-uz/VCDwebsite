import { trackEvent } from '../lib/analytics';
import { onPageLoad } from '../lib/pageLifecycle';

const SOCIAL_HOSTS: Record<string, string> = {
  'linkedin.com': 'linkedin',
  'x.com': 'x',
  'twitter.com': 'x',
  'instagram.com': 'instagram',
  'github.com': 'github',
  'threads.net': 'threads',
  'threads.com': 'threads',
};

type TrackedEvent = { name: string; data: Record<string, string> };

export function linkEvent(href: string, origin: string): TrackedEvent | null {
  let url: URL;
  try {
    url = new URL(href, origin);
  } catch {
    return null;
  }
  if (url.protocol === 'mailto:') return { name: 'contact-click', data: { channel: 'email' } };
  if (url.protocol === 'tel:') return { name: 'contact-click', data: { channel: 'phone' } };
  if (!/^https?:$/.test(url.protocol) || url.origin === origin) return null;
  const host = url.hostname.replace(/^www\./, '');
  const channel = SOCIAL_HOSTS[host];
  return channel ? { name: 'contact-click', data: { channel } } : { name: 'outbound-click', data: { host } };
}

const videoName = (video: HTMLVideoElement) =>
  (video.currentSrc || video.getAttribute('src') || '').split(/[?#]/)[0].split('/').pop() || 'video';

const pagePath = () => location.pathname.replace(/\/+$/, '') || '/';

function onClick(event: MouseEvent) {
  if (!(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>('a[href]');
  if (!link) return;
  const row = link.closest<HTMLElement>('[data-site-row]');
  if (row?.dataset.siteRow) {
    trackEvent('project-open', { project: row.dataset.siteRow, from: pagePath() });
    return;
  }
  const tracked = linkEvent(link.getAttribute('href') ?? '', location.origin);
  if (tracked) trackEvent(tracked.name, tracked.data);
}

const userPlayed = new WeakSet<HTMLVideoElement>();

function onVideo(event: Event) {
  const video = event.target;
  if (!(video instanceof HTMLVideoElement)) return;
  const data = { page: pagePath(), video: videoName(video) };
  if (event.type === 'play' && video.closest('[data-project-video]') && !video.hasAttribute('data-autoplay')) {
    userPlayed.add(video);
    trackEvent('video-play', data);
  } else if (event.type === 'volumechange' && !video.muted && video.volume > 0 && !video.hasAttribute('data-project-video-fading')) {
    userPlayed.add(video);
    trackEvent('video-unmute', data);
  } else if (event.type === 'timeupdate' && userPlayed.has(video) && video.duration > 0 && video.currentTime / video.duration >= 0.5) {
    trackEvent('video-halfway', data);
  }
}

function watchReadEnd() {
  const end = document.querySelector<HTMLElement>('[data-read-end]');
  if (!end) return undefined;
  let startedOutOfView: boolean | undefined;
  const observer = new IntersectionObserver(([entry]) => {
    if (startedOutOfView === undefined) startedOutOfView = !entry.isIntersecting;
    if (!entry.isIntersecting || !startedOutOfView) return;
    trackEvent('read-end', { page: end.dataset.readEnd ?? pagePath(), layout: end.dataset.readLayout ?? 'page' });
    observer.disconnect();
  });
  observer.observe(end);
  return () => observer.disconnect();
}

function trackNotFound() {
  if (!document.querySelector('[data-analytics-not-found]')) return;
  let from = 'direct';
  try {
    const referrer = new URL(document.referrer);
    from = referrer.origin === location.origin ? referrer.pathname : referrer.hostname;
  } catch {
  }
  trackEvent('not-found', { path: location.pathname.slice(0, 200), from });
}

export function mountSiteAnalytics() {
  document.addEventListener('click', onClick, { capture: true });
  for (const type of ['play', 'volumechange', 'timeupdate']) document.addEventListener(type, onVideo, { capture: true });
  return onPageLoad(() => {
    trackNotFound();
    return watchReadEnd();
  });
}
