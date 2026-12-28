import { useCallback, useState, type FormEvent } from 'react';
import './users-roles.css';
import { useLocale } from '../i18n/index.js';
import { apiFetch, getCurrentUser, type SessionUser } from '../api/client.js';
import { errorMessage } from '../api/errors.js';
import { useApiResource } from '../hooks/useApiResource.js';
import { useApiAction } from '../hooks/useApiAction.js';
import { SpatialStatStrip } from '../components/spatial/index.js';
import {
  Badge,
  Button,
  StateBadge,
  Switch,
  Checkbox,
  DataCell,
  DataHead,
  DataTable,
  ErrorState,
  Fieldset,
  Freshness,
  Dialog,
  Inline,
  Input,
  LoadingState,
  PageLayout,
  Stack,
  Text,
} from '../components/ui/index.js';

interface UserItem {
  id: string;
  email: string;
  name: string;
  role: 'OWNER' | 'ADMIN' | 'OPERATOR' | 'VIEWER';
  isActive: boolean;
  createdAt: string;
  allowedPages?: string[];
}

const CONTROL_APP = import.meta.env.VITE_CONTROL_APP === 'true';

const PRINTOPS_PAGE_OPTIONS = [
  { path: '/', group: 'operations', labelKey: 'nav.dashboard' },
  { path: '/printers', group: 'operations', labelKey: 'nav.printers' },
  { path: '/jobs', group: 'operations', labelKey: 'nav.jobQueue' },
  { path: '/runners', group: 'operations', labelKey: 'nav.runners' },
  { path: '/templates', group: 'content', labelKey: 'nav.templates' },
  { path: '/paper-profiles', group: 'content', labelKey: 'nav.paperProfiles' },
  { path: '/discovered-printers', group: 'administration', labelKey: 'nav.discovery' },
  { path: '/diagnostics', group: 'administration', labelKey: 'nav.diagnostics' },
  { path: '/template-sandbox', group: 'content', labelKey: 'nav.sandbox' },
  { path: '/webhooks', group: 'integrations', labelKey: 'nav.webhooks' },
  { path: '/route-policies', group: 'integrations', labelKey: 'nav.routePolicies' },
  { path: '/printer-bindings', group: 'integrations', labelKey: 'nav.bindings' },
  { path: '/print-flow', group: 'integrations', labelKey: 'nav.printFlow' },
  { path: '/audit-logs', group: 'administration', labelKey: 'nav.auditLogs' },
  { path: '/users', group: 'administration', labelKey: 'nav.usersRoles' },
  { path: '/export', group: 'administration', labelKey: 'nav.export' },
  { path: '/settings', group: 'administration', labelKey: 'nav.settings' },
];

const CONTROL_PAGE_OPTIONS = [
  { path: '/control/devices', group: 'operations', labelKey: 'nav.controlDevices' },
  { path: '/control/jobs', group: 'operations', labelKey: 'nav.controlJobs' },
  { path: '/control/content', group: 'content', labelKey: 'nav.controlContent' },
  { path: '/control/paper-profiles', group: 'content', labelKey: 'nav.controlProfiles' },
  { path: '/control/templates', group: 'content', labelKey: 'nav.controlTemplates' },
  { path: '/control/releases', group: 'administration', labelKey: 'nav.controlReleases' },
  { path: '/control/users', group: 'administration', labelKey: 'nav.usersRoles' },
];

const PAGE_OPTIONS = CONTROL_APP ? CONTROL_PAGE_OPTIONS : PRINTOPS_PAGE_OPTIONS;

const PAGE_GROUPS = (['operations', 'content', 'integrations', 'administration'] as const).filter(
  (group) => PAGE_OPTIONS.some((page) => page.group === group),
);

const ROLE_LEVELS: Record<SessionUser['role'], number> = {
  VIEWER: 1,
  OPERATOR: 2,
  ADMIN: 3,
  OWNER: 4,
};

