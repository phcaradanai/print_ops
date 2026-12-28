import { useRef } from 'react';
import { useLocale } from '../../i18n/index.js';
import { useTemplateWorkspace, TemplateWorkspaceProvider } from './hooks/useTemplateWorkspace.js';
import {
  Alert, Button, Dialog, ErrorBanner, Freshness,
  Input, PageLayout, Stack, Text, Mono, Inline, WorkspaceSplit
} from '../../components/ui/index.js';
import { TransferIcon } from '../../components/TransferIcon.js';
import { TemplateIcon } from './components/TemplateIcon.js';
import { TemplateLibrary } from './components/TemplateLibrary.js';
import { TemplateStarterShelf } from './components/TemplateStarterShelf.js';
import { TemplateEditor } from './components/TemplateEditor.js';
import { TemplatePreview } from './components/TemplatePreview.js';
import { sanitizePreviewHtml } from '../../lib/previewHtml.js';
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard.js';

export function TemplateWorkspaceInner() {
  const { t } = useLocale();
  const {
    permissions,
    workspaceOpen, busy, message, setMessage, templatesResource, profilesResource,
    search, setSearch, exportTemplates, importTemplates, newTemplate, requestCloseWorkspace,
    editingId, form, formDirty, confirmDiscard, setConfirmDiscard, closeWorkspace, pendingDelete, setPendingDelete,
    confirmDelete, fullPage, setFullPage, previewHtml
  } = useTemplateWorkspace();

  // Same predicate as the page's own back-to-library prompt: the editor form
  // differs from the loaded template (or from the blank new-template baseline),
  // and no save is in flight — `busy` is progress, not a loss, matching the
  // paper editor's "saving is not dirty" rule. The shell guard turns it into the
  // shared navigation dialog; the page's Dialog below still owns leaving the
  // editor without leaving the page.
  useUnsavedChangesGuard(workspaceOpen && formDirty && !busy);

  const importInputRef = useRef<HTMLInputElement | null>(null);

  // One localized sentence, reused as the title/aria reason on every blocked
  // control. The permission token itself never reaches the screen.
  const permissionHint = t('permission.disabledHint');
  const readOnlyForRole = !permissions.canCreate
    && !permissions.canUpdate
    && !permissions.canPublish
    && !permissions.canDelete;


  return (
    <PageLayout
      className="templates-page"
      width="full"
      title={t('page.templates.title')}
      description={t('page.templates.subtitle')}
      actions={
        !workspaceOpen ? (
          <Inline gap="sm">
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              className="tpl-file-input ui-visually-hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void importTemplates(file);
              }}
            />
            <Button variant="secondary" onClick={exportTemplates}>
              <TransferIcon action="export" /> {t('page.templates.exportBtn')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => importInputRef.current?.click()}
              busy={busy}
              busyLabel={t('page.templates.importing')}
              disabled={!permissions.canImport}
              title={permissions.canImport ? undefined : permissionHint}
            >
              <TransferIcon action="import" /> {t('page.templates.importBtn')}
            </Button>
            <Button
              onClick={newTemplate}
              disabled={!permissions.canCreate}
              title={permissions.canCreate ? undefined : permissionHint}
            >
              <TemplateIcon name="plus" /> {t('page.templates.newTemplate')}
            </Button>
            <Freshness
              lastSuccessAt={templatesResource.lastSuccessAt}
              stale={templatesResource.stale}
              refreshing={templatesResource.refreshing}
              onRefresh={templatesResource.refresh}
            />
          </Inline>
        ) : (
          <Inline gap="sm">
            <Button variant="secondary" onClick={requestCloseWorkspace}>
              <TemplateIcon name="back" /> {t('page.templates.backToLibrary')}
            </Button>
            <Text weight="semibold">{editingId ? form.templateCode : t('page.templates.newTemplate')}</Text>
          </Inline>
        )
      }
    >
      {readOnlyForRole && !workspaceOpen && (
        // The page has room here and a read-only viewer needs the reason up
        // front, not only in a tooltip on a disabled button. The editor states
        // it inline beside its own Save instead.
        <Text as="p" role="note" size="label" tone="muted">
          {t('permission.readOnlyTitle')} — {permissionHint}
        </Text>
      )}

      {message && (
        <Alert
          tone={message.tone === 'ok' ? 'success' : 'error'}
          onDismiss={() => setMessage(null)}
          dismissLabel={t('common.close')}
        >
          {message.text}
        </Alert>
      )}

      {templatesResource.error != null && (
        <ErrorBanner
          error={templatesResource.error}
          title={t('page.templates.loadFailed')}
          onRetry={templatesResource.refresh}
        />
      )}

      {profilesResource.error != null && (
        <ErrorBanner
          error={profilesResource.error}
          title={t('page.templates.profilesLoadFailed')}
          onRetry={profilesResource.refresh}
        />
      )}

      {workspaceOpen ? (
        <Stack gap="md">

          <WorkspaceSplit ratio="aside-preview" aside={<TemplatePreview />}>
            <TemplateEditor />
          </WorkspaceSplit>
        </Stack>
      ) : (
        <Stack gap="lg">
          <TemplateStarterShelf />
          <TemplateLibrary />
        </Stack>
      )}

      <Dialog
        open={confirmDiscard}
        onClose={() => setConfirmDiscard(false)}
        title={t('page.templates.unsavedTitle')}
        footer={
          <Inline gap="sm">
            <Button variant="secondary" onClick={() => setConfirmDiscard(false)}>
              {t('page.templates.keepEditing')}
            </Button>
            <Button variant="danger" onClick={closeWorkspace}>
              {t('page.templates.discardBtn')}
            </Button>
          </Inline>
        }
      >
        <Text>{t('page.templates.unsavedMessage')}</Text>
      </Dialog>

      <Dialog
        open={pendingDelete != null}
        onClose={() => setPendingDelete(null)}
        title={t('page.templates.deleteTitle')}
        footer={
          <Inline gap="sm">
            <Button variant="secondary" onClick={() => setPendingDelete(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => confirmDelete()}
              disabled={!permissions.canDelete}
              title={permissions.canDelete ? undefined : permissionHint}
            >
              {t('common.delete')}
            </Button>
          </Inline>
        }
      >
        <Text>
          {t('page.templates.deleteMessage').replace('{code}', pendingDelete?.templateCode ?? '')}
        </Text>
      </Dialog>

      <Dialog
        open={fullPage}
        onClose={() => setFullPage(false)}
        title={t('page.templates.previewDialogTitle')}
        footer={
          <Button variant="secondary" onClick={() => setFullPage(false)}>
            {t('common.close')}
          </Button>
        }
      >
        {previewHtml ? (
          <div
            className="tpl-full-preview-container"
            dangerouslySetInnerHTML={{ __html: sanitizePreviewHtml(previewHtml) }}
          />
        ) : (
          <Text tone="muted">{t('page.templates.noPreviewAvailable')}</Text>
        )}
      </Dialog>
    </PageLayout>
  );
}

export default function TemplateWorkspace() {
  return (
    <TemplateWorkspaceProvider>
      <TemplateWorkspaceInner />
    </TemplateWorkspaceProvider>
  );
}
