// @vitest-environment jsdom

/**
 * Shell-level unsaved-changes guard.
 *
 * The guard is the single owner of "you are about to lose unsaved work": the
 * native `beforeunload` prompt for reloads, and one shared dialog for in-app
 * link clicks. These checks mount it the way `main.tsx` does — one provider
 * inside the router, pages calling `useUnsavedChangesGuard` — and click real
 * anchors, because the capture-phase interception (stopping the click before
 * the router's own link handler) is the part that is easy to get wrong.
 *
 * Rendering uses `react-dom/client` + `act`, matching `components/Dialog.test.tsx`
 * and the other DOM tests in this suite.
 */

import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard.js';
import {
  guardedNavigationPath,
  type GuardAnchor,
  type GuardClickModifiers,
} from '../features/unsaved/guardNavigation.js';
import { UnsavedChangesProvider } from '../features/unsaved/index.js';
import { t as translate } from '../i18n/translations.js';

const en = (key: string) => translate('en', key);

const PLAIN_CLICK: GuardClickModifiers = {
  button: 0,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
};

/** A page with unsaved edits and a few kinds of link to click. */
function EditorPage({ dirty, onLinkClick }: { dirty: boolean; onLinkClick?: () => void }) {
  useUnsavedChangesGuard(dirty);
  return (
    <div>
      <h1>Editor</h1>
      <Link to="/jobs" onClick={onLinkClick}>Job queue</Link>
      <a href="/jobs" target="_blank" rel="noreferrer">Job queue (new tab)</a>
      <a href="/jobs" download>Download jobs</a>
      <a href="#help">Help</a>
      <a href="https://example.invalid/report">External report</a>
    </div>
  );
}

function OtherPage() {
  const location = useLocation();
  return <h1>Other page: {location.pathname}</h1>;
}

let container: HTMLDivElement | undefined;
let root: Root | undefined;
let localeStore: Map<string, string>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // `index.html` ships `lang="en"`; `LocaleProvider` overwrites it on mount.
  // Start from "no live language" so the stored-preference fallback is the
  // path most checks exercise, and the language suite can set it explicitly.
  document.documentElement.lang = '';
  // The test runtime has no browser storage; the provider reads the persisted
  // language, so it gets the same browser-shaped store the i18n tests stub.
  localeStore = new Map([['printops-locale', 'en']]);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => localeStore.get(key) ?? null,
    setItem: (key: string, value: string) => { localeStore.set(key, value); },
    removeItem: (key: string) => { localeStore.delete(key); },
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  container?.remove();
  document.body.innerHTML = '';
  document.documentElement.lang = '';
  vi.unstubAllGlobals();
  root = undefined;
  container = undefined;
});

function renderShell(dirty: boolean, onLinkClick?: () => void) {
  if (!root) throw new Error('guard test root is not initialized');
  const shell: ReactElement = (
    <MemoryRouter initialEntries={['/editor']}>
      <UnsavedChangesProvider>
        <Routes>
          <Route path="/editor" element={<EditorPage dirty={dirty} onLinkClick={onLinkClick} />} />
          <Route path="/jobs" element={<OtherPage />} />
        </Routes>
      </UnsavedChangesProvider>
    </MemoryRouter>
  );
  act(() => root?.render(shell));
}

function dialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[role="dialog"]');
}

function clickLink(label: string) {
  const link = Array.from(document.querySelectorAll<HTMLAnchorElement>('a'))
    .find((candidate) => candidate.textContent?.trim() === label);
  if (!link) throw new Error(`No link labelled "${label}"`);
  act(() => link.click());
}

function clickButton(label: string) {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
    .find((candidate) => candidate.textContent?.trim() === label);
  if (!button) throw new Error(`No button labelled "${label}"`);
  act(() => button.click());
}

function pressEscape() {
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      bubbles: true,
      cancelable: true,
    }));
  });
}

