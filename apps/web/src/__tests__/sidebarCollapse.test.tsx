/**
 * Spatial Floating Dock, IT & Admin Drawer, Command Palette, and Mobile Drawer contract.
 *
 * On desktop (`min-width: 861px`) navigation moves into `.spatial-dock` inside
 * `.app-topbar`, holding the 5 core daily operator destinations plus the live
 * event pill, global Command Palette (`Ctrl+K`), and `IT & Admin` drawer button.
 * Below 861px (and during SSR without `matchMedia`) the accessible off-canvas
 * mobile drawer (`MobileAppNav`) remains active.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '../api/client.js';
import { LocaleProvider } from '../i18n/index.js';
import { t } from '../i18n/translations.js';
import { AppShell } from '../App.js';

const VIEWER: SessionUser = {
  id: 'spatial-viewer-1',
  email: 'viewer@printerops.local',
  name: 'Viewer',
  role: 'VIEWER',
};

const RESTRICTED_VIEWER: SessionUser = {
  id: 'spatial-viewer-restricted',
  email: 'desk@printerops.local',
  name: 'Front Desk',
  role: 'VIEWER',
  allowedPages: ['/', '/jobs'],
};

const OWNER: SessionUser = {
  id: 'spatial-owner-1',
  email: 'owner@printerops.local',
  name: 'Owner',
  role: 'OWNER',
};

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    clear: () => values.clear(),
  };
}

let storage: ReturnType<typeof memoryStorage>;

function installBrowserStorage(initial: Record<string, string> = {}) {
  storage = memoryStorage(initial);
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', { localStorage: storage });
  return storage;
}

function installViewport(mode: 'desktop' | 'mobile') {
  const mediaQuery = (query: string) => ({
    matches: mode === 'desktop'
      ? query.includes('min-width: 861px')
      : query.includes('max-width: 860px'),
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
  installBrowserStorage({ 'printops-locale': 'en' });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('spatial floating dock & fallback drawer', () => {
  it('provides localized English and Thai labels for spatial dock, IT drawer, and command palette', () => {
    expect(t('en', 'nav.itMode')).toBe('IT & Admin');
    expect(t('en', 'nav.commandPalette')).toBe('Search / Jump');
    expect(t('en', 'nav.spatial.jobQueue')).toBe('Job Queue');

    expect(t('th', 'nav.itMode')).toBe('โหมด IT');
    expect(t('th', 'nav.commandPalette')).toBe('ค้นหา / ไปหน้า');
    expect(t('th', 'nav.spatial.dashboard')).toBe('ภาพรวม');
    expect(t('th', 'nav.spatial.jobQueue')).toBe('งานพิมพ์');
    expect(t('th', 'nav.spatial.printers')).toBe('เครื่องพิมพ์');
    expect(t('th', 'nav.spatial.paperProfiles')).toBe('โปรไฟล์กระดาษ');
    expect(t('th', 'nav.spatial.templates')).toBe('แบบพิมพ์');
  });

  it('renders the floating dock with 5 daily links, live pill, command palette trigger, and IT drawer toggle on desktop', () => {
    installViewport('desktop');

    const html = renderShell(OWNER);

    expect(html).toContain('class="app-topbar"');
    expect(html).toContain('class="spatial-dock"');
    expect(html).toContain('id="app-nav"');
    expect(html).toContain('href="/jobs"');
    expect(html).toContain('href="/printers"');
    expect(html).toContain('href="/paper-profiles"');
    expect(html).toContain('href="/templates"');
    // Admin routes like /runners live inside IT & Admin drawer rather than the daily dock
    expect(html).not.toContain('href="/runners"');
    expect(html).toContain('spatial-live-pill');
    expect(html).toContain(`aria-label="${t('en', 'nav.commandPalette')}"`);
    expect(html).toContain('aria-label="IT &amp; Admin"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('class="app-header"');
  });

  it('hides the IT & Admin trigger when a restricted viewer has no admin pages', () => {
    installViewport('desktop');

    const html = renderShell(RESTRICTED_VIEWER);

    expect(html).toContain('class="spatial-dock"');
    expect(html).toContain('href="/jobs"');
    expect(html).not.toContain('href="/printers"');
    expect(html).not.toContain('aria-label="IT &amp; Admin"');
    expect(html).toContain(`aria-label="${t('en', 'nav.commandPalette')}"`);
  });

  it('renders plain everyday Thai labels inside the desktop dock', () => {
    installBrowserStorage({ 'printops-locale': 'th' });
    installViewport('desktop');

    const html = renderShell(OWNER);

    expect(html).toContain(t('th', 'nav.spatial.dashboard'));
    expect(html).toContain(t('th', 'nav.spatial.jobQueue'));
    expect(html).toContain(t('th', 'nav.spatial.paperProfiles'));
    expect(html).toContain(t('th', 'nav.spatial.templates'));
    expect(html).toContain(t('th', 'nav.itMode'));
  });

  it('falls back to the mobile drawer header and accessible nav when matchMedia is unavailable or below 861px', () => {
    // SSR / no matchMedia
    const ssrHtml = renderShell(OWNER);
    expect(ssrHtml).toContain('class="app-header"');
    expect(ssrHtml).toContain('aria-controls="app-nav"');
    expect(ssrHtml).toContain('id="app-nav"');
    expect(ssrHtml).not.toContain('class="spatial-dock"');

    // Narrow mobile viewport (<= 860px)
    installViewport('mobile');
    const mobileHtml = renderShell(OWNER);
    expect(mobileHtml).toContain('class="app-header"');
    expect(mobileHtml).toContain('class="nav-toggle"');
    expect(mobileHtml).toContain('inert=""');
    expect(mobileHtml).not.toContain('class="spatial-dock"');
  });
});
