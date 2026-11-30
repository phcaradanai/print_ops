import { createContext, useContext } from 'react';

/**
 * Handle the provider gives each mounted guard. The `guardId` is why several
 * editable surfaces (or a remount under React StrictMode) can register and
 * unregister without one clearing another's dirty flag.
 */
export interface UnsavedChangesRegistry {
  setGuardDirty: (guardId: symbol, dirty: boolean) => void;
}

export const UnsavedChangesContext = createContext<UnsavedChangesRegistry | null>(null);

/**
 * Registry lookup used by `useUnsavedChangesGuard`.
 *
 * Deliberately tolerant of a missing provider: the provider is mounted once by
 * the application shell (`main.tsx`), while feature pages are also rendered on
 * their own in component tests and static-markup probes. Without a provider a
 * page simply has no navigation guard — it must not crash.
 */
export function useUnsavedChangesRegistry(): UnsavedChangesRegistry | null {
  return useContext(UnsavedChangesContext);
}
