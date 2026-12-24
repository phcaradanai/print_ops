import { describe, expect, it } from 'vitest';
import type { PaperProfile } from '@printerops/domain';
import { buildApp } from '../app.js';
import { validatePaperProfileCreate, validatePaperProfileUpdate } from '../routes/v1/paper-profile-validation.js';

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

const validProfile = {
  code: 'VALID_100X50',
  name: 'Valid 100x50',
  widthMm: 100,
  heightMm: 50,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'portrait',
  unit: 'mm',
};

describe('paper profile server-side validation', () => {
  it('accepts a text field display width and #rrggbb bgColor, rejects CSS injection', () => {
    const field = { id: 'f1', key: 'name', label: 'Name', defaultValue: '', type: 'text', xMm: 5, yMm: 5, fontSize: 10, bold: false, color: '#000000', align: 'left' };
    expect(validatePaperProfileCreate({ ...validProfile, fields: [{ ...field, yMm: 40, displayWidthMm: 30, bgColor: '#FFEE00' }] })).toEqual([]);
    expect(validatePaperProfileCreate({ ...validProfile, fields: [{ ...field, bgColor: 'red;background-image:url(x)' }] })[0]?.field).toBe('fields.f1.bgColor');
    expect(validatePaperProfileCreate({ ...validProfile, fields: [{ ...field, displayWidthMm: 0 }] })[0]?.field).toBe('fields.f1.displayWidthMm');
    expect(validatePaperProfileCreate({ ...validProfile, fields: [{ ...field, yMm: 40, prefix: 'HN ', decimals: 2, thousands: true, dateFormat: 'DD/MM/BBBB' }] })).toEqual([]);
    expect(validatePaperProfileCreate({ ...validProfile, fields: [{ ...field, yMm: 40, decimals: 1.5 }] })[0]?.field).toBe('fields.f1.decimals');
    // The paper is rotated: printable X 5 sits 7 mm from the right edge on screen.
    expect(validatePaperProfileCreate({ ...validProfile, fields: [{ ...field, displayWidthMm: 30 }] })[0]?.message).toMatch(/text box of 30.0 mm .* at most 7 mm/);
  });

  it('rejects zero and negative dimensions on create', async () => {
    const { app } = await buildApp();
    try {
      const admin = await login(app, 'admin@printerops.local');
      for (const patch of [{ widthMm: 0 }, { heightMm: -5 }, { dpi: 0 }]) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/paper-profiles',
          headers: auth(admin),
          payload: { ...validProfile, ...patch },
        });
        expect(res.statusCode).toBe(400);
        const body = res.json() as { error: string; issues: Array<{ field: string }> };
        expect(body.error).toBe('VALIDATION_ERROR');
        expect(body.issues[0]!.field).toBe(Object.keys(patch)[0]);
      }
    } finally {
      await app.close();
    }
  });

  it('rejects negative margins and margins that consume the whole page', async () => {
    const { app } = await buildApp();
    try {
      const admin = await login(app, 'admin@printerops.local');

      const negative = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles',
        headers: auth(admin),
        payload: { ...validProfile, marginLeftMm: -1 },
      });
      expect(negative.statusCode).toBe(400);
      expect((negative.json() as { issues: Array<{ field: string }> }).issues[0]!.field).toBe('marginLeftMm');

      const consumed = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles',
        headers: auth(admin),
        payload: { ...validProfile, marginLeftMm: 60, marginRightMm: 60 },
      });
      expect(consumed.statusCode).toBe(400);
      expect((consumed.json() as { issues: Array<{ field: string }> }).issues[0]!.field).toBe('margins');
    } finally {
      await app.close();
    }
  });

  it('accepts a valid create, then rejects a partial update that breaks the merged geometry', async () => {
    const { app } = await buildApp();
    try {
      const admin = await login(app, 'admin@printerops.local');
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles',
        headers: auth(admin),
        payload: validProfile,
      });
      expect(created.statusCode).toBe(201);
      const id = (created.json() as { id: string }).id;

      // Margins alone exceed the EXISTING height: only the merged view catches it.
      const badPatch = await app.inject({
        method: 'PUT',
        url: `/api/v1/paper-profiles/${id}`,
        headers: auth(admin),
        payload: { marginTopMm: 30, marginBottomMm: 30 },
      });
      expect(badPatch.statusCode).toBe(400);
      expect((badPatch.json() as { issues: Array<{ field: string }> }).issues[0]!.field).toBe('margins');

      const goodPatch = await app.inject({
        method: 'PUT',
        url: `/api/v1/paper-profiles/${id}`,
        headers: auth(admin),
        payload: { marginTopMm: 5 },
      });
      expect(goodPatch.statusCode).toBe(200);
      expect((goodPatch.json() as { marginTopMm: number }).marginTopMm).toBe(5);
    } finally {
      await app.close();
    }
  });

  it('returns 404 (not 500) when updating a missing profile', async () => {
    const { app } = await buildApp();
    try {
      const admin = await login(app, 'admin@printerops.local');
      const res = await app.inject({
        method: 'PUT',
        url: '/api/v1/paper-profiles/no-such-id',
        headers: auth(admin),
        payload: { marginTopMm: 5 },
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('import rejects a present-but-invalid number instead of silently defaulting it', async () => {
    const { app } = await buildApp();
    try {
      const admin = await login(app, 'admin@printerops.local');
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles/import',
        headers: auth(admin),
        payload: { profiles: [{ code: 'BAD_IMPORT', name: 'Bad import', widthMm: 'abc', heightMm: 50 }] },
      });
      expect(res.statusCode).toBe(400);
      const body = res.json() as { error: string; issues: Array<{ field: string }> };
      expect(body.error).toBe('VALIDATION_ERROR');
      expect(body.issues[0]!.field).toBe('widthMm');
    } finally {
      await app.close();
    }
  });

  it('import still applies legacy defaults for ABSENT numeric fields', async () => {
    const { app } = await buildApp();
    try {
      const admin = await login(app, 'admin@printerops.local');
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles/import',
        headers: auth(admin),
        payload: { profiles: [{ code: 'DEFAULTED_IMPORT', name: 'Defaulted import' }] },
      });
      expect(res.statusCode).toBe(201);
      const body = res.json() as { imported: Array<{ widthMm: number; heightMm: number; dpi: number }> };
      expect(body.imported[0]!.widthMm).toBe(100);
      expect(body.imported[0]!.heightMm).toBe(150);
      expect(body.imported[0]!.dpi).toBe(203);
    } finally {
      await app.close();
    }
  });
});

