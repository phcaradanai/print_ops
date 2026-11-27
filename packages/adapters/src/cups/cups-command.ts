/**
 * Structured execution of the CUPS client binaries.
 *
 * `child_process.execFile` rejects on any non-zero exit. That is the wrong
 * primitive for `lpstat`, which reports "this scheduler has no printers" as
 * exit code 1 on stderr. This module captures the exit code, streams and
 * timeout flag instead, then classifies the result into the `CupsErrorCode`
 * taxonomy so callers can tell an empty queue from an unreachable server.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  CupsError,
  createCupsDiagnostic,
  type CupsDiagnostic,
} from './cups-errors.js';

const exec = promisify(execFile);

export const CUPS_QUERY_TIMEOUT_MS = 8_000;
export const CUPS_COMMAND_TIMEOUT_MS = 60_000;

/** One completed (or attempted) CUPS client invocation. */
export type CupsCommandResult = {
  file: string;
  args: string[];
  /** Real process exit code; null when the process never exited. */
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** Set when the executable could not be started at all (ENOENT/EACCES/...). */
  spawnError?: { code: string; message: string };
};

/** The original string-returning runner contract (throws on failure). */
export type CupsCommandRunner = (
  file: string,
  args: string[],
  server?: string,
  timeoutMs?: number,
) => Promise<string>;

/** Structured runner: resolves with exit code/streams instead of throwing. */
export type CupsCommandCapture = (
  file: string,
  args: string[],
  server?: string,
  timeoutMs?: number,
) => Promise<CupsCommandResult>;

/** Run one CUPS client command, capturing its outcome instead of throwing. */
export async function captureCupsCommand(
  file: string,
  args: string[],
  server?: string,
  timeoutMs: number = CUPS_COMMAND_TIMEOUT_MS,
): Promise<CupsCommandResult> {
  const base = { file, args };
  try {
    const { stdout, stderr } = await exec(file, args, {
      timeout: timeoutMs,
      // `lpinfo -m` lists every model the scheduler knows about; a stock CUPS
      // with the foomatic database exceeds 1 MB.
      maxBuffer: 8 * 1024 * 1024,
      // `CUPS_SERVER` is how the CUPS client selects the scheduler; the -h flag
      // would only cover lpstat and not lp/lpadmin/cancel.
      env: { ...process.env, ...(server ? { CUPS_SERVER: server } : {}), LC_ALL: 'C.UTF-8' },
    });
    return { ...base, exitCode: 0, stdout: String(stdout), stderr: String(stderr ?? ''), timedOut: false };
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & {
      code?: number | string;
      stdout?: string;
      stderr?: string;
      killed?: boolean;
      signal?: string;
    };
    // execFile kills the child on timeout; the error then has no exit code.
    const timedOut = failure.killed === true && (failure.signal === 'SIGTERM' || failure.signal === 'SIGKILL');
    if (timedOut) {
      return {
        ...base,
        exitCode: null,
        stdout: String(failure.stdout ?? ''),
        stderr: String(failure.stderr ?? ''),
        timedOut: true,
      };
    }
    // A numeric `code` is the process exit code: the client ran and failed.
    if (typeof failure.code === 'number') {
      return {
        ...base,
        exitCode: failure.code,
        stdout: String(failure.stdout ?? ''),
        stderr: String(failure.stderr ?? ''),
        timedOut: false,
      };
    }
    // A string code (ENOENT/EACCES) means the child never started. Keep it as
    // data so the caller can report a broken image, not a network failure.
    return {
      ...base,
      exitCode: null,
      stdout: String(failure.stdout ?? ''),
      stderr: String(failure.stderr ?? ''),
      timedOut: false,
      spawnError: {
        code: typeof failure.code === 'string' ? failure.code : 'UNKNOWN',
        message: failure.message,
      },
    };
  }
}

/** Adapt the throwing runner contract to the structured one (exit 0 assumed). */
export function cupsCommandCaptureFromRunner(run: CupsCommandRunner): CupsCommandCapture {
  return async (file, args, server, timeoutMs) => {
    try {
      const stdout = await run(file, args, server, timeoutMs);
      return { file, args, exitCode: 0, stdout, stderr: '', timedOut: false };
    } catch (error) {
      const failure = error as NodeJS.ErrnoException & {
        code?: number | string;
        stdout?: string;
        stderr?: string;
        killed?: boolean;
        signal?: string;
      };
      if (typeof failure.code === 'number') {
        return {
          file,
          args,
          exitCode: failure.code,
          stdout: String(failure.stdout ?? ''),
          stderr: String(failure.stderr ?? ''),
          timedOut: failure.killed === true,
        };
      }
      return {
        file,
        args,
        exitCode: null,
        stdout: String(failure.stdout ?? ''),
        stderr: String(failure.stderr ?? failure.message ?? ''),
        timedOut: failure.killed === true,
        spawnError: {
          code: typeof failure.code === 'string' ? failure.code : 'UNKNOWN',
          message: failure.message,
        },
      };
    }
  };
}

