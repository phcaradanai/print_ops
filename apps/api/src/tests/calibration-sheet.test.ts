import { describe, expect, it } from 'vitest';
import type { PaperProfile } from '@printerops/domain';
import { buildApp } from '../app.js';
import {
  buildCalibrationSheet,
  calibrationSheetDiagnostics,
} from '../services/calibration-sheet.service.js';

/** 100 × 50 mm label stock at 203 dpi with the 2 mm margins of the seeded profile. */
function paper(overrides: Partial<PaperProfile> = {}): PaperProfile {
  return {
    id: 'paper-calibration',
    code: 'CAL_PAPER_100X50',
    name: 'Calibration paper 100 x 50',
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
    ...overrides,
  };
}

const PRINTER = { id: 'printer-calibration', code: 'CAL_PRINTER' };

/** 20 dots at 203 dpi, the offset conversion the matrix must carry. */
const DOTS_TO_MM = 25.4 / 203;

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

describe('calibration sheet rendering', () => {
  it('renders the sheet through the label renderer on the profile media', () => {
    const sheet = buildCalibrationSheet({
      printer: PRINTER,
      paperProfile: paper(),
      calibration: { xOffsetDots: 20, yOffsetDots: -10 },
    });

    // The physical page is the profile's media, `@page` included.
    expect(sheet.html).toContain('@page{size:100mm 50mm;margin:0}');
    expect(sheet.html).toContain('data-printops-label-page="true"');
    expect(sheet.html).toContain('data-printops-label-layer="true"');
    // Marks, not the profile's fields: this document is the measuring ruler.
    expect(sheet.html).not.toContain('data-printops-field=');
    expect(sheet.html).toContain('20 x 10 mm');

    expect(sheet.diagnostics).toMatchObject({
      printerId: PRINTER.id,
      printerCode: PRINTER.code,
      paperProfileId: 'paper-calibration',
      paperProfileCode: 'CAL_PAPER_100X50',
      dpi: 203,
      media: { widthMm: 100, heightMm: 50, widthDots: 799, heightDots: 400 },
      effectiveDpi: { x: 203, y: 203 },
      rotation: 0,
      flipHorizontal: false,
      flipVertical: false,
      fitScale: 1,
      calibration: { xOffsetDots: 20, yOffsetDots: -10 },
      issues: [],
    });
    // Identity page transform plus the calibration offset, converted once.
    expect(sheet.diagnostics.matrix).toMatchObject({ a: 1, b: 0, c: 0, d: 1 });
    expect(sheet.diagnostics.matrix.e).toBeCloseTo(20 * DOTS_TO_MM, 6);
    expect(sheet.diagnostics.matrix.f).toBeCloseTo(-10 * DOTS_TO_MM, 6);
  });

  it('reports the quarter-turn overflow instead of silently shrinking the sheet', () => {
    const rotated = buildCalibrationSheet({
      printer: PRINTER,
      paperProfile: paper({ rotation: 90 }),
    });

    expect(rotated.html).toContain('rotate(90deg)');
    expect(rotated.diagnostics.rotation).toBe(90);
    // `actual` (the default) keeps 100 dpi-for-dpi: the 50 × 100 mm turned page
    // overflows a 100 × 50 mm label, and the sheet says so instead of scaling the
    // whole design to 50% behind the operator's back.
    expect(rotated.diagnostics.fitScale).toBe(1);
    expect(rotated.diagnostics.effectiveDpi).toEqual({ x: 203, y: 203 });
    expect(rotated.diagnostics.issues).toEqual([
      expect.objectContaining({ code: 'OUTPUT_OVERFLOW', messageKey: 'geometry.issue.outputOverflow' }),
    ]);

    // Fitting is an explicit profile choice, and then it may shrink — reported.
    const fitted = buildCalibrationSheet({
      printer: PRINTER,
      paperProfile: paper({ rotation: 90, outputPolicy: 'fit' }),
    });
    expect(fitted.diagnostics.fitScale).toBe(0.5);
    expect(fitted.diagnostics.effectiveDpi).toEqual({ x: 101.5, y: 101.5 });
    expect(fitted.diagnostics.issues).toEqual([
      expect.objectContaining({ code: 'OUTPUT_FIT_SCALED', messageKey: 'geometry.issue.outputFitScaled' }),
    ]);
  });

  it('shows one label cell for a multi-column profile, like a real job page', () => {
    const sheet = buildCalibrationSheet({
      printer: PRINTER,
      paperProfile: paper({
        layout: { columns: 3, cellWidthMm: 30, cellHeightMm: 20, columnGapMm: 2, rowPitchMm: 22 },
      }),
    });

    // 30 × 20 mm cell at 203 dpi, not the 100 × 50 mm sheet behind it.
    expect(sheet.diagnostics.media).toEqual({ widthMm: 30, heightMm: 20, widthDots: 240, heightDots: 160 });
    expect(sheet.diagnostics.issues).toEqual([]);
  });

  it('still returns a sheet and actionable issues for an unusable profile', () => {
    const broken = buildCalibrationSheet({
      printer: PRINTER,
      paperProfile: paper({ heightMm: 0 }),
    });

    expect(broken.html).toContain('data-printops-label-page="true"');
    expect(broken.diagnostics.issues.map((issue) => issue.code)).toEqual([
      'MEDIA_INVALID',
      'PRINTABLE_EMPTY',
    ]);
    expect(broken.diagnostics.media.heightDots).toBe(0);
  });

  it('normalizes fractional offsets with the same rounding the renderer uses', () => {
    const diagnostics = calibrationSheetDiagnostics({
      printer: PRINTER,
      paperProfile: paper(),
      calibration: { xOffsetDots: 20.4, yOffsetDots: -9.6 },
    });

    expect(diagnostics.calibration).toEqual({ xOffsetDots: 20, yOffsetDots: -10 });
  });
});

