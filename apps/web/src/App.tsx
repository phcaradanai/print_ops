import { Routes, Route, NavLink, Navigate, useLocation, useNavigate } from 'react-router-dom';
import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from 'react';
import { apiFetch, bootstrapOwner, getBootstrapState, getCurrentUser, hasSessionToken, issuePasswordRecoveryCode, login, logout, recoverPassword, healthUrl, onUnauthorized, desktopBootstrapOrigin, type BootstrapInfo, type SessionUser } from './api/client.js';
import { SessionProvider } from './api/session.js';
import { LocaleProvider, useLocale } from './i18n/index.js';
import type { ControlCommandProgress } from '@printerops/domain';
import { RemoteCommandProgress } from './components/RemoteCommandProgress.js';
import { RouteErrorBoundary } from './components/RouteErrorBoundary.js';
import { ServiceConnectionScreen } from './components/ServiceConnectionScreen.js';
import { NavIcon } from './components/NavIcon.js';
import { ActionIcon } from './components/ActionIcon.js';
import { errorMessage } from './api/errors.js';
import { EmptyState, Input, Button, FormField } from './components/ui/index.js';
import { CommandPalette, type CommandPaletteRoute } from './components/CommandPalette.js';
import { ItAdminDrawer, type ItDrawerGroup } from './components/ItAdminDrawer.js';
import { LiveEventsProvider, useLivePrintEvents } from './hooks/useLivePrintEvents.js';
import webPackage from '../package.json';
import './components/SpatialShell.css';

export const APP_VERSION = webPackage.version;
export const CONTROL_PLANE_VERSION = import.meta.env.VITE_CONTROL_PLANE_VERSION || '1.0.0';
const CONTROL_APP = import.meta.env.VITE_CONTROL_APP === 'true';
if (CONTROL_APP && typeof document !== 'undefined') document.title = 'Web Control';

/**
 * Pages this session is restricted to, or `undefined` when nothing restricts it.
 *
 * Three cases all mean "no restriction". Before this helper existed each caller
 * tested `!user.allowedPages` directly, so an *empty* list (which is truthy)
 * was treated as a whitelist matching nothing and locked a non-OWNER out of
 * every page — empty `<main>`, empty sidebar:
 *  - no list at all: legacy sessions and seeds never carried one;
 *  - an empty list: a zero-page selection. The API now rejects saving one, but
 *    rows written before that still hold `[]`;
 *  - a list saved by the *other* build. PrintOps dashboard paths never start
 *    with `/control/`, and Web Control paths always do, so a page list with no
 *    entry for the build that is running cannot say anything about that build.
 *    A page list from the other build must not lock a user out: switching
 *    between a dashboard and a Web Control server would otherwise blank the
 *    shell. (The reverse direction works by the same test.)
 * OWNER is unrestricted regardless; the route gate below handles that.
 */
export function allowedPageSet(
  user: SessionUser,
  controlApp: boolean = CONTROL_APP,
): readonly string[] | undefined {
  const pages = user.allowedPages;
  if (!pages || pages.length === 0) return undefined;
  const belongsToBuild = controlApp
    ? pages.some((page) => page.startsWith('/control/'))
    : pages.some((page) => !page.startsWith('/control/'));
  return belongsToBuild ? pages : undefined;
}

/** Route gate for one nav-owned page path: OWNER always passes, an unrestricted
 *  session always passes, and a URL with no nav item is not page-restricted —
 *  detail routes and `/account/security` have to stay reachable. */
export function isPagePathAllowed(
  user: SessionUser,
  pagePath: string | undefined,
  controlApp: boolean = CONTROL_APP,
): boolean {
  if (user.role === 'OWNER') return true;
  if (!pagePath) return true;
  const allowed = allowedPageSet(user, controlApp);
  return allowed ? allowed.includes(pagePath) : true;
}

const Dashboard = lazy(() => import('./pages/Dashboard.js'));
const Printers = lazy(() => import('./pages/Printers.js'));
const PrinterDetail = lazy(() => import('./pages/PrinterDetail.js'));
const JobQueue = lazy(() => import('./pages/JobQueue.js'));
const JobDetail = lazy(() => import('./pages/JobDetail.js'));
const Runners = lazy(() => import('./pages/Runners.js'));
const AuditLogs = lazy(() => import('./pages/AuditLogs.js'));
const UsersRoles = lazy(() => import('./pages/UsersRoles.js'));
const ExportCenter = lazy(() => import('./pages/ExportCenter.js'));
const Settings = lazy(() => import('./pages/Settings.js'));
const DiscoveredPrinters = lazy(() => import('./pages/DiscoveredPrinters.js'));
const LocalDiagnostics = lazy(() => import('./pages/LocalDiagnostics.js'));
const Templates = lazy(() => import('./pages/Templates.js'));
const PaperProfiles = lazy(() => import('./pages/PaperProfiles.js'));
const TemplateSandbox = lazy(() => import('./pages/TemplateSandbox.js'));
const Webhooks = lazy(() => import('./pages/Webhooks.js'));
const RoutePolicies = lazy(() => import('./pages/RoutePolicies.js'));
const PrinterBindings = lazy(() => import('./pages/PrinterBindings.js'));
const LocationBindings = lazy(() => import('./pages/LocationBindings.js'));
const PrintFlowBindings = lazy(() => import('./pages/PrintFlowBindings.js'));
const WebControlDevices = lazy(() => import('./pages/WebControlDevices.js'));
const WebControlDeviceDetail = lazy(() => import('./pages/WebControlDeviceDetail.js'));
const WebControlJobs = lazy(() => import('./pages/WebControlJobs.js'));
const WebControlReleases = lazy(() => import('./pages/WebControlReleases.js'));
const WebControlContent = lazy(() => import('./pages/WebControlContent.js'));
const AccountSecurity = lazy(() => import('./pages/AccountSecurity.js'));

const MOBILE_NAV_QUERY = '(max-width: 860px)';
const DEFAULT_LOGIN_EMAIL = CONTROL_APP ? '' : 'sysadmin@printerops.local';
const DEFAULT_LOGIN_PASSWORD = CONTROL_APP ? '' : 'Dev-password1!';
interface OwnerSetupAuthorization {
  email: string;
  password: string;
}

function isMobileNavViewport() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia(MOBILE_NAV_QUERY).matches;
}

// ----- desktop viewport detection -----

/**
 * The floating desktop dock owns navigation at `min-width: 861px`; below that
 * breakpoint the mobile header and off-canvas drawer take over.
 */
const DESKTOP_NAV_QUERY = '(min-width: 861px)';

function isDesktopNavViewport() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia(DESKTOP_NAV_QUERY).matches;
}

/**
 * Tracks whether the desktop floating dock owns navigation. Server rendering
 * (no matchMedia) returns false so the SSR shell emits the full accessible
 * mobile navigation list.
 */
function useDesktopNavViewport() {
  const [isDesktop, setIsDesktop] = useState(isDesktopNavViewport);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mediaQuery = window.matchMedia(DESKTOP_NAV_QUERY);
    const updateViewport = ({ matches }: { matches: boolean }) => setIsDesktop(matches);
    updateViewport(mediaQuery);
    mediaQuery.addEventListener('change', updateViewport);
    return () => mediaQuery.removeEventListener('change', updateViewport);
  }, []);
  return isDesktop;
}
export function AppVersionBadge({ label, version }: { label: string; version?: string }) {
  const displayVersion = version ?? (CONTROL_APP ? CONTROL_PLANE_VERSION : APP_VERSION);
  return (
    <span
      className="app-version"
      aria-label={label + ': ' + displayVersion}
      title={label + ': ' + displayVersion}
    >
      v{displayVersion}
    </span>
  );
}

/**
 * Language switch for the whole shell. Lives in the drawer (mobile) and the
 * topbar (desktop); both are one click away from any page.
 */
