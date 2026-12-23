import { describe, expect, it } from 'vitest';
import type { PaperProfile, PaperProfileField, PrintTemplate } from '@printerops/domain';
import { renderLabelFieldsHtml } from '@printerops/shared';
import { buildApp } from '../app.js';
import { SimpleTemplateRenderer } from '../infra/template/simple-template-renderer.js';

/**
 * Per-field rotation, end to end through the API.
 *
 * The stored model is a quarter turn (0/90/180/270) on the field, inside the
 * `fields` JSON column of a paper profile — no schema migration. These tests
 * pin the four properties the rest of the pipeline relies on:
 *   - an arbitrary angle cannot enter the model (a typed 400, one rule);
 *   - a stored quarter turn survives create/load/export/import/companion
 *     template generation;
 *   - the fit checks judge the *rotated* footprint (the shared maths), not the
 *     upright box;
 *   - a legacy profile without the key still loads and prints upright, and a
 *     native engine that cannot turn a field reports it in the render result.
 */

const THAI_NAME = 'นางสาวสมศรี ใจดี';

const TEXT_FIELD: PaperProfileField = {
  id: 'f-name',
  key: 'patient_name',
  label: 'ชื่อผู้ป่วย',
  defaultValue: THAI_NAME,
  type: 'text',
  xMm: 5,
  yMm: 5,
  fontSize: 10,
  bold: true,
  color: '#000000',
  align: 'left',
  displayWidthMm: 40,
  rotation: 90,
};

const BARCODE_FIELD: PaperProfileField = {
  id: 'f-hn',
  key: 'hn',
  label: 'HN',
  defaultValue: '68001234',
  type: 'barcode',
  barcodeSymbology: 'code128',
  barcodeWidthMm: 20,
  barcodeHeightMm: 5,
  xMm: 20,
  yMm: 32,
  fontSize: 10,
  bold: false,
  color: '#000000',
  align: 'left',
  rotation: 0,
};

const QR_FIELD: PaperProfileField = {
  id: 'f-vn',
  key: 'vn',
  label: 'VN',
  defaultValue: 'VN-0001',
  type: 'qrcode',
  qrSizeMm: 16,
  xMm: 70,
  yMm: 30,
  fontSize: 10,
  bold: false,
  color: '#000000',
  align: 'left',
  rotation: 270,
};

const LOGO_FIELD: PaperProfileField = {
  id: 'f-logo',
  key: 'logo',
  label: 'Logo',
  defaultValue: '',
  type: 'image',
  boxWidthMm: 16,
  boxHeightMm: 8,
  imageDataUri: 'data:image/png;base64,iVBORw0KGgo=',
  xMm: 78,
  yMm: 5,
  fontSize: 10,
  bold: false,
  color: '#000000',
  align: 'left',
  rotation: 90,
};

const DATE_FIELD: PaperProfileField = {
  id: 'f-date',
  key: 'collected_at',
  label: 'Collected',
  defaultValue: '2026-12-23',
  type: 'date',
  dateFormat: 'DD/MM/BBBB',
  xMm: 5,
  yMm: 65,
  fontSize: 8,
  bold: false,
  color: '#000000',
  align: 'left',
};

/** A realistic clinical label: Thai name, Code 128, QR, logo, date. */
const MEDICAL_PROFILE = {
  code: 'LAB_MEDICAL_ROT_100X75',
  name: 'Medical label 100 x 75',
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'landscape',
  unit: 'mm',
  fields: [TEXT_FIELD, BARCODE_FIELD, QR_FIELD, LOGO_FIELD, DATE_FIELD],
};

