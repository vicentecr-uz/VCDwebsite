export type AuthoringLease = { id: string; timer: ReturnType<typeof setInterval> | null; active: boolean };

const leaseKey = '__vcdDevAuthoringLease';

export const authoringLease = (
  host: { [leaseKey]?: AuthoringLease } = window as Window & { [leaseKey]?: AuthoringLease },
  random: Pick<Crypto, 'getRandomValues'> & Partial<Pick<Crypto, 'randomUUID'>> = crypto,
) => host[leaseKey] ??= {
  id: `dev-${random.randomUUID?.() ?? Array.from(random.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')}`,
  timer: null,
  active: false,
};