function LocaleToggle() {
  const { locale, setLocale } = useLocale();
  const { t } = useLocale();
  return (
    <div className="locale-toggle" role="group" aria-label={t('settings.language')}>
      <button
        type="button"
        className={'locale-toggle__option' + (locale === 'en' ? ' is-selected' : '')}
        aria-pressed={locale === 'en'}
        onClick={() => setLocale('en')}
      >
        EN
      </button>
      <button
        type="button"
        className={'locale-toggle__option' + (locale === 'th' ? ' is-selected' : '')}
        aria-pressed={locale === 'th'}
        onClick={() => setLocale('th')}
      >
        TH
      </button>
    </div>
  );
}

export interface ClientControlCommandStatus {
  commandType?: string;
  targetVersion?: string;
  state?: string;
  replayStatus: 'PROCESSING' | 'PROCESSED';
  progress?: ControlCommandProgress;
  updatedAt?: string;
}

export interface ClientControlStatus {
  deviceId?: string;
  installationId?: string;
  hostname?: string;
  isEnrolled: boolean;
  visibleToControlPlane: boolean;
  otaReady: boolean;
  otaState: string;
  connectionState: 'ONLINE' | 'DISCONNECTED';
  remoteCommand?: ClientControlCommandStatus | null;
  /** Broker endpoints issued at enrollment; null until this client is enrolled. */
  controlPlane?: { natsUrl: string; stream: string } | null;
}

const REMOTE_COMMAND_STATUS_POLL_INTERVAL_MS = 5_000;
const REMOTE_COMMAND_RECENT_WINDOW_MS = 30_000;
const GATEWAY_STATUS_STALE_AFTER_FAILURES = 2;
const REMOTE_COMMAND_FAILURE_STATES: Record<string, true> = {
  INSTALL_FAILED: true,
  HEALTH_CHECK_FAILED: true,
  ROLLBACK_FAILED: true,
  RECOVERY_REQUIRED: true,
  REJECTED: true,
  EXPIRED: true,
};

interface ClientControlStatusValue {
  status: ClientControlStatus | null;
  freshness: 'pending' | 'fresh' | 'stale';
}

const PENDING_CLIENT_CONTROL_STATUS: ClientControlStatusValue = {
  status: null,
  freshness: 'pending',
};

const ClientControlStatusContext = createContext<ClientControlStatusValue>(PENDING_CLIENT_CONTROL_STATUS);

/** Single owner of the `/v1/control/client-status` poll. Every gateway pill
 *  (drawer, mobile header, topbar, dashboard) reads this context instead of
 *  polling on its own, so the local service sees exactly one request cadence.
 *  Used without the provider, the hook falls back to the pending default —
 *  truthful "not verified yet" — rather than spawning another poller. */
function ClientControlStatusProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<ClientControlStatus | null>(null);
  const [freshness, setFreshness] = useState<ClientControlStatusValue['freshness']>('pending');

  useEffect(() => {
    if (CONTROL_APP) return; // Web Control build has no local broker to poll.
    let cancelled = false;
    let consecutiveFailures = 0;
    const fetchStatus = async () => {
      try {
        const res = await apiFetch<ClientControlStatus>('/v1/control/client-status');
        if (cancelled) return;
        consecutiveFailures = 0;
        setStatus(res);
        setFreshness('fresh');
      } catch {
        if (cancelled) return;
        consecutiveFailures += 1;
        // One failed poll may be a hiccup; two in a row (~10s) means the
        // state on screen is no longer verified.
        if (consecutiveFailures >= GATEWAY_STATUS_STALE_AFTER_FAILURES) setFreshness('stale');
      }
    };
    void fetchStatus();
    const interval = setInterval(() => { void fetchStatus(); }, REMOTE_COMMAND_STATUS_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  return (
    <ClientControlStatusContext.Provider value={{ status, freshness }}>
      {children}
    </ClientControlStatusContext.Provider>
  );
}

function useClientControlStatus(): ClientControlStatusValue {
  return useContext(ClientControlStatusContext);
}

export function RemoteCommandIndicator({
  command,
  now = Date.now(),
}: {
  command?: ClientControlCommandStatus | null;
  now?: number;
}) {
  const { t } = useLocale();
  if (!command) return null;

  const isRunning = command.replayStatus === 'PROCESSING';
  const ageMs = command.updatedAt ? now - Date.parse(command.updatedAt) : Number.NaN;
  const isRecent = Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= REMOTE_COMMAND_RECENT_WINDOW_MS;
  if (!isRunning && !isRecent) return null;

  const isFailed = !isRunning && (
    Boolean(command.state && REMOTE_COMMAND_FAILURE_STATES[command.state])
    || (command.state === 'ROLLED_BACK' && command.commandType !== 'OTA_ROLLBACK')
  );
  const statusClass = isRunning ? 'running' : isFailed ? 'failed' : 'completed';
  const label = isRunning
    ? t('client.control.commandInProgress')
    : isFailed
      ? t('client.control.commandFailed')
      : t('client.control.commandCompleted');

  return (
    <span
      className={`client-control-command-symbol client-control-command-symbol--${statusClass}`}
      title={label}
      aria-label={label}
      role="status"
      aria-live="polite"
    >
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="4" y="4" width="16" height="12" rx="2" />
        <path d="M8 20h8m-4-4v4M8 8l2 2-2 2m5 0h3" />
      </svg>
    </span>
  );
}

/**
 * Gateway indicator: reports only this station's Web Control visibility and
 * OTA readiness — never printer, runner or printer-queue state. The shared
 * AppShell-owned poll owns truth: before the first answer ("pending") and
 * after contact is lost ("stale") the pill says so in its own amber/neutral
 * tone instead of silently keeping the previous state on screen.
 */
export function ClientControlStatusBadge({ iconOnly = true }: { iconOnly?: boolean }) {
  const { t } = useLocale();
  const { status, freshness } = useClientControlStatus();

  const pending = freshness === 'pending' || status == null;
  const stale = freshness === 'stale';
  const connected = !pending && !stale
    && Boolean(status?.visibleToControlPlane) && Boolean(status?.otaReady);
  const blocked = !pending && !stale
    && Boolean(status?.visibleToControlPlane) && !status?.otaReady;
  const tone = stale
    ? 'stale'
    : pending
      ? 'pending'
      : connected ? 'connected' : blocked ? 'blocked' : 'offline';

  const label = stale
    ? t('client.control.staleBadge')
    : pending
      ? t('client.control.unknownBadge')
      : connected
        ? t('client.control.onlineBadge')
        : blocked
          ? t('client.control.blockedBadge')
          : t('client.control.offlineBadge');

  const tooltip = stale
    ? t('client.control.staleDesc')
    : pending
      ? t('client.control.unknownDesc')
      : connected
        ? `${t('client.control.onlineBadge')}: ${t('client.control.visibleDesc')}`
        : blocked
          ? `${t('client.control.blockedBadge')}: ${t('client.control.blockedDesc')}`
          : `${t('client.control.offlineBadge')}: ${t('client.control.offlineDesc')}`;

  // While the gateway state is unverified (pending or stale), the last known
  // command must not reach EITHER presentation: the ribbon below is gated and
  // the indicator inside the pill receives null as well.
  const command = pending || stale ? null : status?.remoteCommand ?? null;
  const commandAgeMs = command?.updatedAt ? Date.now() - Date.parse(command.updatedAt) : Number.NaN;
  const showCommandProgress = command != null && (
    command.replayStatus === 'PROCESSING'
    || (Number.isFinite(commandAgeMs) && commandAgeMs >= 0 && commandAgeMs <= REMOTE_COMMAND_RECENT_WINDOW_MS)
  );

  return (
    <div className={`client-control-status-stack${iconOnly ? ' client-control-status-stack--compact' : ''}`}>
      <div
        className="client-control-status-symbol"
        data-tone={tone}
        title={tooltip}
      >
        <svg
          role="img"
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-label={tooltip}
          aria-hidden={iconOnly ? undefined : true}
        >
          <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
          {connected && <polyline points="9 13 12 16 15 13" />}
          {blocked && (
            <>
              <path d="M12 8.5v3.2" />
              <path d="M12 14.9h0.01" />
            </>
          )}
          {stale && <path d="M4.5 4.5 19.5 19.5" />}
        </svg>
        <RemoteCommandIndicator command={command} />
        {!iconOnly && <span className="client-control-status-symbol__label">{label}</span>}
      </div>
      {showCommandProgress && command?.progress && (
        <RemoteCommandProgress
          progress={command.progress}
          commandType={command.commandType}
          status={command.state}
          compact={iconOnly}
          dark={iconOnly}
        />
      )}
    </div>
  );
}

// ----- navigation definition -----

type NavGroup = 'operations' | 'admin';
type ItGroup = 'devices' | 'routing' | 'integrations' | 'administration';

interface NavItem {
  to: string;
  key: string;
  spatialKey?: string;
  roles: SessionUser['role'][];
  group: NavGroup;
  itGroup?: ItGroup;
}

const NAV_ITEMS: NavItem[] = [
  // ----- Daily Operator Hub (5 pills on desktop dock, all roles) -----
  {
    to: '/',
    key: 'nav.dashboard',
    spatialKey: 'nav.spatial.dashboard',
    roles: ['OWNER', 'ADMIN', 'OPERATOR', 'VIEWER'],
    group: 'operations',
  },
  {
    to: '/jobs',
    key: 'nav.jobQueue',
    spatialKey: 'nav.spatial.jobQueue',
    roles: ['OWNER', 'ADMIN', 'OPERATOR', 'VIEWER'],
    group: 'operations',
  },
  {
    to: '/printers',
    key: 'nav.printers',
    spatialKey: 'nav.spatial.printers',
    roles: ['OWNER', 'ADMIN', 'OPERATOR', 'VIEWER'],
    group: 'operations',
  },
  {
    to: '/paper-profiles',
    key: 'nav.paperProfiles',
    spatialKey: 'nav.spatial.paperProfiles',
    roles: ['OWNER', 'ADMIN', 'OPERATOR', 'VIEWER'],
    group: 'operations',
  },
  {
    to: '/templates',
    key: 'nav.templates',
    spatialKey: 'nav.spatial.templates',
    roles: ['OWNER', 'ADMIN', 'OPERATOR', 'VIEWER'],
    group: 'operations',
  },
  {
    to: '/control/devices',
    key: 'nav.controlDevices',
    spatialKey: 'nav.spatial.controlDevices',
    roles: ['OWNER', 'ADMIN', 'OPERATOR', 'VIEWER'],
    group: 'operations',
  },
  {
    to: '/control/jobs',
    key: 'nav.controlJobs',
    spatialKey: 'nav.spatial.controlJobs',
    roles: ['OWNER', 'ADMIN', 'OPERATOR', 'VIEWER'],
    group: 'operations',
  },
  {
    to: '/control/content',
    key: 'nav.controlContent',
    spatialKey: 'nav.spatial.controlContent',
    roles: ['OWNER', 'ADMIN'],
    group: 'operations',
  },
  {
    to: '/control/paper-profiles',
    key: 'nav.controlProfiles',
    spatialKey: 'nav.spatial.controlProfiles',
    roles: ['OWNER', 'ADMIN'],
    group: 'operations',
  },
  {
    to: '/control/templates',
    key: 'nav.controlTemplates',
    spatialKey: 'nav.spatial.controlTemplates',
    roles: ['OWNER', 'ADMIN'],
    group: 'operations',
  },
  {
    to: '/control/releases',
    key: 'nav.controlReleases',
    roles: ['OWNER', 'ADMIN', 'OPERATOR'],
    group: 'admin',
    itGroup: 'administration',
  },
  {
    to: '/control/users',
    key: 'nav.usersRoles',
    roles: ['OWNER', 'ADMIN', 'OPERATOR', 'VIEWER'],
    group: 'admin',
    itGroup: 'administration',
  },

  // ----- IT & System Administration (IT Drawer + Command Palette + Mobile Drawer) -----
  {
    to: '/runners',
    key: 'nav.runners',
    roles: ['OWNER', 'ADMIN', 'OPERATOR', 'VIEWER'],
    group: 'admin',
    itGroup: 'devices',
  },
  {
    to: '/discovered-printers',
    key: 'nav.discovery',
    roles: ['OWNER', 'ADMIN'],
    group: 'admin',
    itGroup: 'devices',
  },
  {
    to: '/diagnostics',
    key: 'nav.diagnostics',
    roles: ['OWNER', 'ADMIN', 'OPERATOR'],
    group: 'admin',
    itGroup: 'devices',
  },
  {
    to: '/printer-bindings',
    key: 'nav.bindings',
    roles: ['OWNER', 'ADMIN'],
    group: 'admin',
    itGroup: 'routing',
  },
  {
    to: '/location-bindings',
    key: 'nav.locations',
    roles: ['OWNER', 'ADMIN'],
    group: 'admin',
    itGroup: 'routing',
  },
  {
    to: '/template-sandbox',
    key: 'nav.sandbox',
    roles: ['OWNER'],
    group: 'admin',
    itGroup: 'routing',
  },
  {
    to: '/webhooks',
    key: 'nav.webhooks',
    roles: ['OWNER', 'ADMIN'],
    group: 'admin',
    itGroup: 'integrations',
  },
  {
    to: '/route-policies',
    key: 'nav.routePolicies',
    roles: ['OWNER', 'ADMIN'],
    group: 'admin',
    itGroup: 'integrations',
  },
  {
    to: '/print-flow',
    key: 'nav.printFlow',
    roles: ['OWNER'],
    group: 'admin',
    itGroup: 'integrations',
  },
  {
    to: '/users',
    key: 'nav.usersRoles',
    roles: ['OWNER', 'ADMIN', 'OPERATOR', 'VIEWER'],
    group: 'admin',
    itGroup: 'administration',
  },
  {
    to: '/audit-logs',
    key: 'nav.auditLogs',
    roles: ['OWNER', 'ADMIN'],
    group: 'admin',
    itGroup: 'administration',
  },
  {
    to: '/export',
    key: 'nav.export',
    roles: ['OWNER', 'ADMIN'],
    group: 'admin',
    itGroup: 'administration',
  },
  {
    to: '/settings',
    key: 'nav.settings',
    roles: ['OWNER', 'ADMIN'],
    group: 'admin',
    itGroup: 'administration',
  },
];
/** Nav items that belong to the running build. `/control/*` pages are the Web
 *  Control build; everything else is the PrintOps dashboard. */
function navItemsForBuild(controlApp: boolean): NavItem[] {
  return NAV_ITEMS.filter((item) =>
    controlApp ? item.to.startsWith('/control/') : !item.to.startsWith('/control/'),
  );
}
const VISIBLE_NAV_ITEMS = navItemsForBuild(CONTROL_APP);

/** First page of the running build this session may open. Used as the shell's
 *  home target and as the terminal route's way back. */
export function firstAllowedNavPath(
  user: SessionUser,
  controlApp: boolean = CONTROL_APP,
): string {
  const item = navItemsForBuild(controlApp).find(
    (nav) => nav.roles.includes(user.role) && isPagePathAllowed(user, nav.to, controlApp),
  );
  return item?.to ?? (controlApp ? '/control/devices' : '/');
}

// ----- startup / recovery -----

// SplashScreen was replaced by ServiceConnectionScreen (components/), which
// reports only what the caller's probe actually returned. Startup timers that
// announced fake progress are gone with it.

// ----- login -----

function LoginView({
  onLogin,
  bootstrap,
  onOwnerSetup,
  sessionExpired = false,
}: {
  onLogin: (user: SessionUser) => void;
  bootstrap: BootstrapInfo;
  onOwnerSetup: (authorization: OwnerSetupAuthorization) => void;
  /** True when the app returned here because a 401 ended the session. */
  sessionExpired?: boolean;
}) {
  const { t } = useLocale();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [email, setEmail] = useState(DEFAULT_LOGIN_EMAIL);
  const [password, setPassword] = useState(DEFAULT_LOGIN_PASSWORD);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [view, setView] = useState<'login' | 'forgot' | 'recovery-saved'>('login');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newPasswordConfirmation, setNewPasswordConfirmation] = useState('');
  const [savedRecoveryCode, setSavedRecoveryCode] = useState<string | null>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, [view]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      onLogin(await login(email, password));
    } catch (err) {
      setError(errorMessage(err, t('login.error')));
    } finally {
      setSubmitting(false);
    }
  }

  async function submitRecovery(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (newPassword !== newPasswordConfirmation) {
      setError(t('recovery.passwordMismatch'));
      return;
    }
    setSubmitting(true);
    try {
      const result = await recoverPassword(email, recoveryCode, newPassword);
      logout();
      setSavedRecoveryCode(result.recoveryCode);
      setPassword('');
      setNewPassword('');
      setNewPasswordConfirmation('');
      setView('recovery-saved');
    } catch (err) {
      setError(errorMessage(err, t('recovery.resetError')));
    } finally {
      setSubmitting(false);
    }
  }

  if (view === 'recovery-saved') {
    return (
      <div className="login-screen">
        <div className="login-panel">
          <div className="login-panel__head">
            <h1 ref={headingRef} tabIndex={-1} style={{ outline: 'none' }}>{t('recovery.successTitle')}</h1>
            <LocaleToggle />
          </div>
          <div className="login-hint" role="status" style={{ overflowWrap: 'anywhere', userSelect: 'all' }}>
            <code>{savedRecoveryCode}</code>
          </div>
          <p className="login-hint">{t('recovery.codeStore')}</p>
          <Button type="button" onClick={() => setView('login')}>
            {t('recovery.backToLogin')}
          </Button>
        </div>
      </div>
    );
  }

  if (view === 'forgot') {
    return (
      <div className="login-screen">
        <form className="login-panel" onSubmit={(event) => void submitRecovery(event)}>
          <div className="login-panel__head">
            <div>
              <h1 ref={headingRef} tabIndex={-1} style={{ outline: 'none' }}>{t('recovery.forgotTitle')}</h1>
              <p>{t('recovery.forgotDescription')}</p>
            </div>
            <LocaleToggle />
          </div>
          <FormField label={t('login.email')} required>
            {(control) => (
              <Input {...control} value={email} onChange={(event) => setEmail(event.target.value)} type="email" autoComplete="username" maxLength={254} required />
            )}
          </FormField>
          <FormField label={t('recovery.codeLabel')} required>
            {(control) => (
              <Input
                {...control}
                value={recoveryCode}
                onChange={(event) => setRecoveryCode(event.target.value.trim())}
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={32}
                required
              />
            )}
          </FormField>
          <FormField label={t('recovery.newPassword')} required>
            {(control) => (
              <Input {...control} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
            )}
          </FormField>
          <FormField label={t('recovery.confirmPassword')} required>
            {(control) => (
              <Input {...control} value={newPasswordConfirmation} onChange={(event) => setNewPasswordConfirmation(event.target.value)} type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
            )}
          </FormField>
          {error && <div className="login-error" role="alert">{error}</div>}
          <Button type="submit" disabled={submitting} busy={submitting} style={{ marginTop: '0.5rem' }}>
            {submitting ? t('recovery.submitting') : t('recovery.submit')}
          </Button>
          <Button variant="secondary" type="button" className="login-secondary-action" onClick={() => { setError(null); setView('login'); }}>
            {t('recovery.backToLogin')}
          </Button>
          <p className="login-hint">{t('recovery.noCodeHelp')}</p>
        </form>
      </div>
    );
  }

  return (
    <div className="login-screen">
      <form className="login-panel" onSubmit={(event) => void submit(event)}>
        <div className="login-panel__head">
          <div>
            <h1 ref={headingRef} tabIndex={-1} style={{ outline: 'none' }}>{CONTROL_APP ? t('control.login.title') : t('login.title')}</h1>
            <p>{CONTROL_APP ? t('control.login.subtitle') : t('login.subtitle')}</p>
          </div>
          <LocaleToggle />
        </div>

        <FormField label={t('login.email')} required>
          {(control) => (
            <Input
              {...control}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              type="email"
              autoComplete="username"
              required
            />
          )}
        </FormField>

        <FormField label={t('login.password')} required>
          {(control) => (
            <Input
              {...control}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              required
              trailing={
                <button
                  type="button"
                  className="login-password-toggle"
                  aria-label={showPassword ? t('login.hidePassword') : t('login.showPassword')}
                  aria-pressed={showPassword}
                  title={showPassword ? t('login.hidePassword') : t('login.showPassword')}
                  onClick={() => setShowPassword((visible) => !visible)}
                >
                  <ActionIcon name={showPassword ? 'eyeOff' : 'eye'} />
                </button>
              }
            />
          )}
        </FormField>

        {sessionExpired && !error && (
          <div className="login-notice" role="status">{t('auth.sessionExpired')}</div>
        )}

        {error && <div className="login-error" role="alert">{error}</div>}

        <Button type="submit" disabled={submitting} busy={submitting} style={{ marginTop: '0.5rem' }}>
          {submitting ? t('common.signingIn') : t('common.signIn')}
        </Button>

        <Button variant="secondary" type="button" className="login-secondary-action" onClick={() => { setError(null); setView('forgot'); }}>
          {t('recovery.forgotLink')}
        </Button>

        <div className="login-optional-setup">
          <p>{bootstrap.state === 'READY' ? t('setup.readyNotice') : t('setup.optionalNotice')}</p>
          <Button variant="secondary" type="button" className="login-secondary-action" onClick={() => onOwnerSetup({ email, password })}>
            {t('setup.openOptional')}
          </Button>
        </div>

        {import.meta.env.DEV && <div className="login-hint">{t('login.hint')}</div>}
      </form>
    </div>
  );
}

