import type {
  LabelCalibrationDots,
  LabelGeometryIssue,
  LabelMatrix,
  QuarterTurn,
} from '@printerops/shared';
import { apiFetch } from '../../../api/client.js';

/** One stored printer/paper/DPI calibration tuple. */
export interface PrinterCalibration {
  id: string;
  printerId: string;
  paperProfileId: string;
  dpi: number;
  xOffsetDots: number;
  yOffsetDots: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface PrinterCalibrationPayload {
  printerId: string;
  paperProfileId: string;
  dpi: number;
  xOffsetDots: number;
  yOffsetDots: number;
}

/** Media in the two units an operator reasons about: millimetres and printer dots. */
export interface CalibrationSheetMedia {
  widthMm: number;
  heightMm: number;
  widthDots: number;
  heightDots: number;
}

/**
 * What a calibration sheet actually prints, reported by the API so the panel
 * never re-derives geometry the server already resolved.
 */
export interface CalibrationSheetDiagnostics {
  printerId: string;
  printerCode: string;
  paperProfileId: string;
  paperProfileCode: string;
  dpi: number;
  media: CalibrationSheetMedia;
  /** Resolution after any fit scaling — the honest print DPI. */
  effectiveDpi: { x: number; y: number };
  rotation: QuarterTurn;
  flipHorizontal: boolean;
  flipVertical: boolean;
  fitScale: number;
  calibration: LabelCalibrationDots;
  /** Design millimetres → output millimetres, flattened. */
  matrix: LabelMatrix;
  /** Geometry problems; an empty array means the page is printable. */
  issues: LabelGeometryIssue[];
}

/** A printable sheet document and the numbers that explain it. */
export interface CalibrationSheetResult {
  html: string;
  diagnostics: CalibrationSheetDiagnostics;
}

export function listPrinterCalibrations(query: { printerId: string; paperProfileId: string; dpi: number }): Promise<PrinterCalibration[]> {
  const params = new URLSearchParams({ printerId: query.printerId, paperProfileId: query.paperProfileId, dpi: String(query.dpi) });
  return apiFetch<PrinterCalibration[]>('/v1/printer-calibrations?' + params.toString()) as Promise<PrinterCalibration[]>;
}

export function createPrinterCalibration(payload: PrinterCalibrationPayload): Promise<PrinterCalibration> {
  return apiFetch<PrinterCalibration>('/v1/printer-calibrations', { method: 'POST', body: JSON.stringify(payload) }) as Promise<PrinterCalibration>;
}

export function updatePrinterCalibration(id: string, payload: Pick<PrinterCalibrationPayload, 'xOffsetDots' | 'yOffsetDots'>): Promise<PrinterCalibration> {
  return apiFetch<PrinterCalibration>('/v1/printer-calibrations/' + id, { method: 'PUT', body: JSON.stringify(payload) }) as Promise<PrinterCalibration>;
}

/**
 * Geometry for the calibration this printer/profile currently has stored
 * (zero offsets when there is none), including the geometry issues.
 */
export function fetchCalibrationDiagnostics(query: { printerId: string; paperProfileId: string }): Promise<CalibrationSheetDiagnostics> {
  const params = new URLSearchParams({ printerId: query.printerId, paperProfileId: query.paperProfileId });
  return apiFetch<CalibrationSheetDiagnostics>('/v1/printer-calibrations/diagnostics?' + params.toString()) as Promise<CalibrationSheetDiagnostics>;
}

/**
 * The sheet a draft offset would print. Nothing is saved: the operator can
 * print, measure and adjust as many times as it takes before committing.
 */
export function previewCalibrationSheet(payload: Omit<PrinterCalibrationPayload, 'dpi'>): Promise<CalibrationSheetResult> {
  return apiFetch<CalibrationSheetResult>('/v1/printer-calibrations/preview-sheet', {
    method: 'POST',
    body: JSON.stringify(payload),
  }) as Promise<CalibrationSheetResult>;
}
