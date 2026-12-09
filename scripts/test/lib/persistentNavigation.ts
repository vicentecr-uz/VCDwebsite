import { swapFunctions } from 'astro/virtual-modules/transitions-swap-functions.js';

export { swapFunctions };

export async function loadPersistentNavigation(mockModule: (path: string, factory: () => object) => void) {
  mockModule('astro:transitions/client', () => ({ swapFunctions }));
  return (await import('../../../src/scripts/persistentNavigation')).installPersistentNavigation;
}
