// @vitest-environment jsdom

/**
 * Collapsible guidance guard for the UX-2 sprint.
 *
 * Long advisory blocks move behind the shared `CollapsibleSection` so a page's
 * status, actions and forms stay on the first screen. These tests pin the two
 * disclosures that carry the pattern — the Printers device-class guide and the
 * Settings readiness list — because the failure they guard against is silent:
 * a section that renders open again, or guidance that swallows the control it
 * was only meant to explain.
 *
 * The contract is behavioural, not styling: collapsed by default, the toggle
 * reports `aria-expanded`, the panel carries `hidden` until it is opened, the
 * copy stays authored in the DOM (find-in-page and screen readers reach it),
 * and nothing that performs an action lives inside the folded panel.
 */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '../i18n/index.js';
import { t } from '../i18n/translations.js';

let container: HTMLDivElement | undefined;
let root: Root | undefined;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Let resource loads and React state settle. */
async function flush(ms = 40): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

/** Installs an `<html lang>`-independent English locale store for the provider. */
function stubLocale(locale: 'en' | 'th'): void {
  const store = new Map<string, string>([['printops-locale', locale]]);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => store.clear(),
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() { return store.size; },
  });
}

/** The disclosure toggle whose header names the section. */
function disclosureToggle(title: string): HTMLButtonElement {
  const toggle = [...document.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')]
    .find((button) => button.textContent?.includes(title));
  if (!toggle) throw new Error(`no disclosure toggle named "${title}"`);
  return toggle;
}

/** The panel wired to that toggle through `aria-controls`. */
function disclosurePanel(toggle: HTMLButtonElement): HTMLElement {
  const id = toggle.getAttribute('aria-controls');
  const panel = id ? document.getElementById(id) : null;
  if (!panel) throw new Error('disclosure toggle is not wired to a panel');
  return panel;
}

async function clickButton(button: HTMLButtonElement): Promise<void> {
  await act(async () => { button.click(); });
  await flush(10);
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

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  stubLocale('en');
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Printers: device-class guidance disclosure', () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === '/api/v1/print-flow/runtime-architecture') return json({ runtimeMode: 'linux-server' });
      if (url === '/api/printers') return json([]);
      if (url === '/api/printers/cups-server') return json({ server: 'cups:631' });
      if (url === '/api/printers/cups-admin') return json({ configured: true, user: 'print' });
      if (url === '/api/printers/cups-queues') return json([]);
      if (url.startsWith('/api/printers/cups-ppds')) return json({ ppds: [] });
      return json({});
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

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

  it('folds the device-class guide behind a heading and opens it on demand', async () => {
    await renderPrinters();

    const toggle = disclosureToggle(t('en', 'page.printers.directTitle'));
    const panel = disclosurePanel(toggle);

    // Collapsed by default, and the state is announced rather than implied.
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);

    // The guidance is still authored in the DOM, so it is one click from being
    // read — it is folded, not deleted.
    expect(panel.textContent).toContain(t('en', 'page.printers.directGuideZpl'));
    expect(panel.textContent).toContain(t('en', 'page.printers.directGuideCupsPpd'));
    expect(panel.textContent).toContain(t('en', 'page.printers.directGuideNote'));

    await clickButton(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hidden).toBe(false);

    // And it closes again: a disclosure nobody can dismiss is the noise this
    // change removes.
    await clickButton(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);
  });

  it('leaves the address check and the page actions outside the folded guide', async () => {
    await renderPrinters();

    const toggle = disclosureToggle(t('en', 'page.printers.directTitle'));
    const panel = disclosurePanel(toggle);

    const addressInput = controlForLabel(document.body, t('en', 'page.printers.directCheckLabel'));
    expect(addressInput).not.toBeNull();
    expect(panel.contains(addressInput)).toBe(false);

    const checkButton = buttonByText(document.body, t('en', 'page.printers.directCheckAction'));
    expect(panel.contains(checkButton)).toBe(false);

    // The add-printer action in the page header is untouched by the fold.
    const addPrinter = buttonByText(document.body, t('en', 'page.printers.cupsImport'));
    expect(panel.contains(addPrinter)).toBe(false);

    // While folded, the check is still reachable without expanding anything.
    expect(addressInput?.closest('[hidden]')).toBeNull();
    expect(checkButton.closest('[hidden]')).toBeNull();
  });
});

