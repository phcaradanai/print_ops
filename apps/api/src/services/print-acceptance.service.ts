/**
 * Guided physical acceptance for a label: print the fidelity sheet, measure the
 * marks with a steel rule, and let the service judge the numbers.
 *
 * The workflow exists because "it printed" is not "it printed correctly". The
 * sheet carries asymmetrical corner glyphs, known-size rectangles and a mm ruler
 * in the *design* coordinate system, so it is printed by the same transform a
 * real job gets. The expected positions below are derived from that same
 * geometry, and the operator's measurements are compared against them with one
 * tolerance (±0.5 mm), in both millimetres and printer dots.
 *
 * Storage: sessions live in an in-memory `Map` on the service instance. They are
 * a diagnostic conversation with a printer, not a business record, so there is
 * deliberately no database table, no migration and no retention job — an API
 * restart simply starts a fresh acceptance round. The audit log still records
 * `print_acceptance.created` and `print_acceptance.measured`, so the fact that a
 * verification happened survives a restart even though the session does not.
 */

import type {
  AuditAction,
  AuditRepositoryPort,
  PaperProfileRepositoryPort,
  PrinterPaperCalibrationRepositoryPort,
  PrinterRepositoryPort,
} from '@printerops/domain';
import {
  designToOutputPoint,
  generateId,
  mmToDots,
  NotFoundError,
  ValidationError,
  type LabelCalibrationDots,
  type LabelGeometry,
  type LabelOutputPolicy,
} from '@printerops/shared';
import {
  buildFidelityLabSheet,
  fidelityLabMarks,
  fidelityLabGeometry,
  type FidelityLabDiagnostics,
  type FidelityLabMarkGeometry,
} from './print-fidelity-lab.service.js';

/** A measurement closer than this to its expected position is an accept. */
export const ACCEPTANCE_TOLERANCE_MM = 0.5;

/** Documented persistence contract: restarting the API forgets open sessions. */
export const ACCEPTANCE_SESSION_PERSISTENCE = 'in-memory' as const;

/**
 * How many sessions the in-memory table keeps.
 *
 * A session holds the printable sheet (tens of kilobytes), and a long-lived API
 * would otherwise retain every verification ever run. Old sessions are evicted
 * first-in-first-out; the audit log keeps the record that a verification
 * happened, which is the part that must survive.
 */
export const MAX_ACCEPTANCE_SESSIONS = 100;

/** Audit actions this workflow records. The domain union is owned elsewhere; see the report. */
const AUDIT_CREATED = 'print_acceptance.created' as unknown as AuditAction;
const AUDIT_MEASURED = 'print_acceptance.measured' as unknown as AuditAction;

/** One physical thing the operator can measure on the fidelity sheet. */
export interface AcceptanceTarget {
  id: string;
  /** Translation key for the target's name; the API never sends a display string. */
  labelKey: string;
  kind: 'corner' | 'rectangle' | 'label';
  expectedXMm: number;
  expectedYMm: number;
  expectedXDots: number;
  expectedYDots: number;
  /** Physical width/height on the sheet (rotation- and fit-aware); absent when not meaningful. */
  expectedWidthMm?: number;
  expectedHeightMm?: number;
  expectedWidthDots?: number;
  expectedHeightDots?: number;
}

export interface AcceptanceMeasurementInput {
  id: string;
  measuredXMm: number;
  measuredYMm: number;
  measuredWidthMm?: number;
  measuredHeightMm?: number;
}

export interface AcceptanceMeasurementResult {
  id: string;
  expectedXMm: number;
  expectedYMm: number;
  measuredXMm: number;
  measuredYMm: number;
  /** Signed offsets, so the operator can see which way the print drifted. */
  deviationXMm: number;
  deviationYMm: number;
  /** Distance from the expected position, in millimetres. */
  deviationMm: number;
  /** The same distance in whole printer dots. */
  deviationDots: number;
  widthDeviationMm?: number;
  heightDeviationMm?: number;
  passed: boolean;
}

export interface AcceptanceResult {
  toleranceMm: number;
  measuredAt: string;
  /** True only when every target was measured and every measurement is within tolerance. */
  passed: boolean;
  /** True when every target has a measurement; a partial round can be inconclusive, never a pass. */
  complete: boolean;
  measuredCount: number;
  requiredCount: number;
  missingTargetIds: string[];
  failedIds: string[];
  maxDeviationMm: number;
  maxDeviationDots: number;
  measurements: AcceptanceMeasurementResult[];
}

