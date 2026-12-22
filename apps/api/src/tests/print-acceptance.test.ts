import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { InMemoryPaperProfileRepository } from '../infra/repos/in-memory-paper-profile.repo.js';
import { InMemoryPrinterRepository } from '../infra/repos/in-memory-printer.repo.js';
import {
  MAX_ACCEPTANCE_SESSIONS,
  PrintAcceptanceService,
} from '../services/print-acceptance.service.js';

type App = Awaited<ReturnType<typeof buildApp>>['app'];

async function login(app: App, email: string): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { email, password: 'Dev-password1!' },
  });
  expect(response.statusCode).toBe(200);
  return (response.json() as { token: string }).token;
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

interface TargetView {
  id: string;
  labelKey: string;
  kind: 'corner' | 'rectangle' | 'label';
  expectedXMm: number;
  expectedYMm: number;
  expectedXDots: number;
  expectedYDots: number;
  expectedWidthMm?: number;
  expectedHeightMm?: number;
}

interface SessionView {
  session: {
    id: string;
    status: 'OPEN' | 'PASSED' | 'FAILED';
    dpi: number;
    toleranceMm: number;
    persistence: string;
    targets: TargetView[];
    diagnostics: {
      media: { widthMm: number; heightMm: number; widthDots: number; heightDots: number };
      page: { widthMm: number; heightMm: number; widthDots: number; heightDots: number };
      marks: Array<{ id: string }>;
    };
    result: {
      passed: boolean;
      complete: boolean;
      toleranceMm: number;
      failedIds: string[];
      missingTargetIds: string[];
      maxDeviationMm: number;
      maxDeviationDots: number;
      measurements: Array<{
        id: string;
        deviationMm: number;
        deviationDots: number;
        passed: boolean;
      }>;
    } | null;
  };
  html: string;
}

async function seedCase(app: App) {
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
  const printer = printers.find((candidate) => candidate.code === 'OFFICE_LASER_01');
  const paper = papers.find((candidate) => candidate.code === 'LABEL_100X50');
  expect(printer).toBeDefined();
  expect(paper).toBeDefined();
  return { owner, printer: printer!, paper: paper! };
}

/** Measurements for every target at exactly its expected position (and size). */
function perfectMeasurements(targets: TargetView[]) {
  return targets.map((target) => ({
    id: target.id,
    measuredXMm: target.expectedXMm,
    measuredYMm: target.expectedYMm,
    ...(target.expectedWidthMm !== undefined ? { measuredWidthMm: target.expectedWidthMm } : {}),
    ...(target.expectedHeightMm !== undefined ? { measuredHeightMm: target.expectedHeightMm } : {}),
  }));
}

