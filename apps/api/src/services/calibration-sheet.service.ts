/**
 * The printable printer-calibration sheet.
 *
 * A calibration sheet is only worth printing if it is the page a real job
 * would print: same media, same margins, same rotation/mirror transform, same
 * offset. So the sheet is rendered by the shared label renderer
 * (`renderLabelDocumentHtml` with `calibrationSheet: true`) instead of a
 * lookalike pattern, and the numbers an operator needs to explain a shifted
 * print come from the same geometry pass that renderer used.
 *
 * Everything here is pure: the caller resolves the printer, the paper profile
 * and the stored offsets, and gets back the HTML plus a diagnostics snapshot.
 * That keeps the route handlers thin and lets the numbers be asserted without
 * an HTTP round-trip.
 */

import type { PaperProfile, Printer } from '@printerops/domain';
import {
  renderLabelDocumentHtml,
  resolveLabelPageGeometry,
  summarizeLabelOutput,
  type LabelCalibrationDots,
  type LabelGeometryIssue,
  type LabelMatrix,
  type QuarterTurn,
} from '@printerops/shared';

/** Media in the two units an operator reasons about: millimetres and printer dots. */
export interface CalibrationSheetMedia {
  widthMm: number;
  heightMm: number;
  widthDots: number;
  heightDots: number;
}

/**
 * What the sheet actually does to the page, in the terms that diagnose a
 * misaligned print. `effectiveDpi` and `fitScale` are the honest resolution:
 * a quarter turn on a non-square sheet shrinks the page, and the operator has
 * to be told that rather than discovering it on paper.
 */
export interface CalibrationSheetDiagnostics {
  printerId: string;
  printerCode: string;
  paperProfileId: string;
  paperProfileCode: string;
  dpi: number;
  media: CalibrationSheetMedia;
  effectiveDpi: { x: number; y: number };
  rotation: QuarterTurn;
  flipHorizontal: boolean;
  flipVertical: boolean;
  fitScale: number;
  calibration: LabelCalibrationDots;
  /** Design millimetres → output millimetres, flattened for display. */
  matrix: LabelMatrix;
  /** Geometry problems, rendered as warnings; an empty array means the page is printable. */
  issues: LabelGeometryIssue[];
}

export interface CalibrationSheetInput {
  printer: Pick<Printer, 'id' | 'code'>;
  paperProfile: PaperProfile;
  /** Stored offsets, a caller's draft, or nothing at all (zero offsets). */
  calibration?: Partial<LabelCalibrationDots> | undefined;
}

export interface CalibrationSheet {
  html: string;
  diagnostics: CalibrationSheetDiagnostics;
}

/**
 * The same page geometry the sheet is rendered with.
 *
 * `resolveLabelPageGeometry` — not `resolveLabelGeometry` directly — because a
 * multi-column profile prints one cell per job, and the sheet must show that
 * cell: the transform of the page it is printed on.
 */
function sheetGeometry(input: CalibrationSheetInput) {
  return resolveLabelPageGeometry(input.paperProfile, { calibration: input.calibration });
}

/** Diagnostics for the page this printer, profile and offset would produce. */
export function calibrationSheetDiagnostics(input: CalibrationSheetInput): CalibrationSheetDiagnostics {
  const geometry = sheetGeometry(input);
  const summary = summarizeLabelOutput(geometry);
  return {
    printerId: input.printer.id,
    printerCode: input.printer.code,
    paperProfileId: input.paperProfile.id,
    paperProfileCode: input.paperProfile.code,
    dpi: summary.dpi,
    media: {
      widthMm: summary.widthMm,
      heightMm: summary.heightMm,
      widthDots: summary.widthDots,
      heightDots: summary.heightDots,
    },
    effectiveDpi: { x: summary.effectiveDpiX, y: summary.effectiveDpiY },
    rotation: summary.rotation,
    flipHorizontal: geometry.transform.flipHorizontal,
    flipVertical: geometry.transform.flipVertical,
    fitScale: summary.fitScale,
    calibration: summary.calibration,
    matrix: summary.matrix,
    issues: geometry.issues,
  };
}

/**
 * A complete, printable calibration-sheet document plus its diagnostics.
 *
 * The renderer never throws: an unusable profile produces a sheet with
 * `issues` filled in, so the caller can show the reason instead of a blank
 * page. The calibration passed to the renderer is the normalized one the
 * diagnostics report, so the printed offset and the reported offset cannot
 * disagree.
 */
export function buildCalibrationSheet(input: CalibrationSheetInput): CalibrationSheet {
  const diagnostics = calibrationSheetDiagnostics(input);
  const html = renderLabelDocumentHtml(input.paperProfile, {
    calibrationSheet: true,
    calibration: diagnostics.calibration,
  });
  return { html, diagnostics };
}