export interface PrintAcceptanceSession {
  id: string;
  printerId: string;
  printerCode: string;
  paperProfileId: string;
  paperProfileCode: string;
  dpi: number;
  policy: LabelOutputPolicy;
  toleranceMm: number;
  createdAt: string;
  status: 'OPEN' | 'PASSED' | 'FAILED';
  persistence: typeof ACCEPTANCE_SESSION_PERSISTENCE;
  targets: AcceptanceTarget[];
  diagnostics: FidelityLabDiagnostics;
  calibration: LabelCalibrationDots;
  result: AcceptanceResult | null;
}

export interface PrintAcceptanceSessionView {
  session: PrintAcceptanceSession;
  html: string;
}

export interface PrintAcceptanceDeps {
  printers: PrinterRepositoryPort;
  papers: PaperProfileRepositoryPort;
  calibrations?: PrinterPaperCalibrationRepositoryPort | undefined;
  audit?: AuditRepositoryPort | undefined;
}

const LABEL_KEYS: Record<string, string> = {
  'marker-tl': 'page.paperProfiles.acceptanceMarkTopLeft',
  'marker-tr': 'page.paperProfiles.acceptanceMarkTopRight',
  'marker-bl': 'page.paperProfiles.acceptanceMarkBottomLeft',
  'marker-br': 'page.paperProfiles.acceptanceMarkBottomRight',
  'rectangle-40x20': 'page.paperProfiles.acceptanceMarkRectangle',
  'rectangle-20x10': 'page.paperProfiles.acceptanceMarkRectangle',
  'rectangle-10x10': 'page.paperProfiles.acceptanceMarkRectangle',
  'label-size': 'page.paperProfiles.acceptanceMarkLabelSize',
};

