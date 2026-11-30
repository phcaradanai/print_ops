/**
 * Permission gating for the Templates and Webhooks mutating controls (audit
 * finding S-11).
 *
 * Three layers are checked:
 *  1. each action maps to the exact `requirePermission` token the API route
 *     enforces (template.routes.ts / webhook.routes.ts);
 *  2. `canDo*Action` resolves those tokens against the same `ROLE_PERMISSIONS`
 *     table the server guards with;
 *  3. a control rendered with no session (deny-all, VIEWER-equivalent) is
 *     disabled and carries the localized reason instead of a raw token.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ROLE_PERMISSIONS, type Permission, type Role } from '@printerops/domain';
import { LocaleProvider } from '../i18n/locale.js';
import { t as translate } from '../i18n/translations.js';
import {
  TEMPLATE_ACTION_PERMISSIONS,
  canDoTemplateAction,
  templateActionPermissions,
  type TemplateAction,
} from '../features/templates/permissions.js';
import {
  WEBHOOK_ACTION_PERMISSIONS,
  canDoWebhookAction,
  webhookActionPermissions,
  type WebhookAction,
} from '../features/webhooks/permissions.js';
import { TemplateWorkspaceProvider } from '../features/templates/hooks/useTemplateWorkspace.js';
import { TemplateWorkspaceInner } from '../features/templates/TemplateWorkspace.js';
import { TemplateEditor } from '../features/templates/components/TemplateEditor.js';
import { EndpointEditor } from '../features/webhooks/components/EndpointEditor.js';
import { useWebhookWorkspace } from '../features/webhooks/useWebhookWorkspace.js';

function hasPermissionFor(role: Role): (permission: Permission) => boolean {
  return (permission) => ROLE_PERMISSIONS[role].includes(permission);
}

const ALL_KNOWN_PERMISSIONS = new Set<Permission>(ROLE_PERMISSIONS.OWNER);

function readSource(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8');
}

function probeWebhookEditor() {
  // No SessionProvider: `useHasPermission` denies everything, which is the
  // VIEWER-equivalent state a control must handle without a server round-trip.
  function WebhookEditorProbe() {
    const controller = useWebhookWorkspace();
    return <EndpointEditor controller={controller} />;
  }
  return renderToStaticMarkup(
    <LocaleProvider>
      <WebhookEditorProbe />
    </LocaleProvider>,
  );
}

describe('Templates action → API permission mapping', () => {
  it('maps every mutating control to the guard on the route it calls', () => {
    // apps/api/src/routes/v1/template.routes.ts
    expect(TEMPLATE_ACTION_PERMISSIONS.create).toEqual(['template:create']); // POST /templates
    expect(TEMPLATE_ACTION_PERMISSIONS.update).toEqual(['template:update']); // PUT /templates/:id
    expect(TEMPLATE_ACTION_PERMISSIONS.publish).toEqual(['template:publish']); // POST /templates/:id/publish
    expect(TEMPLATE_ACTION_PERMISSIONS.delete).toEqual(['template:delete']); // DELETE /templates/:id
    expect(TEMPLATE_ACTION_PERMISSIONS.duplicate).toEqual(['template:create']); // POST /templates
    expect(templateActionPermissions('import')).toEqual(['template:create', 'template:update']);
  });

  it('only names permissions ROLE_PERMISSIONS actually defines', () => {
    for (const permissions of Object.values(TEMPLATE_ACTION_PERMISSIONS)) {
      for (const permission of permissions) {
        expect(ALL_KNOWN_PERMISSIONS.has(permission)).toBe(true);
      }
    }
  });

  it('denies every template mutation to OPERATOR and VIEWER', () => {
    for (const role of ['OPERATOR', 'VIEWER'] as const) {
      for (const action of Object.keys(TEMPLATE_ACTION_PERMISSIONS) as TemplateAction[]) {
        expect(canDoTemplateAction(action, hasPermissionFor(role))).toBe(false);
      }
    }
  });

  it('keeps template delete away from ADMIN, the one action its role lacks', () => {
    expect(canDoTemplateAction('delete', hasPermissionFor('ADMIN'))).toBe(false);
    expect(canDoTemplateAction('publish', hasPermissionFor('ADMIN'))).toBe(true);
    expect(canDoTemplateAction('create', hasPermissionFor('ADMIN'))).toBe(true);
    expect(canDoTemplateAction('delete', hasPermissionFor('OWNER'))).toBe(true);
  });

  it('requires both the create and update routes for import', () => {
    expect(canDoTemplateAction('import', (p) => p === 'template:create')).toBe(false);
    expect(canDoTemplateAction('import', (p) => p === 'template:update')).toBe(false);
    expect(canDoTemplateAction(
      'import',
      (p) => p === 'template:create' || p === 'template:update',
    )).toBe(true);
  });

  it('keeps the workspace hook asking for the mapped tokens', () => {
    const source = readSource('../features/templates/hooks/useTemplateWorkspace.tsx');
    for (const token of ['create', 'update', 'publish', 'delete'] as const) {
      expect(source).toContain(`TEMPLATE_PERMISSIONS.${token}`);
    }
  });
});

describe('Webhooks action → API permission mapping', () => {
  it('maps every mutating control to the guard on the route it calls', () => {
    // apps/api/src/routes/v1/webhook.routes.ts
    expect(WEBHOOK_ACTION_PERMISSIONS.create).toEqual(['webhook:create']); // POST /webhook-endpoints
    expect(WEBHOOK_ACTION_PERMISSIONS.update).toEqual(['webhook:update']); // PUT /webhook-endpoints/:id
    expect(WEBHOOK_ACTION_PERMISSIONS.toggle).toEqual(['webhook:update']); // PUT /:id { enabled }
    expect(WEBHOOK_ACTION_PERMISSIONS.delete).toEqual(['webhook:update']); // DELETE /:id
    expect(WEBHOOK_ACTION_PERMISSIONS['test-callback']).toEqual(['webhook:test']); // POST /:id/callback-test
    expect(webhookActionPermissions('import')).toEqual(['webhook:create', 'webhook:update']);
  });

  it('gates enable/disable on webhook:update because no route checks webhook:disable', () => {
    // ROLE_PERMISSIONS defines `webhook:disable`, but the only route that
    // changes `enabled` is the PUT guarded by `webhook:update`.
    const mapped = Object.values(WEBHOOK_ACTION_PERMISSIONS).flat();
    expect(mapped).toContain('webhook:update');
    expect(mapped).not.toContain('webhook:disable');
  });

  it('denies every webhook mutation to OPERATOR and VIEWER', () => {
    for (const role of ['OPERATOR', 'VIEWER'] as const) {
      for (const action of Object.keys(WEBHOOK_ACTION_PERMISSIONS) as WebhookAction[]) {
        expect(canDoWebhookAction(action, hasPermissionFor(role))).toBe(false);
      }
    }
  });

  it('allows OWNER, and ADMIN, every webhook mutation their role can read', () => {
    for (const role of ['OWNER', 'ADMIN'] as const) {
      for (const action of Object.keys(WEBHOOK_ACTION_PERMISSIONS) as WebhookAction[]) {
        expect(canDoWebhookAction(action, hasPermissionFor(role))).toBe(true);
      }
    }
  });

  it('keeps the workspace hook asking for the mapped tokens', () => {
    const source = readSource('../features/webhooks/useWebhookWorkspace.ts');
    for (const token of ['create', 'update', 'test'] as const) {
      expect(source).toContain(`WEBHOOK_PERMISSIONS.${token}`);
    }
  });
});

describe('permission-gated controls without a session (VIEWER-equivalent)', () => {
  const hint = translate('th', 'permission.disabledHint');
  const readOnlyTitle = translate('th', 'permission.readOnlyTitle');

  it('renders the localized reason, never a raw permission token', () => {
    expect(hint).toContain('OWNER');
    expect(hint).not.toMatch(/[a-z-]+:[a-z-]+/);
    expect(readOnlyTitle.length).toBeGreaterThan(0);
  });

  it('disables the template page create/import actions and explains why inline', () => {
    const html = renderToStaticMarkup(
      <LocaleProvider>
        <TemplateWorkspaceProvider>
          <TemplateWorkspaceInner />
        </TemplateWorkspaceProvider>
      </LocaleProvider>,
    );
    expect(html).toContain(`${readOnlyTitle} — ${hint}`);
    // New template and import are rendered disabled with the reason as title.
    expect(html.match(new RegExp(`title="${hint}"`, 'g'))).not.toBeNull();
    expect(html.match(/<button[^>]*disabled=""[^>]*>/g)?.length).toBeGreaterThan(0);
  });

  it('disables the template save and wires it to the inline hint', () => {
    const html = renderToStaticMarkup(
      <LocaleProvider>
        <TemplateWorkspaceProvider>
          <TemplateEditor />
        </TemplateWorkspaceProvider>
      </LocaleProvider>,
    );
    expect(html).toContain('id="template-save-permission"');
    expect(html).toMatch(/<button[^>]*aria-describedby="template-save-permission"[^>]*disabled=""/);
    expect(html).toContain(`${readOnlyTitle} — ${hint}`);
  });

  it('disables the webhook save, test callback, and renders the inline hint', () => {
    const html = probeWebhookEditor();
    expect(html).toContain('id="webhook-save-permission"');
    expect(html).toContain('id="webhook-test-permission"');
    // Both save buttons (draft + endpoint) point at the same inline reason.
    expect(html.match(/aria-describedby="webhook-save-permission"/g)).toHaveLength(2);
    expect(html).toMatch(/<button[^>]*aria-describedby="webhook-save-permission"[^>]*disabled=""/);
    // The test-callback control is visible, disabled, and carries the reason.
    expect(html).toContain('webhook-test-action');
    expect(html).toContain(`title="${hint}"`);
    expect(html).toContain(`${readOnlyTitle} — ${hint}`);
  });
});