const baseProfile = {
  code: 'LABEL_100X50',
  name: 'Label 100x50',
  widthMm: 100,
  heightMm: 50,
  marginTopMm: 0,
  marginRightMm: 0,
  marginBottomMm: 0,
  marginLeftMm: 0,
  dpi: 203,
  orientation: 'landscape' as const,
  unit: 'mm' as const,
  rotation: 0,
  flipHorizontal: false,
  flipVertical: false,
};

const qrField = (overrides: Partial<PaperProfile['fields'][number]> = {}): PaperProfile['fields'][number] => ({
  id: 'qr-1',
  key: 'code',
  label: 'Code',
  defaultValue: 'ABC123',
  type: 'qrcode',
  qrSizeMm: 10,
  xMm: 45,
  yMm: 20,
  fontSize: 12,
  bold: false,
  color: '#000000',
  align: 'left',
  ...overrides,
});

function storedProfile(fields: PaperProfile['fields']): PaperProfile {
  const now = new Date();
  return {
    id: 'paper-1',
    ...baseProfile,
    fields,
    createdAt: now,
    updatedAt: now,
  };
}

describe('paper profile field geometry validation', () => {
  it('accepts a QR field at the center through quarter-turn transforms', () => {
    for (const rotation of [0, 90, 180, 270]) {
      expect(validatePaperProfileCreate({
        ...baseProfile,
        rotation,
        fields: [qrField()],
      })).toEqual([]);
    }
  });

  it('rejects a field whose transformed bounds exceed the paper', () => {
    const issues = validatePaperProfileCreate({
      ...baseProfile,
      rotation: 90,
      fields: [qrField({ xMm: 95 })],
    });

    expect(issues).toContainEqual({
      field: 'fields.qr-1',
      message: 'field of 13.8 × 13.8 mm extends beyond the transformed paper boundary; '
        + 'at most 5 × 5 mm fits at this anchor after rotation',
    });
  });

  it('revalidates existing fields when a profile update changes paper dimensions', () => {
    const issues = validatePaperProfileUpdate(storedProfile([qrField()]), { widthMm: 50 });

    expect(issues).toContainEqual({
      field: 'fields.qr-1',
      message: 'field of 13.8 × 13.8 mm extends beyond the transformed paper boundary; '
        + 'at most 5 × 5 mm fits at this anchor after rotation',
    });
  });

  it('rejects a field whose anchor sits off the paper', () => {
    const issues = validatePaperProfileCreate({
      ...baseProfile,
      fields: [qrField({ xMm: 120 })],
    });

    expect(issues).toContainEqual({
      field: 'fields.qr-1',
      message: 'field anchor at X 120.0 mm / Y 20.0 mm is outside the transformed paper boundary',
    });
  });

  it('accepts a text field whose stored placeholder is wider than the paper', () => {
    const issues = validatePaperProfileCreate({
      ...baseProfile,
      fields: [qrField({
        type: 'text',
        label: 'Hyoscine-N-butylbromide (BUSLI1) 400 MG 11',
        defaultValue: '',
        xMm: 3,
        yMm: 20,
        qrSizeMm: undefined,
      })],
    });

    expect(issues).toEqual([]);
  });

  it('validates per-field quarter-turn rotation and bounds', () => {
    for (const rotation of [0, 90, 180, 270] as const) {
      expect(validatePaperProfileCreate({
        ...baseProfile,
        fields: [qrField({ rotation })],
      })).toEqual([]);
    }

    expect(validatePaperProfileCreate({
      ...baseProfile,
      fields: [{ ...qrField(), rotation: 45 as unknown as 0 }],
    })).toContainEqual({
      field: 'fields.qr-1.rotation',
      message: 'field rotation must be 0, 90, 180, or 270',
    });

    // Wide text box (40 x 5 mm) fits vertically on 75 x 100 mm at (1, 1) when rotated 270°.
    const chgProfile = {
      ...baseProfile,
      widthMm: 75,
      heightMm: 100,
      marginBottomMm: 3,
      orientation: 'portrait' as const,
      fields: [{
        id: 't-1',
        key: 'title',
        label: 'HAPYmed',
        defaultValue: 'HAPYmed',
        type: 'text' as const,
        xMm: 1,
        yMm: 50,
        fontSize: 10,
        bold: false,
        color: '#000000',
        align: 'left' as const,
        displayWidthMm: 40,
        rotation: 270 as const,
      }],
    };
    expect(validatePaperProfileCreate(chgProfile)).toEqual([]);

    // Same 40 mm box on a 30 mm wide sheet passes when rotated 270° (swaps width to line height)
    // and fails when kept horizontal (0°).
    const narrow = { ...chgProfile, widthMm: 30, heightMm: 60 };
    expect(validatePaperProfileCreate(narrow)).toEqual([]);
    const narrowUnrotated = {
      ...narrow,
      fields: [{ ...narrow.fields[0]!, rotation: 0 as const }],
    };
    expect(validatePaperProfileCreate(narrowUnrotated)[0]?.field).toBe('fields.t-1.displayWidthMm');
  });
});