describe('print acceptance API', () => {
  it('opens a session with the fidelity sheet, expected measurements and an audit trail', async () => {
    const { app } = await buildApp();
    try {
      const { owner, printer, paper } = await seedCase(app);
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/print-acceptance/sessions',
        headers: auth(owner),
        payload: { printerId: printer.id, paperProfileId: paper.id, dpi: paper.dpi, policy: 'actual' },
      });
      expect(created.statusCode).toBe(201);
      const body = created.json() as SessionView;
      expect(body.session).toMatchObject({
        status: 'OPEN',
        dpi: 203,
        toleranceMm: 0.5,
        persistence: 'in-memory',
        result: null,
      });
      expect(body.session.id).toMatch(/^pa_/);

      // The sheet is the fidelity lab document, laid out on the profile's media.
      expect(body.html).toContain('data-printops-fidelity-lab="true"');
      expect(body.html).toContain('data-fidelity-mark="marker-tl"');
      expect(body.html).toContain('data-fidelity-mark="page-indicator"');
      expect(body.html).toContain('@page{size:100mm 50mm;margin:0}');
      expect(body.session.diagnostics.media).toMatchObject({
        widthMm: 100,
        heightMm: 50,
        widthDots: 799,
        heightDots: 400,
      });
      expect(body.session.diagnostics.marks).toHaveLength(19);

      // The checklist covers the four corners, three known sizes and the label.
      const targetIds = body.session.targets.map((target) => target.id);
      expect(targetIds).toEqual([
        'marker-tl',
        'marker-tr',
        'marker-bl',
        'marker-br',
        'rectangle-40x20',
        'rectangle-20x10',
        'rectangle-10x10',
        'label-size',
      ]);
      const labelSize = body.session.targets.find((target) => target.id === 'label-size');
      expect(labelSize).toMatchObject({
        kind: 'label',
        labelKey: 'page.paperProfiles.acceptanceMarkLabelSize',
        expectedWidthMm: 100,
        expectedHeightMm: 50,
      });
      const topLeft = body.session.targets.find((target) => target.id === 'marker-tl');
      // Design (4, 4) plus the profile's 2 mm margins, then 6 mm at 203 dpi is
      // 48 dots: the expectation follows the design origin, not the page origin.
      expect(topLeft).toMatchObject({ kind: 'corner', expectedXMm: 6, expectedYMm: 6, expectedXDots: 48, expectedYDots: 48 });

      // Creation is audited.
      const audit = await app.inject({
        method: 'GET',
        url: '/api/audit-logs?resourceType=print_acceptance',
        headers: auth(owner),
      });
      expect(audit.statusCode).toBe(200);
      expect((audit.json() as Array<{ action: string; resourceId: string }>)).toEqual([
        expect.objectContaining({ action: 'print_acceptance.created', resourceId: body.session.id }),
      ]);
    } finally {
      await app.close();
    }
  });

  it('passes measurements within ±0.5 mm and fails one outside it, in mm and dots', async () => {
    const { app } = await buildApp();
    try {
      const { owner, printer, paper } = await seedCase(app);
      const created = (await app.inject({
        method: 'POST',
        url: '/api/v1/print-acceptance/sessions',
        headers: auth(owner),
        payload: { printerId: printer.id, paperProfileId: paper.id, dpi: paper.dpi },
      })).json() as SessionView;
      const sessionUrl = `/api/v1/print-acceptance/sessions/${created.session.id}`;

      // A round of exact measurements passes.
      const within = await app.inject({
        method: 'POST',
        url: `${sessionUrl}/measurements`,
        headers: auth(owner),
        payload: { measurements: perfectMeasurements(created.session.targets) },
      });
      expect(within.statusCode).toBe(200);
      const withinBody = within.json() as {
        result: SessionView['session']['result'];
        session: SessionView['session'];
      };
      expect(withinBody.result).toMatchObject({
        passed: true,
        complete: true,
        toleranceMm: 0.5,
        failedIds: [],
        missingTargetIds: [],
        maxDeviationMm: 0,
        maxDeviationDots: 0,
      });
      expect(withinBody.result?.measurements).toHaveLength(8);
      expect(withinBody.session.status).toBe('PASSED');

      // One marker measured 1.2 mm low: 1.2 mm is 10 printer dots at 203 dpi.
      const outside = created.session.targets.map((target) => ({
        id: target.id,
        measuredXMm: target.expectedXMm,
        measuredYMm: target.id === 'marker-br' ? target.expectedYMm + 1.2 : target.expectedYMm,
      }));
      const outsideResponse = await app.inject({
        method: 'POST',
        url: `${sessionUrl}/measurements`,
        headers: auth(owner),
        payload: { measurements: outside },
      });
      expect(outsideResponse.statusCode).toBe(200);
      const outsideBody = outsideResponse.json() as {
        result: SessionView['session']['result'];
        session: SessionView['session'];
      };
      expect(outsideBody.result).toMatchObject({
        passed: false,
        complete: true,
        failedIds: ['marker-br'],
        maxDeviationMm: 1.2,
        maxDeviationDots: 10,
      });
      const failed = outsideBody.result?.measurements.find((measurement) => measurement.id === 'marker-br');
      expect(failed).toMatchObject({ deviationMm: 1.2, deviationDots: 10, passed: false });
      expect(outsideBody.session.status).toBe('FAILED');

      // A partial round never passes: an unmeasured mark is unproven, not aligned.
      const markerTopLeft = created.session.targets.find((target) => target.id === 'marker-tl')!;
      const partial = await app.inject({
        method: 'POST',
        url: `${sessionUrl}/measurements`,
        headers: auth(owner),
        payload: {
          measurements: [{
            id: 'marker-tl',
            measuredXMm: markerTopLeft.expectedXMm,
            measuredYMm: markerTopLeft.expectedYMm,
          }],
        },
      });
      expect(partial.statusCode).toBe(200);
      const partialBody = partial.json() as { result: SessionView['session']['result'] };
      expect(partialBody.result).toMatchObject({ passed: false, complete: false, failedIds: [] });
      expect(partialBody.result?.missingTargetIds).toContain('marker-br');

      // Reading the session returns the latest result and the sheet for a reprint.
      const read = await app.inject({ method: 'GET', url: sessionUrl, headers: auth(owner) });
      expect(read.statusCode).toBe(200);
      const readBody = read.json() as SessionView;
      // Incomplete rounds are never a pass, so the session stays failed.
      expect(readBody.session.status).toBe('FAILED');
      expect(readBody.session.result?.failedIds).toEqual([]);
      expect(readBody.session.result?.missingTargetIds).toContain('marker-br');
      expect(readBody.html).toContain('data-printops-fidelity-lab="true"');

      // Both transitions are audited with the resource id.
      const audit = await app.inject({
        method: 'GET',
        url: `/api/audit-logs?resourceType=print_acceptance&resourceId=${created.session.id}`,
        headers: auth(owner),
      });
      // Every round is recorded, including the inconclusive partial one.
      expect((audit.json() as Array<{ action: string }>).map((row) => row.action)).toEqual([
        'print_acceptance.created',
        'print_acceptance.measured',
        'print_acceptance.measured',
        'print_acceptance.measured',
      ]);
    } finally {
      await app.close();
    }
  });

  it('validates the request, the measurements and the session lookup', async () => {
    const { app } = await buildApp();
    try {
      const { owner, printer, paper } = await seedCase(app);
      const viewer = await login(app, 'viewer@printerops.local');

      // A wrong DPI cannot describe this paper.
      const badDpi = await app.inject({
        method: 'POST',
        url: '/api/v1/print-acceptance/sessions',
        headers: auth(owner),
        payload: { printerId: printer.id, paperProfileId: paper.id, dpi: 300 },
      });
      expect(badDpi.statusCode).toBe(400);

      const unknownPolicy = await app.inject({
        method: 'POST',
        url: '/api/v1/print-acceptance/sessions',
        headers: auth(owner),
        payload: { printerId: printer.id, paperProfileId: paper.id, dpi: paper.dpi, policy: 'stretch' },
      });
      expect(unknownPolicy.statusCode).toBe(400);

      const unknownPrinter = await app.inject({
        method: 'POST',
        url: '/api/v1/print-acceptance/sessions',
        headers: auth(owner),
        payload: { printerId: 'printer-missing', paperProfileId: paper.id, dpi: paper.dpi },
      });
      expect(unknownPrinter.statusCode).toBe(404);

      // Opening a session is a printer update: a VIEWER is refused.
      const viewerCreate = await app.inject({
        method: 'POST',
        url: '/api/v1/print-acceptance/sessions',
        headers: auth(viewer),
        payload: { printerId: printer.id, paperProfileId: paper.id, dpi: paper.dpi },
      });
      expect(viewerCreate.statusCode).toBe(403);

      const created = (await app.inject({
        method: 'POST',
        url: '/api/v1/print-acceptance/sessions',
        headers: auth(owner),
        payload: { printerId: printer.id, paperProfileId: paper.id, dpi: paper.dpi },
      })).json() as SessionView;

      const emptyMeasurements = await app.inject({
        method: 'POST',
        url: `/api/v1/print-acceptance/sessions/${created.session.id}/measurements`,
        headers: auth(owner),
        payload: { measurements: [] },
      });
      expect(emptyMeasurements.statusCode).toBe(400);

      const unknownMeasurement = await app.inject({
        method: 'POST',
        url: `/api/v1/print-acceptance/sessions/${created.session.id}/measurements`,
        headers: auth(owner),
        payload: { measurements: [{ id: 'not-a-mark', measuredXMm: 0, measuredYMm: 0 }] },
      });
      expect(unknownMeasurement.statusCode).toBe(400);
      expect((unknownMeasurement.json() as { message: string }).message).toContain('not-a-mark');

      const missingSession = await app.inject({
        method: 'GET',
        url: '/api/v1/print-acceptance/sessions/pa_missing',
        headers: auth(owner),
      });
      expect(missingSession.statusCode).toBe(404);

      const missingMeasurements = await app.inject({
        method: 'POST',
        url: '/api/v1/print-acceptance/sessions/pa_missing/measurements',
        headers: auth(owner),
        payload: { measurements: [{ id: 'marker-tl', measuredXMm: 4, measuredYMm: 4 }] },
      });
      expect(missingMeasurements.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});

describe('print acceptance session storage', () => {
  it('keeps sessions in memory and evicts the oldest once the table is full', async () => {
    const printers = new InMemoryPrinterRepository();
    const papers = new InMemoryPaperProfileRepository();
    const printer = await printers.create({
      code: 'ACCEPTANCE_PRINTER',
      name: 'Acceptance printer',
      protocol: 'fake',
      connectionUri: 'fake://acceptance-printer',
      metadata: {},
      isActive: true,
    });
    const paper = await papers.create({
      code: 'ACCEPTANCE_PAPER',
      name: 'Acceptance paper',
      widthMm: 100,
      heightMm: 75,
      marginTopMm: 0,
      marginRightMm: 0,
      marginBottomMm: 0,
      marginLeftMm: 0,
      dpi: 203,
      orientation: 'landscape',
      unit: 'mm',
    });
    // No audit repository on purpose: sessions are a diagnostic conversation and
    // the workflow must work without a database.
    const service = new PrintAcceptanceService({ printers, papers });
    const first = await service.create({ printerId: printer.id, paperProfileId: paper.id, dpi: paper.dpi });
    expect(first.session.persistence).toBe('in-memory');
    expect(first.session.targets).toHaveLength(8);

    for (let index = 0; index < MAX_ACCEPTANCE_SESSIONS; index += 1) {
      await service.create({ printerId: printer.id, paperProfileId: paper.id, dpi: paper.dpi });
    }
    expect(service.sessionCount).toBe(MAX_ACCEPTANCE_SESSIONS);
    // The oldest round was evicted; a fresh session is still readable.
    expect(() => service.get(first.session.id)).toThrow(/not found/i);
  });
});