function paperProfile(overrides: Partial<PaperProfile> = {}): PaperProfile {
  const now = new Date('2026-12-23T00:00:00Z');
  return {
    id: 'paper-rot',
    code: 'LAB_MEDICAL_ROT_100X75',
    name: 'Medical label 100 x 75',
    widthMm: 100,
    heightMm: 75,
    marginTopMm: 2,
    marginRightMm: 2,
    marginBottomMm: 2,
    marginLeftMm: 2,
    dpi: 203,
    orientation: 'landscape',
    unit: 'mm',
    fields: [
      TEXT_FIELD,
      BARCODE_FIELD,
      QR_FIELD,
      LOGO_FIELD,
      DATE_FIELD,
    ],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function template(
  engine: PrintTemplate['engine'],
  content: string,
): PrintTemplate {
  const now = new Date('2026-12-23T00:00:00Z');
  return {
    id: 'tpl-rot',
    templateCode: 'TPL_ROT',
    name: 'Rotation template',
    engine,
    content,
    version: 1,
    status: 'PUBLISHED',
    createdBy: 'tester',
    updatedBy: 'tester',
    createdAt: now,
    updatedAt: now,
  };
}

async function login(app: Awaited<ReturnType<typeof buildApp>>['app'], email = 'admin@printerops.local'): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { email, password: 'Dev-password1!' },
  });
  expect(response.statusCode).toBe(200);
  return (response.json() as { token: string }).token;
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

describe('paper profile field rotation validation', () => {
  it('rejects anything that is not a stored quarter turn, with one typed field error', async () => {
    const { app } = await buildApp();
    try {
      const admin = await login(app);
      for (const rotation of [45, 33, 1, -90, 360, '90', null, true]) {
        const response = await app.inject({
          method: 'POST',
          url: '/api/v1/paper-profiles',
          headers: auth(admin),
          payload: {
            ...MEDICAL_PROFILE,
            fields: [{ ...TEXT_FIELD, rotation }],
          },
        });
        expect(response.statusCode, `rotation ${String(rotation)} must be refused`).toBe(400);
        const body = response.json() as { error: string; issues: Array<{ field: string; message: string }> };
        expect(body.error).toBe('VALIDATION_ERROR');
        expect(body.issues[0]!.field).toBe('fields.f-name.rotation');
        expect(body.issues[0]!.message).toContain('0, 90, 180 or 270');
      }
    } finally {
      await app.close();
    }
  });

  it('accepts every quarter turn and keeps the field upright when the key is absent', async () => {
    const { app } = await buildApp();
    try {
      const admin = await login(app);
      for (const rotation of [0, 90, 180, 270]) {
        const response = await app.inject({
          method: 'POST',
          url: '/api/v1/paper-profiles',
          headers: auth(admin),
          payload: {
            ...MEDICAL_PROFILE,
            code: `LAB_ROT_${rotation}`,
            // A small symbol near the middle of the sheet fits at every quarter
            // turn, so this test is about accepting the values, not the fit.
            fields: [{ ...BARCODE_FIELD, xMm: 40, yMm: 35, rotation }],
          },
        });
        expect(response.statusCode, `rotation ${rotation} must be accepted`).toBe(201);
      }
      // The key is optional: a legacy profile without it is a valid profile.
      const legacy = { ...TEXT_FIELD } as Record<string, unknown>;
      delete legacy['rotation'];
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles',
        headers: auth(admin),
        payload: { ...MEDICAL_PROFILE, code: 'LAB_ROT_LEGACY', fields: [legacy] },
      });
      expect(response.statusCode).toBe(201);
      const body = response.json() as { fields: Array<Record<string, unknown>> };
      expect(body.fields[0]!['rotation']).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it('judges the rotated footprint: a field that fits upright is refused when turned', async () => {
    const { app } = await buildApp();
    try {
      const admin = await login(app);
      // The barcode sits low on the label: upright it prints at y 62..67 mm,
      // turned 90° about its anchor it reaches y 62..82 mm — past the 75 mm sheet.
      const lowBarcode: PaperProfileField = { ...BARCODE_FIELD, yMm: 60 };

      const upright = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles',
        headers: auth(admin),
        payload: { ...MEDICAL_PROFILE, code: 'LAB_ROT_FIT_UPRIGHT', fields: [lowBarcode] },
      });
      expect(upright.statusCode).toBe(201);

      const turned = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles',
        headers: auth(admin),
        payload: {
          ...MEDICAL_PROFILE,
          code: 'LAB_ROT_FIT_TURNED',
          fields: [{ ...lowBarcode, rotation: 90 }],
        },
      });
      expect(turned.statusCode).toBe(400);
      const body = turned.json() as { error: string; issues: Array<{ field: string; message: string }> };
      expect(body.error).toBe('VALIDATION_ERROR');
      expect(body.issues[0]!.field).toBe('fields.f-hn');
      expect(body.issues[0]!.message).toMatch(/extends beyond the transformed paper boundary/);
      expect(body.issues[0]!.message).toMatch(/after rotation/);
    } finally {
      await app.close();
    }
  });
});

