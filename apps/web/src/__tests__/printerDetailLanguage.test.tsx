// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '../i18n/index.js';
import { t } from '../i18n/translations.js';
import { SessionProvider } from '../api/session.js';
import type { SessionUser } from '../api/client.js';

/** What GET /api/printers/:id starts from; PUT /metadata mutates this. */
let printerState: Record<string, unknown>;

const putRequests: Array<{ url: string; body: string }> = [];
const realFetch = globalThis.fetch;

let container: HTMLDivElement | undefined;
let root: Root | undefined;
let user: SessionUser | undefined;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function installFetch() {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url === '/api/printers/p-1/metadata' && method === 'PUT') {
      putRequests.push({ url, body: String(init?.body ?? '') });
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      const metadata = { ...(printerState['metadata'] as Record<string, unknown> ?? {}) };
      // Mirror the API's merge contract closely enough for the UI assertions.
      if (body['language'] === null) delete metadata['language'];
      else if ('language' in body) metadata['language'] = body['language'];
      if (body['languageProbe'] === true) metadata['languageProbe'] = true;
      else delete metadata['languageProbe'];
      printerState = { ...printerState, metadata };
      return json(printerState);
    }
    if (url === '/api/printers/p-1') return json(printerState);
    return json({});
  }) as typeof fetch;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const localeStore = new Map<string, string>([['printops-locale', 'en']]);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => localeStore.get(key) ?? null,
    setItem: (key: string, value: string) => { localeStore.set(key, value); },
    removeItem: (key: string) => { localeStore.delete(key); },
    clear: () => localeStore.clear(),
    key: (index: number) => [...localeStore.keys()][index] ?? null,
    get length() { return localeStore.size; },
  });
  printerState = {
    id: 'p-1',
    code: 'TCP_192_0_2_50_9100',
    name: 'TCP 192.0.2.50:9100',
    protocol: 'raw_tcp_9100',
    connectionUri: 'tcp://192.0.2.50:9100',
    status: { code: 'online', detected: true },
    // Registrations from discovery carry runner-owned keys a metadata edit must not touch.
    metadata: {
      runnerId: 'runner-1',
      localPrinterName: 'TCP 192.0.2.50:9100',
      discoveryAttributes: { discoverySource: 'network_scan' },
    },
  };
  putRequests.length = 0;
  user = { id: 'u-1', email: 'admin@printops.local', name: 'Admin', role: 'ADMIN' };
  installFetch();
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

/** Let the resource loads and React state settle. */
async function flush(ms = 30): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function buttonByText(scope: ParentNode, label: string): HTMLButtonElement {
  const found = [...scope.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === label,
  );
  if (!found) throw new Error(`button not found: ${label}`);
  return found;
}

/** The control a FormField wired to this label. */
function controlForLabel(scope: ParentNode, labelText: string): HTMLElement | null {
  const label = [...scope.querySelectorAll('label')].find(
    (candidate) => candidate.textContent?.trim() === labelText,
  );
  const id = label?.getAttribute('for');
  const control = id ? document.getElementById(id) : null;
  return control instanceof HTMLElement ? control : null;
}

