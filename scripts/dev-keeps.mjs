import { existsSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.astro': 'text/plain; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.tsx': 'text/plain; charset=utf-8',
  '.swift': 'text/plain; charset=utf-8',
};

export function resolveKeepsDir(override) {
  if (override) return path.resolve(override);
  if (process.env.KEEPS_DIR) return path.resolve(process.env.KEEPS_DIR);
  return path.join(os.homedir(), 'Developer', 'keeps');
}

export function isSafeKeepId(id) {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,120}$/.test(id) && !id.includes('..');
}

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

const ALLOWED_ENTRY_FILES = new Set(['thumb.png', 'thumb-mobile.png', 'demo.mp4', 'demo.webm', 'demo.mov']);

export function isLoopbackAddress(address) {
  return !address || LOOPBACK_ADDRESSES.has(address);
}

export function isLoopbackHost(hostHeader) {
  if (!hostHeader) return true;
  const normalized = String(hostHeader).trim().toLowerCase();
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(normalized);
}

export function isAllowedKeepAsset(relPath) {
  const normalized = relPath.replace(/^\/+/, '');
  return normalized === 'live' || normalized.startsWith('live/') || ALLOWED_ENTRY_FILES.has(normalized);
}

export function handleKeepsRequest(req, res, keepsDir = resolveKeepsDir()) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const parsed = new URL(req.url || '/', 'http://localhost');
  let pathname;
  try {
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    res.statusCode = 400;
    res.end('Bad Request');
    return true;
  }

  const isIndex = pathname === '/dev/keeps/index.json';
  const isEntry = pathname.startsWith('/dev/keeps/entries/');
  if (!isIndex && !isEntry) return false;

  if (!isLoopbackAddress(req.socket?.remoteAddress) || !isLoopbackHost(req.headers?.host)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return true;
  }

  if (isIndex) {
    const indexPath = path.join(keepsDir, 'index.json');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (!existsSync(indexPath)) {
      res.statusCode = 200;
      res.end(JSON.stringify({ version: 1, count: 0, projects: [], tags: [], entries: [], available: false }));
      return true;
    }
    try {
      const data = JSON.parse(readFileSync(indexPath, 'utf8'));
      res.statusCode = 200;
      res.end(JSON.stringify({ ...data, available: true }));
    } catch {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: 'Invalid Keeps index.json', available: false, entries: [] }));
    }
    return true;
  }

  const rest = pathname.slice('/dev/keeps/entries/'.length);
  const parts = rest.split('/').filter((segment) => segment.length > 0);
  const id = parts[0];
  if (!isSafeKeepId(id)) {
    res.statusCode = 400;
    res.end('Bad Keep id');
    return true;
  }

  const entryRoot = path.resolve(keepsDir, 'entries', id);
  const rel = parts.slice(1).join('/') || 'live/index.html';
  const resolved = path.resolve(entryRoot, rel);
  if (resolved !== entryRoot && !resolved.startsWith(`${entryRoot}${path.sep}`)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return true;
  }

  const relativeToEntry = path.relative(entryRoot, resolved).split(path.sep).join('/');
  if (!isAllowedKeepAsset(relativeToEntry)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return true;
  }

  let target = resolved;
  if (existsSync(target) && statSync(target).isDirectory()) {
    target = path.join(target, 'index.html');
  }
  if (!existsSync(target) || statSync(target).isDirectory()) {
    res.statusCode = 404;
    res.end('Not found');
    return true;
  }

  const ext = path.extname(target).toLowerCase();
  res.setHeader('Content-Type', MIME_BY_EXT[ext] ?? 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  res.statusCode = 200;
  res.end(req.method === 'HEAD' ? undefined : readFileSync(target));
  return true;
}

export function devKeeps(overrideDir) {
  return {
    name: 'vcd-dev-keeps',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (handleKeepsRequest(req, res, resolveKeepsDir(overrideDir))) return;
        next();
      });
    },
  };
}
