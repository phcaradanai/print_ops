// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../api/session.js';
import { LocaleProvider } from '../i18n/index.js';
import AuditLogs from '../pages/AuditLogs.js';
import UsersRoles from '../pages/UsersRoles.js';
import ExportCenter from '../pages/ExportCenter.js';
import AccountSecurity from '../pages/AccountSecurity.js';

const { apiFetchMock } = vi.hoisted(() => ({
  apiFetchMock: vi.fn(),
}));

vi.mock('../api/client.js', async () => {
  const actual = await vi.importActual<typeof import('../api/client.js')>('../api/client.js');
  return {
    ...actual,
    apiFetch: apiFetchMock,
    getCurrentUser: vi.fn(async () => ({
      id: 'u-owner',
      email: 'owner@hospital.local',
      name: 'Owner',
      role: 'OWNER',
    })),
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
        <SessionProvider user={{ id: 'u-owner', email: 'owner@hospital.local', name: 'Owner', role: 'OWNER' }}>
          <LocaleProvider>{node}</LocaleProvider>
        </SessionProvider>
      </MemoryRouter>,
    );
  });
}

describe('Phase 10 admin, audit, export, and security spatial views', () => {
  it('renders SpatialStatStrip above AuditLogs table', async () => {
    apiFetchMock.mockResolvedValueOnce([
      {
        id: 'log-1',
        action: 'printer.created',
        actorId: 'u-owner',
        resourceType: 'printer',
        resourceId: 'p-1',
        occurredAt: '2026-12-28T05:00:00.000Z',
        traceId: 'trace-1',
      },
    ]);
    renderWithSession(<AuditLogs />);
    await flush();
    expect(container.querySelectorAll('.spatial-stat').length).toBe(3);
  });

  it('renders directory & access KPIs on UsersRoles', async () => {
    apiFetchMock.mockResolvedValueOnce([
      { id: 'u-owner', email: 'owner@hospital.local', name: 'Owner', role: 'OWNER', isActive: true, createdAt: '2026-12-01T00:00:00.000Z' },
      { id: 'u-op', email: 'op@hospital.local', name: 'Operator', role: 'OPERATOR', isActive: false, createdAt: '2026-12-05T00:00:00.000Z' },
    ]);
    renderWithSession(<UsersRoles />);
    await flush();
    expect(container.querySelectorAll('.spatial-stat').length).toBe(4);
    expect(container.querySelectorAll('table').length).toBe(1);
  });

  it('renders export summary and 3-step pipeline on ExportCenter', () => {
    renderWithSession(<ExportCenter />);
    expect(container.querySelectorAll('.spatial-stat').length).toBe(2);
    expect(container.querySelector('.spatial-pipeline')).not.toBeNull();
  });

  it('renders Obsidian security card with signed-in identity on AccountSecurity', () => {
    renderWithSession(<AccountSecurity />);
    const hero = container.querySelector('.spatial-hero--obsidian');
    expect(hero).not.toBeNull();
    expect(hero?.textContent).toContain('owner@hospital.local');
  });
});