function OwnerSetupView({
  bootstrap,
  authorization,
  onComplete,
  onBack,
}: {
  bootstrap: BootstrapInfo;
  authorization: OwnerSetupAuthorization;
  onComplete: (user: SessionUser) => void;
  onBack: () => void;
}) {
  const { t } = useLocale();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [name, setName] = useState('');
  const [authorizationEmail, setAuthorizationEmail] = useState(authorization.email);
  const [authorizationPassword, setAuthorizationPassword] = useState(authorization.password);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirmation, setPasswordConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [setupRecovery, setSetupRecovery] = useState<{ user: SessionUser; recoveryCode: string } | null>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, [setupRecovery]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const ownerAuthorization = bootstrap.state === 'READY'
        ? { authorizationEmail: authorizationEmail.trim(), authorizationPassword }
        : {};
      setSetupRecovery(await bootstrapOwner({ name, email, password, passwordConfirmation, ...ownerAuthorization }));
    } catch (err) {
      setError(errorMessage(err, t('setup.error')));
    } finally {
      setSubmitting(false);
    }
  }

  if (setupRecovery) {
    return (
      <div className="login-screen">
        <div className="login-panel">
          <h1 ref={headingRef} tabIndex={-1}>{t('recovery.setupTitle')}</h1>
          <p>{t('recovery.setupDescription')}</p>
          <div className="login-hint" role="status" style={{ overflowWrap: 'anywhere', userSelect: 'all' }}>
            <code>{setupRecovery.recoveryCode}</code>
          </div>
          <p className="login-hint">{t('recovery.codeStore')}</p>
          <Button type="button" onClick={() => onComplete(setupRecovery.user)}>
            {t('recovery.setupContinue')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="login-screen">
      <form className="login-panel" onSubmit={(event) => void submit(event)}>
        <div>
          <h1 ref={headingRef} tabIndex={-1}>{t('setup.title')}</h1>
          <p>{bootstrap.state === 'MIGRATION_REQUIRED' ? t('setup.migrationSubtitle') : bootstrap.state === 'READY' ? t('setup.readySubtitle') : t('setup.subtitle')}</p>
          {bootstrap.state === 'MIGRATION_REQUIRED' && bootstrap.ownerEmailHints.length > 0 && (
            <p className="login-hint">{t('setup.migrationOwnerHint').replace('{emails}', bootstrap.ownerEmailHints.join(', '))}</p>
          )}
        </div>
        <div style={{ display: 'grid', gap: '1rem' }}>
          {bootstrap.state === 'READY' && (
            <>
              <div className="login-hint">{t('setup.authorizationNotice')}</div>
              <FormField label={t('setup.authorizationEmail')} required>
                {(control) => <Input {...control} value={authorizationEmail} onChange={(event) => setAuthorizationEmail(event.target.value)} type="email" autoComplete="username" required />}
              </FormField>
              <FormField label={t('setup.authorizationPassword')} required>
                {(control) => <Input {...control} value={authorizationPassword} onChange={(event) => setAuthorizationPassword(event.target.value)} type="password" autoComplete="current-password" required />}
              </FormField>
            </>
          )}
          <FormField label={t('setup.name')} required>
            {(control) => <Input {...control} value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required />}
          </FormField>
          <FormField label={t('login.email')} required>
            {(control) => <Input {...control} value={email} onChange={(event) => setEmail(event.target.value)} type="email" autoComplete="username" required />}
          </FormField>
          <FormField label={t('login.password')} required>
            {(control) => <Input {...control} value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="new-password" required />}
          </FormField>
          <FormField label={t('setup.confirmPassword')} required>
            {(control) => <Input {...control} value={passwordConfirmation} onChange={(event) => setPasswordConfirmation(event.target.value)} type="password" autoComplete="new-password" required />}
          </FormField>
        </div>
        <div className="login-hint" style={{ marginTop: '0.5rem' }}>{t('setup.passwordHint')}</div>
        {error && <div className="login-error" role="alert">{error}</div>}
        <Button type="submit" disabled={submitting} busy={submitting} style={{ marginTop: '0.5rem' }}>
          {submitting ? t('setup.creating') : bootstrap.state === 'READY' ? t('setup.createAdditional') : t('setup.create')}
        </Button>
        <Button variant="ghost" type="button" className="login-secondary-action" onClick={onBack}>
          {t('setup.backToLogin')}
        </Button>
      </form>
    </div>
  );
}

// ----- navigation -----

const IT_GROUP_ORDER: readonly ItGroup[] = ['devices', 'routing', 'integrations', 'administration'];

function isNavItemActive(item: NavItem, pathname: string): boolean {
  return item.to === '/'
    ? pathname === '/'
    : pathname === item.to || pathname.startsWith(item.to + '/');
}

function LiveStreamPill() {
  const { t } = useLocale();
  const { connectionState } = useLivePrintEvents();
  const stateClass =
    connectionState === 'live'
      ? 'spatial-live-pill--live'
      : connectionState === 'connecting'
        ? 'spatial-live-pill--connecting'
        : '';
  const label =
    connectionState === 'live'
      ? t('live.stream.live')
      : connectionState === 'connecting'
        ? t('live.stream.connecting')
        : t('live.stream.fallback');
  const tooltip =
    connectionState === 'live'
      ? t('live.stream.liveTooltip')
      : t('live.stream.fallbackTooltip');

  return (
    <span
      className={`spatial-live-pill ${stateClass}`.trim()}
      role="status"
      aria-live="polite"
      title={tooltip}
      aria-label={label}
    >
      <span className="spatial-live-pill__dot" aria-hidden="true" />
      <span className="spatial-live-pill__label">{label}</span>
    </span>
  );
}

function MobileAppNav({
  user,
  onLogout,
  opsItems,
  adminItems,
  currentNavItem,
  onOpenPalette,
}: {
  user: SessionUser;
  onLogout: () => void;
  opsItems: NavItem[];
  adminItems: NavItem[];
  currentNavItem: NavItem | undefined;
  onOpenPalette: () => void;
}) {
  const { t } = useLocale();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(isMobileNavViewport);
  const [adminExpanded, setAdminExpanded] = useState(false);

  const hasAdmin = adminItems.length > 0;

  // Keep the active admin route discoverable after direct navigation or reload.
  useEffect(() => {
    if (adminItems.some((item) => isNavItemActive(item, location.pathname))) {
      setAdminExpanded(true);
    }
  }, [adminItems, location.pathname]);

  /**
   * Closing records why: "navigate" moves focus into the routed page, every
   * other dismiss (overlay, close button, Escape, viewport change) hands
   * focus back to the element that opened the drawer.
   */
  const closeCauseRef = useRef<'navigate' | 'dismiss'>('dismiss');
  const closeDrawer = useCallback((cause: 'navigate' | 'dismiss') => {
    closeCauseRef.current = cause;
    setMobileOpen(false);
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key === 'Escape') closeDrawer('dismiss');
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen, closeDrawer]);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mediaQuery = window.matchMedia(MOBILE_NAV_QUERY);
    const updateViewport = ({ matches }: { matches: boolean }) => {
      setIsMobileViewport(matches);
      if (!matches) closeDrawer('dismiss');
    };
    updateViewport(mediaQuery);
    mediaQuery.addEventListener('change', updateViewport);
    return () => mediaQuery.removeEventListener('change', updateViewport);
  }, [closeDrawer]);

  const toggleAdmin = useCallback(() => setAdminExpanded((prev) => !prev), []);

  // While the drawer covers the page, Tab must cycle inside it; focus that
  // escapes would land on controls hidden behind the overlay.
  const trapDrawerFocus = useCallback((e: React.KeyboardEvent) => {
    if (e.key !== 'Tab' || !mobileOpen || !isMobileViewport) return;
    const root = drawerRef.current;
    if (!root) return;
    const focusables = Array.from(root.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )).filter((el) => el.offsetParent !== null);
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (!root.contains(active)) {
      e.preventDefault();
      first.focus();
      return;
    }
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }, [mobileOpen, isMobileViewport]);

  const renderNavLink = (item: NavItem) => {
    const label = t(item.spatialKey ?? item.key);
    return (
      <li key={item.to}>
        <NavLink
          to={item.to}
          end={item.to === '/'}
          className={({ isActive }) =>
            'nav-link' + (isActive ? ' nav-link--active' : '')
          }
          onClick={() => closeDrawer('navigate')}
          title={label}
        >
          <NavIcon route={item.to} />
          <span className="nav-link-label">{label}</span>
        </NavLink>
      </li>
    );
  };

  const breadcrumbLabel = currentNavItem ? t(currentNavItem.spatialKey ?? currentNavItem.key) : null;
  const breadcrumb = (
    <nav className="app-breadcrumb" aria-label={t('nav.breadcrumbAria')}>
      <NavLink to="/" className="app-breadcrumb__home" onClick={() => closeDrawer('navigate')}>
        {CONTROL_APP ? t('nav.controlDevices') : t('nav.dashboard')}
      </NavLink>
      {breadcrumbLabel && currentNavItem && currentNavItem.to !== '/' && (
        <>
          <span className="app-breadcrumb__sep" aria-hidden="true">/</span>
          <span className="app-breadcrumb__current" aria-current="page">{breadcrumbLabel}</span>
        </>
      )}
    </nav>
  );

  const navId = 'app-nav';
  const drawerRef = useRef<HTMLDivElement>(null);
  const wasOpenRef = useRef(false);
  const lastFocusedRef = useRef<HTMLElement | null>(null);

  // The drawer owns navigation below 861px and renders for SSR tests. It owns
  // focus on open and restores it cleanly on dismiss vs navigation.
  useEffect(() => {
    if (mobileOpen) {
      wasOpenRef.current = true;
      lastFocusedRef.current = document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
      const focusTimer = window.setTimeout(() => {
        const root = drawerRef.current;
        if (!root) return;
        const target =
          root.querySelector<HTMLElement>('[data-nav-initial-focus]') ??
          root.querySelector<HTMLElement>('a[href], button:not([disabled])');
        (target ?? root).focus();
      }, 0);
      return () => window.clearTimeout(focusTimer);
    }

    if (!wasOpenRef.current) return;
    wasOpenRef.current = false;
    if (closeCauseRef.current === 'navigate') {
      document.getElementById('main-content')?.focus();
      return;
    }
    const opener = lastFocusedRef.current;
    lastFocusedRef.current = null;
    if (opener && opener.isConnected) {
      opener.focus();
    }
  }, [mobileOpen]);

  return (
    <>
      <header className="app-header">
        {/* Mobile hamburger */}
        <button
          type="button"
          className="nav-toggle"
          aria-expanded={mobileOpen}
          aria-controls={navId}
          aria-label={mobileOpen ? t('nav.menu.close') : t('nav.menu.open')}
          onClick={() => setMobileOpen((prev) => !prev)}
        >
          <span className="nav-toggle-bar" />
          <span className="nav-toggle-bar" />
          <span className="nav-toggle-bar" />
        </button>
        <span className="app-header-brand">
          <span className="app-brand-name">{CONTROL_APP ? 'Web Control' : 'PrintOps'}</span>
          <AppVersionBadge label={CONTROL_APP ? 'Web Control' : t('app.version')} />
        </span>
        {!CONTROL_APP && <ClientControlStatusBadge />}
        <div className="app-header__tools">
          <LocaleToggle />
        </div>
      </header>

      {/* Overlay for mobile */}
      {mobileOpen && (
        <div
          className="nav-overlay"
          onClick={() => closeDrawer('dismiss')}
          aria-hidden="true"
        />
      )}

      <nav
        ref={drawerRef}
        id={navId}
        className={'app-nav d1-nav' + (mobileOpen ? ' app-nav--open' : '')}
        aria-label={t('nav.ariaLabel')}
        role={isMobileViewport && mobileOpen ? 'dialog' : undefined}
        aria-modal={isMobileViewport && mobileOpen ? true : undefined}
        inert={isMobileViewport && !mobileOpen ? '' : undefined}
        onKeyDown={trapDrawerFocus}
      >
        <button
          type="button"
          className="nav-drawer-close"
          data-nav-initial-focus={mobileOpen ? '' : undefined}
          onClick={() => closeDrawer('dismiss')}
          aria-label={t('nav.menu.close')}
          title={t('nav.menu.close')}
          tabIndex={isMobileViewport && !mobileOpen ? -1 : undefined}
        >
          <ActionIcon name="close" />
        </button>

        <div className="app-nav__head">
          <h2 className="app-nav-brand">
            <span className="app-brand-name">{CONTROL_APP ? 'Web Control' : 'PrintOps'}</span>
            <AppVersionBadge label={CONTROL_APP ? 'Web Control' : t('app.version')} />
          </h2>
          {!CONTROL_APP && (
            <div className="app-nav__gateway">
              <ClientControlStatusBadge iconOnly />
            </div>
          )}
        </div>
        {breadcrumb}

        {/* Operations group — always visible */}
        {opsItems.length > 0 && (
          <div className="nav-group">
            <div className="nav-group-label">{t('nav.group.operations')}</div>
            <ul className="nav-group-list d1-list">
              {opsItems.map(renderNavLink)}
            </ul>
          </div>
        )}

        {/* Settings & Admin group — collapsible */}
        {hasAdmin && (
          <div className="nav-group">
            <button
              type="button"
              className="nav-admin-toggle"
              aria-expanded={adminExpanded}
              aria-controls="nav-admin-list"
              onClick={toggleAdmin}
              title={adminExpanded ? t('nav.admin.collapse') : t('nav.admin.expand')}
            >
              <svg
                className={'nav-admin-chevron' + (adminExpanded ? ' nav-admin-chevron--open' : '')}
                viewBox="0 0 12 12"
                width="9"
                height="9"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4.5 2.5 L8.5 6 L4.5 9.5" />
              </svg>
              <span className="nav-group-label nav-group-label--toggle">
                {t('nav.group.admin')}
              </span>
            </button>
            {adminExpanded && (
              <ul id="nav-admin-list" className="nav-group-list d1-list">
                {adminItems.map(renderNavLink)}
              </ul>
            )}
          </div>
        )}

        <button
          type="button"
          className="spatial-dock__pill-btn"
          onClick={() => {
            closeDrawer('dismiss');
            onOpenPalette();
          }}
          style={{ marginTop: '0.5rem', justifyContent: 'center' }}
        >
          <ActionIcon name="search" />
          <span>{t('nav.commandPalette')}</span>
        </button>

        <article className="session-card">
          <div className="session-card__identity">
            <span className="session-avatar" aria-hidden="true">
              {user.name.charAt(0).toUpperCase()}
            </span>
            <div className="session-card__info">
              <div className="session-name">{user.name}</div>
              <span className="session-role">
                {t('session.role')}: {t('session.role.' + user.role)}
              </span>
            </div>
          </div>
          <button
            type="button"
            className="session-signout-btn"
            onClick={onLogout}
          >
            <ActionIcon name="logout" />
            <span className="session-action-label">{t('common.signOut')}</span>
          </button>
          <NavLink
            to="/account/security"
            className="session-signout-btn"
            onClick={() => closeDrawer('navigate')}
          >
            <span className="session-action-label">{t('recovery.manageNav')}</span>
          </NavLink>
        </article>
      </nav>
    </>
  );
}