function clean(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** A quarter turn swaps the physical width and height; fit scaling shrinks both axes evenly. */
function expectedOutputSize(
  geometry: LabelGeometry,
  widthMm: number,
  heightMm: number,
): { widthMm: number; heightMm: number } {
  const quarterTurn = geometry.transform.rotation === 90 || geometry.transform.rotation === 270;
  return {
    widthMm: clean((quarterTurn ? heightMm : widthMm) * geometry.fitScale),
    heightMm: clean((quarterTurn ? widthMm : heightMm) * geometry.fitScale),
  };
}

/**
 * The measurements an operator is asked for: the four corner markers, the three
 * known-size rectangles and the label itself, all derived from the resolved
 * geometry so the checklist and the printed page cannot disagree.
 */
export function acceptanceTargets(
  geometry: LabelGeometry,
  marks: FidelityLabMarkGeometry[],
): AcceptanceTarget[] {
  const targets: AcceptanceTarget[] = [];
  for (const mark of marks) {
    const kind = mark.id.startsWith('marker-')
      ? 'corner' as const
      : mark.id.startsWith('rectangle-')
        ? 'rectangle' as const
        : undefined;
    if (!kind) continue;
    const output = designToOutputPoint(geometry, mark.xMm, mark.yMm);
    const size = expectedOutputSize(geometry, mark.widthMm, mark.heightMm);
    targets.push({
      id: mark.id,
      labelKey: LABEL_KEYS[mark.id] ?? 'page.paperProfiles.acceptanceMarkRectangle',
      kind,
      expectedXMm: clean(output.xMm),
      expectedYMm: clean(output.yMm),
      expectedXDots: mmToDots(output.xMm, geometry.dpi),
      expectedYDots: mmToDots(output.yMm, geometry.dpi),
      expectedWidthMm: size.widthMm,
      expectedHeightMm: size.heightMm,
      expectedWidthDots: mmToDots(size.widthMm, geometry.dpi),
      expectedHeightDots: mmToDots(size.heightMm, geometry.dpi),
    });
  }
  // The label size is the printed page: the thing the paper was cut for. It is
  // measured from the sheet's own top-left corner, so its position is (0, 0).
  targets.push({
    id: 'label-size',
    labelKey: LABEL_KEYS['label-size'] as string,
    kind: 'label',
    expectedXMm: 0,
    expectedYMm: 0,
    expectedXDots: 0,
    expectedYDots: 0,
    expectedWidthMm: clean(geometry.page.widthMm),
    expectedHeightMm: clean(geometry.page.heightMm),
    expectedWidthDots: geometry.output.widthDots,
    expectedHeightDots: geometry.output.heightDots,
  });
  return targets;
}

function measureOne(
  target: AcceptanceTarget,
  input: AcceptanceMeasurementInput,
  dpi: number,
): AcceptanceMeasurementResult {
  const deviationXMm = clean(input.measuredXMm - target.expectedXMm);
  const deviationYMm = clean(input.measuredYMm - target.expectedYMm);
  const deviationMm = clean(Math.hypot(deviationXMm, deviationYMm));
  const widthDeviationMm = input.measuredWidthMm !== undefined && target.expectedWidthMm !== undefined
    ? clean(input.measuredWidthMm - target.expectedWidthMm)
    : undefined;
  const heightDeviationMm = input.measuredHeightMm !== undefined && target.expectedHeightMm !== undefined
    ? clean(input.measuredHeightMm - target.expectedHeightMm)
    : undefined;
  const withinPosition = deviationMm <= ACCEPTANCE_TOLERANCE_MM;
  const withinWidth = widthDeviationMm === undefined || Math.abs(widthDeviationMm) <= ACCEPTANCE_TOLERANCE_MM;
  const withinHeight = heightDeviationMm === undefined || Math.abs(heightDeviationMm) <= ACCEPTANCE_TOLERANCE_MM;
  return {
    id: target.id,
    expectedXMm: target.expectedXMm,
    expectedYMm: target.expectedYMm,
    measuredXMm: clean(input.measuredXMm),
    measuredYMm: clean(input.measuredYMm),
    deviationXMm,
    deviationYMm,
    deviationMm,
    deviationDots: mmToDots(deviationMm, dpi),
    ...(widthDeviationMm !== undefined ? { widthDeviationMm } : {}),
    ...(heightDeviationMm !== undefined ? { heightDeviationMm } : {}),
    passed: withinPosition && withinWidth && withinHeight,
  };
}

/**
 * The acceptance workflow. One instance owns one in-memory session table, which
 * the route factory creates alongside the rest of the v1 routes.
 */
export class PrintAcceptanceService {
  private readonly sessions = new Map<string, PrintAcceptanceSessionView>();

  constructor(private readonly deps: PrintAcceptanceDeps) {}

  /**
   * Open an acceptance session: resolve the physical printer and profile, print
   * the fidelity sheet with this printer's stored calibration, and derive the
   * expected measurements from the page that sheet will produce.
   */
  async create(input: {
    printerId: string;
    paperProfileId: string;
    dpi: number;
    policy?: LabelOutputPolicy | undefined;
    actorId?: string | undefined;
  }): Promise<PrintAcceptanceSessionView> {
    if (!Number.isInteger(input.dpi) || input.dpi <= 0) {
      throw new ValidationError('dpi must be a positive whole number');
    }
    const printer = await this.deps.printers.findById(input.printerId);
    if (!printer) throw new NotFoundError('Printer', input.printerId);
    const paper = await this.deps.papers.findById(input.paperProfileId);
    if (!paper) throw new NotFoundError('Paper profile', input.paperProfileId);
    if (paper.dpi !== input.dpi) {
      throw new ValidationError(
        'dpi must match the selected paper profile DPI (' + String(paper.dpi) + ')',
      );
    }
    const policy = input.policy ?? 'actual';
    // The sheet is printed through the same transform a real job gets, with the
    // calibration this printer actually has stored.
    const stored = this.deps.calibrations
      ? await this.deps.calibrations.findByKey(printer.id, paper.id, input.dpi)
      : undefined;
    const calibration: LabelCalibrationDots = stored
      ? { xOffsetDots: stored.xOffsetDots, yOffsetDots: stored.yOffsetDots }
      : { xOffsetDots: 0, yOffsetDots: 0 };
    const sheet = buildFidelityLabSheet({ paperProfile: paper, calibration, policy });
    const geometry = fidelityLabGeometry(paper, { policy, calibration });
    const targets = acceptanceTargets(geometry, fidelityLabMarks(paper));
    const session: PrintAcceptanceSession = {
      id: 'pa_' + generateId(),
      printerId: printer.id,
      printerCode: printer.code,
      paperProfileId: paper.id,
      paperProfileCode: paper.code,
      dpi: input.dpi,
      policy,
      toleranceMm: ACCEPTANCE_TOLERANCE_MM,
      createdAt: new Date().toISOString(),
      status: 'OPEN',
      persistence: ACCEPTANCE_SESSION_PERSISTENCE,
      targets,
      diagnostics: sheet.diagnostics,
      calibration,
      result: null,
    };
    const view: PrintAcceptanceSessionView = { session, html: sheet.html };
    this.sessions.set(session.id, view);
    // Map iteration is insertion order: drop the oldest sessions until the
    // table is back within its bound.
    for (const oldestId of this.sessions.keys()) {
      if (this.sessions.size <= MAX_ACCEPTANCE_SESSIONS) break;
      this.sessions.delete(oldestId);
    }
    await this.audit(AUDIT_CREATED, session, input.actorId, {
      printerId: printer.id,
      printerCode: printer.code,
      paperProfileId: paper.id,
      dpi: session.dpi,
      policy,
      targetCount: targets.length,
    });
    return view;
  }

  /** Judge a measurement round and update the session's overall state. */
  async measure(
    id: string,
    measurements: AcceptanceMeasurementInput[],
    actorId?: string | undefined,
  ): Promise<{ session: PrintAcceptanceSession; result: AcceptanceResult }> {
    const view = this.sessions.get(id);
    if (!view) throw new NotFoundError('Print acceptance session', id);
    if (measurements.length === 0) {
      throw new ValidationError('At least one measurement is required');
    }

    const targets = new Map(view.session.targets.map((target) => [target.id, target]));
    const seen = new Set<string>();
    const results: AcceptanceMeasurementResult[] = [];
    for (const measurement of measurements) {
      if (seen.has(measurement.id)) {
        throw new ValidationError(`Measurement '${measurement.id}' is reported more than once`);
      }
      seen.add(measurement.id);
      const target = targets.get(measurement.id);
      if (!target) {
        throw new ValidationError(`Unknown measurement id '${measurement.id}'`);
      }
      results.push(measureOne(target, measurement, view.session.dpi));
    }

    const failedIds = results.filter((result) => !result.passed).map((result) => result.id);
    const missingTargetIds = view.session.targets
      .filter((target) => !seen.has(target.id))
      .map((target) => target.id);
    const complete = missingTargetIds.length === 0;
    // An incomplete round cannot pass: a missing measurement is unproven, not
    // within tolerance.
    const passed = complete && failedIds.length === 0;
    const maxDeviationMm = results.reduce((highest, result) => Math.max(highest, result.deviationMm), 0);
    const maxDeviationDots = results.reduce((highest, result) => Math.max(highest, result.deviationDots), 0);
    const result: AcceptanceResult = {
      toleranceMm: ACCEPTANCE_TOLERANCE_MM,
      measuredAt: new Date().toISOString(),
      passed,
      complete,
      measuredCount: results.length,
      requiredCount: view.session.targets.length,
      missingTargetIds,
      failedIds,
      maxDeviationMm: clean(maxDeviationMm),
      maxDeviationDots,
      measurements: results,
    };
    view.session.result = result;
    view.session.status = passed ? 'PASSED' : 'FAILED';
    await this.audit(AUDIT_MEASURED, view.session, actorId, {
      passed,
      complete,
      toleranceMm: ACCEPTANCE_TOLERANCE_MM,
      maxDeviationMm: result.maxDeviationMm,
      maxDeviationDots: result.maxDeviationDots,
      failedIds,
      missingTargetIds,
    });
    return { session: view.session, result };
  }

  /** The session as it stands, including the sheet so the operator can reprint it. */
  get(id: string): PrintAcceptanceSessionView {
    const view = this.sessions.get(id);
    if (!view) throw new NotFoundError('Print acceptance session', id);
    return view;
  }

  /** Number of live sessions; tests and diagnostics use it, the API does not expose it. */
  get sessionCount(): number {
    return this.sessions.size;
  }

  private async audit(
    action: AuditAction,
    session: PrintAcceptanceSession,
    actorId: string | undefined,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    if (!this.deps.audit) return;
    await this.deps.audit.create({
      traceId: 'print-acceptance',
      action,
      ...(actorId ? { actorId } : {}),
      resourceType: 'print_acceptance',
      resourceId: session.id,
      metadata,
    });
  }
}
