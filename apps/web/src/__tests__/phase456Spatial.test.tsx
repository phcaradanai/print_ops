// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '../i18n/index.js';
import { PrinterVisualDeck } from '../components/printers/PrinterVisualDeck.js';
import {
  GuidedPrinterWizard,
  composeWizardConnectionUri,
  derivePrinterCode,
} from '../components/printers/GuidedPrinterWizard.js';
import {
  StationFleetSummary,
  computeFleetStats,
  ledToneClass,
} from '../components/control/StationFleetSummary.js';
import type { DeviceListItem } from '../pages/WebControlDevices.js';

const { apiFetchMock } = vi.hoisted(() => ({
  apiFetchMock: vi.fn(),
}));

vi.mock('../api/client.js', async () => {
  const actual = await vi.importActual<typeof import('../api/client.js')>('../api/client.js');
  return {
    ...actual,
    apiFetch: apiFetchMock,
  };
});

let container: HTMLDivElement;
let root: Root;

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const storageMap = new Map<string, string>();

beforeEach(() => {
  storageMap.clear();
  storageMap.set('printops-locale', 'en');
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, value: string) => { storageMap.set(key, value); },
    removeItem: (key: string) => { storageMap.delete(key); },
    clear: () => { storageMap.clear(); },
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  apiFetchMock.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('PrinterVisualDeck & GuidedPrinterWizard (Phase 5)', () => {
  it('derives system codes and resolves URIs accurately per protocol', () => {
    expect(derivePrinterCode('OPD Labeler 1')).toBe('PRN_OPD_LABELER_1');
    expect(composeWizardConnectionUri('raw_tcp_9100', '192.168.1.50')).toBe('tcp://192.168.1.50:9100');
    expect(composeWizardConnectionUri('windows_spooler', 'Zebra ZD421')).toBe('winspool://Zebra ZD421');
    expect(composeWizardConnectionUri('ipp', '10.0.0.12')).toBe('ipp://10.0.0.12:631/ipp/print');
    expect(composeWizardConnectionUri('cups', 'lab_queue')).toBe('cups://lab_queue');
  });

  it('renders physical hardware deck cards with inferred printer silhouettes', () => {
    act(() => {
      root.render(
        <MemoryRouter>
          <LocaleProvider>
            <PrinterVisualDeck
              printers={[
                {
                  id: 'p1',
                  code: 'OPD_ZD421',
                  name: 'OPD Pharmacy Zebra ZD421',
                  location: 'Window 2',
                  protocol: 'raw_tcp_9100',
                  isActive: true,
                  status: { code: 'ONLINE' },
                  metadata: { language: 'zpl' },
                },
                {
                  id: 'p2',
                  code: 'FIN_TM88',
                  name: 'Finance Receipt TM-T88VII',
                  protocol: 'raw_tcp_9100',
                  isActive: true,
                  status: { code: 'OFFLINE' },
                  metadata: { language: 'escpos' },
                },
              ]}
            />
          </LocaleProvider>
        </MemoryRouter>,
      );
    });

    const visuals = container.querySelectorAll('.hw-visual');
    expect(visuals.length).toBe(2);
    expect(visuals[0]!.getAttribute('data-hardware-kind')).toBe('thermal-label');
    expect(visuals[1]!.getAttribute('data-hardware-kind')).toBe('thermal-receipt');
    expect(container.textContent).toContain('Window 2 · OPD_ZD421');
  });

  it('walks through the 3-step GuidedPrinterWizard and submits POST /printers', async () => {
    apiFetchMock.mockResolvedValueOnce({
      id: 'p-new-1',
      code: 'PRN_WARD_LABEL',
      name: 'Ward Label',
      protocol: 'raw_tcp_9100',
      connectionUri: 'tcp://192.168.10.55:9100',
    });
    const onCreated = vi.fn();

    act(() => {
      root.render(
        <MemoryRouter>
          <LocaleProvider>
            <GuidedPrinterWizard open onClose={() => {}} onCreated={onCreated} />
          </LocaleProvider>
        </MemoryRouter>,
      );
    });

    // Step 1 -> Step 2
    const nextBtn = Array.from(document.body.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === 'Continue',
    );
    expect(nextBtn).toBeDefined();
    act(() => { nextBtn!.click(); });

    // Fill Step 2 inputs
    const inputs = Array.from(document.body.querySelectorAll<HTMLInputElement>('.ui-dialog input'));
    expect(inputs.length).toBe(4);
    setInputValue(inputs[0]!, 'Ward Label');
    setInputValue(inputs[3]!, '192.168.10.55');

    const step2Next = Array.from(document.body.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === 'Continue',
    );
    act(() => { step2Next!.click(); });

    // Step 3 -> Submit
    const saveBtn = Array.from(document.body.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === 'Save printer',
    );
    expect(saveBtn).toBeDefined();
    act(() => { saveBtn!.click(); });
    await flush();

    expect(apiFetchMock).toHaveBeenCalledWith(
      '/printers',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('tcp://192.168.10.55:9100'),
      }),
    );
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('Printer registered successfully');
  });
});

