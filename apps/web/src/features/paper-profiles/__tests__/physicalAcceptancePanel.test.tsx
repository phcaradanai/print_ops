// @vitest-environment jsdom

/**
 * The physical-acceptance panel is where a printed fidelity sheet becomes a
 * decision. These tests pin the things that make the verdict trustworthy:
 *
 *   1. the action prints the sheet the API returned (same document, no redraw);
 *   2. the table shows the service's expected millimetres, takes a measurement
 *      per mark, and posts exactly those numbers;
 *   3. the deviation is rendered in millimetres and printer dots, and pass/fail
 *      is the service's verdict — never a browser comparison;
 *   4. every visible string comes through the injected `t`.
 */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../../../api/session.js';
import type {
  AcceptanceMeasurementResult,
  AcceptanceResult,
  AcceptanceTarget,
  PrintAcceptanceSession,
} from '../api/printAcceptanceApi.js';

const { createMock, measureMock, fetchMock, printMock } = vi.hoisted(() => ({
  createMock: vi.fn(),
  measureMock: vi.fn(),
  fetchMock: vi.fn(),
  printMock: vi.fn(),
}));

vi.mock('../api/printAcceptanceApi.js', () => ({
  createAcceptanceSession: createMock,
  measureAcceptanceSession: measureMock,
  fetchAcceptanceSession: fetchMock,
}));
vi.mock('../components/printHtmlDocument.js', () => ({ printHtmlDocument: printMock }));

import { PhysicalAcceptancePanel, formatAcceptanceDeviation } from '../components/PhysicalAcceptancePanel.js';

const t = (key: string) => key;

const OWNER = { id: 'user-owner', email: 'owner@printerops.local', name: 'Owner', role: 'OWNER' as const };

const TARGETS: AcceptanceTarget[] = [
  {
    id: 'marker-tl',
    labelKey: 'page.paperProfiles.acceptanceMarkTopLeft',
    kind: 'corner',
    expectedXMm: 2,
    expectedYMm: 2,
    expectedXDots: 16,
    expectedYDots: 16,
    expectedWidthMm: 6,
    expectedHeightMm: 6,
    expectedWidthDots: 48,
    expectedHeightDots: 48,
  },
  {
    id: 'rectangle-40x20',
    labelKey: 'page.paperProfiles.acceptanceMarkRectangle',
    kind: 'rectangle',
    expectedXMm: 8,
    expectedYMm: 6,
    expectedXDots: 64,
    expectedYDots: 48,
    expectedWidthMm: 40,
    expectedHeightMm: 20,
  },
  {
    id: 'label-size',
    labelKey: 'page.paperProfiles.acceptanceMarkLabelSize',
    kind: 'label',
    expectedXMm: 0,
    expectedYMm: 0,
    expectedXDots: 0,
    expectedYDots: 0,
    expectedWidthMm: 100,
    expectedHeightMm: 50,
  },
];

const SHEET_HTML = '<!doctype html><div data-printops-fidelity-lab="true"></div>';

function session(overrides: Partial<PrintAcceptanceSession> = {}): PrintAcceptanceSession {
  return {
    id: 'pa_test',
    printerId: 'printer-1',
    printerCode: 'TEST_PRINTER',
    paperProfileId: 'paper-1',
    paperProfileCode: 'TEST_PAPER',
    dpi: 203,
    policy: 'actual',
    toleranceMm: 0.5,
    createdAt: '2026-01-01T00:00:00.000Z',
    status: 'OPEN',
    persistence: 'in-memory',
    targets: TARGETS,
    diagnostics: {} as PrintAcceptanceSession['diagnostics'],
    calibration: { xOffsetDots: 0, yOffsetDots: 0 },
    result: null,
    ...overrides,
  };
}

function measurement(target: AcceptanceTarget, deviationMm = 0): AcceptanceMeasurementResult {
  return {
    id: target.id,
    expectedXMm: target.expectedXMm,
    expectedYMm: target.expectedYMm,
    measuredXMm: target.expectedXMm + deviationMm,
    measuredYMm: target.expectedYMm,
    deviationXMm: deviationMm,
    deviationYMm: 0,
    deviationMm,
    deviationDots: Math.round((deviationMm * 203) / 25.4),
    passed: deviationMm <= 0.5,
  };
}

