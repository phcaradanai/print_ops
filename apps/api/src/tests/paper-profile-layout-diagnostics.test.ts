import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';

import type { PaperProfile } from '@printerops/domain';
import { buildApp } from '../app.js';
import { registerApiErrorHandler } from '../infra/http/error-handler.js';
import { validatePaperProfileCreate, validatePaperProfileUpdate } from '../routes/v1/paper-profile-validation.js';

/** A minimal PNG (signature + IHDR + IEND) for the import endpoint. */
function pngBase64(width = 100, height = 50): string {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8;
  ihdrData[9] = 2;
  const chunk = (type: string, data: Buffer) => {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(data.length, 0);
    header.write(type, 4, 'ascii');
    return Buffer.concat([header, data, Buffer.alloc(4)]);
  };
  return Buffer.concat([signature, chunk('IHDR', ihdrData), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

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

/**
 * The reported profile: 100 x 75 mm, 1 mm top/bottom margins, 203 dpi, and a
 * stored single-column cell of 100 x 75 mm.
 */
const REPORT_PROFILE = {
  code: 'REPORT_100X75',
  name: 'Report 100 x 75',
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 1,
  marginRightMm: 0,
  marginBottomMm: 1,
  marginLeftMm: 0,
  dpi: 203,
  orientation: 'landscape',
  unit: 'mm',
  layout: { columns: 1, cellWidthMm: 100, cellHeightMm: 75, columnGapMm: 0, rowPitchMm: 75 },
};

const REPORT_STORED: PaperProfile = {
  ...REPORT_PROFILE,
  id: 'p1',
  fields: [],
  createdAt: new Date(0),
  updatedAt: new Date(0),
} as PaperProfile;

describe('API paper-profile layout validation — single label', () => {
  it('accepts the reported 100 x 75 profile on create and on a margins-only patch', () => {
    expect(validatePaperProfileCreate(REPORT_PROFILE)).toEqual([]);
    // The stored cell was authored against 73 mm of printable height; a patch
    // that only changes the margins must not trip the (tiling) fit rule.
    expect(validatePaperProfileUpdate(REPORT_STORED, { marginTopMm: 2 })).toEqual([]);
    expect(validatePaperProfileUpdate(REPORT_STORED, { layout: REPORT_PROFILE.layout })).toEqual([]);
  });

  it('does not produce NaN for a legacy partial layout', () => {
    expect(validatePaperProfileCreate({
      ...REPORT_PROFILE,
      layout: { columns: 2, cellWidthMm: 48, cellHeightMm: 25 },
    })).toEqual([]);
  });
});

describe('API paper-profile layout validation — genuine tiling', () => {
  it('rejects a two-column tiling with an oversized cell, with the expected numbers', () => {
    const issues = validatePaperProfileCreate({
      ...REPORT_PROFILE,
      layout: { columns: 2, cellWidthMm: 50, cellHeightMm: 75, columnGapMm: 0, rowPitchMm: 75 },
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]!.field).toBe('layout.cellHeightMm');
    expect(issues[0]!.message).toContain('75.00 mm (599 dots)');
    expect(issues[0]!.message).toContain('73.00 mm (583 dots)');
    expect(issues[0]!.message).toContain('2.00 mm too tall');
  });

  it('rejects a patch that turns a valid profile into an overlapping tiling', () => {
    const issues = validatePaperProfileUpdate(REPORT_STORED, {
      layout: { columns: 2, cellWidthMm: 48, cellHeightMm: 30, columnGapMm: 0, rowPitchMm: 20 },
    });
    expect(issues[0]!.field).toBe('layout.rowPitchMm');
    expect(issues[0]!.message).toContain('overlap by 10.00 mm (80 dots)');
  });

  it('rejects a tiling wider than the printable width with dots', () => {
    const issues = validatePaperProfileCreate({
      ...REPORT_PROFILE,
      layout: { columns: 2, cellWidthMm: 52, cellHeightMm: 30, columnGapMm: 0, rowPitchMm: 30 },
    });
    expect(issues[0]!.field).toBe('layout');
    expect(issues[0]!.message).toContain('104.00 mm (831 dots)');
    expect(issues[0]!.message).toContain('4.00 mm too wide');
  });
});

describe('API paper-profile layout — HTTP and import', () => {
  it('creates and patches the reported profile through the API instead of rejecting it', async () => {
    const { app } = await buildApp();
    try {
      const admin = await login(app, 'admin@printerops.local');
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles',
        headers: auth(admin),
        payload: REPORT_PROFILE,
      });
      expect(created.statusCode).toBe(201);
      const body = created.json() as { id: string; layout?: { cellHeightMm: number } };
      // The stored snapshot is untouched; only resolution normalises it.
      expect(body.layout?.cellHeightMm).toBe(75);

      const patched = await app.inject({
        method: 'PUT',
        url: `/api/v1/paper-profiles/${body.id}`,
        headers: auth(admin),
        payload: { marginTopMm: 2 },
      });
      expect(patched.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('refuses an import that carries a genuine tiling overflow and normalises a single-label cell', async () => {
    const { app } = await buildApp();
    try {
      const admin = await login(app, 'admin@printerops.local');
      const rejected = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profile-imports',
        headers: auth(admin),
        payload: {
          fileName: 'label.png',
          declaredMimeType: 'image/png',
          dataBase64: pngBase64(),
          profile: {
            ...REPORT_PROFILE,
            layout: { columns: 2, cellWidthMm: 50, cellHeightMm: 75, columnGapMm: 0, rowPitchMm: 75 },
          },
          fitMode: 'contain',
        },
      });
      expect(rejected.statusCode).toBe(400);
      const body = rejected.json() as { error: string; message: string; details: string[] };
      expect(body.error).toBe('VALIDATION_ERROR');
      expect(body.details.join(' | ')).toContain('profile.layout is invalid');
      expect(body.details.join(' | ')).toContain('2.00 mm (16 dots) too tall');

      const accepted = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profile-imports',
        headers: auth(admin),
        payload: {
          fileName: 'label.png',
          declaredMimeType: 'image/png',
          dataBase64: pngBase64(),
          profile: { ...REPORT_PROFILE, code: 'REPORT_IMPORTED' },
          fitMode: 'contain',
        },
      });
      expect(accepted.statusCode).toBe(201);
      const acceptedBody = accepted.json() as { profile: { layout?: { cellWidthMm: number; cellHeightMm: number } } };
      // The inert cell is normalised on import, so the stored state cannot
      // contradict the media and later fail intake.
      expect(acceptedBody.profile.layout).toMatchObject({ columns: 1, cellWidthMm: 100, cellHeightMm: 73 });
    } finally {
      await app.close();
    }
  });
});

describe('API error handler — a thrown geometry error is a 422, not a 500', () => {
  it('maps a paper-profile RangeError to a structured 422 with the numbers', async () => {
    const app = Fastify({ logger: false });
    registerApiErrorHandler(app);
    app.get('/geometry', async () => {
      throw new RangeError(
        'layout.cellHeightMm must fit the printable height: the cell is 75.00 mm (599 dots) tall, '
        + 'but the printable height is 73.00 mm (583 dots) — 2.00 mm too tall',
      );
    });
    try {
      const response = await app.inject({ method: 'GET', url: '/geometry' });
      expect(response.statusCode).toBe(422);
      const body = response.json() as { code: string; status: number; detail: string; type: string };
      expect(body.code).toBe('PAPER_PROFILE_GEOMETRY');
      expect(body.status).toBe(422);
      expect(body.type).toContain('PAPER_PROFILE_GEOMETRY');
      expect(body.detail).toContain('73.00 mm (583 dots)');
    } finally {
      await app.close();
    }
  });

  it('leaves an unrelated failure a 500', async () => {
    const app = Fastify({ logger: false });
    registerApiErrorHandler(app);
    app.get('/boom', async () => {
      throw new RangeError('Invalid array length');
    });
    try {
      const response = await app.inject({ method: 'GET', url: '/boom' });
      expect(response.statusCode).toBe(500);
      expect((response.json() as { code: string }).code).not.toBe('PAPER_PROFILE_GEOMETRY');
    } finally {
      await app.close();
    }
  });
});