/** Returns whether the browser would show its native "leave site?" prompt. */
function beforeUnloadPrompted(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('unsaved-changes navigation guard', () => {
  it('lets an internal link navigate when nothing is dirty', () => {
    renderShell(false);

    clickLink('Job queue');

    expect(document.body.textContent).toContain('Other page: /jobs');
    expect(dialog()).toBeNull();
  });

  it('asks before an internal link would abandon a dirty editor', () => {
    renderShell(true);

    clickLink('Job queue');

    const modal = dialog();
    expect(modal).not.toBeNull();
    expect(modal?.getAttribute('aria-modal')).toBe('true');
    expect(modal?.textContent).toContain(en('unsaved.title'));
    expect(modal?.textContent).toContain(en('unsaved.body'));
    // The route did not change: the editor is still what the operator sees.
    expect(document.body.textContent).toContain('Editor');
    expect(document.body.textContent).not.toContain('Other page: /jobs');
  });

  it("still runs the app's own link handler while canceling the navigation", () => {
    // The sidebar's mobile drawer closes itself from the nav link's onClick.
    // Intercepting the click must not swallow that handler, or the operator
    // would face the open drawer again after choosing "Keep editing".
    const onLinkClick = vi.fn();
    renderShell(true, onLinkClick);

    clickLink('Job queue');

    expect(onLinkClick).toHaveBeenCalledTimes(1);
    expect(dialog()).not.toBeNull();
    expect(document.body.textContent).not.toContain('Other page: /jobs');
  });

  it('"keep editing" cancels the navigation and leaves the editor open', () => {
    renderShell(true);
    clickLink('Job queue');

    clickButton(en('unsaved.stay'));

    expect(dialog()).toBeNull();
    expect(document.body.textContent).toContain('Editor');
  });

  it('Escape keeps the operator on the page', () => {
    renderShell(true);
    clickLink('Job queue');

    pressEscape();

    expect(dialog()).toBeNull();
    expect(document.body.textContent).toContain('Editor');
  });

  it('"leave and discard" navigates to the destination that was clicked', () => {
    renderShell(true);
    clickLink('Job queue');

    clickButton(en('unsaved.leave'));

    expect(dialog()).toBeNull();
    expect(document.body.textContent).toContain('Other page: /jobs');
  });

  it('arms the native beforeunload prompt only while an editor is dirty', () => {
    renderShell(false);
    expect(beforeUnloadPrompted()).toBe(false);

    renderShell(true);
    expect(beforeUnloadPrompted()).toBe(true);

    // Saving clears the claim: the prompt must disappear with it.
    renderShell(false);
    expect(beforeUnloadPrompted()).toBe(false);
  });

  it('does not prompt when a page unregisters on unmount', () => {
    renderShell(true);
    expect(beforeUnloadPrompted()).toBe(true);

    if (!root) throw new Error('guard test root is not initialized');
    act(() => root?.unmount());
    root = createRoot(container as HTMLDivElement);

    expect(beforeUnloadPrompted()).toBe(false);
  });
});

describe('guard dialog language', () => {
  function openDialogTitle(): string {
    renderShell(true);
    clickLink('Job queue');
    return dialog()?.querySelector('.ui-dialog-title')?.textContent ?? '';
  }

  it('follows the live document language when the stored preference is stale', () => {
    // Storage writes may be blocked (private mode, locked-down WebView), so the
    // preference can lag behind the language the UI is actually showing.
    localStorage.setItem('printops-locale', 'th');
    document.documentElement.lang = 'en';

    expect(openDialogTitle()).toBe(en('unsaved.title'));
  });

  it('follows the live document language when storage cannot be read at all', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('storage blocked'); },
      setItem: () => { throw new Error('storage blocked'); },
      removeItem: () => {},
    });
    document.documentElement.lang = 'th';

    expect(openDialogTitle()).toBe(translate('th', 'unsaved.title'));
  });

  it('falls back to the stored preference before a language provider has run', () => {
    document.documentElement.lang = '';
    localStorage.setItem('printops-locale', 'th');

    expect(openDialogTitle()).toBe(translate('th', 'unsaved.title'));
  });

  it('falls back to the shell default (Thai) when no source says otherwise', () => {
    document.documentElement.lang = '';
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    });

    expect(openDialogTitle()).toBe(translate('th', 'unsaved.title'));
  });
});

describe('which link clicks the guard owns', () => {
  const CURRENT = 'http://localhost:3000/paper-profiles';
  const internal: GuardAnchor = {
    href: 'http://localhost:3000/jobs',
    rawHref: '/jobs',
    target: null,
    download: false,
    rel: null,
  };

  it('returns the in-app path for a plain same-origin link', () => {
    expect(guardedNavigationPath(internal, PLAIN_CLICK, CURRENT)).toBe('/jobs');
    expect(guardedNavigationPath(
      { ...internal, href: 'http://localhost:3000/jobs?status=FAILED#top', rawHref: '/jobs?status=FAILED#top' },
      PLAIN_CLICK,
      CURRENT,
    )).toBe('/jobs?status=FAILED#top');
  });

  it('leaves external destinations, downloads and new tabs to the browser', () => {
    expect(guardedNavigationPath(
      { ...internal, href: 'https://example.invalid/report', rawHref: 'https://example.invalid/report' },
      PLAIN_CLICK,
      CURRENT,
    )).toBeNull();
    expect(guardedNavigationPath(
      { ...internal, href: 'http://localhost:4000/jobs', rawHref: 'http://localhost:4000/jobs' },
      PLAIN_CLICK,
      CURRENT,
    )).toBeNull();
    expect(guardedNavigationPath({ ...internal, download: true }, PLAIN_CLICK, CURRENT)).toBeNull();
    expect(guardedNavigationPath({ ...internal, target: '_blank' }, PLAIN_CLICK, CURRENT)).toBeNull();
    expect(guardedNavigationPath({ ...internal, rel: 'external' }, PLAIN_CLICK, CURRENT)).toBeNull();
    expect(guardedNavigationPath(
      { ...internal, href: 'mailto:ops@example.invalid', rawHref: 'mailto:ops@example.invalid' },
      PLAIN_CLICK,
      CURRENT,
    )).toBeNull();
  });

  it('does not treat in-page anchors or the current route as navigation away', () => {
    expect(guardedNavigationPath({ ...internal, href: `${CURRENT}#help`, rawHref: '#help' }, PLAIN_CLICK, CURRENT)).toBeNull();
    expect(guardedNavigationPath(
      { ...internal, href: `${CURRENT}#help`, rawHref: '/paper-profiles#help' },
      PLAIN_CLICK,
      CURRENT,
    )).toBeNull();
    expect(guardedNavigationPath(
      { ...internal, href: CURRENT, rawHref: '/paper-profiles' },
      PLAIN_CLICK,
      CURRENT,
    )).toBeNull();
  });

  it('defers to the operator on modified and non-primary clicks', () => {
    for (const click of [
      { ...PLAIN_CLICK, metaKey: true },
      { ...PLAIN_CLICK, ctrlKey: true },
      { ...PLAIN_CLICK, shiftKey: true },
      { ...PLAIN_CLICK, altKey: true },
      { ...PLAIN_CLICK, button: 1 },
      { ...PLAIN_CLICK, button: 2 },
    ]) {
      expect(guardedNavigationPath(internal, click, CURRENT)).toBeNull();
    }
    // `target="_self"` is still a navigation in this window.
    expect(guardedNavigationPath({ ...internal, target: '_self' }, PLAIN_CLICK, CURRENT)).toBe('/jobs');
  });
});
