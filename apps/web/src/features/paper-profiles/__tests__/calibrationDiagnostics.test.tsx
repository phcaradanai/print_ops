// @vitest-environment jsdom

/**
 * The printer-calibration panel is the only place an operator can see what a
 * label will physically be. These tests pin the four things that make it
 * trustworthy:
 *
 *   1. the diagnostics the API reports are actually shown (media mm/dots,
 *      effective DPI, rotation, mirror, fit scale, offsets);
 *   2. a geometry issue is a warning with actionable text, not a silent number;
 *   3. printing the sheet asks the preview endpoint for an unsaved offset, so
 *      the operator can measure before committing;
 *   4. offsets leave the panel as whole printer dots, never as a draft string.
 */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../../../api/session.js';
import { t as translate } from '../../../i18n/translations.js';
import type { CalibrationSheetDiagnostics } from '../api/printerCalibrationApi.js';
import type { PaperProfile } from '../model/types.js';

const { apiFetchMock, printHtmlDocumentMock } = vi.hoisted(() => ({
  apiFetchMock: vi.fn(),
  printHtmlDocumentMock: vi.fn(),
}));

vi.mock('../../../api/client.js', () => ({ apiFetch: apiFetchMock }));
vi.mock('../components/printHtmlDocument.js', () => ({ printHtmlDocument: printHtmlDocumentMock }));

import { CalibrationSection } from '../components/CalibrationSection.js';

const t = (key: string) => translate('en', key);

const OWNER = { id: 'user-owner', email: 'owner@printerops.local', name: 'Owner', role: 'OWNER' as const };

