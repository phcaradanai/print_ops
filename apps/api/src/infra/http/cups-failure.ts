/**
 * Maps CUPS adapter failures onto the HTTP contract.
 *
 * Each failure category keeps its own status and error code so the operator
 * sees what actually happened: an empty queue is a success, a stopped
 * scheduler is not an unreachable host, a missing `lpstat` binary is a broken
 * image, and an unexpected internal error is never disguised as a network
 * failure. The original exception is logged (via the request logger) with
 * secret-free diagnostics instead of being swallowed.
 */
import { STATUS_CODES } from 'node:http';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  CupsError,
  createCupsDiagnostic,
  describeCupsError,
  sanitizeCupsDiagnosticText,
  type CupsDiagnostic,
  type CupsErrorCode,
} from '@printerops/adapters';
import { AppError } from '@printerops/shared';

/** HTTP status for each CUPS failure category. */
const CUPS_HTTP_STATUS: Record<CupsErrorCode, number> = {
  CUPS_INVALID_SERVER: 400,
  CUPS_DNS_FAILED: 422,
  CUPS_UNREACHABLE: 422,
  CUPS_TIMEOUT: 504,
  CUPS_AUTH_FAILED: 502,
  CUPS_PERMISSION_DENIED: 403,
  CUPS_SCHEDULER_UNAVAILABLE: 502,
  CUPS_CLIENT_MISSING: 500,
  CUPS_CLIENT_NOT_EXECUTABLE: 500,
  CUPS_OPERATION_FAILED: 500,
};

export function cupsHttpStatus(code: CupsErrorCode): number {
  return CUPS_HTTP_STATUS[code] ?? 500;
}

export type CupsRouteContext = { operation: string; endpoint: string };

/** RFC 7807-shaped body, matching Fastify's own error payload plus diagnostics. */
export type CupsFailureBody = {
  statusCode: number;
  code: string;
  error: string;
  message: string;
  diagnostics?: CupsDiagnostic;
};

/** Convert any thrown value into the error this API reports. */
export function toCupsAppError(error: unknown, context: CupsRouteContext): AppError {
  if (error instanceof CupsError) {
    return new AppError(error.code, error.message, cupsHttpStatus(error.code), error.diagnostic);
  }
  // A validation/permission error from another layer keeps its own meaning.
  if (error instanceof AppError) return error;
  const described = describeCupsError(error);
  return new AppError(
    'CUPS_INTERNAL_ERROR',
    `CUPS ${context.operation} at ${context.endpoint} failed unexpectedly: ${described.message}`,
    500,
    createCupsDiagnostic({
      operation: context.operation,
      endpoint: context.endpoint,
      message: described.message,
      originalError: described,
    }),
  );
}

export function cupsFailureBody(error: unknown, context: CupsRouteContext): CupsFailureBody {
  const mapped = toCupsAppError(error, context);
  const diagnostics = asCupsDiagnostic(mapped.details);
  return {
    statusCode: mapped.statusCode,
    code: mapped.code,
    error: STATUS_CODES[mapped.statusCode] ?? 'Error',
    message: mapped.message,
    ...(diagnostics ? { diagnostics } : {}),
  };
}

/** Only a real CUPS diagnostic is exposed; other AppError details stay internal. */
function asCupsDiagnostic(details: unknown): CupsDiagnostic | undefined {
  if (!details || typeof details !== 'object') return undefined;
  const candidate = details as Partial<CupsDiagnostic>;
  return typeof candidate.operation === 'string'
    && typeof candidate.endpoint === 'string'
    && typeof candidate.errorType === 'string'
    ? (candidate as CupsDiagnostic)
    : undefined;
}

/**
 * Log a CUPS failure with its structured diagnostics and answer the request.
 * Returns a Fastify reply so route handlers can `return replyCupsFailure(...)`.
 */
export function replyCupsFailure(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
  context: CupsRouteContext,
): FastifyReply {
  const mapped = toCupsAppError(error, context);
  const statusCode = mapped.statusCode;
  const body = cupsFailureBody(error, context);
  const logPayload: Record<string, unknown> = {
    operation: context.operation,
    endpoint: context.endpoint,
    code: mapped.code,
    statusCode,
    diagnostics: asCupsDiagnostic(mapped.details),
  };
  if (!(error instanceof CupsError) && error instanceof Error) {
    // Preserve the stack for unexpected failures, still sanitized.
    logPayload['stack'] = sanitizeCupsDiagnosticText(error.stack);
  }
  if (statusCode >= 500) {
    request.log.error(logPayload, `CUPS failure: ${mapped.code}`);
  } else {
    request.log.warn(logPayload, `CUPS failure: ${mapped.code}`);
  }
  return reply.status(statusCode).send(body);
}
