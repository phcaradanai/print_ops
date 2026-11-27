/**
 * Runtime contract of the CUPS adapter as the HTTP routes use it.
 *
 * The routes only talk to the adapter through these methods. A stale
 * `@printerops/adapters/dist` copied into an image (or a mismatched workspace
 * build) turns `deps.cups.assertServerReachable` into `undefined`, and calling
 * it used to be caught by a bare `catch` and reported as CUPS_UNREACHABLE. The
 * contract check below lets the route report a broken build artifact instead.
 */
export const CUPS_SERVER_CONTROL_METHODS = [
  'getServer',
  'setServer',
  'assertServerReachable',
  'listPrinters',
  'listQueueDevices',
  'listPpds',
  'verifyAdminCredentials',
] as const;

export type CupsServerControlMethod = (typeof CUPS_SERVER_CONTROL_METHODS)[number];

/** Methods whose absence is a deployment/artifact error, never a network one. */
export function missingCupsServerMethods(
  adapter: unknown,
  required: readonly CupsServerControlMethod[] = CUPS_SERVER_CONTROL_METHODS,
): string[] {
  if (!adapter || typeof adapter !== 'object') return [...required];
  const target = adapter as Record<string, unknown>;
  return required.filter((method) => typeof target[method] !== 'function');
}
