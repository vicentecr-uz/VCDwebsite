import { test, expect } from 'bun:test';
import { webcrypto } from 'node:crypto';
import { authoringLease } from '../../src/lib/devAuthoringLease';

test('Edit mode creates and reuses its authoring lease on HTTP LAN origins', () => {
  const window = {};
  const lanCrypto = { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) } as Pick<Crypto, 'getRandomValues'>;
  const lease = authoringLease(window, lanCrypto);
  expect(lease.id).toMatch(/^dev-[0-9a-f]{32}$/);
  expect(lease.active).toBe(false);
  expect(authoringLease(window, lanCrypto)).toBe(lease);
  expect(authoringLease({}, lanCrypto).id).not.toBe(lease.id);
});

test('secure origins retain native UUID authoring lease IDs', () => {
  const lease = authoringLease({}, { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) as Crypto['getRandomValues'], randomUUID: () => 'native-uuid' as `${string}-${string}-${string}-${string}-${string}` });
  expect(lease.id).toBe('dev-native-uuid');
});