function result(overrides: Partial<AcceptanceResult> = {}): AcceptanceResult {
  return {
    toleranceMm: 0.5,
    measuredAt: '2026-01-01T00:00:00.000Z',
    passed: true,
    complete: true,
    measuredCount: TARGETS.length,
    requiredCount: TARGETS.length,
    missingTargetIds: [],
    failedIds: [],
    maxDeviationMm: 0,
    maxDeviationDots: 0,
    measurements: TARGETS.map((target) => measurement(target)),
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

function flush(): Promise<void> {
  return (async () => {
    for (let index = 0; index < 6; index += 1) {
      await act(async () => { await Promise.resolve(); });
    }
  })();
}

async function renderPanel() {
  await act(async () => {
    root.render(
      <SessionProvider user={OWNER}>
        <PhysicalAcceptancePanel
          t={t}
          printerId="printer-1"
          paperProfileId="paper-1"
          dpi={203}
          printDocument={printMock}
        />
      </SessionProvider>,
    );
  });
  await flush();
}

function button(label: string): HTMLButtonElement {
  const match = Array.from(container.querySelectorAll('button'))
    .find((element) => element.textContent?.trim() === label);
  if (!match) throw new Error(`no button labelled "${label}"`);
  return match as HTMLButtonElement;
}

function field(id: string): HTMLInputElement {
  const input = container.querySelector('#' + id);
  if (!input) throw new Error(`no input #${id}`);
  return input as HTMLInputElement;
}

function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Types the operator's measurements: expected position, and size when asked. */
async function fillAllMeasurements(override: Record<string, { x?: number }> = {}) {
  for (const target of TARGETS) {
    const forced = override[target.id]?.x;
    typeInto(field(`acceptance-pa_test-${target.id}-x`), String(forced ?? target.expectedXMm));
    typeInto(field(`acceptance-pa_test-${target.id}-y`), String(target.expectedYMm));
    if (target.expectedWidthMm !== undefined && target.expectedHeightMm !== undefined) {
      typeInto(field(`acceptance-pa_test-${target.id}-width`), String(target.expectedWidthMm));
      typeInto(field(`acceptance-pa_test-${target.id}-height`), String(target.expectedHeightMm));
    }
  }
  await flush();
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  createMock.mockReset();
  measureMock.mockReset();
  fetchMock.mockReset();
  printMock.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('physical acceptance panel', () => {
  it('prints the fidelity sheet the service returns and lists its expected marks', async () => {
    createMock.mockResolvedValue({ session: session(), html: SHEET_HTML });
    await renderPanel();

    await act(async () => { button('page.paperProfiles.acceptancePrintSheet').click(); });
    await flush();

    expect(createMock).toHaveBeenCalledWith({
      printerId: 'printer-1',
      paperProfileId: 'paper-1',
      dpi: 203,
    });
    expect(printMock).toHaveBeenCalledWith(SHEET_HTML);
    expect(container.textContent).toContain('page.paperProfiles.acceptanceCreated');

    const text = container.textContent ?? '';
    // Table header and one row per expected mark, all through `t`.
    expect(text).toContain('page.paperProfiles.acceptanceColumnMark');
    expect(text).toContain('page.paperProfiles.acceptanceColumnExpected');
    expect(text).toContain('page.paperProfiles.acceptanceColumnDeviation');
    expect(text).toContain('page.paperProfiles.acceptanceMarkTopLeft');
    expect(text).toContain('page.paperProfiles.acceptanceMarkRectangle');
    expect(text).toContain('page.paperProfiles.acceptanceMarkLabelSize');
    // Expected value: position plus the known size, in translated units.
    expect(text).toContain(
      '2 / 2 page.paperProfiles.acceptanceUnitMm (6 × 6 page.paperProfiles.acceptanceUnitMm)',
    );
    expect(text).toContain(
      '8 / 6 page.paperProfiles.acceptanceUnitMm (40 × 20 page.paperProfiles.acceptanceUnitMm)',
    );
    // Nothing measured yet: a pending badge, not a pass.
    expect(text).toContain('page.paperProfiles.acceptanceStatusPending');
    expect(text).not.toContain('page.paperProfiles.acceptanceStatusPassed');

    // Four numeric inputs per sized mark (x, y, width, height); two for a plain point.
    expect(container.querySelector('#acceptance-pa_test-marker-tl-x')).not.toBeNull();
    expect(container.querySelector('#acceptance-pa_test-marker-tl-height')).not.toBeNull();
  });

  it('posts the measured numbers and renders a passing deviation and badge', async () => {
    const passResult = result();
    createMock.mockResolvedValue({ session: session(), html: SHEET_HTML });
    measureMock.mockResolvedValue({ session: session({ status: 'PASSED', result: passResult }), result: passResult });
    await renderPanel();

    await act(async () => { button('page.paperProfiles.acceptancePrintSheet').click(); });
    await flush();
    await fillAllMeasurements();

    await act(async () => { button('page.paperProfiles.acceptanceVerify').click(); });
    await flush();

    expect(measureMock).toHaveBeenCalledTimes(1);
    const [sessionId, measurements] = measureMock.mock.calls[0] as [string, Array<Record<string, number | string>>];
    expect(sessionId).toBe('pa_test');
    expect(measurements).toHaveLength(TARGETS.length);
    expect(measurements[0]).toEqual({
      id: 'marker-tl',
      measuredXMm: 2,
      measuredYMm: 2,
      measuredWidthMm: 6,
      measuredHeightMm: 6,
    });

    const text = container.textContent ?? '';
    // Deviation is shown in millimetres and printer dots, from the service.
    expect(text).toContain(
      '0 page.paperProfiles.acceptanceUnitMm · 0 page.paperProfiles.acceptanceUnitDots',
    );
    expect(text).toContain('page.paperProfiles.acceptanceStatusPassed');
    expect(text).toContain('page.paperProfiles.acceptanceOverallPassed');
    expect(text).toContain('page.paperProfiles.acceptanceMeasured');
  });

  it('shows a failing deviation and the overall failed state', async () => {
    const failed = result({
      passed: false,
      failedIds: ['marker-tl'],
      maxDeviationMm: 1.25,
      maxDeviationDots: 10,
      measurements: TARGETS.map((target) => (
        target.id === 'marker-tl'
          ? { ...measurement(target, 1.25), deviationXMm: 1.25, deviationMm: 1.25, deviationDots: 10, passed: false }
          : measurement(target)
      )),
    });
    createMock.mockResolvedValue({ session: session(), html: SHEET_HTML });
    measureMock.mockResolvedValue({ session: session({ status: 'FAILED', result: failed }), result: failed });
    await renderPanel();

    await act(async () => { button('page.paperProfiles.acceptancePrintSheet').click(); });
    await flush();
    await fillAllMeasurements({ 'marker-tl': { x: 3.25 } });

    await act(async () => { button('page.paperProfiles.acceptanceVerify').click(); });
    await flush();

    const [, measurements] = measureMock.mock.calls[0] as [string, Array<Record<string, number | string>>];
    expect(measurements[0]).toMatchObject({ id: 'marker-tl', measuredXMm: 3.25 });

    const text = container.textContent ?? '';
    expect(text).toContain('1.25 page.paperProfiles.acceptanceUnitMm · 10 page.paperProfiles.acceptanceUnitDots');
    expect(text).toContain('page.paperProfiles.acceptanceStatusFailed');
    expect(text).toContain('page.paperProfiles.acceptanceOverallFailed');
    expect(text).toContain('page.paperProfiles.acceptanceMeasuredFailed');
    expect(text).toContain('±0.5 page.paperProfiles.acceptanceUnitMm');
  });

  it('formats deviations with translated units and two decimal places of mm', () => {
    expect(formatAcceptanceDeviation(0, 0, t)).toBe(
      '0 page.paperProfiles.acceptanceUnitMm · 0 page.paperProfiles.acceptanceUnitDots',
    );
    expect(formatAcceptanceDeviation(1.25, 10, t)).toBe(
      '1.25 page.paperProfiles.acceptanceUnitMm · 10 page.paperProfiles.acceptanceUnitDots',
    );
    expect(formatAcceptanceDeviation(0.4, 3.2, t)).toBe(
      '0.4 page.paperProfiles.acceptanceUnitMm · 3 page.paperProfiles.acceptanceUnitDots',
    );
  });
});