describe('calibration sheet API', () => {
  it('serves the stored sheet and diagnostics, previews unsaved offsets, and never persists a preview', async () => {
    const { app } = await buildApp();
    try {
      const owner = await login(app, 'sysadmin@printerops.local');
      const printers = (await app.inject({
        method: 'GET',
        url: '/printers',
        headers: auth(owner),
      })).json() as Array<{ id: string; code: string }>;
      const papers = (await app.inject({
        method: 'GET',
        url: '/api/v1/paper-profiles',
        headers: auth(owner),
      })).json() as Array<{ id: string; code: string; dpi: number }>;
      const printer = printers.find((item) => item.code === 'OFFICE_LASER_01')!;
      const profile = papers.find((item) => item.code === 'LABEL_100X50')!;
      const diagnosticsUrl = `/api/v1/printer-calibrations/diagnostics?printerId=${printer.id}&paperProfileId=${profile.id}`;

      // No calibration stored yet: the panel still gets the geometry at zero
      // offsets instead of an error.
      const zero = await app.inject({ method: 'GET', url: diagnosticsUrl, headers: auth(owner) });
      expect(zero.statusCode).toBe(200);
      expect(zero.json()).toMatchObject({
        printerId: printer.id,
        paperProfileId: profile.id,
        dpi: 203,
        media: { widthMm: 100, heightMm: 50 },
        fitScale: 1,
        calibration: { xOffsetDots: 0, yOffsetDots: 0 },
        issues: [],
      });

      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/printer-calibrations',
        headers: auth(owner),
        payload: { printerId: printer.id, paperProfileId: profile.id, dpi: 203, xOffsetDots: -9, yOffsetDots: 13 },
      });
      expect(created.statusCode).toBe(201);
      const calibrationId = (created.json() as { id: string }).id;

      const sheetResponse = await app.inject({
        method: 'GET',
        url: `/api/v1/printer-calibrations/${calibrationId}/sheet`,
        headers: auth(owner),
      });
      expect(sheetResponse.statusCode).toBe(200);
      const sheet = sheetResponse.json() as {
        html: string;
        diagnostics: { calibration: { xOffsetDots: number; yOffsetDots: number }; matrix: { e: number; f: number } };
      };
      expect(sheet.html).toContain('data-printops-label-page="true"');
      expect(sheet.html).toContain('@page{size:100mm 50mm;margin:0}');
      expect(sheet.diagnostics.calibration).toEqual({ xOffsetDots: -9, yOffsetDots: 13 });
      expect(sheet.diagnostics.matrix.e).toBeCloseTo(-9 * DOTS_TO_MM, 6);
      expect(sheet.diagnostics.matrix.f).toBeCloseTo(13 * DOTS_TO_MM, 6);

      // The diagnostics route reports the same page for the stored tuple.
      const storedDiagnostics = await app.inject({ method: 'GET', url: diagnosticsUrl, headers: auth(owner) });
      expect(storedDiagnostics.statusCode).toBe(200);
      expect(storedDiagnostics.json()).toMatchObject({
        calibration: { xOffsetDots: -9, yOffsetDots: 13 },
        matrix: sheet.diagnostics.matrix,
        effectiveDpi: { x: 203, y: 203 },
        rotation: 0,
        flipHorizontal: false,
        flipVertical: false,
        issues: [],
      });

      // A preview answers for draft offsets and writes nothing.
      const preview = await app.inject({
        method: 'POST',
        url: '/api/v1/printer-calibrations/preview-sheet',
        headers: auth(owner),
        payload: { printerId: printer.id, paperProfileId: profile.id, xOffsetDots: 120, yOffsetDots: -75 },
      });
      expect(preview.statusCode).toBe(200);
      const previewBody = preview.json() as {
        html: string;
        diagnostics: { calibration: { xOffsetDots: number; yOffsetDots: number } };
      };
      expect(previewBody.html).toContain('data-printops-label-page="true"');
      expect(previewBody.diagnostics.calibration).toEqual({ xOffsetDots: 120, yOffsetDots: -75 });

      const listed = await app.inject({
        method: 'GET',
        url: `/api/v1/printer-calibrations?printerId=${printer.id}&paperProfileId=${profile.id}&dpi=203`,
        headers: auth(owner),
      });
      expect(listed.json()).toEqual([
        expect.objectContaining({ xOffsetDots: -9, yOffsetDots: 13 }),
      ]);

      // Deleting the calibration returns the diagnostics to zero offsets.
      const deleted = await app.inject({
        method: 'DELETE',
        url: `/api/v1/printer-calibrations/${calibrationId}`,
        headers: auth(owner),
      });
      expect(deleted.statusCode).toBe(200);
      const afterwards = await app.inject({ method: 'GET', url: diagnosticsUrl, headers: auth(owner) });
      expect(afterwards.json()).toMatchObject({ calibration: { xOffsetDots: 0, yOffsetDots: 0 } });
    } finally {
      await app.close();
    }
  });

  it('validates ids and offsets, 404s unknown records, and keeps preview behind printer:update', async () => {
    const { app } = await buildApp();
    try {
      const owner = await login(app, 'sysadmin@printerops.local');
      const viewer = await login(app, 'viewer@printerops.local');
      const printers = (await app.inject({
        method: 'GET',
        url: '/printers',
        headers: auth(owner),
      })).json() as Array<{ id: string; code: string }>;
      const papers = (await app.inject({
        method: 'GET',
        url: '/api/v1/paper-profiles',
        headers: auth(owner),
      })).json() as Array<{ id: string; code: string }>;
      const printer = printers.find((item) => item.code === 'OFFICE_LASER_01')!;
      const profile = papers.find((item) => item.code === 'LABEL_100X50')!;

      const missingPaper = await app.inject({
        method: 'POST',
        url: '/api/v1/printer-calibrations/preview-sheet',
        headers: auth(owner),
        payload: { printerId: printer.id },
      });
      expect(missingPaper.statusCode).toBe(400);
      expect((missingPaper.json() as { error: string }).error).toBe('VALIDATION_ERROR');

      const fractional = await app.inject({
        method: 'POST',
        url: '/api/v1/printer-calibrations/preview-sheet',
        headers: auth(owner),
        payload: { printerId: printer.id, paperProfileId: profile.id, xOffsetDots: 1.5, yOffsetDots: 0 },
      });
      expect(fractional.statusCode).toBe(400);
      expect((fractional.json() as { message: string }).message).toContain('xOffsetDots');

      const missingQuery = await app.inject({
        method: 'GET',
        url: `/api/v1/printer-calibrations/diagnostics?printerId=${printer.id}`,
        headers: auth(owner),
      });
      expect(missingQuery.statusCode).toBe(400);

      const unknownPrinter = await app.inject({
        method: 'GET',
        url: `/api/v1/printer-calibrations/diagnostics?printerId=missing&paperProfileId=${profile.id}`,
        headers: auth(owner),
      });
      expect(unknownPrinter.statusCode).toBe(404);

      const unknownSheet = await app.inject({
        method: 'GET',
        url: '/api/v1/printer-calibrations/missing/sheet',
        headers: auth(owner),
      });
      expect(unknownSheet.statusCode).toBe(404);

      // Reading the sheet is a paper-profile read; producing a preview is a
      // printer update, so a VIEWER is refused.
      const viewerPreview = await app.inject({
        method: 'POST',
        url: '/api/v1/printer-calibrations/preview-sheet',
        headers: auth(viewer),
        payload: { printerId: printer.id, paperProfileId: profile.id, xOffsetDots: 0, yOffsetDots: 0 },
      });
      expect(viewerPreview.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it('prints the calibration sheet through the job pipeline on test print', async () => {
    const { app, jobRepo } = await buildApp();
    try {
      const owner = await login(app, 'sysadmin@printerops.local');
      const printers = (await app.inject({
        method: 'GET',
        url: '/printers',
        headers: auth(owner),
      })).json() as Array<{ id: string; code: string }>;
      const papers = (await app.inject({
        method: 'GET',
        url: '/api/v1/paper-profiles',
        headers: auth(owner),
      })).json() as Array<{ id: string; code: string }>;
      const printer = printers.find((item) => item.code === 'OFFICE_LASER_01')!;
      const profile = papers.find((item) => item.code === 'LABEL_100X50')!;

      const testPrint = await app.inject({
        method: 'POST',
        url: '/api/v1/printer-calibrations/test-print',
        headers: auth(owner),
        payload: { printerId: printer.id, paperProfileId: profile.id },
      });
      expect(testPrint.statusCode).toBe(201);
      const jobId = (testPrint.json() as { jobId: string }).jobId;

      // The detail endpoint redacts the payload, so read what was handed to the
      // printer from the repository the job was created in.
      const job = await jobRepo.findById(jobId);
      expect(job?.status).toBe('SUCCESS');
      const payload = job?.renderedPrintPayload ?? '';
      // The sheet is the label renderer's document, not the old ad-hoc pattern.
      expect(payload).toContain('data-printops-label-page="true"');
      expect(payload).not.toContain('data-printops-calibration-pattern');
    } finally {
      await app.close();
    }
  });
});
