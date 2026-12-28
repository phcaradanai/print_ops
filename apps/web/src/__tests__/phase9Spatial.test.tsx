// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../api/session.js';
import { LocaleProvider } from '../i18n/index.js';
import PrinterBindings from '../pages/PrinterBindings.js';
import LocationBindings from '../pages/LocationBindings.js';
import RoutePolicies from '../pages/RoutePolicies.js';
import Runners from '../pages/Runners.js';
import LocalDiagnostics from '../pages/LocalDiagnostics.js';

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

function renderWithSession(node: React.ReactNode) {
  act(() => {
    root.render(
      <MemoryRouter>
        <SessionProvider user={{ id: 'u1', email: 'owner@hospital.local', name: 'Owner', role: 'OWNER' }}>
          <LocaleProvider>{node}</LocaleProvider>
        </SessionProvider>
      </MemoryRouter>,
    );
  });
}

describe('Phase 9 IT routing, runner, and diagnostics spatial views', () => {
  it('renders SpatialStatStrip & SpatialPipelineBanner on PrinterBindings', async () => {
    apiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/v1/printer-template-bindings') {
        return [{ id: 'b1', printerCode: 'OPD_ZD421', templateCode: 'PHARM', paperProfileId: 'pp1', isDefault: true, enabled: true }];
      }
      return [];
    });
    renderWithSession(<PrinterBindings />);
    await flush();
    expect(container.querySelectorAll('.spatial-stat').length).toBe(4);
    expect(container.querySelector('.spatial-pipeline')).not.toBeNull();
  });

  it('renders SpatialStatStrip & SpatialPipelineBanner on LocationBindings', async () => {
    apiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/v1/location-bindings') {
        return [{ id: 'l1', locationCode: 'OPD-01', printerIp: '192.168.10.21', isDefault: true, resolvedPrinterCode: 'OPD_ZD421' }];
      }
      return [];
    });
    renderWithSession(<LocationBindings />);
    await flush();
    expect(container.querySelectorAll('.spatial-stat').length).toBe(4);
    expect(container.querySelector('.spatial-pipeline')).not.toBeNull();
  });

  it('renders SpatialStatStrip & SpatialPipelineBanner on RoutePolicies', async () => {
    apiFetchMock.mockResolvedValue([]);
    renderWithSession(<RoutePolicies />);
    await flush();
    expect(container.querySelectorAll('.spatial-stat').length).toBe(3);
    expect(container.querySelector('.spatial-pipeline')).not.toBeNull();
  });

  it('renders SpatialStatStrip on Runners while keeping single semantic table', async () => {
    apiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/runners') {
        return [
          {
            id: 'r1',
            name: 'OPD Runner',
            hostname: 'opd-pc',
            status: 'ONLINE',
            supportedProtocols: ['raw_tcp_9100', 'windows_spooler'],
            registeredAt: '2026-12-28T00:00:00.000Z',
          },
        ];
      }
      return [];
    });
    renderWithSession(<Runners />);
    await flush();
    expect(container.querySelectorAll('.spatial-stat').length).toBe(4);
    expect(container.querySelectorAll('table').length).toBe(1);
  });

  it('renders diagnostics summary strip and pipeline banner when runners load', async () => {
    apiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/runners') {
        return [{ id: 'r1', name: 'OPD Runner', hostname: 'opd-pc', status: 'ONLINE' }];
      }
      if (path === '/v1/discovered-printers') {
        return [
          {
            id: 'dp1',
            runnerId: 'r1',
            localPrinterName: 'ZD421',
            connectionType: 'usb',
            isDefault: true,
            isShared: false,
            lastSeenAt: '2026-12-28T00:00:00.000Z',
          },
        ];
      }
      return [];
    });
    renderWithSession(<LocalDiagnostics />);
    await flush();
    expect(container.querySelectorAll('.spatial-stat').length).toBe(4);
    expect(container.querySelector('.spatial-pipeline')).not.toBeNull();
  });
});