const PROFILE: PaperProfile = {
  id: 'paper-1',
  code: 'CAL_PAPER_100X50',
  name: 'Calibration paper',
  widthMm: 100,
  heightMm: 50,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'landscape',
  unit: 'mm',
  fields: [],
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

const STORED_CALIBRATION = {
  id: 'cal-1',
  printerId: 'printer-1',
  paperProfileId: PROFILE.id,
  dpi: PROFILE.dpi,
  xOffsetDots: 3,
  yOffsetDots: -4,
};

function diagnostics(overrides: Partial<CalibrationSheetDiagnostics> = {}): CalibrationSheetDiagnostics {
  return {
    printerId: 'printer-1',
    printerCode: 'CAL_PRINTER',
    paperProfileId: PROFILE.id,
    paperProfileCode: PROFILE.code,
    dpi: 203,
    media: { widthMm: 100, heightMm: 50, widthDots: 799, heightDots: 400 },
    effectiveDpi: { x: 101.5, y: 101.5 },
    rotation: 90,
    flipHorizontal: true,
    flipVertical: true,
    fitScale: 0.5,
    calibration: { xOffsetDots: 3, yOffsetDots: -4 },
    matrix: { a: 0, b: 0.5, c: -0.5, d: 0, e: 25, f: 12.5 },
    issues: [],
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;
let previewBodies: Array<Record<string, unknown>>;
let saveBodies: Array<Record<string, unknown>>;

interface MockApi {
  calibrations?: unknown[];
  diagnostics?: CalibrationSheetDiagnostics;
  previewDiagnostics?: CalibrationSheetDiagnostics;
}

function mockApi(api: MockApi = {}) {
  const currentDiagnostics = api.diagnostics ?? diagnostics();
  apiFetchMock.mockImplementation((path: string, init?: RequestInit) => {
    if (path === '/printers') {
      return Promise.resolve([{ id: 'printer-1', code: 'CAL_PRINTER', name: 'Cal printer' }]);
    }
    if (path.startsWith('/v1/printer-calibrations/diagnostics')) return Promise.resolve(currentDiagnostics);
    if (path.startsWith('/v1/printer-calibrations?')) return Promise.resolve(api.calibrations ?? []);
    if (path === '/v1/printer-calibrations/preview-sheet') {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      previewBodies.push(body);
      return Promise.resolve({
        html: '<!doctype html><div data-printops-label-page="true"></div>',
        diagnostics: api.previewDiagnostics
          ?? diagnostics({ calibration: { xOffsetDots: Number(body['xOffsetDots']), yOffsetDots: Number(body['yOffsetDots']) } }),
      });
    }
    if (path === '/v1/printer-calibrations' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      saveBodies.push(body);
      return Promise.resolve({ ...STORED_CALIBRATION, ...body });
    }
    if (path.startsWith('/v1/printer-calibrations/') && init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      saveBodies.push(body);
      return Promise.resolve({ ...STORED_CALIBRATION, ...body });
    }
    return Promise.reject(new Error(`unexpected request: ${path}`));
  });
}

async function flush() {
  for (let index = 0; index < 6; index += 1) {
    await act(async () => { await Promise.resolve(); });
  }
}

async function renderSection() {
  await act(async () => {
    root.render(
      <SessionProvider user={OWNER}>
        <CalibrationSection
          profiles={[PROFILE]}
          defaultProfileId={PROFILE.id}
          anchorRef={{ current: null }}
          t={t}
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

function offsetInput(label: string): HTMLInputElement {
  const field = Array.from(container.querySelectorAll('.ui-field'))
    .find((element) => element.querySelector('.ui-field-label')?.textContent?.includes(label));
  const input = field?.querySelector('input');
  if (!input) throw new Error(`no input for "${label}"`);
  return input as HTMLInputElement;
}

function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  apiFetchMock.mockReset();
  printHtmlDocumentMock.mockReset();
  previewBodies = [];
  saveBodies = [];
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('calibration diagnostics panel', () => {
  it('renders the output geometry the API resolved', async () => {
    mockApi({ calibrations: [STORED_CALIBRATION] });
    await renderSection();

    const text = container.textContent ?? '';
    expect(text).toContain('Output diagnostics');
    expect(text).toContain('Output size (mm)');
    expect(text).toContain('100 × 50 mm');
    expect(text).toContain('Output size (dots)');
    expect(text).toContain('799 × 400 dots');
    expect(text).toContain('Effective DPI');
    expect(text).toContain('101.5 × 101.5');
    expect(text).toContain('Rotation');
    expect(text).toContain('90°');
    expect(text).toContain('Mirrored horizontally and vertically');
    expect(text).toContain('Fit scale');
    expect(text).toContain('50%');
    expect(text).toContain('Saved offsets');
    expect(text).toContain('X 3 · Y -4 dots');

    // The stored offsets load into the editable fields as whole dots.
    expect(offsetInput('X offset (dots)').value).toBe('3');
    expect(offsetInput('Y offset (dots)').value).toBe('-4');
  });

  it('renders a geometry issue as an actionable warning', async () => {
    mockApi({
      calibrations: [STORED_CALIBRATION],
      diagnostics: diagnostics({
        issues: [
          {
            code: 'ROTATION_FIT_SCALED',
            messageKey: 'geometry.issue.rotationFitScaled',
            message: 'A 90° turn does not fit a 100 × 50 mm label, so the label prints at 50% to keep every element.',
            hintKey: 'geometry.fix.swapOrientation',
          },
        ],
      }),
    });
    await renderSection();

    const warning = container.querySelector('.ui-alert--warning');
    expect(warning).not.toBeNull();
    expect(warning?.getAttribute('role')).toBe('alert');
    expect(warning?.textContent).toContain('A quarter turn does not fit this sheet');
    expect(warning?.textContent).toContain('Swap the paper width and height to print it at full size.');
  });

  it('prints the preview sheet for the draft offsets and opens the returned document', async () => {
    mockApi({ calibrations: [STORED_CALIBRATION] });
    await renderSection();

    typeInto(offsetInput('X offset (dots)'), '12.6');
    await flush();

    await act(async () => { button('Print calibration sheet').click(); });
    await flush();

    expect(apiFetchMock).toHaveBeenCalledWith(
      '/v1/printer-calibrations/preview-sheet',
      expect.objectContaining({ method: 'POST' }),
    );
    // A draft offset is printed, not saved: the preview endpoint is the one
    // asked, and it is asked with whole dots.
    expect(previewBodies).toHaveLength(1);
    expect(previewBodies[0]).toMatchObject({
      printerId: 'printer-1',
      paperProfileId: PROFILE.id,
      xOffsetDots: 13,
      yOffsetDots: -4,
    });
    expect(Number.isInteger(previewBodies[0]!['xOffsetDots'])).toBe(true);
    expect(Number.isInteger(previewBodies[0]!['yOffsetDots'])).toBe(true);
    expect(saveBodies).toHaveLength(0);

    expect(printHtmlDocumentMock).toHaveBeenCalledWith(
      '<!doctype html><div data-printops-label-page="true"></div>',
    );
    expect(container.textContent).toContain('Calibration sheet opened for printing.');
    // The panel now shows what the printed sheet reports, not the stale read.
    expect(container.textContent).toContain('X 13 · Y -4 dots');
  });

  it('posts offsets as whole dots when the calibration is saved', async () => {
    mockApi({ calibrations: [] });
    await renderSection();

    typeInto(offsetInput('X offset (dots)'), '7.4');
    typeInto(offsetInput('Y offset (dots)'), '-19.8');
    await flush();

    await act(async () => { button('Save calibration').click(); });
    await flush();

    expect(apiFetchMock).toHaveBeenCalledWith(
      '/v1/printer-calibrations',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(saveBodies).toHaveLength(1);
    expect(saveBodies[0]).toMatchObject({
      printerId: 'printer-1',
      paperProfileId: PROFILE.id,
      dpi: PROFILE.dpi,
      xOffsetDots: 7,
      yOffsetDots: -20,
    });
    expect(Number.isInteger(saveBodies[0]!['xOffsetDots'])).toBe(true);
    expect(Number.isInteger(saveBodies[0]!['yOffsetDots'])).toBe(true);
  });
});
