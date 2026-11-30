import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Dialog, Inline, Text } from '../../components/ui/index.js';
import { t as translate, type Locale } from '../../i18n/translations.js';
import { guardedNavigationPath } from './guardNavigation.js';
import { UnsavedChangesContext } from './unsavedChangesContext.js';

/**
 * Language for the guard dialog, resolved at open time.
 *
 * The shell-level dialog sits *outside* `LocaleProvider` on purpose — the
 * provider is mounted in `main.tsx` around `<App />`, while `LocaleProvider`
 * lives inside `App.tsx` — so it cannot read the locale context. Two sources,
 * in order:
 *
 *  1. `document.documentElement.lang`, which `i18n/locale.tsx` keeps in sync
 *     with the mounted provider. This is the *live* language: it is right even
 *     when `localStorage` writes are blocked and the stored preference is stale.
 *  2. The persisted `printops-locale` preference (same key `i18n/locale.tsx`
 *     writes), for the first paint before any provider effect has run.
 */
const LOCALE_STORAGE_KEY = 'printops-locale';

function asLocale(value: string | null | undefined): Locale | null {
  const tag = value?.trim().slice(0, 2).toLowerCase();
  return tag === 'en' || tag === 'th' ? tag : null;
}

function resolveDialogLocale(): Locale {
  const live = typeof document === 'undefined' ? null : asLocale(document.documentElement.lang);
  if (live) return live;
  try {
    return asLocale(localStorage.getItem(LOCALE_STORAGE_KEY)) ?? 'th';
  } catch {
    // Storage unavailable (private mode, SSR): the shell's default is Thai.
    return 'th';
  }
}

/** The element a click landed on, when it is one (text nodes and SVG hits are not). */
function elementTarget(event: MouseEvent): Element | null {
  return event.target instanceof Element ? event.target : null;
}

/**
 * One owner for "you are about to lose unsaved work".
 *
 * Mounted once inside the router: it needs `useNavigate` to complete a
 * confirmed "leave". While any mounted guard reports dirty it:
 *
 *  - arms the native `beforeunload` prompt (reload, tab close, typed URL), and
 *  - intercepts a plain left click on an internal `<a href>` during the capture
 *    phase — before the router's own link handler sees it — and asks with the
 *    shared `Dialog` instead.
 *
 * "Keep editing" (also Escape and the close control) cancels and leaves the
 * route untouched. "Leave and discard" navigates to the clicked path; the page
 * that owned the dirty state unmounts, which is what discards the edit.
 */
export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const dirtyGuards = useRef(new Set<symbol>());
  const [dirty, setDirty] = useState(false);
  const [pendingPath, setPendingPath] = useState<string | null>(null);
  // Resolved on every render, which is what makes the dialog follow a language
  // change made while the page was already open.
  const locale = resolveDialogLocale();

  const setGuardDirty = useCallback((guardId: symbol, nextDirty: boolean) => {
    const guards = dirtyGuards.current;
    if (guards.has(guardId) === nextDirty) return;
    if (nextDirty) guards.add(guardId);
    else guards.delete(guardId);
    setDirty(guards.size > 0);
  }, []);

  // Native prompt for the navigations no script can ask about: reload, tab
  // close, a typed address. Browsers show their own wording; the dialog below
  // is for in-app links only.
  useEffect(() => {
    if (!dirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [dirty]);

  // In-app navigation. Capture phase on `document`, so the click is judged
  // before the router's link handler runs. Only `preventDefault` is used — not
  // `stopPropagation`: React Router's `<Link>` skips its own navigation when the
  // event is already default-prevented, while the shell's own handlers still run
  // (the mobile drawer closes itself on a nav-link click, and the operator must
  // find it closed whether they then stay or leave).
  useEffect(() => {
    if (!dirty) return;
    const interceptClick = (event: MouseEvent) => {
      // A page handler (menu item, custom button) already decided this click.
      if (event.defaultPrevented) return;
      const clicked = elementTarget(event);
      const anchor = clicked?.closest('a[href]');
      if (!(anchor instanceof HTMLAnchorElement)) return;

      const path = guardedNavigationPath(
        {
          href: anchor.href,
          rawHref: anchor.getAttribute('href'),
          target: anchor.getAttribute('target'),
          download: anchor.hasAttribute('download'),
          rel: anchor.getAttribute('rel'),
        },
        event,
        window.location.href,
      );
      if (path === null) return;

      event.preventDefault();
      setPendingPath(path);
    };
    document.addEventListener('click', interceptClick, true);
    return () => document.removeEventListener('click', interceptClick, true);
  }, [dirty]);

  // A save that finishes while the dialog is open removes the reason to ask.
  useEffect(() => {
    if (!dirty) setPendingPath(null);
  }, [dirty]);

  const stay = useCallback(() => setPendingPath(null), []);
  const leave = useCallback(() => {
    const target = pendingPath;
    setPendingPath(null);
    if (target !== null) navigate(target);
  }, [navigate, pendingPath]);

  // Stable identity: opening the dialog must not re-render the entire routed
  // application (the canvas editor is expensive and not memoised).
  const registry = useMemo(() => ({ setGuardDirty }), [setGuardDirty]);

  return (
    <UnsavedChangesContext.Provider value={registry}>
      {children}
      <Dialog
        open={dirty && pendingPath !== null}
        onClose={stay}
        title={translate(locale, 'unsaved.title')}
        closeLabel={translate(locale, 'common.close')}
        // Leaving by accident is the exact failure this dialog prevents, so
        // dismissal has to be explicit: no backdrop click, Escape = stay.
        dismissOnBackdrop={false}
        footer={
          <Inline gap="sm">
            <Button variant="secondary" onClick={stay}>
              {translate(locale, 'unsaved.stay')}
            </Button>
            <Button variant="danger" onClick={leave}>
              {translate(locale, 'unsaved.leave')}
            </Button>
          </Inline>
        }
      >
        <Text>{translate(locale, 'unsaved.body')}</Text>
      </Dialog>
    </UnsavedChangesContext.Provider>
  );
}