/**
 * A healthy CUPS scheduler with zero queues answers `lpstat -p` / `lpstat -v`
 * with exit code 1 and this exact message. It is a successful empty result, not
 * a connectivity failure, so queue enumeration must return an empty set.
 */
export function isEmptyDestinationList(result: CupsCommandResult): boolean {
  if (result.exitCode === 0 && result.spawnError === undefined) return false;
  return /no destinations added/i.test(`${result.stderr}\n${result.stdout}`);
}

function diagnosticFor(
  result: CupsCommandResult,
  operation: string,
  endpoint: string,
): CupsDiagnostic {
  const original = result.spawnError
    ? { name: 'SpawnError', code: result.spawnError.code, message: result.spawnError.message }
    : {
        name: 'CupsCommandFailure',
        ...(result.exitCode !== null ? { code: String(result.exitCode) } : {}),
        message: (result.stderr || result.stdout || `${result.file} exited without output`).trim(),
      };
  return createCupsDiagnostic({
    operation,
    endpoint,
    originalError: original,
    message: original.message,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    stdout: result.stdout,
    stderr: result.stderr,
  });
}

/** Classify a failed CUPS client invocation into a typed, diagnosable error. */
export function cupsCommandError(
  result: CupsCommandResult,
  operation: string,
  endpoint: string,
): CupsError {
  const diagnostic = diagnosticFor(result, operation, endpoint);
  const command = `${result.file} ${result.args.join(' ')}`.trim();

  if (result.spawnError) {
    const { code, message } = result.spawnError;
    if (code === 'ENOENT' || /not found|no such file/i.test(message)) {
      return new CupsError(
        'CUPS_CLIENT_MISSING',
        `The CUPS client command "${result.file}" is not installed in this PrintOps image. Reinstall the CUPS client tools (cups-client / cups-ipp-utils).`,
        diagnostic,
        result.spawnError,
      );
    }
    if (code === 'EACCES' || code === 'EPERM') {
      return new CupsError(
        'CUPS_CLIENT_NOT_EXECUTABLE',
        `The CUPS client command "${result.file}" exists but cannot be executed by this process (${message}).`,
        diagnostic,
        result.spawnError,
      );
    }
    return new CupsError(
      'CUPS_OPERATION_FAILED',
      `Unable to run the CUPS client command "${result.file}": ${message}`,
      diagnostic,
      result.spawnError,
    );
  }

  if (result.timedOut) {
    return new CupsError(
      'CUPS_TIMEOUT',
      `${command} against ${endpoint} did not finish before the timeout. The CUPS scheduler is not answering.`,
      diagnostic,
    );
  }

  const text = `${result.stderr}\n${result.stdout}`.toLowerCase();
  if (/unauthoriz|not authenticated|authentication (?:is )?required|\b401\b|client-error-not-authenticated/.test(text)) {
    return new CupsError(
      'CUPS_AUTH_FAILED',
      `CUPS at ${endpoint} rejected ${operation} because it requires authentication. Enter the CUPS administrator credentials.`,
      diagnostic,
    );
  }
  if (/forbidden|not authorized|access denied|permission denied|\b403\b|client-error-forbidden/.test(text)) {
    return new CupsError(
      'CUPS_PERMISSION_DENIED',
      `CUPS at ${endpoint} denied ${operation} for the configured user.`,
      diagnostic,
    );
  }
  if (/scheduler is not running|unable to connect|cannot connect|could not connect|connection refused|no route to host|network is unreachable|host is down|connection timed out|bad file descriptor/.test(text)) {
    return new CupsError(
      'CUPS_UNREACHABLE',
      `Cannot connect to CUPS at ${endpoint}: the scheduler did not answer ${command}.`,
      diagnostic,
    );
  }
  return new CupsError(
    'CUPS_OPERATION_FAILED',
    `${command} against ${endpoint} failed${
      result.exitCode === null ? '' : ` with exit code ${result.exitCode}`
    }: ${(result.stderr || result.stdout || 'no output').trim()}`,
    diagnostic,
  );
}
