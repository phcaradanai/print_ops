// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '../i18n/index.js';
import { SessionProvider } from '../api/session.js';
import {
  SpatialHeroCard,
  SpatialPipelineBanner,
  SpatialStatStrip,
} from '../components/spatial/index.js';
import TemplateWorkspace from '../features/templates/TemplateWorkspace.js';
import DiscoveredPrinters from '../pages/DiscoveredPrinters.js';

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

describe('SpatialOverview kit (Phase 7)', () => {
  it('renders stat strips, 3-node pipeline banners, and hero cards with region landmarks', () => {
    act(() => {
      root.render(
        <LocaleProvider>
          <SpatialStatStrip
            label="Summary metrics"
            items={[
              { label: 'Total', value: 12, tone: 'obsidian' },
              { label: 'Ready', value: 9, tone: 'ok' },
            ]}
          />
          <SpatialPipelineBanner
            title="Flow Overview"
            subtitle="Step by step"
            badgeText="3 active"
            nodes={[
              { title: 'Step 1', desc: 'Intake' },
              { title: 'Step 2', desc: 'Render', accent: true },
              { title: 'Step 3', desc: 'Print' },
            ]}
          />
          <SpatialHeroCard label="Station Hero" title="station-01" subtitle="opd">
            <span>Status OK</span>
          </SpatialHeroCard>
        </LocaleProvider>,
      );
    });

    expect(container.querySelectorAll('.spatial-stat').length).toBe(2);
    expect(container.querySelector('.spatial-stat--obsidian')?.textContent).toContain('12');
    expect(container.querySelectorAll('.spatial-pipeline__node').length).toBe(3);
    expect(container.querySelectorAll('section[aria-label]').length).toBe(0);
    expect(container.querySelectorAll('[role="region"][aria-label]').length).toBe(3);
  });
});

describe('Templates Starter Shelf (Phase 7)', () => {
  it('displays template stats & opens the workspace prefilled when selecting a starter card', async () => {
    apiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/v1/templates') {
        return [
          {
            id: 'tpl-1',
            templateCode: 'OPD_SLIP',
            name: 'OPD Slip',
            engine: 'HTML',
            content: '<div>{{label}}</div>',
            status: 'PUBLISHED',
            updatedAt: '2026-12-28T00:00:00.000Z',
          },
        ];
      }
      if (path === '/v1/paper-profiles') return [];
      return [];
    });

    act(() => {
      root.render(
        <MemoryRouter>
          <SessionProvider
            user={{
              id: 'u-owner',
              email: 'owner@hospital.local',
              name: 'Owner',
              role: 'OWNER',
            }}
          >
            <LocaleProvider>
              <TemplateWorkspace />
            </LocaleProvider>
          </SessionProvider>
        </MemoryRouter>,
      );
    });
    await flush();

    expect(container.querySelector('.tpl-starter-shelf')).not.toBeNull();
    expect(container.querySelectorAll('.tpl-starter-card').length).toBe(3);

    const starterBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.tpl-starter-card button'))[0];
    expect(starterBtn).toBeDefined();
    act(() => { starterBtn!.click(); });
    await flush();

    const inputs = Array.from(container.querySelectorAll<HTMLInputElement>('input'));
    expect(inputs.some((el) => el.value === 'PHARM_LABEL_STARTER')).toBe(true);
  });
});

describe('DiscoveredPrinters Visual Deck (Phase 7)', () => {
  it('renders physical hardware cards with unique quick-add buttons preserving table Register label', async () => {
    apiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/v1/discovered-printers') {
        return [
          {
            id: 'dp-1',
            runnerId: 'run-1',
            localPrinterName: 'TCP 10.20.0.8:9100',
            driverName: 'ZDesigner ZD421-203dpi ZPL',
            portName: '10.20.0.8:9100',
            connectionType: 'tcp_ip',
            isDefault: false,
            isShared: false,
            firstSeenAt: '2026-12-28T00:00:00.000Z',
            lastSeenAt: '2026-12-28T00:00:00.000Z',
          },
        ];
      }
      if (path === '/runners') return [];
      return [];
    });

    act(() => {
      root.render(
        <MemoryRouter>
          <LocaleProvider>
            <DiscoveredPrinters />
          </LocaleProvider>
        </MemoryRouter>,
      );
    });
    await flush();

    const visualGrid = container.querySelector('.dp-visual-grid');
    expect(visualGrid).not.toBeNull();
    expect(visualGrid!.querySelectorAll('.hw-visual').length).toBe(1);
    const registerButtons = Array.from(container.querySelectorAll('button')).filter(
      (btn) => btn.textContent?.trim() === 'Register',
    );
    expect(registerButtons.length).toBe(1);
    const quickAddButtons = Array.from(container.querySelectorAll('button')).filter(
      (btn) => btn.textContent?.trim() === 'Add printer',
    );
    expect(quickAddButtons.length).toBe(1);
  });
});
