/**
 * Collapsible desktop sidebar — state + semantics contract.
 *
 * The rail preference is a persisted boolean, and the collapsed modifier must
 * never reach the shell outside the desktop rail breakpoint (the drawer owns
 * navigation below it). Both are small pure helpers in App.tsx, so they are
 * tested directly rather than through a mocked viewport; the markup check at the
 * end renders the real shell once to prove the toggle is a named, focusable
 * button with `aria-expanded` rather than a decorative div.
 *
 * The unit-test runtime has no browser store, so each test installs a
 * browser-shaped `window`/`localStorage` pair (the pattern `unsavedChanges` and
 * `pageState` already use) and the helpers fall back exactly as they do in a
 * private-mode browser.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '../api/client.js';
import { LocaleProvider } from '../i18n/index.js';
import { t } from '../i18n/translations.js';
import {
  AppShell,
  NAV_COLLAPSED_STORAGE_KEY,
  appShellClassName,
  readNavCollapsed,
  writeNavCollapsed,
} from '../App.js';

const VIEWER: SessionUser = {
  id: 'sidebar-viewer-1',
  email: 'viewer@printerops.local',
  name: 'Viewer',
  role: 'VIEWER',
};

/** Sees the collapsible Settings & Admin group as well as the operations group. */
const OWNER: SessionUser = {
  id: 'sidebar-owner-1',
  email: 'owner@printerops.local',
  name: 'Owner',
  role: 'OWNER',
};

/** Minimal `Storage` stand-in: `getItem`/`setItem`/`clear`, nothing else. */
function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    clear: () => values.clear(),
    read: (key: string) => values.get(key) ?? null,
  };
}

let storage: ReturnType<typeof memoryStorage>;

/**
 * Give the module the browser surfaces it probes: `window.localStorage` for the
 * preference, bare `localStorage` for the locale, and no `matchMedia` (so the
 * shell renders the expanded layout unless a test installs a desktop viewport).
 */
function installBrowserStorage(initial: Record<string, string> = {}) {
  storage = memoryStorage(initial);
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', { localStorage: storage });
  return storage;
}

/**
 * Pretend the render is happening in the desktop rail (>=861px) so a persisted
 * collapse turns into the collapsed markup. The server never has this, which is
 * why the tests above assert the expanded fallback separately.
 */
function installDesktopViewport() {
  const mediaQuery = (query: string) => ({
    matches: query.includes('min-width: 861px'),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  });
  vi.stubGlobal('window', { localStorage: storage, matchMedia: mediaQuery });
}

function renderShell(user: SessionUser = VIEWER): string {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={['/']}>
      <LocaleProvider>
        <AppShell user={user} onLogout={() => {}} />
      </LocaleProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  // The dashboard defaults to Thai; these assertions read English labels.
  installBrowserStorage({ 'printops-locale': 'en' });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('rail collapse preference', () => {
  it('defaults to expanded when nothing has been stored', () => {
    expect(readNavCollapsed()).toBe(false);
    expect(readNavCollapsed(memoryStorage())).toBe(false);
    expect(readNavCollapsed(null)).toBe(false);
  });

  it('persists the choice under printops-nav-collapsed and reads it back', () => {
    expect(NAV_COLLAPSED_STORAGE_KEY).toBe('printops-nav-collapsed');

    writeNavCollapsed(true);
    expect(storage.read('printops-nav-collapsed')).toBe('true');
    expect(readNavCollapsed()).toBe(true);

    writeNavCollapsed(false);
    expect(storage.read('printops-nav-collapsed')).toBe('false');
    expect(readNavCollapsed()).toBe(false);
  });

  it('treats any value other than the literal true as expanded', () => {
    for (const stored of ['1', 'TRUE', 'yes', 'collapsed', '']) {
      expect(readNavCollapsed(memoryStorage({ 'printops-nav-collapsed': stored })), stored).toBe(false);
    }
    expect(readNavCollapsed(memoryStorage({ 'printops-nav-collapsed': 'true' }))).toBe(true);
  });

  it('survives storage that cannot be read or written', () => {
    const unreadable = {
      getItem: () => {
        throw new Error('storage denied');
      },
    };
    const unwritable = {
      setItem: () => {
        throw new Error('quota exceeded');
      },
    };

    expect(readNavCollapsed(unreadable)).toBe(false);
    expect(() => writeNavCollapsed(true, unwritable)).not.toThrow();
  });

  it('maps the preference to the shell class the CSS overrides key off', () => {
    expect(appShellClassName(false)).toBe('app-shell');
    expect(appShellClassName(true)).toBe('app-shell app-shell--nav-collapsed');
  });
});

describe('collapse toggle semantics', () => {
  it('has a localised label for both directions in English and Thai', () => {
    expect(t('en', 'nav.menu.collapse')).toBe('Collapse navigation menu');
    expect(t('en', 'nav.menu.expand')).toBe('Expand navigation menu');
    // Thai copy exists for both direction labels (the default runtime locale).
    expect(t('th', 'nav.menu.collapse')).not.toBe('nav.menu.collapse');
    expect(t('th', 'nav.menu.expand')).not.toBe('nav.menu.expand');
    expect(t('th', 'nav.menu.collapse')).not.toBe(t('en', 'nav.menu.collapse'));
  });

  it('renders a real button that controls the nav and reports the expanded state', () => {
    const html = renderShell();

    expect(html).toContain('class="nav-collapse-toggle"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-controls="app-nav"');
    expect(html).toContain('aria-label="Collapse navigation menu"');
    expect(html).toContain('title="Collapse navigation menu"');
    // Expanded is the default shell: no collapsed modifier on <div class="app-shell">.
    expect(html).toContain('class="app-shell"');
    expect(html).not.toContain('app-shell--nav-collapsed');
    // Session actions keep their visible labels in the expanded card.
    expect(html).toContain('class="session-action-label"');
    expect(html).toContain(t('en', 'common.signOut'));
  });

  it('keeps the group name in the collapsed admin toggle label', () => {
    storage.setItem('printops-nav-collapsed', 'true');
    installDesktopViewport();

    const html = renderShell(OWNER);

    expect(html).toContain('class="app-shell app-shell--nav-collapsed"');
    // The rail control flips to "expand", and links keep their title-based names.
    expect(html).toContain('aria-label="Expand navigation menu"');
    expect(html).toContain('title="Job Queue"');
    expect(html).toContain('aria-label="Sign out"');
    // The admin group label is hidden in the rail, so the accessible name must
    // combine the group with the action instead of being just "Expand admin
    // section" (React escapes the ampersand in the attribute).
    expect(html).toContain('aria-label="Settings &amp; Admin — Expand admin section"');
  });

  it('keeps the drawer layout expanded even when the stored preference is collapsed', () => {
    storage.setItem('printops-nav-collapsed', 'true');

    // No desktop viewport (no matchMedia) means no rail to collapse: the shell
    // must fall back to the full layout rather than hide its navigation behind
    // an icon rail it cannot render.
    const html = renderShell();

    expect(html).toContain('class="app-shell"');
    expect(html).not.toContain('app-shell--nav-collapsed');
    expect(html).toContain('aria-expanded="true"');
  });
});
