// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '../i18n/index.js';
import { t } from '../i18n/translations.js';

/** What the API reports for a Zebra label printer that answers on TCP 9100. */
const DIRECT_RESULT = {
  host: '192.168.10.50',
  port: 9100,
  reachable: true,
  language: 'zpl',
  model: 'ZTC ZD230-203dpi ZPL',
  evidence: [
    'TCP 9100 accepted a connection and received the ZPL ~HI identification',
    'ZPL identification reply: "ZTC ZD230-203dpi ZPL"',
    'Status channel: ZPL ~HS — ZPL ~HS: ready',
  ],
  ippReachable: false,
  recommendedPath: 'DIRECT',
  statusChannel: 'zpl-host-status',
  statusSample: { code: 'online', message: 'ZPL ~HS: ready' },
  verificationAdvice: {
    code: 'VERIFIED',
    message: "PrintOps can verify this printer's state after each job over ZPL ~HS",
  },
};

/** Reachable on 9100, but the device answered no status query: advice, not silence. */
const DELIVERY_ONLY_RESULT = {
  ...DIRECT_RESULT,
  model: undefined,
  evidence: [
    'TCP 9100 accepted a connection but no identification reply was received',
    'No status channel answered',
  ],
  statusChannel: 'none',
  statusSample: undefined,
  verificationAdvice: {
    code: 'ENABLE_SNMP',
    message: 'Enable SNMP v2c on the printer and set snmpHost / snmpCommunity in PrintOps',
  },
};

/** A host where nothing answers: the operator is told what to check. */
const UNREACHABLE_RESULT = {
  host: '192.168.10.99',
  port: 9100,
  reachable: false,
  language: 'unknown',
  evidence: [
    'TCP 9100 did not accept a connection (ECONNREFUSED)',
    'TCP 631 did not answer (ECONNREFUSED)',
  ],
  ippReachable: false,
  recommendedPath: 'UNREACHABLE',
  statusChannel: 'none',
  verificationAdvice: {
    code: 'NOT_APPLICABLE',
    message: 'No status channel can be checked because nothing answered',
  },
};

const checkRequests: Array<{ url: string; body: string }> = [];
const realFetch = globalThis.fetch;
let checkResult: Record<string, unknown> = DIRECT_RESULT;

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
    if (url === '/api/printers/direct-check' && method === 'POST') {
      checkRequests.push({ url, body: String(init?.body ?? '') });
      return json(checkResult);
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
  checkRequests.length = 0;
  checkResult = DIRECT_RESULT;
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

/** Type an address in the direct-printing check and run it. */
async function runDirectCheck(host: string): Promise<void> {
  const input = controlForLabel(document.body, t('en', 'page.printers.directCheckLabel'));
  if (!input) throw new Error('direct-printing check field is missing from the Printers page');
  await setInputValue(input, host);
  await act(async () => {
    buttonByText(document.body, t('en', 'page.printers.directCheckAction')).click();
  });
  await flush(80);
}

describe('Printers page: direct printing without CUPS', () => {
  it('explains which device classes print directly and which need CUPS', async () => {
    await renderPrinters();

    const copy = document.body.textContent ?? '';
    expect(copy).toContain(t('en', 'page.printers.directTitle'));
    expect(copy).toContain(t('en', 'page.printers.directGuideZpl'));
    expect(copy).toContain(t('en', 'page.printers.directGuideTspl'));
    expect(copy).toContain(t('en', 'page.printers.directGuideEscpos'));
    expect(copy).toContain(t('en', 'page.printers.directGuideCupsPpd'));
    expect(copy).toContain(t('en', 'page.printers.directGuideNote'));
  });

  it('renders the verdict for a DIRECT result and offers the socket:// address', async () => {
    await renderPrinters();

    await runDirectCheck('192.168.10.50');

    // The recommendation is stated in words, not just a badge.
    const expectedVerdict = t('en', 'page.printers.directResultDirect')
      .replace('{language}', t('en', 'page.printers.directLanguageZpl'));
    const copy = document.body.textContent ?? '';
    expect(copy).toContain(expectedVerdict);
    expect(copy).toContain('DIRECT');
    expect(copy).toContain('ZTC ZD230-203dpi ZPL');
    // The operator can see why: the probed steps are shown as evidence.
    expect(copy).toContain(t('en', 'page.printers.directEvidence'));
    expect(copy).toContain(DIRECT_RESULT.evidence[0]);
    // The card also states what can be verified, not just how to connect.
    expect(copy).toContain(t('en', 'page.printers.directStatusVerified')
      .replace('{channel}', t('en', 'page.printers.directChannelZpl')));
    expect(copy).toContain(t('en', 'page.printers.directAdviceVerified'));

    expect(checkRequests).toHaveLength(1);
    expect(JSON.parse(checkRequests[0]!.body)).toEqual({ host: '192.168.10.50' });
  });

  it('states delivery-only verification and the SNMP step when no channel answered', async () => {
    checkResult = DELIVERY_ONLY_RESULT;
    await renderPrinters();

    await runDirectCheck('192.168.10.50');

    const copy = document.body.textContent ?? '';
    expect(copy).toContain(t('en', 'page.printers.directStatusNone'));
    expect(copy).toContain(t('en', 'page.printers.directAdviceEnableSnmp'));
    // The channel is named explicitly, and the advice is translated, not raw API text.
    expect(copy).toContain(t('en', 'page.printers.directChannelNone'));
    expect(copy).not.toContain(DELIVERY_ONLY_RESULT.verificationAdvice.message);
  });

  it('adds the checked device through the CUPS address form with the socket:// URI prefilled', async () => {
    await renderPrinters();
    await runDirectCheck('192.168.10.50');

    await act(async () => {
      buttonByText(document.body, t('en', 'page.printers.directUseAddress')).click();
    });
    await flush(80);

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    if (!dialog) throw new Error('the CUPS add-printer dialog did not open');
    const modeSelect = dialog.querySelector<HTMLSelectElement>('select');
    expect(modeSelect?.value).toBe('address');
    expect(controlForLabel(dialog, t('en', 'page.printers.cupsDeviceUri'))?.value)
      .toBe('socket://192.168.10.50:9100');
    expect(controlForLabel(dialog, t('en', 'page.printers.cupsManualQueue'))?.value)
      .toBe('tcp_192_168_10_50_9100');
  });

  it('explains an unreachable address instead of claiming a direct printer', async () => {
    checkResult = UNREACHABLE_RESULT;
    await renderPrinters();

    await runDirectCheck('192.168.10.99');

    const expectedVerdict = t('en', 'page.printers.directResultUnreachable').replace('{port}', '9100');
    const copy = document.body.textContent ?? '';
    expect(copy).toContain(expectedVerdict);
    expect(copy).toContain('UNREACHABLE');
    expect(copy).toContain(UNREACHABLE_RESULT.evidence[0]);
    expect(copy).toContain(t('en', 'page.printers.directStatusUnchecked'));
    // Nothing to add: there is no working address to hand to CUPS.
    expect([...document.body.querySelectorAll('button')]
      .some((button) => button.textContent?.trim() === t('en', 'page.printers.directUseAddress')))
      .toBe(false);
  });
});
