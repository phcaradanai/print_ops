/**
 * Which permission each mutating Templates control needs.
 *
 * The mapping follows the guard on the API route that performs the action
 * (`apps/api/src/routes/v1/template.routes.ts`), not the label on the button:
 * duplicating a template is a `POST /v1/templates`, and saving an existing
 * template is a `PUT /v1/templates/:id`. Import can do either, depending on
 * whether the code already exists, so it needs both.
 *
 * These strings are only ever passed to `useHasPermission`; they are never
 * rendered. This is an early warning for the operator — the server guard is
 * still the check that counts.
 */
import type { Permission } from '@printerops/domain';

export type TemplateAction = 'create' | 'update' | 'publish' | 'delete' | 'duplicate' | 'import';

/** The exact `requirePermission` tokens used by the template/paper-profile routes. */
export const TEMPLATE_PERMISSIONS = {
  create: 'template:create',
  update: 'template:update',
  publish: 'template:publish',
  delete: 'template:delete',
} as const satisfies Record<string, Permission>;

export const TEMPLATE_ACTION_PERMISSIONS = {
  /** `POST /v1/templates`. */
  create: [TEMPLATE_PERMISSIONS.create],
  /** `PUT /v1/templates/:id` — the route a status/disable edit goes through too. */
  update: [TEMPLATE_PERMISSIONS.update],
  /** `POST /v1/templates/:id/publish`. */
  publish: [TEMPLATE_PERMISSIONS.publish],
  /** `DELETE /v1/templates/:id`. */
  delete: [TEMPLATE_PERMISSIONS.delete],
  /** A copy is a create: `POST /v1/templates`. */
  duplicate: [TEMPLATE_PERMISSIONS.create],
  /** Imported codes are created with POST and overwritten with PUT. */
  import: [TEMPLATE_PERMISSIONS.create, TEMPLATE_PERMISSIONS.update],
} as const satisfies Record<TemplateAction, readonly Permission[]>;

/** Every permission the action's route(s) enforce. */
export function templateActionPermissions(action: TemplateAction): readonly Permission[] {
  return TEMPLATE_ACTION_PERMISSIONS[action];
}

/**
 * Whether the action can run with the permissions `hasPermission` grants.
 * All of the route's permissions are required: import hits both the create and
 * the update route depending on the file contents.
 */
export function canDoTemplateAction(
  action: TemplateAction,
  hasPermission: (permission: Permission) => boolean,
): boolean {
  return templateActionPermissions(action).every(hasPermission);
}