// ----- App shell -----

/** Route-level gate: renders children only for the given roles, otherwise a
 *  "not authorized" notice. Blocks direct-URL access, not just nav visibility. */
function RequireRoles({
  user,
  roles,
  children,
}: {
  user: SessionUser;
  roles: SessionUser['role'][];
  children: ReactNode;
}) {
  const { t } = useLocale();
  if (!roles.includes(user.role)) {
    return (
      <div className="not-authorized" role="alert">
        <h1>{t('auth.notAuthorized.title')}</h1>
        <p>{t('auth.notAuthorized.message')}</p>
      </div>
    );
  }
  return <>{children}</>;
}

/**
 * Terminal route for an address no other route claims. Without it an unknown
 * URL rendered an entirely empty `<main>`: no 404, no explanation and no way
 * back. The button offers the shell's own home target (the first page this
 * session may open), so a restricted user can still recover.
 */
function PageNotFound({ homeRoute }: { homeRoute: string }) {
  const { t } = useLocale();
  const navigate = useNavigate();
  return (
    <EmptyState
      title={t('notFound.title')}
      hint={t('notFound.hint')}
      action={
        <Button variant="secondary" size="sm" onClick={() => navigate(homeRoute, { replace: true })}>
          {t('notFound.home')}
        </Button>
      }
    />
  );
}

