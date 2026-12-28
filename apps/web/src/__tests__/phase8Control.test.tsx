// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../api/session.js';
import { LocaleProvider } from '../i18n/index.js';
import WebControlContent from '../pages/WebControlContent.js';
import WebControlReleases from '../pages/WebControlReleases.js';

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

describe('WebControlContent Spatial Pipeline (Phase 8)', () => {
  it('renders stat strip & 3-node content sync pipeline above controls', async () => {
    apiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/v1/paper-profiles') {
        return [{ id: 'pp-1', code: 'LABEL_80X50', name: 'Label 80x50', widthMm: 80, heightMm: 50, dpi: 203 }];
      }
      if (path === '/v1/templates') {
        return [
          {
            id: 'tpl-1',
            templateCode: 'PHARM_OPD',
            name: 'OPD Pharm',
            engine: 'HTML',
            status: 'PUBLISHED',
            updatedAt: '2026-12-28T00:00:00.000Z',
          },
        ];
      }
      if (path === '/v1/control/devices') {
        return [
          {
            deviceId: 'dev-1',
            installationId: 'inst-1',
            siteId: 'opd',
            hostname: 'OPD-01',
            platform: 'win32',
            architecture: 'x64',
            appVersion: '0.1.97',
            schemaVersion: 1,
            runnerVersion: '0.1.97',
            enrolledAt: '2026-12-01T00:00:00.000Z',
            lastSeenAt: '2026-12-28T00:00:00.000Z',
            connectionState: 'ONLINE',
            printState: 'IDLE',
            otaState: 'IDLE',
            lastOtaOperation: null,
            status: 'ACTIVE',
            capabilities: ['content-sync-v1', 'content-pull-v1'],
            latestCompatibleVersion: '0.1.97',
            hasUpdateAvailable: false,
          },
        ];
      }
      return [];
    });

    act(() => {
      root.render(
        <MemoryRouter>
          <SessionProvider user={{ id: 'u1', email: 'o@h.local', name: 'Owner', role: 'OWNER' }}>
            <LocaleProvider>
              <WebControlContent />
            </LocaleProvider>
          </SessionProvider>
        </MemoryRouter>,
      );
    });
    await flush();

    expect(container.querySelectorAll('.spatial-stat').length).toBe(3);
    expect(container.querySelector('.spatial-pipeline')).not.toBeNull();
    expect(container.textContent).toContain('1 of 1 stations sync-ready');
  });
});

describe('WebControlReleases Spatial Overview (Phase 8)', () => {
  it('renders Obsidian release metrics & Ed25519 OTA rollout banner above release table', async () => {
    apiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/v1/control/releases') {
        return [
          {
            id: 'r1',
            version: '0.1.97',
            channel: 'stable',
            platform: 'windows-x64',
            architecture: 'x64',
            schemaVersion: 11,
            manifestRef: 'm1',
            artifactRef: 'a1',
            sha256: 'abc',
            signature: 'sig',
            minSupportedVersion: '0.1.50',
            status: 'AVAILABLE',
            createdAt: '2026-12-28T00:00:00.000Z',
            isLatest: true,
          },
          {
            id: 'r0',
            version: '0.1.95',
            channel: 'stable',
            platform: 'windows-x64',
            architecture: 'x64',
            schemaVersion: 11,
            manifestRef: 'm0',
            artifactRef: 'a0',
            sha256: 'def',
            signature: 'sig0',
            minSupportedVersion: '0.1.50',
            status: 'REVOKED',
            createdAt: '2026-12-10T00:00:00.000Z',
          },
        ];
      }
      if (path === '/v1/control/devices') return [];
      if (path === '/v1/control/releases/defaults') return { schemaVersion: 11 };
      if (path === '/v1/control/storage-settings') return { provider: 'local', localPath: '/data/releases', minio: {} };
      return [];
    });

    act(() => {
      root.render(
        <MemoryRouter>
          <SessionProvider user={{ id: 'u1', email: 'o@h.local', name: 'Owner', role: 'OWNER' }}>
            <LocaleProvider>
              <WebControlReleases />
            </LocaleProvider>
          </SessionProvider>
        </MemoryRouter>,
      );
    });
    await flush();

    expect(container.querySelector('.spatial-stat--obsidian')?.textContent).toContain('v0.1.97');
    expect(container.querySelector('.spatial-pipeline')?.textContent).toContain('Ed25519 Verified');
    expect(container.querySelectorAll('.spatial-stat').length).toBe(4);
  });
});