describe('paper profile field rotation persistence', () => {
  it('round-trips through save/load/export/import and the companion template', async () => {
    const { app } = await buildApp();
    try {
      const admin = await login(app);
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles',
        headers: auth(admin),
        payload: MEDICAL_PROFILE,
      });
      expect(created.statusCode).toBe(201);
      const profile = created.json() as PaperProfile;
      expect(profile.id).toBeTruthy();

      // Saved and loaded verbatim: the quarter turns are in the JSON column.
      const loaded = await app.inject({ method: 'GET', url: `/api/v1/paper-profiles/${profile.id}`, headers: auth(admin) });
      expect(loaded.statusCode).toBe(200);
      const loadedFields = (loaded.json() as PaperProfile).fields;
      expect(loadedFields.map((field) => field.rotation)).toEqual([90, 0, 270, 90, undefined]);

      // The HTML companion template a job actually renders carries the turns.
      const templates = (await app.inject({
        method: 'GET',
        url: '/api/v1/templates',
        headers: auth(admin),
      })).json() as PrintTemplate[];
      const companion = templates.find((item) => item.paperProfileId === profile.id && item.engine === 'HTML');
      expect(companion, 'the profile must have a companion template').toBeTruthy();
      expect(companion!.content).toContain('transform:rotate(90deg)');
      expect(companion!.content).toContain('transform:rotate(270deg)');

      // Export emits the fields verbatim, so the turn is in the file.
      const exported = await app.inject({
        method: 'GET',
        url: `/api/v1/paper-profiles/${profile.id}/export`,
        headers: auth(admin),
      });
      expect(exported.statusCode).toBe(200);
      const exportedProfile = (exported.json() as {
        profiles: Array<{ fields: Array<Record<string, unknown>> }>;
      }).profiles[0]!;
      expect(exportedProfile.fields[0]!['rotation']).toBe(90);

      // Import (a duplicate without overwrite) keeps the turn in the model.
      const imported = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles/import',
        headers: auth(admin),
        payload: { profiles: [{ ...exportedProfile, code: 'LAB_MEDICAL_ROT_COPY' }] },
      });
      expect(imported.statusCode).toBe(201);
      const importedProfile = (imported.json() as { imported: PaperProfile[] }).imported[0]!;
      expect(importedProfile.fields.map((field) => field.rotation)).toEqual([90, 0, 270, 90, undefined]);

      // A patched save re-validates and keeps the value.
      const patched = await app.inject({
        method: 'PUT',
        url: `/api/v1/paper-profiles/${profile.id}`,
        headers: auth(admin),
        payload: {
          fields: loadedFields.map((field) => (
            field.key === 'hn' ? { ...field, rotation: 180 } : field
          )),
        },
      });
      expect(patched.statusCode).toBe(200);
      const patchedFields = (patched.json() as PaperProfile).fields;
      expect(patchedFields[1]!.rotation).toBe(180);
    } finally {
      await app.close();
    }
  });
});

