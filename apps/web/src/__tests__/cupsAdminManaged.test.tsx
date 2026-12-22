// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '../i18n/index.js';
import { t } from '../i18n/translations.js';

/**
 * A station deployed from the station stack gets its CUPS administrator account
 * from the deployment (`CUPS_ADMIN_USER`/`CUPS_ADMIN_PASSWORD`): the CUPS
 * container creates that user at start-up, so the account is not the operator's
 * to type. The dialog must say so, hide the password form, and still offer a
 * one-click check that CUPS accepts it.
 */
type AdminStatus = { configured: boolean; user?: string; source: 'file' | 'env' | 'none'; managed?: boolean };
type VerifyResult = { configured: boolean; user?: string; ok: boolean; reason?: string; httpStatus?: number; message?: string };

const verifyRequests: string[] = [];
const realFetch = globalThis.fetch;

let container: HTMLDivElement | undefined;
let root: Root | undefined;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function installFetch(admin: AdminStatus, verification: VerifyResult) {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url === '/api/v1/print-flow/runtime-architecture') return json({ runtimeMode: 'linux-server' });
    if (url === '/api/printers') return json([]);
    if (url === '/api/printers/cups-server') return json({ server: 'printops-cups:631' });
    if (url === '/api/printers/cups-admin' && method === 'GET') return json(admin);
    if (url === '/api/printers/cups-admin/verify' && method === 'POST') {
      verifyRequests.push(url);
      return json(verification);
    }
    if (url === '/api/printers/cups-queues') return json([]);
    if (url.startsWith('/api/printers/cups-ppds')) return json({ ppds: [] });
    return json({});
  }) as typeof fetch;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Node ships an inert experimental localStorage; stub the browser-shaped one so
  // the locale provider reads "en" exactly like a real operator session.
  const localeStore = new Map<string, string>([['printops-locale', 'en']]);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => localeStore.get(key) ?? null,
    setItem: (key: string, value: string) => { localeStore.set(key, value); },
    removeItem: (key: string) => { localeStore.delete(key); },
    clear: () => localeStore.clear(),
    key: (index: number) => [...localeStore.keys()][index] ?? null,
    get length() { return localeStore.size; },
  });
  verifyRequests.length = 0;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  container?.remove();
  document.body.innerHTML = '';
  root = undefined;
  container = undefined;
  globalThis.fetch = realFetch;
  vi.unstubAllGlobals();
});

async function flush(ms = 40): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function buttonByText(scope: ParentNode, label: string): HTMLButtonElement {
  const found = [...scope.querySelectorAll('button')].find((button) => button.textContent?.trim() === label);
  if (!found) throw new Error(`button not found: ${label}`);
  return found;
}

async function renderPrinters(): Promise<void> {
  const { default: Printers } = await import('../pages/Printers.js');
  await act(async () => {
    root?.render(
      <MemoryRouter initialEntries={['/printers']}>
        <LocaleProvider>
          <Printers />
        </LocaleProvider>
      </MemoryRouter>,
    );
  });
  await flush(80);
}

/** Open the CUPS dialog and switch to its Connection tab. */
async function openConnectionTab(): Promise<HTMLElement> {
  await act(async () => {
    buttonByText(document.body, t('en', 'page.printers.cupsImport')).click();
  });
  await flush(100);
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
  if (!dialog) throw new Error('CUPS dialog did not open');
  const tab = [...dialog.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === t('en', 'page.printers.cupsTabConnection'),
  );
  if (!tab) throw new Error('Connection tab is missing from the CUPS dialog');
  await act(async () => (tab as HTMLButtonElement).click());
  await flush(60);
  return dialog;
}

describe('CUPS dialog: account provided by the station deployment', () => {
  it('shows the managed account and no password form', async () => {
    installFetch({ configured: true, user: 'printops', source: 'env', managed: true },
      { configured: true, user: 'printops', ok: true, httpStatus: 200 });
    await renderPrinters();
    const dialog = await openConnectionTab();

    expect(dialog.textContent).toContain(t('en', 'page.printers.cupsAdminManagedTitle'));
    expect(dialog.textContent).toContain('printops');
    // Nothing to type: the deployment owns the account.
    expect(dialog.querySelector('input[type="password"]')).toBeNull();
    expect(buttonByText(dialog, t('en', 'page.printers.cupsAdminVerify'))).toBeTruthy();
  });

  it('checks the account in place and reports that CUPS accepts it', async () => {
    installFetch({ configured: true, user: 'printops', source: 'env', managed: true },
      { configured: true, user: 'printops', ok: true, httpStatus: 200 });
    await renderPrinters();
    const dialog = await openConnectionTab();

    await act(async () => {
      buttonByText(dialog, t('en', 'page.printers.cupsAdminVerify')).click();
    });
    await flush(60);

    expect(verifyRequests).toHaveLength(1);
    expect(dialog.textContent).toContain(t('en', 'page.printers.cupsAdminVerified'));
  });

  it('explains a rejected account instead of only failing the next queue creation', async () => {
    installFetch({ configured: true, user: 'printops', source: 'env', managed: true }, {
      configured: true,
      user: 'printops',
      ok: false,
      reason: 'unauthorized',
      httpStatus: 401,
      message: 'CUPS rejected the administrator credentials (HTTP 401)',
    });
    await renderPrinters();
    const dialog = await openConnectionTab();

    await act(async () => {
      buttonByText(dialog, t('en', 'page.printers.cupsAdminVerify')).click();
    });
    await flush(60);

    expect(dialog.textContent).toContain(t('en', 'page.printers.cupsAdminVerifyFailedTitle'));
    expect(dialog.textContent).toContain('CUPS rejected the administrator credentials (HTTP 401)');
    expect(dialog.textContent).toContain(t('en', 'page.printers.cupsAdminVerifyManagedHint'));
  });

  it('keeps the password form on a station whose account is saved in the dialog', async () => {
    installFetch({ configured: true, user: 'cupsadmin', source: 'file', managed: false },
      { configured: true, user: 'cupsadmin', ok: true, httpStatus: 200 });
    await renderPrinters();
    const dialog = await openConnectionTab();

    expect(dialog.querySelector('input[type="password"]')).not.toBeNull();
    expect(dialog.textContent).not.toContain(t('en', 'page.printers.cupsAdminManagedTitle'));
  });
});
