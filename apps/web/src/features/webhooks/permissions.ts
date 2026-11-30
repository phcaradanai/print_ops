/**
 * Which permission each mutating Webhooks control needs.
 *
 * The mapping follows the guard on the API route that performs the action
 * (`apps/api/src/routes/v1/webhook.routes.ts`), not the label on the control:
 *
 * - create endpoint          → `POST /v1/webhook-endpoints` → `webhook:create`
 * - save endpoint            → `PUT /v1/webhook-endpoints/:id` → `webhook:update`
 * - enable / disable         → the same PUT (`{ enabled }`) → `webhook:update`
 * - delete endpoint          → `DELETE /v1/webhook-endpoints/:id` → `webhook:update`
 * - test callback            → `POST /v1/webhook-endpoints/:id/callback-test` → `webhook:test`
 * - import                   → POST for new codes, PUT for existing ones
 *
 * Ambiguity worth recording: `ROLE_PERMISSIONS` also defines `webhook:disable`,
 * but no route checks it. The route that actually changes `enabled` (and the
 * one that deletes an endpoint) both require `webhook:update`, so that is what
 * the UI gates on — inventing a `webhook:disable` check would disable a control
 * the server would have allowed.
 *
 * These strings are only ever passed to `useHasPermission`; they are never
 * rendered. This is an early warning for the operator — the server guard is
 * still the check that counts.
 */
import type { Permission } from '@printerops/domain';

export type WebhookAction =
  | 'create'
  | 'update'
  | 'toggle'
  | 'delete'
  | 'test-callback'
  | 'import';

/** The exact `requirePermission` tokens used by the webhook routes. */
export const WEBHOOK_PERMISSIONS = {
  create: 'webhook:create',
  update: 'webhook:update',
  test: 'webhook:test',
} as const satisfies Record<string, Permission>;

export const WEBHOOK_ACTION_PERMISSIONS = {
  create: [WEBHOOK_PERMISSIONS.create],
  update: [WEBHOOK_PERMISSIONS.update],
  /** PUT `/webhook-endpoints/:id` with `{ enabled: !enabled }`. */
  toggle: [WEBHOOK_PERMISSIONS.update],
  /** The DELETE route is guarded by `webhook:update`, not a delete permission. */
  delete: [WEBHOOK_PERMISSIONS.update],
  /** `POST /v1/webhook-endpoints/:id/callback-test`. */
  'test-callback': [WEBHOOK_PERMISSIONS.test],
  /** Imported codes are created with POST and overwritten with PUT. */
  import: [WEBHOOK_PERMISSIONS.create, WEBHOOK_PERMISSIONS.update],
} as const satisfies Record<WebhookAction, readonly Permission[]>;

/** Every permission the action's route(s) enforce. */
export function webhookActionPermissions(action: WebhookAction): readonly Permission[] {
  return WEBHOOK_ACTION_PERMISSIONS[action];
}

/** Whether the action can run with the permissions `hasPermission` grants. */
export function canDoWebhookAction(
  action: WebhookAction,
  hasPermission: (permission: Permission) => boolean,
): boolean {
  return webhookActionPermissions(action).every(hasPermission);
}