describe('per-field rotation in the rendered label', () => {
  it('prints a legacy profile without the key exactly as before: no transform', () => {
    const legacy = { ...TEXT_FIELD } as Record<string, unknown>;
    delete legacy['rotation'];
    const html = renderLabelFieldsHtml(paperProfile({ fields: [legacy as unknown as PaperProfileField] }));
    expect(html).not.toContain('rotate(');
    expect(html).toContain('data-printops-field="patient_name"');
  });

  it('reports a rotated field to an engine that cannot turn it, and never silently', async () => {
    const renderer = new SimpleTemplateRenderer();
    const zpl = await renderer.renderPrintPayload(
      template('ZPL', '^XA^FO50,50^FD{{patient_name}}^FS^XZ'),
      { patient_name: THAI_NAME },
      paperProfile(),
    );
    expect(zpl.warnings.some((warning) => warning.includes('FIELD_ROTATION_UNSUPPORTED'))).toBe(true);
    expect(zpl.warnings[0]).toContain("'patient_name'");
    expect(zpl.renderWarnings).toMatchObject([{
      code: 'FIELD_ROTATION_UNSUPPORTED',
      engine: 'ZPL',
      fieldKey: 'patient_name',
      rotationDeg: 90,
    }]);

    // TSPL templates are authored native commands: the renderer substitutes the
    // value, so it cannot inject the object rotation and must say so.
    const tspl = await renderer.renderPrintPayload(
      template('TSPL', 'TEXT 40,40,"3",0,1,1,"{{patient_name}}"'),
      { patient_name: THAI_NAME },
      paperProfile(),
    );
    expect(tspl.renderWarnings).toMatchObject([{ code: 'FIELD_ROTATION_UNSUPPORTED', engine: 'TSPL', rotationDeg: 90 }]);

    // A turned field the template never prints is not a printing problem.
    const untouched = await renderer.renderPrintPayload(
      template('ZPL', '^XA^FO50,50^FD{{hn}}^FS^XZ'),
      { hn: '68001234' },
      paperProfile(),
    );
    expect(untouched.warnings).toEqual([]);
    expect(untouched.renderWarnings).toBeUndefined();
  });

  it('lets the HTML engine print the turn without a warning', async () => {
    const renderer = new SimpleTemplateRenderer();
    const html = await renderer.renderPrintPayload(
      template('HTML', '<div>{{patient_name}}</div>'),
      { patient_name: THAI_NAME },
      paperProfile(),
    );
    expect(html.warnings).toEqual([]);
    expect(html.renderWarnings).toBeUndefined();
    // The field markup with the turn, not a page transform: the template body is
    // the companion template's own fragment.
    expect(html.renderedPrintPayload).not.toContain('FIELD_ROTATION_UNSUPPORTED');
  });

  it('turns a Datamax barcode object by the field quarter turn, and warns for text it cannot turn', async () => {
    const renderer = new SimpleTemplateRenderer();
    // DPL has one rotation primitive — the object rotation operand — and a barcode
    // is exactly an object, so a 90° field becomes a 90° barcode object (code '2').
    const barcode = await renderer.renderPrintPayload(
      template('DPL', '{{barcode:hn}}'),
      { hn: '68001234' },
      paperProfile({ fields: [{ ...BARCODE_FIELD, xMm: 5, yMm: 20, rotation: 90 }] }),
    );
    expect(barcode.renderedPrintPayload).toContain('2E2');
    expect(barcode.warnings).toEqual([]);

    // A text object has no field pivot here, so the turn is reported.
    const text = await renderer.renderPrintPayload(
      template('DPL', '{{patient_name}}'),
      { patient_name: 'Somchai' },
      paperProfile({ fields: [{ ...TEXT_FIELD, rotation: 90 }] }),
    );
    expect(text.renderWarnings).toMatchObject([{
      code: 'FIELD_ROTATION_UNSUPPORTED',
      engine: 'Datamax DPL',
      fieldKey: 'patient_name',
      rotationDeg: 90,
    }]);
    expect(text.renderedPrintPayload).toContain('Somchai');
  });
});