async function setSelectValue(select: HTMLSelectElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function probeSwitch(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('input[role="switch"]');
  if (!input) throw new Error('language probe switch is missing from the page');
  return input;
}

async function renderDetail(): Promise<void> {
  const { default: PrinterDetail } = await import('../pages/PrinterDetail.js');
  await act(async () => {
    root?.render(
      <MemoryRouter initialEntries={['/printers/p-1']}>
        <Routes>
          <Route path="/printers/:id" element={
            <LocaleProvider>
              {user ? <SessionProvider user={user}><PrinterDetail /></SessionProvider> : <PrinterDetail />}
            </LocaleProvider>
          } />
        </Routes>
      </MemoryRouter>,
    );
  });
  await flush(60);
}

describe('Printer detail page: native language editor', () => {
  it('offers the language controls and keeps Save disabled while nothing changed', async () => {
    await renderDetail();

    const copy = document.body.textContent ?? '';
    expect(copy).toContain(t('en', 'page.printerDetail.language.title'));
    expect(copy).toContain(t('en', 'page.printerDetail.language.description'));

    const select = controlForLabel(document.body, t('en', 'page.printerDetail.language.label')) as HTMLSelectElement | null;
    expect(select?.value).toBe('');
    expect(probeSwitch().checked).toBe(false);

    expect(buttonByText(document.body, t('en', 'page.printerDetail.language.save')).disabled).toBe(true);
  });

  it('saves the chosen language and probe opt-in on the PUT metadata endpoint', async () => {
    await renderDetail();

    const select = controlForLabel(document.body, t('en', 'page.printerDetail.language.label'));
    if (!(select instanceof HTMLSelectElement)) throw new Error('language select is missing');
    await setSelectValue(select, 'zpl');
    await act(async () => { probeSwitch().click(); });
    await flush();

    await act(async () => {
      buttonByText(document.body, t('en', 'page.printerDetail.language.save')).click();
    });
    await flush(80);

    expect(putRequests).toHaveLength(1);
    expect(JSON.parse(putRequests[0]!.body)).toEqual({ language: 'zpl', languageProbe: true });

    // The saved value sticks after the resource re-reads the printer.
    expect((controlForLabel(document.body, t('en', 'page.printerDetail.language.label')) as HTMLSelectElement).value).toBe('zpl');
    expect(probeSwitch().checked).toBe(true);
    expect(document.body.textContent).toContain(t('en', 'page.printerDetail.language.saved'));
  });

  it('clears a declared language back to unset with null on the wire', async () => {
    printerState = {
      ...printerState,
      metadata: { ...(printerState['metadata'] as Record<string, unknown>), language: 'zpl' },
    };
    await renderDetail();

    const select = controlForLabel(document.body, t('en', 'page.printerDetail.language.label'));
    if (!(select instanceof HTMLSelectElement)) throw new Error('language select is missing');
    expect(select.value).toBe('zpl');
    await setSelectValue(select, '');
    await flush();

    await act(async () => {
      buttonByText(document.body, t('en', 'page.printerDetail.language.save')).click();
    });
    await flush(80);

    expect(putRequests).toHaveLength(1);
    expect(JSON.parse(putRequests[0]!.body)).toEqual({ language: null, languageProbe: false });
  });

  it('shows the read-only treatment for a caller without printer:update', async () => {
    user = { id: 'u-2', email: 'viewer@printops.local', name: 'Viewer', role: 'VIEWER' };
    await renderDetail();

    const select = controlForLabel(document.body, t('en', 'page.printerDetail.language.label')) as HTMLSelectElement;
    expect(select.disabled).toBe(true);
    expect(probeSwitch().disabled).toBe(true);
    expect([...document.body.querySelectorAll('button')]
      .some((button) => button.textContent?.trim() === t('en', 'page.printerDetail.language.save')))
      .toBe(false);
  });
});

/**
 * Operators could not tell why printing worked straight to a label printer but
 * failed through CUPS, so the language panel states what each choice can print.
 */
describe('Printer detail page: what the chosen language can print', () => {
  it('warns that HTML/text jobs fail while no language is declared', async () => {
    await renderDetail();

    expect(document.body.textContent).toContain(t('en', 'page.printerDetail.language.capability.unset'));
  });

  it('explains what ZPL unlocks and that TSPL cannot take HTML/text jobs', async () => {
    await renderDetail();
    const select = controlForLabel(document.body, t('en', 'page.printerDetail.language.label'));
    if (!(select instanceof HTMLSelectElement)) throw new Error('language select is missing');

    await setSelectValue(select, 'zpl');
    await flush();
    expect(document.body.textContent).toContain(t('en', 'page.printerDetail.language.capability.zpl'));

    await setSelectValue(select, 'tspl');
    await flush();
    expect(document.body.textContent).toContain(t('en', 'page.printerDetail.language.capability.tspl'));
    expect(document.body.textContent).not.toContain(t('en', 'page.printerDetail.language.capability.zpl'));
  });

  it('tells a CUPS printer that this setting does not apply to it', async () => {
    printerState = { ...printerState, protocol: 'cups', connectionUri: 'cups://queue-1' };
    await renderDetail();

    expect(document.body.textContent).toContain(t('en', 'page.printerDetail.language.capability.cups'));
  });
});