export default function UsersRoles() {
  const { t } = useLocale();

  const fetchDirectory = useCallback(async () => {
    const [users, currentUser] = await Promise.all([
      apiFetch<UserItem[]>('/v1/users'),
      getCurrentUser(),
    ]);
    return { users, currentUser };
  }, []);

  const directory = useApiResource(fetchDirectory);
  const users = directory.data?.users ?? [];
  const currentUser: SessionUser | null = directory.data?.currentUser ?? null;

  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [accessUserId, setAccessUserId] = useState<string | null>(null);
  const [selectedPages, setSelectedPages] = useState<string[]>([]);
  const accessUser = users.find((user) => user.id === accessUserId);
  const [statusUserId, setStatusUserId] = useState<string | null>(null);

  const changePassword = useApiAction(async (targetId: string, password: string) => {
    await apiFetch(`/v1/users/${targetId}/password`, {
      method: 'PUT',
      body: JSON.stringify({ password }),
    });
    return true;
  });
  const submitting = changePassword.pending;
  const editError = changePassword.error != null ? errorMessage(changePassword.error) : null;
  const changeAccess = useApiAction(async (targetId: string, allowedPages: string[]) => {
    await apiFetch(`/v1/users/${targetId}/access`, { method: 'PUT', body: JSON.stringify({ allowedPages }) });
    return true;
  });
  const changeStatus = useApiAction(async (targetId: string, isActive: boolean) => {
    await apiFetch(`/v1/users/${targetId}/status`, { method: 'PUT', body: JSON.stringify({ isActive }) });
    return true;
  });

  const canEditPassword = (target: UserItem) => {
    if (!currentUser) return false;
    if (currentUser.id === target.id) return true;
    const currentLevel = ROLE_LEVELS[currentUser.role] ?? 0;
    const targetLevel = ROLE_LEVELS[target.role] ?? 0;
    return currentLevel > targetLevel;
  };
  const canEditAccess = (target: UserItem) => Boolean(currentUser && target.role !== 'OWNER' && currentUser.id !== target.id && ROLE_LEVELS[currentUser.role] > ROLE_LEVELS[target.role]);
  const canEditStatus = (target: UserItem) => Boolean(currentUser && target.role !== 'OWNER' && currentUser.id !== target.id && ROLE_LEVELS[currentUser.role] > ROLE_LEVELS[target.role]);

  const handleStatusChange = async (target: UserItem) => {
    setStatusUserId(target.id);
    const ok = await changeStatus.run(target.id, !target.isActive);
    if (ok) {
      changeStatus.reset();
      setStatusUserId(null);
      await directory.refresh();
    }
  };

  const handlePasswordSubmit = async (e: FormEvent, targetId: string) => {
    e.preventDefault();
    if (!newPassword) return;
    const ok = await changePassword.run(targetId, newPassword);
    if (ok) {
      setEditingUserId(null);
      setNewPassword('');
      setShowPassword(false);
      changePassword.reset();
    }
  };

  const cancelPasswordEdit = () => {
    setEditingUserId(null);
    setNewPassword('');
    setShowPassword(false);
    changePassword.reset();
  };

  // Status lives in its own column (a switch when editable), so the actions
  // cell holds only the row's commands, on one line like every other table.
  const renderUserStatus = (user: UserItem) => (
    canEditStatus(user) ? (
      <Stack gap="xs">
        <Switch
          label={t('page.usersRoles.status')}
          onLabel={t('page.usersRoles.active')}
          offLabel={t('page.usersRoles.inactive')}
          checked={user.isActive}
          busy={changeStatus.pending && statusUserId === user.id}
          disabled={changeStatus.pending && statusUserId !== user.id}
          aria-label={user.isActive ? t('page.usersRoles.deactivateUser') : t('page.usersRoles.activateUser')}
          onChange={() => void handleStatusChange(user)}
        />
        {changeStatus.error != null && statusUserId === user.id && (
          <Text tone="danger" size="label" role="alert">{errorMessage(changeStatus.error, t('page.usersRoles.statusError'))}</Text>
        )}
      </Stack>
    ) : (
      <StateBadge
        value={user.isActive}
        onLabel={t('page.usersRoles.active')}
        offLabel={t('page.usersRoles.inactive')}
      />
    )
  );

  const renderUserActions = (user: UserItem) => (
    <Stack gap="xs">
      <Inline gap="xs">
      {canEditAccess(user) && (
          <Button
            size="sm"
            variant="secondary"
            aria-haspopup="dialog"
            onClick={() => {
              setAccessUserId(user.id);
              const activePaths = new Set(PAGE_OPTIONS.map(({ path }) => path));
              setSelectedPages(
                user.allowedPages
                  ? user.allowedPages.filter((path) => activePaths.has(path))
                  : PAGE_OPTIONS.map(({ path }) => path),
              );
              changeAccess.reset();
            }}
          >
            {t('page.usersRoles.pageAccess')}
          </Button>
      )}

      {editingUserId === user.id ? (
        <Inline as="form" gap="sm" onSubmit={(event) => void handlePasswordSubmit(event, user.id)}>
          <Input
            type={showPassword ? 'text' : 'password'}
            controlSize="sm"
            aria-label={t('page.usersRoles.newPassword')}
            placeholder={t('page.usersRoles.newPassword')}
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            autoComplete="new-password"
            autoFocus
          />
          <Button size="sm" variant="ghost" onClick={() => setShowPassword((visible) => !visible)}>
            {showPassword ? t('page.usersRoles.hidePassword') : t('page.usersRoles.showPassword')}
          </Button>
          <Button type="submit" size="sm" busy={submitting} busyLabel={t('common.saving')} disabled={!newPassword}>
            {t('common.save')}
          </Button>
          <Button size="sm" variant="secondary" disabled={submitting} onClick={cancelPasswordEdit}>
            {t('common.cancel')}
          </Button>
        </Inline>
      ) : canEditPassword(user) ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setEditingUserId(user.id);
              setNewPassword('');
              setShowPassword(false);
              changePassword.reset();
            }}
          >
            {t('page.usersRoles.changePassword')}
          </Button>
      ) : (
        <Text tone="muted" size="label">{t('page.usersRoles.readOnly')}</Text>
      )}

      </Inline>
      {editError && editingUserId === user.id && <Text tone="danger" size="label" role="alert">{editError}</Text>}
    </Stack>
  );

  if (directory.loading && !directory.data) {
    return <PageLayout title={t('page.usersRoles.title')}><LoadingState /></PageLayout>;
  }

  if (!directory.data && directory.error != null) {
    return (
      <PageLayout title={t('page.usersRoles.title')} description={t('page.usersRoles.description')}>
        <ErrorState error={directory.error} onRetry={directory.refresh} />
      </PageLayout>
    );
  }

  return (
    <PageLayout
      title={t('page.usersRoles.title')}
      description={t('page.usersRoles.description')}
      density="compact"
      width="full"
      actions={<Freshness
            lastSuccessAt={directory.lastSuccessAt}
            stale={directory.stale}
            refreshing={directory.refreshing}
            onRefresh={directory.refresh}
          />}
    >

      <Stack gap="lg">
        <SpatialStatStrip
          label={t('page.usersRoles.spatial.title')}
          items={[
            { label: t('page.usersRoles.spatial.totalUsers'), value: users.length, tone: 'obsidian' },
            { label: t('page.usersRoles.spatial.activeUsers'), value: users.filter((u) => u.isActive).length, tone: 'ok' },
            {
              label: t('page.usersRoles.spatial.adminOwners'),
              value: users.filter((u) => u.role === 'OWNER' || u.role === 'ADMIN').length,
              tone: 'info',
            },
            {
              label: t('page.usersRoles.spatial.inactiveUsers'),
              value: users.filter((u) => !u.isActive).length,
              tone: users.some((u) => !u.isActive) ? 'warn' : 'neutral',
            },
          ]}
        />

        <DataTable label={t('page.usersRoles.directory')} responsive>
          <thead>
            <tr>
              <DataHead>{t('page.usersRoles.name')}</DataHead>
              <DataHead>{t('page.usersRoles.email')}</DataHead>
              <DataHead>{t('page.usersRoles.role')}</DataHead>
              <DataHead>{t('page.usersRoles.status')}</DataHead>
              <DataHead>{t('page.usersRoles.actions')}</DataHead>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id}>
                <DataCell label={t('page.usersRoles.name')}>
                  <Inline gap="xs">
                    <Text weight="semibold" tone="strong">{user.name}</Text>
                    {currentUser?.id === user.id && (
                      <Text size="label" tone="muted" weight="medium">{t('page.usersRoles.you')}</Text>
                    )}
                  </Inline>
                </DataCell>
                <DataCell label={t('page.usersRoles.email')}>{user.email}</DataCell>
                <DataCell label={t('page.usersRoles.role')}><Badge>{t(`session.role.${user.role}`)}</Badge></DataCell>
                <DataCell label={t('page.usersRoles.status')}>{renderUserStatus(user)}</DataCell>
                <DataCell label={t('page.usersRoles.actions')} actions>{renderUserActions(user)}</DataCell>
              </tr>
            ))}
            {users.length === 0 && (
              <tr>
                <DataCell colSpan={5}>{t('page.usersRoles.noUsers')}</DataCell>
              </tr>
            )}
          </tbody>
        </DataTable>
      </Stack>

      <Dialog
        open={Boolean(accessUser)}
        title={t('page.usersRoles.pageAccess')}
        closeLabel={changeAccess.pending ? undefined : t('common.close')}
        onClose={() => { if (!changeAccess.pending) setAccessUserId(null); }}
        dismissOnBackdrop={false}
        dismissOnEscape={!changeAccess.pending}
        footer={<>
          <Button variant="secondary" disabled={changeAccess.pending} onClick={() => setAccessUserId(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            busy={changeAccess.pending}
            busyLabel={t('common.saving')}
            // A zero-page list would lock the account out of every page (and
            // blank the whole shell after sign-in), so it can never be saved.
            disabled={selectedPages.length === 0}
            onClick={() => {
              if (!accessUser || selectedPages.length === 0) return;
              const activePaths = new Set(PAGE_OPTIONS.map(({ path }) => path));
              const preservedPages = (accessUser.allowedPages ?? []).filter((path) => !activePaths.has(path));
              const nextAllowedPages = [...new Set([...preservedPages, ...selectedPages.filter((path) => activePaths.has(path))])];
              void changeAccess.run(accessUser.id, nextAllowedPages).then((ok) => {
                if (ok) {
                  setAccessUserId(null);
                  void directory.refresh();
                }
              });
            }}
          >
            {t('common.save')}
          </Button>
        </>}
      >
        {accessUser && (
          <Stack gap="lg" className="users-access">
            <div className="users-access__identity">
              <Stack gap="xs">
                <Text weight="semibold" tone="strong">{accessUser.name}</Text>
                <Text tone="muted" size="label" className="users-access__email">{accessUser.email}</Text>
              </Stack>
              <Badge>{t(`session.role.${accessUser.role}`)}</Badge>
            </div>
            <Text tone="muted" size="label">{t('page.usersRoles.accessHint')}</Text>
            {selectedPages.length === 0 && (
              <Text tone="danger" size="label" role="status">{t('page.usersRoles.accessRequired')}</Text>
            )}
            <div className="users-access__toolbar">
              <Text role="status" size="label" weight="semibold">
                {t('page.usersRoles.selectedPages')
                  .replace('{count}', String(PAGE_OPTIONS.filter(({ path }) => selectedPages.includes(path)).length))
                  .replace('{total}', String(PAGE_OPTIONS.length))}
              </Text>
              <Inline gap="sm">
                <Button size="sm" variant="ghost" disabled={changeAccess.pending} onClick={() => setSelectedPages(PAGE_OPTIONS.map(({ path }) => path))}>
                  {t('page.usersRoles.selectAll')}
                </Button>
                <Button size="sm" variant="ghost" disabled={changeAccess.pending} onClick={() => setSelectedPages([])}>
                  {t('page.usersRoles.clearSelection')}
                </Button>
              </Inline>
            </div>
            <div className="users-access__groups">
              {PAGE_GROUPS.map((group) => (
                <Fieldset
                  key={group}
                  legend={t(`page.usersRoles.group.${group}`)}
                  className="users-access__group"
                  disabled={changeAccess.pending}
                >
                  {PAGE_OPTIONS.filter((page) => page.group === group).map(({ path, labelKey }) => (
                    <Checkbox
                      key={path}
                      className="users-access__option"
                      label={t(labelKey)}
                      checked={selectedPages.includes(path)}
                      onChange={() => setSelectedPages((pages) => pages.includes(path) ? pages.filter((item) => item !== path) : [...pages, path])}
                    />
                  ))}
                </Fieldset>
              ))}
            </div>
            {changeAccess.error != null && (
              <Text tone="danger" size="label" role="alert">{errorMessage(changeAccess.error, t('page.usersRoles.accessError'))}</Text>
            )}
          </Stack>
        )}
      </Dialog>
    </PageLayout>
  );
}
