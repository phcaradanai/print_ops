import { describe, expect, it } from 'vitest';

import {
  validatePaperProfileCreate,
  validatePaperProfileUpdate,
} from '../routes/v1/paper-profile-validation.js';
import { buildApp } from '../app.js';
import type { PaperProfile } from '@printerops/domain';

/**
 * The persisted multi-column switch, end to end.
 *
 * The representation is a boolean inside the layout block, so the API has to
 * (a) refuse a non-boolean switch, (b) stop validating a switched-off tiling's
 * inert numbers, and (c) make the migrated switch explicit on every read
 * without touching the operator's numbers.
 */
const PROFILE = {
  code: 'MULTI_2UP',
  name: 'Multi 2-up',
  widthMm: 104,
  heightMm: 30,
  marginTopMm: 1,
  marginRightMm: 2,
  marginBottomMm: 1,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'landscape',
  unit: 'mm',
};

const TILING = { columns: 2, cellWidthMm: 48, cellHeightMm: 25, columnGapMm: 4, rowPitchMm: 28 };

const STORED: PaperProfile = {
  ...PROFILE,
  layout: TILING,
  id: 'p1',
  fields: [],
  createdAt: new Date(0),
  updatedAt: new Date(0),
} as PaperProfile;

async function login(app: Awaited<ReturnType<typeof buildApp>>['app'], email: string): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { email, password: 'Dev-password1!' },
  });
  expect(response.statusCode).toBe(200);
  return (response.json() as { token: string }).token;
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

describe('API multi-column switch — validation', () => {
  it('accepts an explicit boolean and refuses any other value', () => {
    expect(validatePaperProfileCreate({ ...PROFILE, layout: { ...TILING, enabled: true } })).toEqual([]);
    const issues = validatePaperProfileCreate({ ...PROFILE, layout: { ...TILING, enabled: 'yes' } });
    expect(issues).toEqual([{ field: 'layout.enabled', message: 'layout.enabled must be a boolean' }]);
  });

  it('refuses an unknown sizing option but accepts the two stored ones', () => {
    expect(validatePaperProfileCreate({ ...PROFILE, layout: { ...TILING, sizing: 'auto' } })).toEqual([]);
    expect(validatePaperProfileCreate({ ...PROFILE, layout: { ...TILING, sizing: 'manual' } })).toEqual([]);
    expect(validatePaperProfileCreate({ ...PROFILE, layout: { ...TILING, sizing: 'equal' } })[0]!.field)
      .toBe('layout.sizing');
  });

  it('does not validate a switched-off tiling — the numbers are preserved, not used', () => {
    // 2 x 90 mm cells and a 900 mm cell height cannot fit this sheet, but OFF
    // means the single-label workflow, so nothing may block the save.
    expect(validatePaperProfileCreate({
      ...PROFILE,
      layout: { columns: 2, cellWidthMm: 90, cellHeightMm: 900, columnGapMm: 0, rowPitchMm: 1, enabled: false },
    })).toEqual([]);
    // The same numbers with the switch ON are a genuine error with the numbers.
    const issues = validatePaperProfileCreate({
      ...PROFILE,
      layout: { columns: 2, cellWidthMm: 90, cellHeightMm: 900, columnGapMm: 0, rowPitchMm: 900, enabled: true },
    });
    expect(issues.length).toBeGreaterThan(0);
  });

  it('ignores an invalid column count while the switch is off and enforces it when on', () => {
    expect(validatePaperProfileCreate({ ...PROFILE, layout: { ...TILING, columns: 0, enabled: false } })).toEqual([]);
    expect(validatePaperProfileCreate({ ...PROFILE, layout: { ...TILING, columns: 0, enabled: true } })[0]!.field)
      .toBe('layout.columns');
  });

  it('accepts a disabled patch on a stored tiling without touching its numbers', () => {
    expect(validatePaperProfileUpdate(STORED, { layout: { ...TILING, enabled: false } })).toEqual([]);
  });
});

describe('API multi-column switch — round-trip and read migration', () => {
  it('round-trips the flag and preserves the stored numbers when it is switched off', async () => {
    const { app } = await buildApp();
    try {
      const admin = await login(app, 'admin@printerops.local');
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles',
        headers: auth(admin),
        payload: { ...PROFILE, layout: { ...TILING, enabled: true, sizing: 'auto' } },
      });
      expect(created.statusCode).toBe(201);
      const body = created.json() as { id: string; layout?: Record<string, unknown> };
      expect(body.layout).toMatchObject({ enabled: true, sizing: 'auto', columns: 2, cellWidthMm: 48 });

      const disabled = await app.inject({
        method: 'PUT',
        url: `/api/v1/paper-profiles/${body.id}`,
        headers: auth(admin),
        payload: { layout: { ...TILING, enabled: false } },
      });
      expect(disabled.statusCode).toBe(200);
      expect((disabled.json() as { layout?: Record<string, unknown> }).layout).toMatchObject({
        enabled: false,
        columns: 2,
        cellWidthMm: 48,
        cellHeightMm: 25,
        columnGapMm: 4,
        rowPitchMm: 28,
      });

      const read = await app.inject({
        method: 'GET',
        url: `/api/v1/paper-profiles/${body.id}`,
        headers: auth(admin),
      });
      expect(read.statusCode).toBe(200);
      expect((read.json() as { layout?: Record<string, unknown> }).layout).toMatchObject({ enabled: false, columns: 2 });
    } finally {
      await app.close();
    }
  });

  it('makes the migrated switch explicit on read for legacy profiles', async () => {
    const { app } = await buildApp();
    try {
      const admin = await login(app, 'admin@printerops.local');
      // Legacy 2-up: no switch, two columns. Read back as enabled.
      const legacyTiling = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles',
        headers: auth(admin),
        payload: { ...PROFILE, code: 'LEGACY_2UP', layout: TILING },
      });
      expect(legacyTiling.statusCode).toBe(201);
      expect((legacyTiling.json() as { layout?: Record<string, unknown> }).layout).toMatchObject({
        enabled: true, columns: 2, cellWidthMm: 48,
      });

      // Legacy single label: no switch, one column. Read back as disabled, and
      // the inert cell stays exactly as stored.
      const legacySingle = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles',
        headers: auth(admin),
        payload: {
          ...PROFILE,
          code: 'LEGACY_SINGLE',
          layout: { columns: 1, cellWidthMm: 100, cellHeightMm: 30, columnGapMm: 0, rowPitchMm: 30 },
        },
      });
      expect(legacySingle.statusCode).toBe(201);
      expect((legacySingle.json() as { layout?: Record<string, unknown> }).layout).toMatchObject({
        enabled: false, columns: 1, cellWidthMm: 100,
      });
    } finally {
      await app.close();
    }
  });
});
