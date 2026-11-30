import { useEffect, useRef } from 'react';
import { useUnsavedChangesRegistry } from '../features/unsaved/unsavedChangesContext.js';

/**
 * Marks the calling page as holding unsaved edits for as long as `dirty` is
 * true, so the shell-level guard (`UnsavedChangesProvider`) can warn before the
 * operator loses them.
 *
 * What counts as dirty is the page's decision, but the intent is consistent:
 * edits that would be *lost* on navigation. A save in progress is not dirty —
 * it is work being kept, not work at risk.
 *
 * Mount one per editable surface. Outside `UnsavedChangesProvider` (component
 * tests, static-markup probes) the hook is inert rather than throwing, matching
 * how the pages are rendered in isolation elsewhere in the suite.
 */
export function useUnsavedChangesGuard(dirty: boolean): void {
  const registry = useUnsavedChangesRegistry();
  const guardIdRef = useRef<symbol | null>(null);
  if (guardIdRef.current === null) guardIdRef.current = Symbol('unsaved-changes-guard');
  const guardId = guardIdRef.current;
  const setGuardDirty = registry?.setGuardDirty;

  useEffect(() => {
    if (!setGuardDirty) return;
    setGuardDirty(guardId, dirty);
    // Unmount (including a route change that discards the page) withdraws the
    // claim, so a stale guard can never keep the prompt armed.
    return () => setGuardDirty(guardId, false);
  }, [setGuardDirty, guardId, dirty]);
}
