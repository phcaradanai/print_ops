// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '../i18n/index.js';
import { t } from '../i18n/translations.js';

const PPD_BYTES = new Uint8Array(Buffer.from([
  '*PPD-Adobe: "4.3"',
  '*FormatVersion: "4.3"',
  '*Manufacturer: "Epson"',
  '*NickName: "Epson TM-L100"',
  '*End:',
  '',
].join('\n')));

const CREATION = {
  queue: 'epsonTM-L100',
  deviceUri: 'escposack://192.168.10.164:9100',
  ppdName: 'Epson_TM-L100.ppd',
  created: true,
  registered: true,
  printer: {
    id: 'printer-1',
    code: 'CUPS_epsonTM-L100',
    name: 'epsonTM-L100',
    protocol: 'cups',
    connectionUri: 'cups://epsonTM-L100',
    isActive: true,
  },
  device: {
    host: '192.168.10.164',
    uri: 'escposack://192.168.10.164:9100',
    secure: false,
    formats: [],
    driverless: false,
  },
  readiness: { ready: true, reasons: [] },
};

type QueueRequest = { url: string; body: string };
const queueRequests: QueueRequest[] = [];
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
    if (url === '/api/printers/cups-queues' && method === 'POST') {
      queueRequests.push({ url, body: String(init?.body ?? '') });
      return json(CREATION, 201);
    }
    if (url === '/api/printers/cups-queues') return json([]);
    if (url.startsWith('/api/printers/cups-ppds')) return json({ ppds: [] });
    return json({});
  }) as typeof fetch;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Node ships an inert experimental localStorage; stub the browser-shaped one
  // so the locale provider reads "en" exactly like a real operator session.
  const localeStore = new Map<string, string>([['printops-locale', 'en']]);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => localeStore.get(key) ?? null,
    setItem: (key: string, value: string) => { localeStore.set(key, value); },
    removeItem: (key: string) => { localeStore.delete(key); },
    clear: () => localeStore.clear(),
    key: (index: number) => [...localeStore.keys()][index] ?? null,
    get length() { return localeStore.size; },
  });
  queueRequests.length = 0;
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

/** Let the resource loads, the FileReader and React state settle. */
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

async function chooseFile(dialog: HTMLElement, file: File): Promise<void> {
  const fileInput = dialog.querySelector<HTMLInputElement>('input[type="file"]');
  if (!fileInput) throw new Error('PPD file input is missing from the CUPS dialog');
  Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
  await act(async () => {
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush(60);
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

/** Open the CUPS dialog and switch its add panel to the address form. */
async function openAddressForm(): Promise<HTMLElement> {
  await act(async () => {
    buttonByText(document.body, t('en', 'page.printers.cupsImport')).click();
  });
  await flush(80);
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
  if (!dialog) throw new Error('CUPS add-printer dialog did not open');

  const modeSelect = dialog.querySelector<HTMLSelectElement>('select');
  if (!modeSelect) throw new Error('CUPS add-method select is missing');
  await act(async () => {
    modeSelect.value = 'address';
    modeSelect.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();

  const uriInput = controlForLabel(dialog, t('en', 'page.printers.cupsDeviceUri'));
  if (!uriInput) throw new Error('device URI field is missing from the address form');
  await setInputValue(uriInput, 'escposack://192.168.10.164:9100');
  return dialog;
}

function lastQueueBody(): Record<string, unknown> {
  const request = queueRequests[queueRequests.length - 1];
  if (!request) throw new Error('no queue creation request was sent');
  return JSON.parse(request.body) as Record<string, unknown>;
}

describe('CUPS add-printer dialog: PPD upload', () => {
  it('sends the chosen .ppd file as base64 and omits the server-side PPD name', async () => {
    await renderPrinters();
    const dialog = await openAddressForm();

    // A byte-stream address with no PPD is a raw queue: the dialog must say that
    // HTML/text jobs cannot print through it before the operator creates it.
    expect(dialog.textContent).toContain(t('en', 'page.printers.cupsRawQueueTitle'));

    await chooseFile(dialog, new File(
      [PPD_BYTES],
      'Epson TM-L100.ppd',
      { type: 'application/octet-stream' },
    ));

    // The operator sees which file will be installed.
    expect(dialog.textContent).toContain('Epson TM-L100.ppd');
    // A real driver removes the raw-queue warning.
    expect(dialog.textContent).not.toContain(t('en', 'page.printers.cupsRawQueueTitle'));

    await act(async () => {
      buttonByText(dialog, t('en', 'page.printers.cupsAddAction')).click();
    });
    await flush(60);

    expect(queueRequests).toHaveLength(1);
    const body = lastQueueBody();
    expect(body['deviceUri']).toBe('escposack://192.168.10.164:9100');
    expect(body['ppdFile']).toEqual({
      fileName: 'Epson TM-L100.ppd',
      contentBase64: Buffer.from(PPD_BYTES).toString('base64'),
    });
    expect(body['ppdName']).toBeUndefined();
  });

  it('refuses a file above 2 MiB with a readable message and sends no upload', async () => {
    await renderPrinters();
    const dialog = await openAddressForm();

    await chooseFile(dialog, new File(
      [new Uint8Array(2 * 1024 * 1024 + 1)],
      'huge.ppd',
      { type: 'application/octet-stream' },
    ));

    expect(dialog.textContent).toContain(t('en', 'page.printers.cupsPpdFileTooLarge'));
    // The rejected file never becomes a pending driver, so nothing is posted.
    expect(queueRequests).toHaveLength(0);
  });

  it('refuses a file without the .ppd extension', async () => {
    await renderPrinters();
    const dialog = await openAddressForm();

    await chooseFile(dialog, new File([PPD_BYTES], 'driver.zip', { type: 'application/zip' }));

    expect(dialog.textContent).toContain(t('en', 'page.printers.cupsPpdFileTypeError'));
    expect(queueRequests).toHaveLength(0);
  });

  it('sends only one driver source: picking a server PPD drops the upload', async () => {
    await renderPrinters();
    const dialog = await openAddressForm();

    await chooseFile(dialog, new File([PPD_BYTES], 'Epson TM-L100.ppd', { type: 'application/octet-stream' }));
    expect(dialog.textContent).toContain('Epson TM-L100.ppd');

    const driverSelect = [...dialog.querySelectorAll('select')][1];
    if (!driverSelect) throw new Error('driver select is missing from the address form');
    await act(async () => {
      driverSelect.value = 'raw';
      driverSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect(dialog.textContent).not.toContain('Epson TM-L100.ppd');

    await act(async () => {
      buttonByText(dialog, t('en', 'page.printers.cupsAddAction')).click();
    });
    await flush(60);

    expect(queueRequests).toHaveLength(1);
    const body = lastQueueBody();
    expect(body['ppdName']).toBe('raw');
    expect(body['ppdFile']).toBeUndefined();
  });
});