/**
 * Desktop floating dock: brand mark on the left, 5 primary daily routes in
 * the center pill nav, live stream / command palette / IT & Admin drawer /
 * locale & operator chip on the right.
 */
function AppTopbar({
  user,
  onLogout,
  opsItems,
  hasItAccess,
  isAdminRouteActive,
  itDrawerOpen,
  onOpenItDrawer,
  onOpenPalette,
}: {
  user: SessionUser;
  onLogout: () => void;
  opsItems: NavItem[];
  hasItAccess: boolean;
  isAdminRouteActive: boolean;
  itDrawerOpen: boolean;
  onOpenItDrawer: () => void;
  onOpenPalette: () => void;
}) {
  const { t } = useLocale();
  return (
    <div className="app-topbar">
      <div className="spatial-dock">
        <div className="spatial-dock__brand">
          <span className="spatial-dock__mark" aria-hidden="true">
            <svg
              viewBox="0 0 16 16"
              width="15"
              height="15"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4.5 6.5v-4h7v4" />
              <path d="M4.5 12H3A1.5 1.5 0 0 1 1.5 10.5V8A1.5 1.5 0 0 1 3 6.5h10A1.5 1.5 0 0 1 14.5 8v2.5A1.5 1.5 0 0 1 13 12h-1.5" />
              <rect x="4.5" y="9.75" width="7" height="3.75" rx="0.75" />
            </svg>
          </span>
          <NavLink to="/" className="app-breadcrumb__home">
            {CONTROL_APP ? 'Web Control' : 'PrintOps'}
          </NavLink>
          <AppVersionBadge label={CONTROL_APP ? 'Web Control' : t('app.version')} />
        </div>

        <nav id="app-nav" className="app-nav" aria-label={t('nav.ariaLabel')}>
          <ul className="spatial-dock__nav-list d1-list">
            {opsItems.map((item) => {
              const label = t(item.spatialKey ?? item.key);
              return (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.to === '/'}
                    className={({ isActive }) =>
                      'nav-link' + (isActive ? ' nav-link--active' : '')
                    }
                    title={label}
                  >
                    <NavIcon route={item.to} />
                    <span className="nav-link-label">{label}</span>
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="app-topbar__tools">
          {!CONTROL_APP && <LiveStreamPill />}
          {!CONTROL_APP && (
            <div className="app-topbar__gateway">
              <ClientControlStatusBadge iconOnly />
            </div>
          )}
          <button
            type="button"
            className="spatial-dock__pill-btn"
            onClick={onOpenPalette}
            aria-label={t('nav.commandPalette')}
            title={`${t('nav.commandPalette')} (${t('nav.commandShortcut')})`}
          >
            <ActionIcon name="search" />
            <kbd className="spatial-dock__kbd">{t('nav.commandShortcut')}</kbd>
          </button>
          {hasItAccess && (
            <button
              type="button"
              className={
                'spatial-dock__pill-btn' +
                (isAdminRouteActive || itDrawerOpen ? ' spatial-dock__pill-btn--active' : '')
              }
              onClick={onOpenItDrawer}
              aria-expanded={itDrawerOpen}
              aria-label={t('nav.itMode')}
              title={t('nav.itMode')}
            >
              <NavIcon route="/settings" />
              <span className="spatial-dock__it-label">{t('nav.itMode')}</span>
            </button>
          )}
          <LocaleToggle />
          <NavLink
            to="/account/security"
            className="user-chip"
            aria-label={`${user.name} · ${t('session.role.' + user.role)}`}
            title={`${user.name} · ${t('session.role.' + user.role)}`}
          >
            <span className="user-chip__avatar" aria-hidden="true">
              {user.name.charAt(0).toUpperCase()}
            </span>
            <span className="user-chip__name">{user.name}</span>
            <span className="user-chip__role">{t('session.role.' + user.role)}</span>
          </NavLink>
          <button
            type="button"
            className="spatial-dock__signout"
            onClick={onLogout}
            aria-label={t('common.signOut')}
            title={t('common.signOut')}
          >
            <ActionIcon name="logout" />
          </button>
        </div>
      </div>
    </div>
  );
}

export function AppShell({ user, onLogout }: { user: SessionUser; onLogout: () => void }) {
  const { t } = useLocale();
  const location = useLocation();
  const desktopNavViewport = useDesktopNavViewport();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [itDrawerOpen, setItDrawerOpen] = useState(false);

  const visibleNav = useMemo(
    () => VISIBLE_NAV_ITEMS.filter(
      (item) => item.roles.includes(user.role) && isPagePathAllowed(user, item.to),
    ),
    [user],
  );

  const { opsItems, adminItems } = useMemo(() => {
    const ops: NavItem[] = [];
    const admin: NavItem[] = [];
    for (const item of visibleNav) {
      if (item.group === 'operations') ops.push(item);
      else admin.push(item);
    }
    return { opsItems: ops, adminItems: admin };
  }, [visibleNav]);

  const itGroups = useMemo<ItDrawerGroup[]>(() => {
    const byGroup = new Map<ItGroup, Array<{ to: string; label: string }>>();
    for (const item of adminItems) {
      const bucket = item.itGroup ?? 'administration';
      const list = byGroup.get(bucket) ?? [];
      list.push({ to: item.to, label: t(item.key) });
      byGroup.set(bucket, list);
    }
    return IT_GROUP_ORDER
      .filter((groupId) => (byGroup.get(groupId)?.length ?? 0) > 0)
      .map((groupId) => ({
        id: groupId,
        title: t(`nav.group.${groupId}`),
        items: byGroup.get(groupId)!,
      }));
  }, [adminItems, t]);

  const paletteRoutes = useMemo<CommandPaletteRoute[]>(() => [
    ...visibleNav.map((item) => ({
      to: item.to,
      label: t(item.spatialKey ?? item.key),
      altLabel: item.spatialKey ? t(item.key) : undefined,
      groupLabel: item.group === 'operations'
        ? t('nav.group.operations')
        : t(`nav.group.${item.itGroup ?? 'administration'}`),
    })),
    {
      to: '/account/security',
      label: t('recovery.manageNav'),
      groupLabel: t('nav.group.administration'),
    },
  ], [visibleNav, t]);

  const currentNavItem = useMemo(
    () => VISIBLE_NAV_ITEMS.find((item) => isNavItemActive(item, location.pathname)),
    [location.pathname],
  );
  const isAdminRouteActive = useMemo(
    () => adminItems.some((item) => isNavItemActive(item, location.pathname)),
    [adminItems, location.pathname],
  );

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setItDrawerOpen(false);
        setCmdOpen((prev) => !prev);
      }
    }
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, []);

  useEffect(() => {
    setItDrawerOpen(false);
    setCmdOpen(false);
  }, [location.pathname]);

  const pagePath = currentNavItem?.to;
  const roleAllowed = !CONTROL_APP || !currentNavItem || currentNavItem.roles.includes(user.role);
  // An empty list, a legacy list or a list saved by the other build means "no
  // restriction" — see allowedPageSet. A `/control/*` URL that matches no nav
  // item is deliberately *not* turned into "not authorized": it passes this
  // gate and lands on the terminal route below, which states that the page
  // does not exist. Unknown URLs must never be silently rendered as an empty
  // `<main>`, which is what happened before that route existed.
  const pageAllowed = roleAllowed && isPagePathAllowed(user, pagePath);
  const controlHomeRoute = firstAllowedNavPath(user);
  return (
    <SessionProvider user={user}>
    <ClientControlStatusProvider>
    <LiveEventsProvider enabled={!CONTROL_APP}>
    <div className="app-shell">
      <a className="skip-link" href="#main-content">{t('nav.skipToContent')}</a>
      {!desktopNavViewport && (
        <MobileAppNav
          user={user}
          onLogout={onLogout}
          opsItems={opsItems}
          adminItems={adminItems}
          currentNavItem={currentNavItem}
          onOpenPalette={() => setCmdOpen(true)}
        />
      )}
      <div className="app-content">
        {desktopNavViewport && (
          <AppTopbar
            user={user}
            onLogout={onLogout}
            opsItems={opsItems}
            hasItAccess={itGroups.length > 0}
            isAdminRouteActive={isAdminRouteActive}
            itDrawerOpen={itDrawerOpen}
            onOpenItDrawer={() => setItDrawerOpen((prev) => !prev)}
            onOpenPalette={() => setCmdOpen(true)}
          />
        )}
        <main id="main-content" className="app-main" tabIndex={-1}>
        {!pageAllowed ? <div className="not-authorized" role="alert"><h1>{t('auth.notAuthorized.title')}</h1><p>{t('auth.notAuthorized.message')}</p></div> : <Suspense fallback={<div className="loading-text" role="status">{t('common.loading')}</div>}>
          <Routes>
          <Route path="/account/security" element={<AccountSecurity />} />
          <Route path="/" element={CONTROL_APP ? <Navigate to={controlHomeRoute} replace /> : <Dashboard />} />
          {!CONTROL_APP && <>
          <Route path="/printers" element={<Printers />} />
          <Route path="/printers/:id" element={<PrinterDetail />} />
          <Route path="/jobs" element={<JobQueue />} />
          <Route path="/jobs/:id" element={<JobDetail />} />
          <Route path="/runners" element={<Runners />} />
          <Route path="/discovered-printers" element={<DiscoveredPrinters />} />
          <Route path="/diagnostics" element={<LocalDiagnostics />} />
          <Route path="/templates" element={<Templates />} />
          <Route path="/paper-profiles" element={<PaperProfiles />} />
          <Route path="/template-sandbox" element={<TemplateSandbox />} />
          <Route path="/webhooks" element={<Webhooks />} />
          <Route path="/route-policies" element={<RoutePolicies />} />
          <Route path="/printer-bindings" element={<PrinterBindings />} />
          <Route path="/location-bindings" element={<LocationBindings />} />
          <Route
            path="/print-flow"
            element={
              <RequireRoles user={user} roles={['OWNER']}>
                <PrintFlowBindings />
              </RequireRoles>
            }
          />
          <Route path="/audit-logs" element={<AuditLogs />} />
          <Route path="/users" element={<UsersRoles />} />
          <Route path="/export" element={<ExportCenter />} />
          <Route path="/settings" element={<Settings />} />
          </>}
          {CONTROL_APP && <>
            <Route path="/control/devices" element={<WebControlDevices />} />
            <Route path="/control/devices/:id" element={<WebControlDeviceDetail />} />
            <Route path="/control/jobs" element={<WebControlJobs />} />
            <Route
              path="/control/content"
              element={
                <RequireRoles user={user} roles={['OWNER', 'ADMIN']}>
                  <WebControlContent />
                </RequireRoles>
              }
            />
            <Route
              path="/control/templates"
              element={
                <RequireRoles user={user} roles={['OWNER', 'ADMIN']}>
                  <Templates />
                </RequireRoles>
              }
            />
            <Route
              path="/control/paper-profiles"
              element={
                <RequireRoles user={user} roles={['OWNER', 'ADMIN']}>
                  <PaperProfiles />
                </RequireRoles>
              }
            />
            <Route path="/templates" element={<Navigate to="/control/templates" replace />} />
            <Route path="/paper-profiles" element={<Navigate to="/control/paper-profiles" replace />} />
            <Route
              path="/control/releases"
              element={
                <RequireRoles user={user} roles={['OWNER', 'ADMIN', 'OPERATOR']}>
                  <WebControlReleases />
                </RequireRoles>
              }
            />
            <Route path="/control/users" element={<UsersRoles />} />
            <Route path="/users" element={<Navigate to="/control/users" replace />} />
          </>}
          {/* Terminal route: one shared not-found surface for both builds. */}
          <Route path="*" element={<PageNotFound homeRoute={CONTROL_APP ? controlHomeRoute : '/'} />} />
          </Routes>
        </Suspense>}
        </main>
      </div>
      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        routes={paletteRoutes}
      />
      <ItAdminDrawer
        open={itDrawerOpen}
        onClose={() => setItDrawerOpen(false)}
        groups={itGroups}
      />
    </div>
    </LiveEventsProvider>
    </ClientControlStatusProvider>
    </SessionProvider>
  );
}

