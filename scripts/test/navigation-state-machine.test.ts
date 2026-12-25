import assert from 'node:assert/strict';
import test from 'node:test';

type Phase = 'idle' | 'preparing' | 'swapped' | 'awaiting-transition-end';

type NavState = {
  phase: Phase;
  navId: number;
  veilUp: boolean;
  hasTransition: boolean;
  pendingReveal: boolean;
  activeTransitions: number;
  unclosedStarts: number;
};

type NavEvent =
  | 'start-veil'
  | 'start-view-transition'
  | 'before-swap'
  | 'page-load'
  | 'transition-end'
  | 'abort';

const INITIAL: NavState = {
  phase: 'idle',
  navId: 0,
  veilUp: false,
  hasTransition: false,
  pendingReveal: false,
  activeTransitions: 0,
  unclosedStarts: 0,
};

function step(state: NavState, event: NavEvent): NavState | null {
  switch (event) {
    case 'start-veil':
    case 'start-view-transition': {
      const nextId = state.navId + 1;
      const cleanedTransitions = state.hasTransition ? state.activeTransitions - 1 : state.activeTransitions;
      const closedPrevious = state.phase !== 'idle' ? state.unclosedStarts - 1 : state.unclosedStarts;
      const isTransition = event === 'start-view-transition';
      return {
        phase: 'preparing',
        navId: nextId,
        veilUp: !isTransition,
        hasTransition: isTransition,
        pendingReveal: false,
        activeTransitions: cleanedTransitions + (isTransition ? 1 : 0),
        unclosedStarts: closedPrevious + 1,
      };
    }
    case 'before-swap': {
      if (state.phase !== 'preparing') return null;
      return { ...state, phase: 'swapped' };
    }
    case 'page-load': {
      if (state.phase !== 'swapped') return null;
      if (state.hasTransition) {
        return { ...state, phase: 'awaiting-transition-end', pendingReveal: true };
      }
      return {
        ...state,
        phase: 'idle',
        veilUp: false,
        pendingReveal: false,
        unclosedStarts: state.unclosedStarts - 1,
      };
    }
    case 'transition-end': {
      if (state.phase !== 'awaiting-transition-end') return null;
      return {
        ...state,
        phase: 'idle',
        veilUp: false,
        hasTransition: false,
        pendingReveal: false,
        activeTransitions: state.activeTransitions - 1,
        unclosedStarts: state.unclosedStarts - 1,
      };
    }
    case 'abort': {
      if (state.phase !== 'preparing') return null;
      return {
        ...state,
        phase: 'idle',
        veilUp: false,
        hasTransition: false,
        pendingReveal: false,
        activeTransitions: state.hasTransition ? state.activeTransitions - 1 : state.activeTransitions,
        unclosedStarts: state.unclosedStarts - 1,
      };
    }
  }
}

const EVENTS: readonly NavEvent[] = [
  'start-veil',
  'start-view-transition',
  'before-swap',
  'page-load',
  'transition-end',
  'abort',
];

const keyOf = (s: NavState) => `${s.phase}|${s.veilUp}|${s.hasTransition}|${s.pendingReveal}|${s.activeTransitions}|${s.unclosedStarts}`;

test('exhaustive BFS up to depth 6 upholds navigation, veil, and single-transition invariants', () => {
  const MAX_DEPTH = 6;
  const visited = new Set<string>([keyOf(INITIAL)]);
  const queue: Array<{ state: NavState; depth: number; trace: NavEvent[] }> = [
    { state: INITIAL, depth: 0, trace: [] },
  ];
  let exploredTransitions = 0;

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.depth >= MAX_DEPTH) continue;

    for (const event of EVENTS) {
      const next = step(current.state, event);
      if (!next) continue;
      exploredTransitions += 1;
      const trace = [...current.trace, event];

      assert.ok(next.activeTransitions >= 0 && next.activeTransitions <= 1, `activeTransitions=${next.activeTransitions} at ${trace.join(' -> ')}`);
      assert.ok(next.unclosedStarts >= 0 && next.unclosedStarts <= 1, `unclosedStarts=${next.unclosedStarts} at ${trace.join(' -> ')}`);
      if (next.phase === 'idle') {
        assert.equal(next.veilUp, false, `veil stuck up at idle after ${trace.join(' -> ')}`);
        assert.equal(next.hasTransition, false, `transition leaked at idle after ${trace.join(' -> ')}`);
        assert.equal(next.pendingReveal, false, `pendingReveal leaked at idle after ${trace.join(' -> ')}`);
        assert.equal(next.activeTransitions, 0, `activeTransitions != 0 at idle after ${trace.join(' -> ')}`);
        assert.equal(next.unclosedStarts, 0, `unclosedStarts != 0 at idle after ${trace.join(' -> ')}`);
      }

      const key = keyOf(next);
      if (!visited.has(key)) {
        visited.add(key);
        queue.push({ state: next, depth: current.depth + 1, trace });
      }
    }
  }

  assert.ok(visited.size >= 5, `expected at least 5 reachable states, got ${visited.size}`);
  assert.ok(exploredTransitions >= 15, `expected broad state exploration, got ${exploredTransitions}`);
});