describe('StationFleetSummary (Phase 6)', () => {
  const sampleDevices: DeviceListItem[] = [
    {
      deviceId: 'dev-1',
      installationId: 'inst-1',
      siteId: 'opd-pharmacy',
      hostname: 'OPD-01',
      displayName: 'ห้องยาผู้ป่วยนอก 1',
      platform: 'win32',
      architecture: 'x64',
      appVersion: '0.1.97',
      schemaVersion: 1,
      runnerVersion: '0.1.97',
      enrolledAt: '2026-12-01T00:00:00.000Z',
      lastSeenAt: '2026-12-25T10:00:00.000Z',
      connectionState: 'ONLINE',
      printState: 'PRINTING',
      otaState: 'IDLE',
      lastOtaOperation: null,
      status: 'ACTIVE',
      latestCompatibleVersion: null,
      hasUpdateAvailable: false,
    },
    {
      deviceId: 'dev-2',
      installationId: 'inst-2',
      siteId: 'lab-ward',
      hostname: 'LAB-02',
      platform: 'win32',
      architecture: 'x64',
      appVersion: '0.1.95',
      schemaVersion: 1,
      runnerVersion: '0.1.95',
      enrolledAt: '2026-12-01T00:00:00.000Z',
      lastSeenAt: null,
      connectionState: 'OFFLINE',
      printState: 'IDLE',
      otaState: 'IDLE',
      lastOtaOperation: null,
      status: 'ACTIVE',
      latestCompatibleVersion: '0.1.97',
      hasUpdateAvailable: true,
    },
  ];

  it('computes accurate fleet metrics and triggers station inspection on card click', () => {
    expect(computeFleetStats(sampleDevices)).toEqual({
      total: 2,
      onlineReady: 1,
      printingNow: 1,
      needsAttention: 1,
    });
    expect(ledToneClass('ONLINE')).toBe('ok');
    expect(ledToneClass('STALE')).toBe('busy');
    expect(ledToneClass('OFFLINE')).toBe('down');

    const onSelect = vi.fn();
    act(() => {
      root.render(
        <LocaleProvider>
          <StationFleetSummary
            devices={sampleDevices}
            filteredDevices={sampleDevices}
            onSelectDevice={onSelect}
          />
        </LocaleProvider>,
      );
    });

    const cards = container.querySelectorAll<HTMLButtonElement>('.wc-fleet-card');
    expect(cards.length).toBe(2);
    expect(container.textContent).toContain('ห้องยาผู้ป่วยนอก 1');
    expect(container.textContent).toContain('Update available');

    act(() => { cards[0]!.click(); });
    expect(onSelect).toHaveBeenCalledWith('dev-1');
  });
});
