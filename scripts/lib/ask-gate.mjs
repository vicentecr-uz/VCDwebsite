import { randomBytes, timingSafeEqual } from 'node:crypto';

export const PREVIEW_PORTS = [4391, 4392, 4393, 4394, 4395, 4396, 4397, 4398, 4399];
export const ASK_ROUTE = '/api/dev-ask';
const PRIVATE_PROXY = /^(\d{4})\.dev\.vicentecr\.uz$/;
const TUNNEL_HEADERS = ['cf-ray', 'cf-connecting-ip', 'cf-visitor', 'cf-access-jwt-assertion', 'cdn-loop'];

export const newToken = () => randomBytes(32).toString('base64url');

const isLoopback = (address) => /^(?:::ffff:)?127\.\d+\.\d+\.\d+$|^::1$/.test(String(address ?? ''));
const isTailnet = (address) => {
  const [a, b] = String(address).replace(/^::ffff:/, '').split('.').map(Number);
  return (a === 100 && b >= 64 && b <= 127) || String(address).toLowerCase().startsWith('fd7a:115c:a1e0:');
};

function expectedOrigin(host, port) {
  if (host === `localhost:${port}` || host === `127.0.0.1:${port}`) return `http://${host}`;
  return PRIVATE_PROXY.exec(host)?.[1] === String(port) ? `https://${host}` : null;
}

export function gateRefusal({ method, headers, remoteAddress, port }, token) {
  if (method !== 'POST') return 'method';
  if (!isLoopback(remoteAddress)) return 'address';
  if (TUNNEL_HEADERS.some((name) => headers[name] !== undefined)) return 'tunnel';
  const host = String(headers.host ?? '').toLowerCase();
  const origin = expectedOrigin(host, port);
  if (!origin) return 'host';
  const proxied = origin.startsWith('https:');
  const forwarded = String(headers['x-forwarded-for'] ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);
  if (proxied ? !forwarded.length || !forwarded.every((entry) => isTailnet(entry) || isLoopback(entry)) : forwarded.length || headers.forwarded !== undefined) return 'forwarded';
  if (headers.origin !== origin) return 'origin';
  if (headers['sec-fetch-site'] !== undefined && headers['sec-fetch-site'] !== 'same-origin') return 'site';
  if (!/^application\/json(?:;|$)/i.test(String(headers['content-type'] ?? ''))) return 'type';
  if (token === undefined) return null;
  const given = Buffer.from(String(headers['x-vcd-ask'] ?? ''));
  const wanted = Buffer.from(token);
  return given.length === wanted.length && timingSafeEqual(given, wanted) ? null : 'token';
}

export function isPreviewWrite({ method, url, headers }) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method) || !String(url ?? '').startsWith('/api/')) return false;
  const origin = headers.origin;
  if (origin === undefined) return false;
  if (origin === 'null') return true;
  try {
    const from = new URL(origin);
    if (from.host === headers.host) return false;
    return PREVIEW_PORTS.includes(Number(from.port)) || PREVIEW_PORTS.includes(Number(PRIVATE_PROXY.exec(from.host)?.[1]));
  } catch {
    return true;
  }
}