// ----- entry point -----

export default function App() {
  const [apiReady, setApiReady] = useState(false);
  const [apiError, setApiError] = useState(false);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [bootstrap, setBootstrap] = useState<BootstrapInfo>({ state: 'READY', ownerEmailHints: [] });
  const [authMode, setAuthMode] = useState<'login' | 'owner-setup'>('login');
  const [setupAuthorization, setSetupAuthorization] = useState<OwnerSetupAuthorization>({
    email: DEFAULT_LOGIN_EMAIL,
    password: DEFAULT_LOGIN_PASSWORD,
  });

  // Subscribed BEFORE the session check below, so a 401 from that very first
  // `getCurrentUser()` is handled by the same path as one that happens an hour
  // later. Both are idempotent: the token is already cleared by the notifier.
  useEffect(() => {
    return onUnauthorized(() => {
      setUser(null);
      setSessionExpired(true);
      setCheckingSession(false);
    });
  }, []);

  const checkApi = useCallback(async () => {
    setApiError(false);
    let cancelled = false;
    // Bundled desktop builds boot offline from the Tauri shell; once a real
    // API answers, hand the browser off to the operational origin so session
    // storage, CORS and routing line up. In that mode we never mark
    // `apiReady` here — the replace() takes the user to the server UI.
    const nativeOrigin = desktopBootstrapOrigin();
    const maxAttempts = nativeOrigin ? 60 : CONTROL_APP ? 30 : 15;
    // Keep the removed native supervision's timing: every probe capped at 2s,
    // the whole wait bounded at ~60s. Browser retry rhythm is unchanged.
    const nativeDeadline = nativeOrigin ? Date.now() + 60_000 : null;
    for (let i = 0; i < maxAttempts; i++) {
      if (cancelled) return;
      if (nativeDeadline !== null && Date.now() > nativeDeadline) break;
      try {
        const res = await fetch(
          healthUrl(),
          nativeOrigin ? { signal: AbortSignal.timeout(2000) } : undefined,
        );
        if (res.ok) {
          if (nativeOrigin) {
            window.location.replace(nativeOrigin);
          } else {
            setApiReady(true);
          }
          return;
        }
      } catch {
        // API not ready yet (timeout counts as not ready)
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (!cancelled) setApiError(true);
  }, []);

  useEffect(() => {
    void checkApi();
  }, [checkApi]);

  useEffect(() => {
    if (!apiReady) return;
    getBootstrapState()
      .then(async (info) => {
        setBootstrap(info);
        // Restore every valid human role session. OWNER bootstrap state is an
        // optional administration concern and must not block an existing
        // ADMIN/OPERATOR/VIEWER account from using its configured permissions.
        if (hasSessionToken()) {
          try { setUser(await getCurrentUser()); } catch { logout(); }
        }
      })
      .finally(() => setCheckingSession(false));
  }, [apiReady]);

  const handleLogout = useCallback(() => {
    logout();
    setUser(null);
  }, []);

  if (!apiReady || checkingSession) {
    return (
      <LocaleProvider>
        <ServiceConnectionScreen error={apiError} onRetry={checkApi} controlApp={CONTROL_APP} />
      </LocaleProvider>
    );
  }

  if (!user) {
    return (
      <LocaleProvider>
        <RouteErrorBoundary>
          {authMode === 'login' ? <LoginView
            onLogin={(next) => {
              setSessionExpired(false);
              setUser(next);
            }}
            bootstrap={bootstrap}
            onOwnerSetup={(authorization) => {
              setSetupAuthorization(authorization);
              setAuthMode('owner-setup');
            }}
            sessionExpired={sessionExpired}
          /> : <OwnerSetupView bootstrap={bootstrap} authorization={setupAuthorization} onComplete={(next) => {
            setBootstrap({ state: 'READY', ownerEmailHints: [] });
            setAuthMode('login');
            setUser(next);
          }} onBack={() => setAuthMode('login')} />}
        </RouteErrorBoundary>
      </LocaleProvider>
    );
  }

  return (
    <LocaleProvider>
      <RouteErrorBoundary>
        <AppShell user={user} onLogout={handleLogout} />
      </RouteErrorBoundary>
    </LocaleProvider>
  );
}
