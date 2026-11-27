/**
 * CUPS failure taxonomy.
 *
 * A non-zero exit code from `lpstat` is not a network failure. CUPS uses exit
 * code 1 for a reachable scheduler that simply has no destinations, and every
 * `lpstat` invocation can also fail because the client binary is missing, the
 * scheduler is stopped, credentials were rejected, or the address does not
 * resolve. Callers need those cases kept apart, so the adapter raises one
 * typed error carrying both the category and secret-free diagnostics.
 */
export type CupsErrorCode =
  /** The configured address is not a host:port CUPS can be asked about. */
  | 'CUPS_INVALID_SERVER'
  /** The host name does not resolve. */
  | 'CUPS_DNS_FAILED'
  /** The host answered nothing on the CUPS port (refused, unreachable, socket missing). */
  | 'CUPS_UNREACHABLE'
  /** The endpoint did not answer inside the probe window. */
  | 'CUPS_TIMEOUT'
  /** The scheduler demanded credentials and rejected the request as unauthenticated. */
  | 'CUPS_AUTH_FAILED'
  /** The scheduler rejected the operation for this user. */
  | 'CUPS_PERMISSION_DENIED'
  /** Something answered at the address, but it is not a working CUPS scheduler. */
  | 'CUPS_SCHEDULER_UNAVAILABLE'
  /** The CUPS client executable (`lpstat`, `lp`, ...) is not installed in this image. */
  | 'CUPS_CLIENT_MISSING'
  /** The CUPS client exists but cannot be executed (wrong owner/mode). */
  | 'CUPS_CLIENT_NOT_EXECUTABLE'
  /** The client ran and failed for a reason that is not one of the above. */
  | 'CUPS_OPERATION_FAILED';

/**
 * Structured, secret-free facts about one CUPS operation. This is what gets
 * logged (and returned to an administrator) instead of swallowing the cause.
 */
export type CupsDiagnostic = {
  operation: string;
  endpoint: string;
  errorType: string;
  message: string;
  originalError?: { name: string; code?: string; message: string };
  exitCode?: number | null;
  timedOut?: boolean;
  /** Sanitized and truncated; never the raw environment. */
  stdout?: string;
  stderr?: string;
  /** Raw IPP status code (e.g. 0x0406) when the scheduler answered. */
  ippStatus?: number;
  httpStatus?: number;
};

const MAX_DIAGNOSTIC_TEXT = 800;

/**
 * Strip credentials before any of this reaches a log sink or an HTTP response.
 * CUPS client output can echo a proxy URL or an auth option; diagnostics are
 * never allowed to carry a password, token or Authorization header.
 */
export const CUPS_SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\b(?:proxy-)?authorization\s*[:=]\s*(?:basic|bearer)?\s*[^\s,;]+/gi, 'authorization: [redacted]'],
  [/\b(?:basic|bearer)\s+[A-Za-z0-9+/=._~-]{8,}/gi, '[redacted-credential]'],
  [/\b(password|passwd|passphrase|token|secret|api[-_]?key)\s*[:=]\s*("[^"]*"|'[^']*'|\S+)/gi, '$1=[redacted]'],
  [/\b(?:[a-z][a-z0-9+.-]*):\/\/[^\s/@]+@/gi, 'redacted://'],
];

export function sanitizeCupsDiagnosticText(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  let text = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
  for (const [pattern, replacement] of CUPS_SECRET_PATTERNS) text = text.replace(pattern, replacement);
  if (text.length > MAX_DIAGNOSTIC_TEXT) text = `${text.slice(0, MAX_DIAGNOSTIC_TEXT)}…`;
  text = text.trim();
  return text.length > 0 ? text : undefined;
}

/** Describe any thrown value without assuming it is an Error instance. */
export function describeCupsError(error: unknown): { name: string; code?: string; message: string } {
  if (error instanceof Error) {
    const code = (error as NodeJS.ErrnoException).code;
    return {
      name: error.name,
      ...(typeof code === 'string' ? { code } : {}),
      message: sanitizeCupsDiagnosticText(error.message) ?? error.name,
    };
  }
  return { name: typeof error, message: sanitizeCupsDiagnosticText(String(error)) ?? 'unknown error' };
}

/** Build a diagnostic object, sanitizing every free-text field. */
export function createCupsDiagnostic(
  input: Omit<CupsDiagnostic, 'message' | 'errorType'> & { message?: string; errorType?: string },
): CupsDiagnostic {
  const original = input.originalError;
  return {
    operation: input.operation,
    endpoint: input.endpoint,
    errorType: input.errorType ?? original?.name ?? 'Error',
    message: sanitizeCupsDiagnosticText(input.message) ?? 'CUPS operation failed',
    ...(original
      ? {
          originalError: {
            name: original.name,
            ...(original.code ? { code: original.code } : {}),
            message: sanitizeCupsDiagnosticText(original.message) ?? original.name,
          },
        }
      : {}),
    ...(input.exitCode !== undefined ? { exitCode: input.exitCode } : {}),
    ...(input.timedOut !== undefined ? { timedOut: input.timedOut } : {}),
    ...(input.stdout !== undefined ? { stdout: sanitizeCupsDiagnosticText(input.stdout) } : {}),
    ...(input.stderr !== undefined ? { stderr: sanitizeCupsDiagnosticText(input.stderr) } : {}),
    ...(input.ippStatus !== undefined ? { ippStatus: input.ippStatus } : {}),
    ...(input.httpStatus !== undefined ? { httpStatus: input.httpStatus } : {}),
  };
}

/** One CUPS/API failure that keeps its category, cause and diagnostics intact. */
export class CupsError extends Error {
  readonly code: CupsErrorCode;
  readonly diagnostic: CupsDiagnostic;
  readonly originalCause: unknown;

  constructor(code: CupsErrorCode, message: string, diagnostic: CupsDiagnostic, cause?: unknown) {
    super(message);
    this.name = 'CupsError';
    this.code = code;
    this.diagnostic = diagnostic;
    this.originalCause = cause;
  }
}
