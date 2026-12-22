/**
 * API client for the guided physical acceptance workflow.
 *
 * Mirrors `apps/api/src/services/print-acceptance.service.ts` on the wire: the
 * API owns the geometry and the tolerance, so the panel never re-derives a
 * millimetre — it only reports what an operator measured and displays what the
 * service judged.
 */

import type { LabelCalibrationDots, LabelGeometryIssue, LabelMatrix, LabelOutputPolicy, QuarterTurn } from '@printerops/shared';
import { apiFetch } from '../../../api/client.js';

export interface AcceptanceMedia {
  widthMm: number;
  heightMm: number;
  widthDots: number;
  heightDots: number;
}

export interface AcceptanceDiagnostics {
  paperProfileId: string;
  paperProfileCode: string;
  dpi: number;
  outputPolicy: LabelOutputPolicy;
  media: AcceptanceMedia;
  page: AcceptanceMedia;
  design: AcceptanceMedia;
  effectiveDpi: { x: number; y: number };
  rotation: QuarterTurn;
  flipHorizontal: boolean;
  flipVertical: boolean;
  fitScale: number;
  calibration: LabelCalibrationDots;
  matrix: LabelMatrix;
  overflow: { leftMm: number; rightMm: number; topMm: number; bottomMm: number };
  issues: LabelGeometryIssue[];
  columns: number;
  variants: string[];
  marks: Array<{ id: string; xMm: number; yMm: number; widthMm: number; heightMm: number; dots: { x: number; y: number } }>;
}

/** One physical thing the operator can measure on the fidelity sheet. */
export interface AcceptanceTarget {
  id: string;
  /** Translation key for the target's name; the API sends no display string. */
  labelKey: string;
  kind: 'corner' | 'rectangle' | 'label';
  expectedXMm: number;
  expectedYMm: number;
  expectedXDots: number;
  expectedYDots: number;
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
  deviationXMm: number;
  deviationYMm: number;
  deviationMm: number;
  deviationDots: number;
  widthDeviationMm?: number;
  heightDeviationMm?: number;
  passed: boolean;
}

export interface AcceptanceResult {
  toleranceMm: number;
  measuredAt: string;
  passed: boolean;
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
  /** Sessions are diagnostic conversations, not records: they live in API memory only. */
  persistence: 'in-memory';
  targets: AcceptanceTarget[];
  diagnostics: AcceptanceDiagnostics;
  calibration: LabelCalibrationDots;
  result: AcceptanceResult | null;
}

/** A session plus the printable sheet, so a reprint needs no second round. */
export interface AcceptanceSessionResponse {
  session: PrintAcceptanceSession;
  html: string;
}

export interface CreateAcceptanceSessionPayload {
  printerId: string;
  paperProfileId: string;
  dpi: number;
  policy?: LabelOutputPolicy;
}

export function createAcceptanceSession(payload: CreateAcceptanceSessionPayload): Promise<AcceptanceSessionResponse> {
  return apiFetch<AcceptanceSessionResponse>('/v1/print-acceptance/sessions', {
    method: 'POST',
    body: JSON.stringify(payload),
  }) as Promise<AcceptanceSessionResponse>;
}

export function measureAcceptanceSession(
  id: string,
  measurements: AcceptanceMeasurementInput[],
): Promise<{ session: PrintAcceptanceSession; result: AcceptanceResult }> {
  return apiFetch<{ session: PrintAcceptanceSession; result: AcceptanceResult }>(
    '/v1/print-acceptance/sessions/' + encodeURIComponent(id) + '/measurements',
    { method: 'POST', body: JSON.stringify({ measurements }) },
  ) as Promise<{ session: PrintAcceptanceSession; result: AcceptanceResult }>;
}

export function fetchAcceptanceSession(id: string): Promise<AcceptanceSessionResponse> {
  return apiFetch<AcceptanceSessionResponse>(
    '/v1/print-acceptance/sessions/' + encodeURIComponent(id),
  ) as Promise<AcceptanceSessionResponse>;
}
