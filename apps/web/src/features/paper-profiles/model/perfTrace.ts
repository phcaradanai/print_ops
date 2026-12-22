/**
 * Selection-latency tracing for the paper-profile studio.
 *
 * TEMPORARY PROFILING HOOK. It answers "where does a selection change spend its
 * time?" with `performance.mark` / `performance.measure` spans around the tree
 * that re-renders on a selection change: the pointerdown handler, the canvas,
 * the layer rail, the inspector's field-card list, the properties panel and the
 * geometry inspector, plus the commit point that closes the cycle.
 *
 * Compiled out of normal production builds: the flag is `import.meta.env.DEV`
 * or an explicit `VITE_PP_PERF=1` build (vite replaces both statically, so the
 * calls are dead code without it). Re-run the breakdown with:
 *
 *   VITE_PP_PERF=1 npm run build -w apps/web
 *   PERF_MATRIX=1 PERF_PROFILE=1 npx playwright test apps/web/e2e/paper-profile-perf.spec.ts --workers=1 -g "selection cost breakdown"
 */

const ENABLED: boolean = Boolean(import.meta.env.DEV || import.meta.env.VITE_PP_PERF === '1');

export const PERF_TRACE_ENABLED: boolean = ENABLED;

export interface PerfTraceEntry {
  /** Span name, e.g. `PaperCanvas`. */
  name: string;
  /** `performance.now()` at which the span started. */
  start: number;
  durationMs: number;
}

export interface PerfCycle {
  /** The pointerdown that started the cycle. */
  downAt: number;
  entries: PerfTraceEntry[];
  /** How many times a memoised subtree actually rendered during the cycle. */
  counts: Record<string, number>;
  /** When React finished committing (set by the layout effect that closes it). */
  commitAt: number | null;
}

interface PerfSpan {
  name: string;
  start: number;
  durationMs: number;
}

interface PerfStore {
  cycles: PerfCycle[];
  active: PerfCycle | null;
  spans: PerfSpan[];
}

function store(): PerfStore | null {
  if (!ENABLED || typeof window === 'undefined') return null;
  const scope = window as unknown as { __ppPerf?: PerfStore };
  if (!scope.__ppPerf) scope.__ppPerf = { cycles: [], active: null, spans: [] };
  return scope.__ppPerf;
}

/** Opens a cycle at the pointerdown of a selection gesture; a stale open cycle is dropped. */
export function perfBeginCycle(): void {
  const bag = store();
  if (!bag) return;
  const cycle: PerfCycle = { downAt: performance.now(), entries: [], counts: {}, commitAt: null };
  bag.cycles.push(cycle);
  bag.active = cycle;
  try { performance.mark('pp:cycle:start'); } catch { /* mark buffer unavailable */ }
}

/** Closes the open cycle once React has committed every DOM mutation. */
export function perfEndCycle(): void {
  const bag = store();
  if (!bag || !bag.active) return;
  bag.active.commitAt = performance.now();
  bag.active = null;
  try {
    performance.mark('pp:cycle:end');
    performance.measure('pp:cycle', 'pp:cycle:start', 'pp:cycle:end');
  } catch { /* mark buffer unavailable */ }
}

/** Starts a render span; returns the start timestamp (0 when tracing is off). */
export function perfBegin(name: string): number {
  if (!ENABLED) return 0;
  try { performance.mark('pp:' + name + ':start'); } catch { /* mark buffer unavailable */ }
  return performance.now();
}

/** Ends a render span and attributes it to the open cycle, if there is one. */
export function perfEnd(name: string, start: number): void {
  if (!ENABLED || start === 0) return;
  const now = performance.now();
  try {
    performance.mark('pp:' + name + ':end');
    performance.measure('pp:' + name, 'pp:' + name + ':start', 'pp:' + name + ':end');
  } catch { /* mark buffer unavailable */ }
  const bag = store();
  if (!bag || !bag.active) return;
  bag.active.entries.push({ name, start, durationMs: now - start });
}

/** Counts a real render of a memoised component inside the open cycle. */
export function perfBump(name: string): void {
  const bag = store();
  if (!bag || !bag.active) return;
  bag.active.counts[name] = (bag.active.counts[name] ?? 0) + 1;
}

/** Records a span that may happen outside a render cycle (e.g. scrollIntoView). */
export function perfSpan(name: string, start: number): void {
  if (!ENABLED || start === 0) return;
  const bag = store();
  if (!bag) return;
  bag.spans.push({ name, start, durationMs: performance.now() - start });
}

declare global {
  interface Window {
    __ppPerf?: PerfStore;
  }
}
