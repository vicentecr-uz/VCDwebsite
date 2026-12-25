import { expect, test } from 'bun:test';
import { gateRefusal, isPreviewWrite } from '../lib/ask-gate.mjs';

const token = 'a'.repeat(43);
const local = { host: 'localhost:4321', origin: 'http://localhost:4321', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'x-vcd-ask': token };
const tailnet = { ...local, host: '4321.dev.vicentecr.uz', origin: 'https://4321.dev.vicentecr.uz', 'x-forwarded-for': '100.68.1.2' };
const ask = (headers, rest = {}) => gateRefusal({ method: 'POST', headers, remoteAddress: '127.0.0.1', port: 4321, own: ['127.0.0.1', '100.68.1.2'], ...rest }, token);

test('the editor in a browser on this Mac may ask, directly or through the private address', () => {
  expect(ask(local)).toBeNull();
  expect(ask({ ...local, host: '127.0.0.1:4321', origin: 'http://127.0.0.1:4321' })).toBeNull();
  expect(ask(tailnet, { remoteAddress: '::ffff:127.0.0.1' })).toBeNull();
});

test.each([
  ['another site', { ...local, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, 'origin'],
  ['another port on this Mac', { ...local, origin: 'http://localhost:4391', 'sec-fetch-site': 'same-site' }, 'origin'],
  ['a sandboxed frame', { ...local, origin: 'null' }, 'origin'],
  ['no origin', { ...local, origin: undefined }, 'origin'],
  ['a rebound domain', { ...local, host: 'evil.example:4321', origin: 'http://evil.example:4321' }, 'host'],
  ['the online editor', { ...local, host: '127.0.0.1:4321', origin: 'https://edit.vicentecr.uz' }, 'origin'],
  ['the phone tunnel', { ...local, host: 'preview-4321.vicentecr.uz', origin: 'https://preview-4321.vicentecr.uz' }, 'host'],
  ['a tunnel that rewrites the host', { ...local, 'cf-ray': '1' }, 'tunnel'],
  ['another preview behind the proxy', { ...tailnet, host: '4391.dev.vicentecr.uz', origin: 'https://4391.dev.vicentecr.uz' }, 'host'],
  ['a proxied stranger', { ...tailnet, 'x-forwarded-for': '192.168.1.20' }, 'forwarded'],
  ['another device on the private network', { ...tailnet, 'x-forwarded-for': '100.68.1.3' }, 'forwarded'],
  ['a stranger hiding behind a private address', { ...tailnet, 'x-forwarded-for': '100.68.1.2, 8.8.8.8' }, 'forwarded'],
  ['a proxy that hides the caller', { ...tailnet, 'x-forwarded-for': undefined }, 'forwarded'],
  ['an unknown proxy in front of localhost', { ...local, 'x-forwarded-for': '100.68.1.2' }, 'forwarded'],
  ['a plain form post', { ...local, 'content-type': 'text/plain' }, 'type'],
  ['no token', { ...local, 'x-vcd-ask': undefined }, 'token'],
  ['a wrong token', { ...local, 'x-vcd-ask': 'b'.repeat(43) }, 'token'],
])('refuses %s', (_name, headers, reason) => {
  expect(ask(headers)).toBe(reason);
});

test('refuses other machines and other methods', () => {
  expect(ask(local, { remoteAddress: '192.168.1.20' })).toBe('address');
  expect(ask(local, { method: 'GET' })).toBe('method');
});

test('a requested change cannot write to the editor that is showing it', () => {
  const write = (origin, host = 'localhost:4321') => isPreviewWrite({ method: 'POST', url: '/api/publish', headers: { origin, host } });
  expect(write('http://localhost:4391')).toBe(true);
  expect(write('https://4392.dev.vicentecr.uz', '4321.dev.vicentecr.uz')).toBe(true);
  expect(write('null')).toBe(true);
  expect(write('http://localhost:4321')).toBe(false);
  expect(write('https://edit.vicentecr.uz', '127.0.0.1:4830')).toBe(false);
});
