// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '../i18n/index.js';
import { t } from '../i18n/translations.js';

/** What the API reports for a host that only answers on TCP 9100. */
const SCAN_REPORT = {
  devices: [],
  failures: [{ host: '192.168.10.192', error: 'connect ECONNREFUSED 192.168.10.192:631' }],
  rawTcpCandidates: [
    { host: '192.168.10.192', deviceUri: 'socket://192.168.10.192:9100', port: 9100 },
  ],
};

const scanRequests: Array<{ url: string; body: string }> = [];
const realFetch = globalThis.fetch;

let container: HTMLDivElement | undefined;
let root: Root | undefined;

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
    if (url === '/api/v1/print-flow/runtime-architecture') return json({ runtimeMode: 'linux-server' });
    if (url === '/api/printers') return json([]);
    if (url === '/api/printers/cups-server') return json({ server: 'cups:631' });
    if (url === '/api/printers/cups-admin') return json({ configured: true, user: 'print', source: 'file' });
    if (url === '/api/printers/cups-queues') return json([]);
    if (url === '/api/printers/cups-scan' && method === 'POST') {
      scanRequests.push({ url, body: String(init?.body ?? '') });
      return json(SCAN_REPORT);
    }
    if (url.startsWith('/api/printers/cups-ppds')) return json({ ppds: [] });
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
  scanRequests.length = 0;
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
function controlForLabel(scope: ParentNode, labelText: string): HTMLInputElement | null {
  const label = [...scope.querySelectorAll('label')].find(
    (candidate) => candidate.textContent?.trim() === labelText,
  );
  const id = label?.getAttribute('for');
  const control = id ? document.getElementById(id) : null;
  return control instanceof HTMLInputElement ? control : null;
}

async function setInputValue(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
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
  await flush(60);
}

/** Open the CUPS dialog on the add tab, which starts in scan mode. */
async function openCupsDialog(): Promise<HTMLElement> {
  await act(async () => {
    buttonByText(document.body, t('en', 'page.printers.cupsImport')).click();
  });
  await flush(80);
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
  if (!dialog) throw new Error('CUPS add-printer dialog did not open');
  return dialog;
}

async function scanRange(dialog: HTMLElement, range: string): Promise<void> {
  const rangeInput = controlForLabel(dialog, t('en', 'page.printers.cupsFindRange'));
  if (!rangeInput) throw new Error('scan range field is missing from the CUPS dialog');
  await setInputValue(rangeInput, range);
  await act(async () => {
    buttonByText(dialog, t('en', 'page.printers.cupsFindAction')).click();
  });
  await flush(80);
}

describe('CUPS add-printer dialog: raw TCP-only device', () => {
  it('offers the socket:// address and prefills the address form from it', async () => {
    await renderPrinters();
    const dialog = await openCupsDialog();

    await scanRange(dialog, '192.168.10.192');

    // The dead-end message is replaced by the actionable raw TCP hint.
    const expectedHint = t('en', 'page.printers.cupsFindRawTcp')
      .replace('{uri}', 'socket://192.168.10.192:9100');
    expect(dialog.textContent).toContain(expectedHint);
    expect(dialog.textContent).toContain('192.168.10.192');
    expect(dialog.textContent).not.toContain(t('en', 'page.printers.cupsFindEmpty'));

    await act(async () => {
      buttonByText(dialog, t('en', 'page.printers.cupsFindRawTcpAction')).click();
    });
    await flush();

    // The dialog switched to the address form with the device URI and queue name filled.
    const modeSelect = dialog.querySelector<HTMLSelectElement>('select');
    expect(modeSelect?.value).toBe('address');
    const uriInput = controlForLabel(dialog, t('en', 'page.printers.cupsDeviceUri'));
    expect(uriInput?.value).toBe('socket://192.168.10.192:9100');
    const queueInput = controlForLabel(dialog, t('en', 'page.printers.cupsManualQueue'));
    expect(queueInput?.value).toBe('tcp_192_168_10_192_9100');

    // Switching modes is local: the scan was requested exactly once.
    expect(scanRequests).toHaveLength(1);
    expect(JSON.parse(scanRequests[0]!.body)).toEqual({ targets: '192.168.10.192' });
  });
});