describe('Settings: readiness disclosure', () => {
  const realFetch = globalThis.fetch;

  const READINESS = {
    contractVersion: 1,
    applicationVersion: '0.1.73',
    status: 'DEGRADED',
    ota: { contract: 'printops-ota-v1', status: 'READY', requiredComponents: {} },
    checkedAt: '2026-11-30T10:00:00.000Z',
    components: {
      localApi: { state: 'READY', message: 'The local API is running.' },
      localPrintWorker: {
        state: 'UNAVAILABLE',
        message: 'The local print worker is not running.',
        action: 'Start the local print worker.',
      },
    },
  };

  /**
   * Everything Settings reads on mount. `readinessFails` swaps the readiness
   * response for a 503; `readinessPending` leaves the first check in flight so
   * the header's loading marker can be pinned.
   */
  function installSettingsFetch(
    { readinessFails = false, readinessPending = false }: {
      readinessFails?: boolean;
      readinessPending?: boolean;
    } = {},
  ): void {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === '/api/v1/print-flow/runtime-architecture') {
        return json({
          runtimeMode: 'server',
          executor: { owner: 'api-local-worker', mode: 'typescript-cups', enabled: true },
          discovery: { owner: 'go-runner', mode: 'platform-configured', jobsEnabled: false },
          invariant: { ok: true, code: 'SINGLE_EXECUTOR' },
          supportedProductionProtocols: [],
          deferredProtocols: ['ipp'],
        });
      }
      if (url === '/api/v1/system/readiness') {
        if (readinessPending) return new Promise<Response>(() => {});
        return readinessFails
          ? json({ error: 'readiness probe failed' }, 503)
          : json(READINESS);
      }
      if (url === '/api/v1/print-flow/nats-settings') {
        return json({
          settings: { enabled: false, url: '', clientId: '', subjectPrefix: 'printops.intake' },
          source: 'file',
        });
      }
      if (url === '/api/v1/print-flow/nats-status') {
        return json({ state: 'DISABLED', intakeReady: false, callbackPublishReady: false });
      }
      if (url === '/api/v1/service-accounts') return json([]);
      if (url === '/api/me') return json({ id: 'u1', role: 'VIEWER', email: 'viewer@example.invalid' });
      return json({});
    }) as typeof fetch;
  }

  beforeEach(() => {
    installSettingsFetch();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  async function renderSettings(): Promise<void> {
    const { default: Settings } = await import('../pages/Settings.js');
    await act(async () => {
      root?.render(
        <LocaleProvider>
          <Settings />
        </LocaleProvider>,
      );
    });
    await flush(120);
  }

  it('keeps the aggregate state and freshness visible while the detail is folded', async () => {
    await renderSettings();

    const toggle = disclosureToggle(t('en', 'settings.readiness.title'));
    const panel = disclosurePanel(toggle);
    const header = toggle.parentElement;

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);

    // The one fact an operator checks first — is anything wrong — stays on the
    // header row, in the shared state vocabulary.
    expect(header?.textContent).toContain(t('en', 'settings.readiness.state.UNAVAILABLE'));

    // Freshness is not folded away with the records: "when was this true" and
    // its refresh control are part of the header, outside the panel.
    expect(header?.textContent).toContain(t('en', 'state.updated'));
    const refresh = [...(header?.querySelectorAll('button') ?? [])]
      .find((button) => button.textContent?.trim() === t('en', 'common.refresh'));
    expect(refresh).toBeDefined();
    expect(panel.contains(refresh!)).toBe(false);

    // The per-component sentences and operator instructions are folded.
    expect(panel.textContent).toContain(t('en', 'settings.readiness.localPrintWorker'));
    expect(panel.textContent).toContain(t('en', 'settings.readiness.localApi'));

    // The page's actual controls are not inside the fold.
    expect(panel.contains(buttonByText(document.body, t('en', 'settings.database.backup')))).toBe(false);

    await clickButton(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hidden).toBe(false);
  });

  it('marks the folded section as loading in the header while the first check is in flight', async () => {
    installSettingsFetch({ readinessPending: true });
    await renderSettings();

    const toggle = disclosureToggle(t('en', 'settings.readiness.title'));
    const panel = disclosurePanel(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);
    // Collapsed is not silent: the loader and the freshness line stay in the
    // header, so "nothing happened yet" is visible without expanding. The full
    // skeleton still lives in the panel for whoever opens it.
    expect(toggle.parentElement?.textContent).toContain(t('en', 'common.loading'));
    expect(toggle.parentElement?.textContent).toContain(t('en', 'state.updated'));
    expect(panel.querySelector('.state-panel--loading')).not.toBeNull();
  });

  it('opens on failure but stays dismissible, and the failure banner is never folded', async () => {
    installSettingsFetch({ readinessFails: true });
    await renderSettings();

    const toggle = disclosureToggle(t('en', 'settings.readiness.title'));
    const panel = disclosurePanel(toggle);

    // A failed check opens the section; the banner lives outside it, so the
    // reason is on screen whether the section is open or closed.
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hidden).toBe(false);
    // Failure is not also "loading": the spinner must not sit under the error.
    expect(panel.querySelector('.state-panel--loading')).toBeNull();
    const alerts = [...document.querySelectorAll('[role="alert"]')];
    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts.some((alert) => panel.contains(alert))).toBe(false);

    // Forced open is not a dead toggle: the operator's click closes it.
    await clickButton(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);

    // …and closing the disclosure does not take the failure away.
    expect(document.querySelector('[role="alert"]')).not.toBeNull();

    // The next click opens it again.
    await clickButton(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hidden).toBe(false);
  });
});
