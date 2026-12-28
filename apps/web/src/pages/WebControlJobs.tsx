import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { JOB_STATUSES, type JobStatus } from '@printerops/domain';
import { apiFetch } from '../api/client.js';
import { useHasPermission } from '../api/session.js';
import { errorMessage } from '../api/errors.js';
import { useLocale } from '../i18n/index.js';
import { useApiResource } from '../hooks/useApiResource.js';
import { formatCreatedAt } from '../lib/formatCreatedAt.js';
import { formatPickerDate } from '../lib/datePickerModel.js';
import { formatMessage as formatMsg } from '../lib/formatMessage.js';
import { jobNeedsAttention } from '../lib/jobQueueView.js';
import {
  getJobVerdict,
  REPORTED_COMPLETE_COPY,
  verdictHeadlineKey,
} from '../lib/jobVerdict.js';
import {
  collectPayloadKeys,
  collectPayloadValueCounts,
  describeJobSearchMatches,
  extractJobPayload,
  filterAndGroupJobs,
  hiddenSearchMatches,
  type FilterableJob,
  type JobDatePreset,
  type JobGroupBy,
  type JobKeyFilter,
  type JobSearchMatch,
} from '../lib/jobPayload.js';
import {
  STATUS_BUCKET_LABEL_KEYS,
  countStatusBuckets,
  matchesStatusBucket,
  sortJobs,
  type JobSortMode,
  type StatusBucket,
} from '../lib/controlJobsView.js';
import {
  DEFAULT_JOB_COLUMNS,
  JOB_COLUMNS_STORAGE_KEY,
  JOB_COLUMN_ORDER,
  MAX_PAYLOAD_COLUMNS,
  isPayloadColumnId,
  normalizeJobColumns,
  payloadColumnKey,
  readStoredJobColumns,
  visibleJobColumns,
  writeStoredJobColumns,
  type JobColumnId,
  type JobTableColumn,
} from '../lib/jobColumns.js';
import {
  COLUMN_LABELS_STORAGE_KEY,
  PAYLOAD_KEY_LABELS_STORAGE_KEY,
  formatBuiltinColumnLabel,
  formatPayloadKeyLabel,
  mergeAvailablePayloadKeys,
  normalizeBuiltinColumnLabels,
  normalizePayloadKeyLabels,
  readStoredColumnLabels,
  readStoredPayloadKeyLabels,
  resolvePayloadValueForKey,
  writeStoredColumnLabels,
  writeStoredPayloadKeyLabels,
  type BuiltinColumnLabels,
  type PayloadKeyLabels,
} from '../lib/payloadKeyLabels.js';
import {
  Alert,
  Button,
  Checkbox,
  Chip,
  DataTable,
  DatePicker,
  Dialog,
  EmptyState,
  ErrorBanner,
  ErrorState,
  FormField,
  Freshness,
  Grid,
  Inline,
  Input,
  LoadingState,
  Mono,
  PageLayout,
  Pagination,
  Panel,
  SearchField,
  Select,
  SelectFilter,
  Stack,
  StatusBadge,
  StatusIndicator,
  Text,
  Toolbar,
  jobDatePickerLabels,
  type StatusTone,
} from '../components/ui/index.js';

import { CinemaBoard } from '../features/cinema/CinemaBoard.js';
import { CinemaDisplayDialog } from '../features/cinema/CinemaDisplayDialog.js';
import { JobColumnsDialog } from '../features/job-list/JobColumnsDialog.js';
import { JobDetailDrawer } from '../features/job-list/JobDetailDrawer.js';
import {
  PayloadKeyLabelsDialog,
  type PayloadKeyLabelsSaveBundle,
} from '../features/job-list/PayloadKeyLabelsDialog.js';
import {
  JobPaperPreviewDialog,
  type JobPaperPreviewData,
} from '../features/job-list/JobPaperPreviewDialog.js';
import {
  JobTable,
  type JobTableColumn as JobTableView,
  type JobTableResizer,
} from '../features/job-list/JobTable.js';
// The resize limits belong to the table: one definition, so the handle's
// announced range and the clamp can never disagree.
import { MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH } from '../features/job-list/JobTable.js';
import { SelectionBar } from '../features/job-list/SelectionBar.js';
import { JobFlowTrack } from '../components/hardware/index.js';
import './webControlJobsLive.css';
import {
  CINEMA_MAX_FIELDS,
  CINEMA_PANELS,
  describeCinemaFields,
  parseCinemaPanels,
  type CinemaPanel,
} from '../features/cinema/cinemaModel.js';

export interface ControlSyncedJobItem extends FilterableJob {
  deviceId: string;
  paperProfileId?: string;
  copies: number;
  priorityLabel?: string;
  runnerId?: string;
  completedAt?: string;
  finishedAt?: string;
  updatedAt?: string;
  latencyMs?: number;
  reprintOfJobId?: string;
  reprintOfRequestId?: string;
  reprintReason?: string;
  /**
   * Control-plane acknowledgement: an operator checked the physical outcome. The
   * station status is never rewritten, so `reviewedOutcome` is what the person
   * confirmed (paper came out, or it did not) and the row shows the move.
   */
  reviewedAt?: string;
  reviewedBy?: string;
  reviewedOutcome?: 'PRINTED' | 'NOT_PRINTED';
}

export interface ControlStationErrorBreakdown {
  deviceId: string;
  deviceName: string;
  errorCode: string;
  errorMessage?: string;
  count: number;
  latestAt: string;
}

export interface ControlStationStats {
  totalJobs: number;
  queuedJobs: number;
  successJobs: number;
  attentionJobs: number;
  failedJobs: number;
  lastJobAt: string | null;
  latestError: {
    jobId: string;
    status: string;
    errorCode?: string;
    errorMessage?: string;
    occurredAt: string;
  } | null;
}

export interface ControlStationItem {
  deviceId: string;
  installationId: string;
  siteId: string;
  displayName?: string;
  hostname: string;
  platform: string;
  /** Installed PrintOps application semver, straight from `DeviceRecord.appVersion`. */
  appVersion: string;
  /** Release the control plane recommends for this device; `null` when none. */
  latestCompatibleVersion?: string | null;
  hasUpdateAvailable?: boolean;
  connectionState: string;
  lastSeenAt: string;
  ipAddresses?: string[];
  stats: ControlStationStats;
  payloadKeys: string[];
  jobs: ControlSyncedJobItem[];
}

export interface ControlJobsFleetResponse {
  syncedAt: string;
  summary: {
    totalDevices: number;
    onlineDevices: number;
    offlineDevices: number;
    totalJobs: number;
    queuedJobs: number;
    successJobs: number;
    attentionJobs: number;
    failedJobs: number;
    errorBreakdown: ControlStationErrorBreakdown[];
  };
  devices: ControlStationItem[];
}

type NoticeTone = 'success' | 'error' | 'warning';

const DATE_PRESETS: ReadonlyArray<{ value: JobDatePreset; key: string }> = [
  { value: 'all', key: 'control.jobs.datePresetAll' },
  { value: 'today', key: 'control.jobs.datePresetToday' },
  { value: '7d', key: 'control.jobs.datePreset7d' },
  { value: '30d', key: 'control.jobs.datePreset30d' },
];

/** Keep the DOM small even when a station mirrors its full 1,000-job window. */
const JOB_PAGE_SIZE = 50;


/** Arrow-key step for the resize handles; the limits live with the table. */
const COLUMN_WIDTH_STEP = 16;

function stationTitle(device: { displayName?: string; hostname: string; deviceId: string }): string {
  return device.displayName?.trim() || device.hostname || device.deviceId;
}

function statusBucketLabel(t: (key: string) => string, bucket: StatusBucket): string {
  // One mapping, owned by the shared view module: the station Job Queue reads
  // the same labels, so a bucket cannot be named two different things.
  return t(STATUS_BUCKET_LABEL_KEYS[bucket]);
}

/**
 * A remote re-print is a physical copy. The dashboard has always sent at most
 * 20 per request; making that ceiling visible in the input and the clamp keeps
 * a stray keystroke from ordering a hundred labels.
 */
export const MAX_REPRINT_COPIES = 20;

/** One row of the reprint result list: what was asked of the station and what came back. */
export interface ControlReprintOutcome {
  jobId: string;
  copies: number;
  /** The operator-supplied cause, repeated per row so the result stays auditable. */
  reason: string;
  ok: boolean;
  error?: string;
}

export interface ControlReprintSummary {
  total: number;
  succeeded: number;
  failed: number;
  allSucceeded: boolean;
  failedJobIds: string[];
}

/** Whole copies only, inside 1 … MAX_REPRINT_COPIES. */
export function clampReprintCopies(value: number | string | null | undefined): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return 1;
  return Math.min(MAX_REPRINT_COPIES, Math.max(1, Math.round(parsed)));
}

/**
 * The copy count the integration originally asked for, uncapped on purpose.
 * The 20-copy ceiling belongs to the batch input (one request), not to the
 * truth about the job: a 25-copy job must still display 25 and be flagged when
 * the plan prints fewer, or the dialog would hide a real deviation.
 */
export function originalCopies(job: { copies?: number | null }): number {
  const requested = job.copies ?? 1;
  if (!Number.isFinite(requested)) return 1;
  return Math.max(1, Math.round(requested));
}

/**
 * The batch default is the highest original, never a hardcoded 1: a five-copy
 * sticker must not silently shrink to one because it was selected with others.
 * The plan itself is capped at the request ceiling; when that cap is below an
 * original (e.g. 25 copies) the deviation count makes the operator confirm it.
 */
export function defaultBatchCopies(
  jobs: ReadonlyArray<{ copies?: number | null }>,
): number {
  let highest = 1;
  for (const job of jobs) highest = Math.max(highest, originalCopies(job));
  return clampReprintCopies(highest);
}

/**
 * How many jobs the single batch input would print with something other than
 * their original copy count. The dialog carries one copies input for the whole
 * batch, so any non-zero count is a deviation the operator must confirm
 * explicitly before a physical copy is requested.
 */
export function countReprintCopyDeviations(
  jobs: ReadonlyArray<{ copies?: number | null }>,
  copies: number,
): number {
  const planned = clampReprintCopies(copies);
  return jobs.filter((job) => originalCopies(job) !== planned).length;
}

/** Empty or whitespace-only is not a cause; the audit trail requires one. */
export function validateReprintReason(reason: string): 'required' | null {
  return reason.trim().length === 0 ? 'required' : null;
}

/** Per-job accounting of one batch: a single generic notice cannot tell these apart. */
export function summarizeReprintResults(
  outcomes: ReadonlyArray<ControlReprintOutcome>,
): ControlReprintSummary {
  const failedJobIds = outcomes
    .filter((outcome) => !outcome.ok)
    .map((outcome) => outcome.jobId);
  return {
    total: outcomes.length,
    succeeded: outcomes.length - failedJobIds.length,
    failed: failedJobIds.length,
    allSucceeded: outcomes.length > 0 && failedJobIds.length === 0,
    failedJobIds,
  };
}

/**
 * After a partial failure the dialog keeps exactly the jobs that did not print.
 * A target with no recorded outcome stays selected too: an unaccounted request
 * is not a success, and dropping it would hide a duplicate risk.
 */
export function retainFailedReprintTargets<T extends { id: string }>(
  targets: ReadonlyArray<T>,
  outcomes: ReadonlyArray<ControlReprintOutcome>,
): T[] {
  const succeeded = new Set(
    outcomes.filter((outcome) => outcome.ok).map((outcome) => outcome.jobId),
  );
  return targets.filter((target) => !succeeded.has(target.id));
}

/** Short id for the confirmation list; the full id stays in the drawer and the audit trail. */
export function shortJobId(id: string): string {
  return id.slice(0, 8);
}

export default function WebControlJobs() {
  const { locale, t } = useLocale();
  const navigate = useNavigate();
  const canReprint = useHasPermission('job:retry');
  const [searchParams, setSearchParams] = useSearchParams();
  const valueListId = useId();
  const advancedPanelId = useId();

  const selectedDeviceId = searchParams.get('deviceId') || '';
  const isAllStations = selectedDeviceId === '';
  /**
   * Cinema mode lives in the URL so a wall display can be opened once and left
   * running (`/control/jobs?deviceId=…&cinema=1`); the station scope it shows is
   * the same `deviceId` the page uses. It is a presentation flag, not a filter.
   */
  const cinemaOpen = searchParams.get('cinema') === '1';
  /**
   * Which incoming values the cinema rows show instead of the raw job
   * reference. Kept in the URL like the mode itself, so a wall display can be
   * opened with `/control/jobs?cinema=1&cinemaFields=hn,patient_name` and the
   * picker survives a reload.
   */
  const cinemaFields = useMemo(
    () =>
      (searchParams.get('cinemaFields') ?? '')
        .split(',')
        .map((key) => key.trim())
        .filter(Boolean)
        .slice(0, CINEMA_MAX_FIELDS),
    [searchParams],
  );

  /**
   * Which panels the board carries. In the URL for the same reason as the field
   * list: a wall display is opened from a saved link, and the person who set it
   * up is not standing at that screen.
   */
  const cinemaPanels = useMemo(
    () => parseCinemaPanels(searchParams.get('cinemaPanels')),
    [searchParams],
  );

  const fetchFleet = useCallback(
    () => apiFetch<ControlJobsFleetResponse>('/v1/control/jobs'),
    [],
  );
  const fleetResource = useApiResource(fetchFleet, { intervalMs: 5_000 });
  const fleet = fleetResource.data;
  const devices = useMemo(() => fleet?.devices ?? [], [fleet]);

  const [notice, setNotice] = useState<{ tone: NoticeTone; message: string } | null>(null);
  const [syncing, setSyncing] = useState(false);

  // Job filters and grouping. Only the station lives in the URL.
  const [jobSearch, setJobSearch] = useState('');
  const [statusBucket, setStatusBucket] = useState<StatusBucket>('ALL');
  const [datePreset, setDatePreset] = useState<JobDatePreset>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [groupBy, setGroupBy] = useState<JobGroupBy>('none');
  const [keyFilters, setKeyFilters] = useState<JobKeyFilter[]>([]);
  const [pendingKey, setPendingKey] = useState('');
  const [pendingValue, setPendingValue] = useState('');
  /**
   * One exact server status (UNVERIFIED, FAILED, TIMEOUT, ...). The bucket chips
   * answer "what needs me?", this answers "show me that status" - the question an
   * operator asks once they know what they are hunting.
   */
  const [statusFilter, setStatusFilter] = useState<JobStatus | 'ALL'>('ALL');
  /**
   * The other half of "what is this job now": what an operator confirmed about
   * the paper. Kept apart from the server status, which never changes.
   */
  const [outcomeFilter, setOutcomeFilter] = useState<'ALL' | 'PRINTED' | 'NOT_PRINTED' | 'AWAITING'>('ALL');
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // Selection, drawer and dialogs.
  const [selectedJobIds, setSelectedJobIds] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [drawerJobId, setDrawerJobId] = useState<string | null>(null);
  const [previewTarget, setPreviewTarget] = useState<{ id: string; deviceId: string } | null>(null);
  const [fieldsOpen, setFieldsOpen] = useState(false);
  /** Cinema row layout: session state, arranged live and not remembered. */
  const [cinemaShowReference, setCinemaShowReference] = useState(true);
  const [cinemaLabelWidth, setCinemaLabelWidth] = useState<'narrow' | 'balanced' | 'wide'>(
    'balanced',
  );
  const [columnsOpen, setColumnsOpen] = useState(false);
  /**
   * Which list columns to show. A workstation preference (like the locale), so
   * it lives in localStorage, not the URL - it is presentation, not a filter.
   */
  const [jobColumns, setJobColumns] = useState<string[]>(() => readStoredJobColumns());
  const [payloadKeyLabels, setPayloadKeyLabels] = useState<PayloadKeyLabels>(() =>
    readStoredPayloadKeyLabels(),
  );
  const [columnLabels, setColumnLabels] = useState<BuiltinColumnLabels>(() =>
    readStoredColumnLabels(),
  );
  const [keyLabelsOpen, setKeyLabelsOpen] = useState(false);
  /**
   * Per-column pixel widths, keyed by column id. Deliberately not persisted:
   * widths are a live arrangement, not a saved preference.
   */
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  /** Triage order by default; the operator can switch to pure received time. */
  const [jobSort, setJobSort] = useState<JobSortMode>('attention');
  /**
   * Show only the outcomes somebody already acknowledged. Without it a reviewed
   * job is indistinguishable from the rest of "Other" once its chip is gone,
   * so the operator could not audit their own triage.
   */
  const [reviewedOnly, setReviewedOnly] = useState(false);
  /**
   * Whether a search also looks inside the technical details (internal id, source
   * reference, error code and message, raw snapshot). On by default - support
   * finds jobs from log lines with it - and switchable per session because those
   * strings are what make a short word match rows that look unrelated.
   */
  const [searchTechnical, setSearchTechnical] = useState(true);
  const [bulkReviewBusy, setBulkReviewBusy] = useState(false);
  const resizeRef = useRef<{
    id: string;
    nextId: string | null;
    startX: number;
    startWidth: number;
    nextStartWidth: number;
  } | null>(null);
  const [reprintTargets, setReprintTargets] = useState<ControlSyncedJobItem[]>([]);
  const [reviewBusyJobId, setReviewBusyJobId] = useState<string | null>(null);
  const [reprintCopies, setReprintCopies] = useState(1);
  const [reprintCopiesConfirmed, setReprintCopiesConfirmed] = useState(false);
  const [reprintReason, setReprintReason] = useState('');
  const [reprintReasonTouched, setReprintReasonTouched] = useState(false);
  const [reprintConfirmed, setReprintConfirmed] = useState(false);
  const [reprintBusy, setReprintBusy] = useState(false);
  /**
   * Per-job outcomes of the last batch. Kept after a partial failure so the
   * dialog can say which rows printed and which did not, instead of a single
   * failure notice that libels the jobs that already went through.
   */
  const [reprintOutcomes, setReprintOutcomes] = useState<ControlReprintOutcome[] | null>(null);
  /**
   * Hard double-submit guard. State disables the button a render later; a second
   * click in the same frame must not start a second batch of physical copies.
   */
  const reprintBusyRef = useRef(false);

  const selectedDevice = useMemo(
    () => (selectedDeviceId ? devices.find((device) => device.deviceId === selectedDeviceId) : undefined),
    [devices, selectedDeviceId],
  );

  const stationNameByDeviceId = useMemo(() => {
    const names = new Map<string, string>();
    for (const device of devices) names.set(device.deviceId, stationTitle(device));
    return names;
  }, [devices]);

  const stationNameFor = useCallback(
    (deviceId: string) => stationNameByDeviceId.get(deviceId) ?? deviceId,
    [stationNameByDeviceId],
  );

  /**
   * All stations merges every device's feed and keeps each job's station in
   * `deviceId`; one station is simply that device's slice. The merged rows are
   * the only source for counts, filters and the drawer.
   */
  const scopeJobs = useMemo<ControlSyncedJobItem[]>(() => {
    if (!isAllStations) return selectedDevice?.jobs ?? [];
    return devices.flatMap((device) =>
      device.jobs.map((job) =>
        job.deviceId === device.deviceId ? job : { ...job, deviceId: device.deviceId },
      ),
    );
  }, [devices, isAllStations, selectedDevice]);

  const availablePayloadKeys = useMemo(() => collectPayloadKeys(scopeJobs), [scopeJobs]);
  const filterablePayloadKeys = useMemo(
    () => mergeAvailablePayloadKeys(availablePayloadKeys, payloadKeyLabels),
    [availablePayloadKeys, payloadKeyLabels],
  );
  const detectedIncomingChoices = useMemo(() => describeCinemaFields(scopeJobs), [scopeJobs]);

  /**
   * The cinema board lists stations by display name, same rule as the selector,
   * and stays inside the current scope: a one-station board must not show a
   * fleet ladder next to that station's job totals, or the numbers read as one
   * mixed scope.
   */
  const cinemaStations = useMemo(
    () =>
      devices
        .filter((device) => isAllStations || device.deviceId === selectedDeviceId)
        .map((device) => ({
          deviceId: device.deviceId,
          name: stationTitle(device),
          connectionState: device.connectionState,
          jobs: device.jobs,
        })),
    [devices, isAllStations, selectedDeviceId],
  );

  /**
   * The display-field picker offers the incoming keys the current scope actually
   * carries, with the selected ones first so a key that disappeared with a scope
   * change can still be removed.
   */
  const cinemaFieldChoices = useMemo(() => {
    const byKey = new Map(
      detectedIncomingChoices.map((option) => [option.key.toLocaleLowerCase(), option]),
    );
    const selected = cinemaFields.map(
      (key) => byKey.get(key.toLocaleLowerCase()) ?? { key, count: 0, sample: '' },
    );
    const seen = new Set(selected.map((option) => option.key.toLocaleLowerCase()));
    const rest = detectedIncomingChoices.filter(
      (option) => !seen.has(option.key.toLocaleLowerCase()),
    );
    const mappedOnly = Object.keys(payloadKeyLabels)
      .filter((key) => !seen.has(key.toLocaleLowerCase()) && !byKey.has(key.toLocaleLowerCase()))
      .map((key) => ({ key, count: 0, sample: '' }));
    return [...selected, ...rest, ...mappedOnly];
  }, [detectedIncomingChoices, cinemaFields, payloadKeyLabels]);

  /**
   * Incoming payload keys offered as table columns. Selected keys stay first (and
   * stay listed even when the current scope no longer carries them) so they can
   * always be removed.
   */
  const incomingColumnChoices = useMemo(() => {
    const chosen = jobColumns.filter((id) => isPayloadColumnId(id)).map(payloadColumnKey);
    const byKey = new Map(
      detectedIncomingChoices.map((option) => [option.key.toLocaleLowerCase(), option]),
    );
    const selected = chosen.map(
      (key) => byKey.get(key.toLocaleLowerCase()) ?? { key, count: 0, sample: '' },
    );
    const seen = new Set(selected.map((option) => option.key.toLocaleLowerCase()));
    const rest = detectedIncomingChoices.filter(
      (option) => !seen.has(option.key.toLocaleLowerCase()),
    );
    const mappedOnly = Object.keys(payloadKeyLabels)
      .filter((key) => !seen.has(key.toLocaleLowerCase()) && !byKey.has(key.toLocaleLowerCase()))
      .map((key) => ({ key, count: 0, sample: '' }));
    return [...selected, ...rest, ...mappedOnly];
  }, [detectedIncomingChoices, jobColumns, payloadKeyLabels]);

  /**
   * Base set: station, search, dates and payload filters, with the status
   * bucket deliberately not applied. Counts and rows both derive from it, so a
   * chip can never promise rows the list will not show.
   */
  const baseJobs = useMemo(
    () =>
      filterAndGroupJobs(scopeJobs, {
        status: statusFilter,
        search: jobSearch,
        datePreset,
        dateFrom,
        dateTo,
        keyFilters,
        searchTechnical,
        keyLabels: payloadKeyLabels,
      })
        .filteredJobs.filter((job) => {
          if (outcomeFilter === 'ALL') return true;
          if (outcomeFilter === 'AWAITING') return !job.reviewedOutcome;
          return job.reviewedOutcome === outcomeFilter;
        }),
    [
      scopeJobs,
      jobSearch,
      datePreset,
      dateFrom,
      dateTo,
      keyFilters,
      searchTechnical,
      statusFilter,
      outcomeFilter,
      payloadKeyLabels,
    ],
  );

  /**
   * A job needs a human when its status says so AND nobody has acknowledged it.
   * The acknowledgement never rewrites the station's status or payload, it only
   * clears the triage bucket.
   */
  const needsReview = useCallback(
    (job: ControlSyncedJobItem) => jobNeedsAttention(job.status) && !job.reviewedAt,
    [],
  );

  const counts = useMemo(
    () => countStatusBuckets(baseJobs, { isAttention: needsReview }),
    [baseJobs, needsReview],
  );

  /** How many rows in scope carry an acknowledgement, for the toggle's count. */
  const reviewedCount = useMemo(
    () => baseJobs.reduce((total, job) => (job.reviewedAt ? total + 1 : total), 0),
    [baseJobs],
  );

  const spotlightJob = useMemo(
    () =>
      baseJobs.find((job) => job.status === 'PRINTING' || job.status === 'DISPATCHED')
      ?? baseJobs.find((job) => needsReview(job))
      ?? baseJobs[0]
      ?? null,
    [baseJobs, needsReview],
  );

  const spotlightStationLabel = useMemo(() => {
    if (!spotlightJob) return '';
    const station = devices.find((d) => d.deviceId === spotlightJob.deviceId);
    return station?.displayName || station?.hostname || spotlightJob.deviceId;
  }, [devices, spotlightJob]);

  const bucketCounts = useMemo<Record<StatusBucket, number>>(
    () => ({
      ALL: counts.all,
      NEEDS_REVIEW: counts.needsReview,
      IN_PROGRESS: counts.inProgress,
      PRINTED: counts.printed,
      OTHER: counts.other,
    }),
    [counts],
  );

  const visibleJobs = useMemo(
    () =>
      baseJobs
        .filter((job) => matchesStatusBucket(job.status, statusBucket, Boolean(job.reviewedAt)))
        .filter((job) => !reviewedOnly || Boolean(job.reviewedAt)),
    [baseJobs, statusBucket, reviewedOnly],
  );

  const visibleJobIdSet = useMemo(
    () => new Set(visibleJobs.map((job) => job.id)),
    [visibleJobs],
  );

  const toggleReviewedOnly = useCallback(() => {
    setReviewedOnly((previous) => {
      const next = !previous;
      // "Needs review" and "reviewed" are disjoint by definition, so that pair can
      // only ever produce an empty list. Turning the reviewed view on drops the
      // triage filter instead of promising rows it cannot show.
      if (next) setStatusBucket((bucket) => (bucket === 'NEEDS_REVIEW' ? 'ALL' : bucket));
      return next;
    });
  }, []);

  /** The other half of the same rule: picking Needs review leaves the reviewed view. */
  const selectStatusBucket = useCallback((bucket: StatusBucket) => {
    setStatusBucket((previous) => {
      const next = previous === bucket ? 'ALL' : bucket;
      if (next === 'NEEDS_REVIEW') setReviewedOnly(false);
      return next;
    });
  }, []);

  /**
   * The reviewed-only view cannot outlive the acknowledgements it filters on:
   * undo the last one and the toggle would be hidden (its chip is gone) while
   * still filtering, leaving an empty list with no visible cause.
   */
  useEffect(() => {
    if (reviewedOnly && reviewedCount === 0) setReviewedOnly(false);
  }, [reviewedOnly, reviewedCount]);

  const sortedVisibleJobs = useMemo(
    () => sortJobs(visibleJobs, jobSort, { isAttention: needsReview }),
    [visibleJobs, jobSort, needsReview],
  );

  const totalPages = Math.max(1, Math.ceil(sortedVisibleJobs.length / JOB_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedVisibleJobs = useMemo(
    () =>
      sortedVisibleJobs.slice(
        (currentPage - 1) * JOB_PAGE_SIZE,
        currentPage * JOB_PAGE_SIZE,
      ),
    [sortedVisibleJobs, currentPage],
  );

  // A filter or order change starts a new result set; a shrinking feed clamps an
  // already-open page instead of leaving it on a blank page.
  useEffect(() => {
    setPage(1);
  }, [
    jobSearch,
    statusBucket,
    datePreset,
    dateFrom,
    dateTo,
    groupBy,
    keyFilters,
    selectedDeviceId,
    jobSort,
    reviewedOnly,
  ]);

  useEffect(() => {
    setPage((previous) => Math.min(previous, totalPages));
  }, [totalPages]);

  const groupedJobs = useMemo(
    () =>
      filterAndGroupJobs(visibleJobs, {
        status: 'ALL',
        search: '',
        datePreset: 'all',
        dateFrom: '',
        dateTo: '',
        keyFilters: [],
        groupBy,
      }).groups.map((group) => ({
        ...group,
        jobs: sortJobs(group.jobs, jobSort, { isAttention: needsReview }),
      })),
    [visibleJobs, groupBy, jobSort, needsReview],
  );

  // Jobs used to suggest payload values: everything except the filter on the
  // key currently being edited, so chained key filters stay useful.
  const jobsForValueSuggestions = useMemo(
    () =>
      filterAndGroupJobs(scopeJobs, {
        status: 'ALL',
        search: jobSearch,
        datePreset,
        dateFrom,
        dateTo,
        keyFilters: keyFilters.filter((filter) => filter.key !== pendingKey),
        searchTechnical,
        keyLabels: payloadKeyLabels,
      }).filteredJobs,
    [
      scopeJobs,
      jobSearch,
      datePreset,
      dateFrom,
      dateTo,
      keyFilters,
      pendingKey,
      searchTechnical,
      payloadKeyLabels,
    ],
  );

  const suggestedPayloadValueCounts = useMemo(
    () => collectPayloadValueCounts(jobsForValueSuggestions, pendingKey),
    [jobsForValueSuggestions, pendingKey],
  );

  // Selection is limited to what is currently visible.
  useEffect(() => {
    setSelectedJobIds((previous) => {
      const next = previous.filter((id) => visibleJobIdSet.has(id));
      return next.length === previous.length ? previous : next;
    });
  }, [visibleJobIdSet]);

  const resetLocalState = useCallback(() => {
    setJobSearch('');
    setStatusBucket('ALL');
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    setGroupBy('none');
    setKeyFilters([]);
    setPendingKey('');
    setPendingValue('');
    setSelectedJobIds([]);
    setDrawerJobId(null);
    setReprintTargets([]);
    setReprintOutcomes(null);
    setReprintConfirmed(false);
    setReprintCopiesConfirmed(false);
    setReprintReasonTouched(false);
    setSearchTechnical(true);
    setStatusFilter('ALL');
    setOutcomeFilter('ALL');
  }, []);

  /** Station changes rebuild the URL, but the cinema display fields are config, not a filter. */
  const retainedParams = useCallback(
    (deviceId: string): Record<string, string> => {
      const next: Record<string, string> = deviceId ? { deviceId } : {};
      if (cinemaFields.length > 0) next.cinemaFields = cinemaFields.join(',');
      if (cinemaPanels.length < CINEMA_PANELS.length) next.cinemaPanels = cinemaPanels.join(',');
      return next;
    },
    [cinemaFields, cinemaPanels],
  );

  const openStation = useCallback(
    (deviceId: string) => {
      resetLocalState();
      setSearchParams(retainedParams(deviceId));
    },
    [resetLocalState, retainedParams, setSearchParams],
  );

  const goOverview = useCallback(() => {
    resetLocalState();
    setSearchParams(retainedParams(''));
  }, [resetLocalState, retainedParams, setSearchParams]);

  const setCinemaOpen = useCallback(
    (open: boolean) => {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          if (open) next.set('cinema', '1');
          else next.delete('cinema');
          return next;
        },
        { replace: !open },
      );
    },
    [setSearchParams],
  );

  const openCinema = useCallback(() => setCinemaOpen(true), [setCinemaOpen]);
  const closeCinema = useCallback(() => setCinemaOpen(false), [setCinemaOpen]);

  const setCinemaFields = useCallback(
    (next: string[]) => {
      setSearchParams(
        (previous) => {
          const params = new URLSearchParams(previous);
          if (next.length > 0) params.set('cinemaFields', next.join(','));
          else params.delete('cinemaFields');
          return params;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  /**
   * The toggle reads the URL inside the updater rather than the render closure:
   * two checkbox clicks in the same tick must not each start from the old list.
   */
  const toggleCinemaField = useCallback(
    (key: string) => {
      setSearchParams(
        (previous) => {
          const params = new URLSearchParams(previous);
          const current = (params.get('cinemaFields') ?? '')
            .split(',')
            .map((entry) => entry.trim())
            .filter(Boolean);
          const next = current.includes(key)
            ? current.filter((entry) => entry !== key)
            : current.length < CINEMA_MAX_FIELDS
              ? [...current, key]
              : current;
          if (next.length > 0) params.set('cinemaFields', next.join(','));
          else params.delete('cinemaFields');
          return params;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  /**
   * Turn one optional panel on or off. The last remaining panel cannot be
   * removed: an empty list reads as "the default board" (see
   * `parseCinemaPanels`), so unchecking it would silently re-check itself.
   */
  const toggleCinemaPanel = useCallback(
    (panel: CinemaPanel) => {
      setSearchParams(
        (previous) => {
          const params = new URLSearchParams(previous);
          const current = parseCinemaPanels(params.get('cinemaPanels'));
          if (current.includes(panel) && current.length === 1) return params;
          const next = current.includes(panel)
            ? current.filter((entry) => entry !== panel)
            : CINEMA_PANELS.filter((entry) => entry === panel || current.includes(entry));
          if (next.length < CINEMA_PANELS.length) params.set('cinemaPanels', next.join(','));
          else params.delete('cinemaPanels');
          return params;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );
  const visibleColumns = useMemo(() => visibleJobColumns(jobColumns), [jobColumns]);

  /**
   * Why a visible row is in the list.
   *
   * The search legitimately matches fields no column shows - a template code, an
   * incoming key, an error message, the raw snapshot - so a row can match a term
   * the operator cannot see anywhere on it. Those rows read as a broken filter;
   * naming the field is the difference between a filter people trust and one they
   * stop using. Only the hidden matches are kept: repeating what a visible cell
   * already spells out would just add noise.
   */
  const visibleColumnIdSet = useMemo(
    () => new Set<string>(visibleColumns.map((column) => column.id)),
    [visibleColumns],
  );

  const searchHints = useMemo(() => {
    const hints = new Map<string, JobSearchMatch[]>();
    if (jobSearch.trim() === '') return hints;
    for (const job of sortedVisibleJobs) {
      const hidden = hiddenSearchMatches(
        describeJobSearchMatches(job, jobSearch, {
          includeTechnical: searchTechnical,
          keyLabels: payloadKeyLabels,
        }),
        visibleColumnIdSet,
      );
      if (hidden.length > 0) hints.set(job.id, hidden);
    }
    return hints;
  }, [sortedVisibleJobs, jobSearch, visibleColumnIdSet, searchTechnical, payloadKeyLabels]);

  /**
   * Batch reprint needs `job:retry`, in any scope. A job carries its own
   * device, so an All-stations batch simply posts to several stations.
   */
  const canSelectRows = canReprint;
  /** All stations shows the station under the printer unless it has its own column. */
  const showStationInDestination = isAllStations && !jobColumns.includes('station');

  const updateJobColumns = useCallback((next: string[]) => {
    const normalized = normalizeJobColumns(next);
    setJobColumns(normalized);
    writeStoredJobColumns(normalized);
  }, []);

  const updatePayloadKeyLabels = useCallback(
    (next: PayloadKeyLabels, bundle?: PayloadKeyLabelsSaveBundle) => {
      const normalized = normalizePayloadKeyLabels(next);
      setPayloadKeyLabels(normalized);
      writeStoredPayloadKeyLabels(normalized);
      if (bundle) {
        const normalizedColumns = normalizeBuiltinColumnLabels(bundle.columnLabels);
        setColumnLabels(normalizedColumns);
        writeStoredColumnLabels(normalizedColumns);
        if (bundle.columns !== undefined) {
          updateJobColumns(bundle.columns);
        }
      }
    },
    [updateJobColumns],
  );

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === PAYLOAD_KEY_LABELS_STORAGE_KEY) {
        setPayloadKeyLabels(readStoredPayloadKeyLabels());
      } else if (event.key === COLUMN_LABELS_STORAGE_KEY) {
        setColumnLabels(readStoredColumnLabels());
      } else if (event.key === JOB_COLUMNS_STORAGE_KEY) {
        setJobColumns(readStoredJobColumns());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const toggleJobColumn = useCallback(
    (id: string) => {
      if (jobColumns.includes(id)) {
        updateJobColumns(jobColumns.filter((entry) => entry !== id));
        return;
      }
      // The payload-column cap is enforced here as well as in the dialog, so a
      // stale checkbox state can never overfill the table.
      if (
        isPayloadColumnId(id) &&
        jobColumns.filter((entry) => isPayloadColumnId(entry)).length >= MAX_PAYLOAD_COLUMNS
      ) {
        return;
      }
      updateJobColumns([...jobColumns, id]);
    },
    [jobColumns, updateJobColumns],
  );

  const resetColumnWidth = useCallback((id: string) => {
    setColumnWidths((previous) => {
      if (!(id in previous)) return previous;
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }, []);

  /** Measure the header cells so a drag starts from what is actually on screen. */
  const measureColumns = useCallback(
    (table: HTMLTableElement | null): Record<string, number> => {
      const measured: Record<string, number> = {};
      const cells = Array.from(table?.querySelectorAll<HTMLElement>('thead th') ?? []);
      const offset = canSelectRows ? 1 : 0;
      visibleColumns.forEach((column, index) => {
        const cell = cells[offset + index];
        if (cell) measured[column.id] = Math.round(cell.getBoundingClientRect().width);
      });
      return measured;
    },
    [canSelectRows, visibleColumns],
  );

  /**
   * Apply a width to one column and take the difference from its right
   * neighbour, so the table keeps its total width instead of overflowing.
   */
  const applyColumnWidth = useCallback(
    (
      id: string,
      nextId: string | null,
      width: number,
      startWidth: number,
      startNextWidth: number,
    ) => {
      if (nextId === null) {
        setColumnWidths((previous) => ({
          ...previous,
          [id]: Math.max(MIN_COLUMN_WIDTH, Math.min(MAX_COLUMN_WIDTH, Math.round(width))),
        }));
        return;
      }
      const maxWidth = Math.round(startWidth + startNextWidth - MIN_COLUMN_WIDTH);
      const clamped = Math.max(
        MIN_COLUMN_WIDTH,
        Math.min(width, maxWidth, MAX_COLUMN_WIDTH),
      );
      const nextWidth = Math.round(startWidth + startNextWidth - clamped);
      setColumnWidths((previous) => ({ ...previous, [id]: clamped, [nextId]: nextWidth }));
    },
    [],
  );

  const beginColumnResize = (event: ReactPointerEvent<HTMLSpanElement>, index: number) => {
    const column = visibleColumns[index];
    if (!column) return;
    const seeded = measureColumns(event.currentTarget.closest('table'));
    const nextColumn = visibleColumns[index + 1] ?? null;
    resizeRef.current = {
      id: column.id,
      nextId: nextColumn?.id ?? null,
      startX: event.clientX,
      startWidth: seeded[column.id] ?? 120,
      nextStartWidth: nextColumn ? seeded[nextColumn.id] ?? 120 : 0,
    };
    setColumnWidths(seeded);
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  const moveColumnResize = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const state = resizeRef.current;
    if (!state) return;
    applyColumnWidth(
      state.id,
      state.nextId,
      state.startWidth + (event.clientX - state.startX),
      state.startWidth,
      state.nextStartWidth,
    );
  };

  const endColumnResize = (event: ReactPointerEvent<HTMLSpanElement>) => {
    resizeRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const nudgeColumn = (event: ReactKeyboardEvent<HTMLSpanElement>, index: number) => {
    const column = visibleColumns[index];
    if (!column) return;
    if (event.key === 'Home' || event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      resetColumnWidth(column.id);
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const seeded = measureColumns(event.currentTarget.closest('table'));
    const current = seeded[column.id] ?? 120;
    const nextColumn = visibleColumns[index + 1] ?? null;
    const nextCurrent = nextColumn ? seeded[nextColumn.id] ?? 120 : 0;
    setColumnWidths(seeded);
    applyColumnWidth(
      column.id,
      nextColumn?.id ?? null,
      current + (event.key === 'ArrowLeft' ? -COLUMN_WIDTH_STEP : COLUMN_WIDTH_STEP),
      current,
      nextCurrent,
    );
  };

  // `deviceId` is the only URL state, so reaching another station through the
  // browser's back/forward buttons has to reset the local filters too — a URL
  // must never imply a hidden filter.
  const previousDeviceIdRef = useRef(selectedDeviceId);
  useEffect(() => {
    if (previousDeviceIdRef.current === selectedDeviceId) return;
    previousDeviceIdRef.current = selectedDeviceId;
    resetLocalState();
  }, [selectedDeviceId, resetLocalState]);

  const handleSync = async () => {
    setSyncing(true);
    setNotice(null);
    try {
      await apiFetch('/v1/control/jobs/sync', { method: 'POST' });
      fleetResource.refresh();
      setNotice({ tone: 'success', message: t('control.jobs.syncSuccess') });
    } catch (err) {
      setNotice({
        tone: 'error',
        message: formatMsg(t('control.jobs.syncFailed'), { message: errorMessage(err) }),
      });
    } finally {
      setSyncing(false);
    }
  };

  const syncLabel = isAllStations ? t('control.jobs.syncAll') : t('control.jobs.syncStation');

  const handleDatePreset = (next: JobDatePreset) => {
    setDatePreset(next);
    setDateFrom('');
    setDateTo('');
  };

  const handleAddKeyFilter = () => {
    const key = pendingKey.trim();
    const value = pendingValue.trim();
    if (!key || !value) return;
    setKeyFilters((previous) => [
      ...previous.filter((filter) => filter.key !== key),
      { key, value, exact: false },
    ]);
    setPendingValue('');
  };

  const handlePickPayloadValue = (value: string) => {
    const key = pendingKey.trim();
    if (!key || !value) return;
    setKeyFilters((previous) => [
      ...previous.filter((filter) => filter.key !== key),
      { key, value, exact: true },
    ]);
    setPendingValue('');
  };

  const clearAllFilters = useCallback(() => {
    setJobSearch('');
    setSearchTechnical(true);
    setStatusFilter('ALL');
    setOutcomeFilter('ALL');
    setStatusBucket('ALL');
    setReviewedOnly(false);
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    setGroupBy('none');
    setKeyFilters([]);
    setPendingKey('');
    setPendingValue('');
  }, []);

  const toggleJobSelection = (jobId: string) => {
    setSelectedJobIds((previous) =>
      previous.includes(jobId) ? previous.filter((id) => id !== jobId) : [...previous, jobId],
    );
  };

  /** Header checkbox: selects (or clears) exactly the rows passed in. */
  const toggleSelectionFor = (jobs: readonly ControlSyncedJobItem[]) => {
    const ids = jobs.map((job) => job.id);
    if (ids.length === 0) return;
    setSelectedJobIds((previous) => {
      const allSelected = ids.every((id) => previous.includes(id));
      if (allSelected) return previous.filter((id) => !ids.includes(id));
      return Array.from(new Set([...previous, ...ids]));
    });
  };

  const openReprintDialog = (jobs: ControlSyncedJobItem[]) => {
    if (!canReprint || jobs.length === 0) return;
    setReprintTargets(jobs);
    // The batch input starts at the highest original so a multi-job selection
    // never collapses to one copy; the per-job list shows what each job asked for.
    setReprintCopies(defaultBatchCopies(jobs));
    setReprintCopiesConfirmed(false);
    // Empty on purpose: a prefilled sentence would make the audit entry say the
    // same thing for every operator and every cause.
    setReprintReason('');
    setReprintReasonTouched(false);
    setReprintOutcomes(null);
    setReprintConfirmed(false);
    setNotice(null);
  };

  const closeReprintDialog = useCallback(() => {
    // A batch in flight keeps the dialog: leaving mid-loop while later jobs
    // still land would attach the outcomes to a dialog the operator dismissed.
    if (reprintBusy) return;
    setReprintTargets([]);
    setReprintOutcomes(null);
    setReprintCopiesConfirmed(false);
    setReprintConfirmed(false);
    setReprintReasonTouched(false);
  }, [reprintBusy]);

  /**
   * Acknowledge a job, optionally with the answer only a person can give: did
   * paper come out? The outcome rides beside the acknowledgement - it never
   * rewrites the station status - and `reviewed: false` clears both.
   */
  const handleReview = async (
    job: ControlSyncedJobItem,
    reviewed: boolean,
    outcome?: 'PRINTED' | 'NOT_PRINTED',
  ) => {
    setReviewBusyJobId(job.id);
    try {
      await apiFetch(
        `/v1/control/devices/${encodeURIComponent(job.deviceId)}/jobs/${encodeURIComponent(job.id)}/review`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reviewed, ...(outcome ? { outcome } : {}) }),
        },
      );
      fleetResource.refresh();
      setNotice({
        tone: 'success',
        message: !reviewed
          ? t('control.jobs.reviewUndoneNotice')
          : outcome === 'PRINTED'
            ? t('control.jobs.resolvedPrintedNotice')
            : outcome === 'NOT_PRINTED'
              ? t('control.jobs.resolvedNotPrintedNotice')
              : t('control.jobs.reviewedNotice'),
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        message: formatMsg(t('control.jobs.reviewFailed'), { message: errorMessage(err) }),
      });
    } finally {
      setReviewBusyJobId(null);
    }
  };

  /**
   * Set the acknowledgement on every selected row that needs it, one request
   * each - the API acknowledges a single mirrored job. Sequential on purpose: an
   * operator clearing a batch is never in a hurry so much that racing a refresh
   * is worth it.
   *
   * The same path marks and unmarks, so a mis-clicked batch can be undone from
   * the same bar instead of opening every row's drawer.
   */
  const handleBulkReview = async (jobs: ControlSyncedJobItem[], reviewed: boolean) => {
    if (jobs.length === 0) return;
    setBulkReviewBusy(true);
    let changed = 0;
    let failure: string | null = null;
    try {
      for (const job of jobs) {
        try {
          await apiFetch(
            `/v1/control/devices/${encodeURIComponent(job.deviceId)}/jobs/${encodeURIComponent(job.id)}/review`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ reviewed }),
            },
          );
          changed += 1;
        } catch (err) {
          failure = errorMessage(err);
          break;
        }
      }
      fleetResource.refresh();
      if (failure === null) {
        setSelectedJobIds([]);
        setNotice({
          tone: 'success',
          message: formatMsg(
            t(reviewed ? 'control.jobs.reviewSelectedNotice' : 'control.jobs.unreviewSelectedNotice'),
            { count: changed },
          ),
        });
      } else {
        setNotice({
          tone: 'error',
          message: formatMsg(t('control.jobs.reviewFailed'), { message: failure }),
        });
      }
    } finally {
      setBulkReviewBusy(false);
    }
  };

  const hasUnknownOutcomeTarget = useMemo(
    () => reprintTargets.some((job) => getJobVerdict(job.status).outcomeUnknown),
    [reprintTargets],
  );

  const hasPrintedTarget = useMemo(
    () => reprintTargets.some((job) => job.status === 'SUCCESS'),
    [reprintTargets],
  );

  const reprintStationIds = useMemo(
    () => Array.from(new Set(reprintTargets.map((job) => job.deviceId))),
    [reprintTargets],
  );

  const reprintStationNames = useMemo(
    () => reprintStationIds.map((deviceId) => stationNameFor(deviceId)),
    [reprintStationIds, stationNameFor],
  );

  const reprintCopiesPlanned = clampReprintCopies(reprintCopies);

  const reprintCopiesDeviationCount = useMemo(
    () => countReprintCopyDeviations(reprintTargets, reprintCopiesPlanned),
    [reprintTargets, reprintCopiesPlanned],
  );

  const reprintReasonIssue = validateReprintReason(reprintReason);

  const reprintSummary = useMemo(
    () => (reprintOutcomes ? summarizeReprintResults(reprintOutcomes) : null),
    [reprintOutcomes],
  );

  /**
   * The safety gate is the duplicate-risk acknowledgement, plus an explicit
   * choice whenever the batch copies input stops matching the originals.
   */
  const reprintCanSubmit =
    reprintTargets.length > 0 &&
    !reprintBusy &&
    reprintConfirmed &&
    reprintReasonIssue === null &&
    (reprintCopiesDeviationCount === 0 || reprintCopiesConfirmed);

  const handleSubmitReprint = async () => {
    if (!reprintCanSubmit || reprintBusyRef.current) return;
    reprintBusyRef.current = true;
    const reason = reprintReason.trim();
    const copies = clampReprintCopies(reprintCopies);
    const targets = reprintTargets;

    setReprintBusy(true);
    setReprintOutcomes(null);
    const outcomes: ControlReprintOutcome[] = [];
    try {
      for (const job of targets) {
        // The station comes from the job, not the current route: a batch in All
        // stations can target several devices at once.
        try {
          await apiFetch(
            `/v1/control/devices/${encodeURIComponent(job.deviceId)}/jobs/${encodeURIComponent(job.id)}/reprint`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                printerId: job.printerId,
                copies,
                reason,
                confirmedDuplicateRisk: true,
              }),
            },
          );
          outcomes.push({ jobId: job.id, copies, reason, ok: true });
        } catch (err) {
          // One job failing must not abort the rest of the batch: the operator
          // selected several stations and each outcome has to be reported.
          outcomes.push({ jobId: job.id, copies, reason, ok: false, error: errorMessage(err) });
        }
      }
    } finally {
      reprintBusyRef.current = false;
      setReprintBusy(false);
      setReprintOutcomes(outcomes);
      fleetResource.refresh();

      const failedTargets = retainFailedReprintTargets(targets, outcomes);
      const summary = summarizeReprintResults(outcomes);
      if (failedTargets.length === 0) {
        const stations = reprintStationNames.join(', ');
        setNotice({
          tone: 'success',
          message:
            targets.length === 1
              ? formatMsg(t('control.jobs.reprintSuccessSingle'), {
                  id: shortJobId(targets[0]?.id ?? ''),
                  station: stations,
                })
              : formatMsg(t('control.jobs.reprintSuccessBatch'), {
                  count: targets.length,
                  station: stations,
                }),
        });
        setReprintTargets([]);
        setSelectedJobIds([]);
        setReprintReason('');
        setReprintReasonTouched(false);
        setReprintCopies(1);
        setReprintCopiesConfirmed(false);
        setReprintConfirmed(false);
        // Every job is accounted for, so there is no open result to review.
        setReprintOutcomes(null);
      } else {
        // Partial failure keeps the dialog open on the jobs that did not print.
        // The printed ones stay in the results list above the fields.
        setReprintTargets(failedTargets);
        setSelectedJobIds(failedTargets.map((job) => job.id));
        // A retry is another physical copy: the operator re-acknowledges it.
        setReprintConfirmed(false);
        setReprintCopiesConfirmed(false);
        setNotice({
          tone: 'error',
          message: formatMsg(t('control.jobs.reprintPartialFailedNotice'), {
            sent: summary.succeeded,
            failed: summary.failed,
          }),
        });
      }
    }
  };

  const groupOptions = useMemo<Array<{ value: JobGroupBy; label: string }>>(() => {
    const options: Array<{ value: JobGroupBy; label: string }> = [
      { value: 'none', label: t('control.jobs.groupNone') },
      { value: 'date', label: t('control.jobs.groupDate') },
      { value: 'status', label: t('control.jobs.groupStatus') },
      { value: 'template', label: t('control.jobs.groupTemplate') },
      { value: 'printer', label: t('control.jobs.groupPrinter') },
      { value: 'source', label: t('control.jobs.groupSource') },
    ];
    for (const key of filterablePayloadKeys) {
      options.push({
        value: `key:${key}`,
        label: formatMsg(t('control.jobs.groupKeyPrefix'), {
          key: formatPayloadKeyLabel(key, payloadKeyLabels, { includeRawKey: true }),
        }),
      });
    }
    return options;
  }, [filterablePayloadKeys, payloadKeyLabels, t]);

  const groupByLabel = groupOptions.find((option) => option.value === groupBy)?.label ?? '';

  const hasCustomDate = dateFrom !== '' || dateTo !== '';
  const hasDateCondition = hasCustomDate || datePreset !== 'all';
  const presetLabel = t(DATE_PRESETS.find((preset) => preset.value === datePreset)?.key ?? 'control.jobs.datePresetAll');
  const dateConditionValue = hasCustomDate
    ? formatMsg(t('control.jobs.filterDateRange'), {
        from: dateFrom ? formatPickerDate(dateFrom, locale) : '…',
        to: dateTo ? formatPickerDate(dateTo, locale) : '…',
      })
    : presetLabel;

  const advancedConditionCount =
    (hasCustomDate ? 1 : 0) + (groupBy !== 'none' ? 1 : 0) + keyFilters.length;

  const advancedToggleLabel = advancedOpen
    ? t('control.jobs.hideAdvancedFilters')
    : advancedConditionCount > 0
      ? formatMsg(t('control.jobs.advancedFiltersWithCount'), { count: advancedConditionCount })
      : t('control.jobs.advancedFilters');

  const searchCondition = jobSearch.trim()
    ? formatMsg(t('control.jobs.filterSearch'), { value: jobSearch.trim() })
    : '';
  const statusCondition =
    statusBucket !== 'ALL'
      ? formatMsg(t('control.jobs.filterStatus'), { value: statusBucketLabel(t, statusBucket) })
      : '';
  const dateCondition = hasDateCondition
    ? formatMsg(t('control.jobs.filterDate'), { value: dateConditionValue })
    : '';
  const groupCondition =
    groupBy !== 'none' ? formatMsg(t('control.jobs.filterGroup'), { value: groupByLabel }) : '';
  const keyConditions = keyFilters.map((filter) => ({
    key: filter.key,
    value: filter.value,
    label: formatMsg(t('control.jobs.filterKey'), {
      key: formatPayloadKeyLabel(filter.key, payloadKeyLabels),
      value: filter.value,
    }),
  }));
  const mappedKeyCount =
    Object.keys(payloadKeyLabels).length + Object.keys(columnLabels).length;
  const keyLabelsButtonLabel =
    mappedKeyCount > 0
      ? formatMsg(t('control.jobs.keyLabelsButtonWithCount'), { count: mappedKeyCount })
      : t('control.jobs.keyLabelsButton');
  /**
   * Excluding the technical fields changes what a search means, so it is a
   * condition like any other: visible while it is on, removable in one click.
   */
  const technicalCondition = searchTechnical ? '' : t('control.jobs.filterNoTechnical');
  const statusFilterCondition =
    statusFilter !== 'ALL' ? formatMsg(t('control.jobs.filterExactStatus'), { value: statusFilter }) : '';
  const outcomeCondition =
    outcomeFilter === 'ALL'
      ? ''
      : outcomeFilter === 'AWAITING'
        ? t('control.jobs.filterOutcomeAwaiting')
        : formatMsg(t('control.jobs.filterOutcome'), {
            value:
              outcomeFilter === 'PRINTED'
                ? t('control.jobs.outcomePrinted')
                : t('control.jobs.outcomeNotPrinted'),
          });
  const hasActiveConditions = Boolean(
    searchCondition ||
      statusCondition ||
      statusFilterCondition ||
      outcomeCondition ||
      dateCondition ||
      groupCondition ||
      technicalCondition ||
      keyConditions.length > 0,
  );
  const removeLabel = (condition: string) =>
    formatMsg(t('control.jobs.removeFilter'), { filter: condition });

  const selectedCount = selectedJobIds.length;
  const selectedJobs = useMemo(
    () => visibleJobs.filter((job) => selectedJobIds.includes(job.id)),
    [visibleJobs, selectedJobIds],
  );
  /**
   * Only the selected rows that still need a human. Selecting a printed row and
   * acknowledging it would be a no-op that still wrote an audit record, so the
   * bulk action counts what it can actually clear.
   */
  const reviewableSelectedJobs = useMemo(
    () => selectedJobs.filter(needsReview),
    [selectedJobs, needsReview],
  );
  /**
   * The other half of the same bar: rows that carry an acknowledgement and can
   * have it taken back. Selecting a batch and clearing it is the mistake this
   * exists to make cheap to undo.
   */
  const acknowledgedSelectedJobs = useMemo(
    () => selectedJobs.filter((job) => Boolean(job.reviewedAt)),
    [selectedJobs],
  );

  /**
   * The bar reports its own wrapped height; the list reserves exactly that much.
   * See `SelectionBar` for why it is measured rather than tokenised.
   */
  const [selectionBarHeight, setSelectionBarHeight] = useState(0);
  const handleSelectionBarHeight = useCallback((height: number) => {
    setSelectionBarHeight((previous) => (previous === height ? previous : height));
  }, []);

  const drawerJob = useMemo(
    () => (drawerJobId ? scopeJobs.find((job) => job.id === drawerJobId) ?? null : null),
    [drawerJobId, scopeJobs],
  );
  const previewJob = useMemo(
    () =>
      previewTarget
        ? scopeJobs.find(
            (job) => job.id === previewTarget.id && job.deviceId === previewTarget.deviceId,
          ) ?? null
        : null,
    [previewTarget, scopeJobs],
  );
  const loadControlJobPreview = useCallback(
    (job: ControlSyncedJobItem) =>
      apiFetch<JobPaperPreviewData>(
        `/v1/control/devices/${encodeURIComponent(job.deviceId)}/jobs/${encodeURIComponent(job.id)}/preview`,
      ),
    [],
  );
  const onlineDeviceCount = devices.filter((device) => device.connectionState === 'ONLINE').length;
  const allStationsTone: StatusTone =
    devices.length === 0
      ? 'unknown'
      : onlineDeviceCount === devices.length
        ? 'ok'
        : onlineDeviceCount === 0
          ? 'down'
          : 'busy';

  const totalJobCount = devices.reduce((total, device) => total + device.jobs.length, 0);

  const pageDescription = selectedDevice
    ? formatMsg(t('control.jobs.stationSubtitle'), { name: stationTitle(selectedDevice) })
    : t('control.jobs.description');

  const defaultJobColumnLabel = (id: JobColumnId): string => {
    switch (id) {
      case 'job':
        return t('control.jobs.colJob');
      case 'destination':
        return t('control.jobs.colDestination');
      case 'station':
        return t('control.jobs.colStation');
      case 'status':
        return t('control.jobs.colStatus');
      case 'received':
        return t('control.jobs.colReceived');
      case 'copies':
        return t('control.jobs.detailCopies');
      case 'template':
        return t('control.jobs.detailTemplate');
      case 'source':
        return t('control.jobs.detailSource');
      case 'runner':
        return t('control.jobs.detailRunner');
      case 'error':
        return t('control.jobs.detailErrorCode');
      case 'actions':
        return t('control.jobs.colActions');
    }
  };

  const jobColumnLabel = (id: JobColumnId): string =>
    formatBuiltinColumnLabel(id, defaultJobColumnLabel(id), columnLabels);

  const builtinColumnChoices = useMemo(
    () =>
      JOB_COLUMN_ORDER.map((id) => ({
        id,
        defaultLabel: defaultJobColumnLabel(id),
      })),
    [t],
  );

  const emptyCell = (
    <Text size="label" tone="muted">
      —
    </Text>
  );

  /** A matched value, short enough for a row: enough to recognise, not a dump. */
  const shorten = (value: string, max = 48): string =>
    value.length <= max ? value : `${value.slice(0, max - 1)}…`;

  /** How one hidden search hit is named, e.g. "Template · PATIENT_LABEL". */
  const formatSearchMatch = (match: JobSearchMatch): string => {
    const value = shorten(match.value);
    switch (match.field) {
      case 'incoming-key':
        return `${t('control.jobs.detailIncomingData')} · ${
          match.key ? formatPayloadKeyLabel(match.key, payloadKeyLabels) : ''
        }`;
      case 'incoming-value':
        return `${t('control.jobs.detailIncomingData')} · ${
          match.key ? formatPayloadKeyLabel(match.key, payloadKeyLabels) : ''
        } = ${value}`;
      case 'technical':
        return t('control.jobs.detailTechnical');
      case 'reference':
        return `${t('control.jobs.colJob')} · ${value}`;
      case 'status':
        return `${t('control.jobs.colStatus')} · ${value}`;
      case 'destination':
        return `${t('control.jobs.colDestination')} · ${value}`;
      case 'template':
        return `${t('control.jobs.detailTemplate')} · ${value}`;
      case 'source':
        return `${t('control.jobs.detailSource')} · ${value}`;
      case 'runner':
        return `${t('control.jobs.detailRunner')} · ${value}`;
      case 'error':
        return `${t('control.jobs.detailErrorCode')} · ${value}`;
      case 'station':
        return `${t('control.jobs.colStation')} · ${value}`;
    }
  };

  /**
   * The per-row explanation. Two hits is the useful maximum: the operator needs to
   * recognise the match, not to read the whole list of fields it appeared in.
   */
  const renderRowHint = (job: ControlSyncedJobItem): ReactNode => {
    const matches = searchHints.get(job.id);
    if (!matches || matches.length === 0) return null;
    return (
      <Text size="label" tone="muted" wrap className="wcj-search-match">
        {formatMsg(t('control.jobs.searchMatchLabel'), {
          detail: matches.slice(0, 2).map(formatSearchMatch).join(' · '),
        })}
      </Text>
    );
  };

  /** The hint rides with the reference when it is on screen, else the first column. */
  const hintColumnId = visibleColumnIdSet.has('job') ? 'job' : visibleColumns[0]?.id;

  /**
   * One cell per visible column. The optional columns are the only place a job
   * value can be blank; they render an em dash rather than an empty cell so a
   * column never looks broken.
   */
  const renderJobCell = (job: ControlSyncedJobItem, column: JobTableView): ReactNode => {
    if (column.kind === 'payload') {
      const payload = extractJobPayload(job);
      const value = resolvePayloadValueForKey(payload, column.key);
      return value ? (
        <Mono size="label" wrap className="wcj-payload-cell" title={value}>
          {value}
        </Mono>
      ) : (
        emptyCell
      );
    }
    switch (column.id) {
      case 'job':
        return (
          <Mono size="label" weight="semibold" wrap title={job.requestId || job.id}>
            {job.requestId || job.id}
          </Mono>
        );
      case 'destination':
        return (
          <Stack gap="xs">
            <Mono size="label" wrap>
              {job.printerCode || job.printerId}
            </Mono>
            {showStationInDestination && (
              <Text size="label" tone="muted" wrap>
                {stationNameFor(job.deviceId)}
              </Text>
            )}
          </Stack>
        );
      case 'station':
        return (
          <Text size="label" wrap>
            {stationNameFor(job.deviceId)}
          </Text>
        );
      case 'status': {
        const verdict = getJobVerdict(job.status);
        return (
          <Stack gap="xs">
            <StatusBadge status={job.status} size="sm" />
            {jobNeedsAttention(job.status) && (
              <Text size="label" tone="muted" wrap>
                {t(verdictHeadlineKey(verdict))}
              </Text>
            )}
            {job.reviewedAt && (
              /* The move, not a relabelled job: the status stays the station's own
                 word and this line says what the operator confirmed on top of it. */
              <Text size="label" tone="muted" wrap>
                {job.reviewedOutcome
                  ? formatMsg(t('control.jobs.resolvedTransitionShort'), {
                      from: job.status,
                      to:
                        job.reviewedOutcome === 'PRINTED'
                          ? t('control.jobs.outcomePrinted')
                          : t('control.jobs.outcomeNotPrinted'),
                    })
                  : t('control.jobs.reviewedLabel')}
              </Text>
            )}
          </Stack>
        );
      }
      case 'received':
        return (
          <Text size="label" tone="muted" title={job.createdAt}>
            {formatCreatedAt(job.createdAt)}
          </Text>
        );
      case 'copies':
        return <Text size="label">{job.copies}</Text>;
      case 'template': {
        const template = job.resolvedTemplateCode || job.templateCode;
        return template ? (
          <Mono size="label" wrap>
            {template}
          </Mono>
        ) : (
          emptyCell
        );
      }
      case 'source':
        return job.sourceSystem ? (
          <Mono size="label" wrap>
            {job.sourceSystem}
          </Mono>
        ) : (
          emptyCell
        );
      case 'runner':
        return job.runnerId ? (
          <Mono size="label" wrap>
            {job.runnerId}
          </Mono>
        ) : (
          emptyCell
        );
      case 'error':
        return job.errorCode ? (
          <Text size="label" tone="danger" title={job.errorMessage}>
            {job.errorCode}
          </Text>
        ) : (
          emptyCell
        );
      case 'actions':
        return (
          <Inline gap="xs">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setPreviewTarget({ id: job.id, deviceId: job.deviceId })}
            >
              {t('control.jobs.previewPaper')}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setDrawerJobId(job.id)}>
              {t('control.jobs.viewJob')}
            </Button>
          </Inline>
        );
    }
  };

  const hasCustomWidths = Object.keys(columnWidths).length > 0;
  const tableClassName = `wcj-jobs-table${hasCustomWidths ? ' wcj-jobs-table--fixed' : ''}`;

  /** Localized column list plus the one adapter the table needs. */
  const columnViews = useMemo<JobTableView[]>(
    () =>
      visibleColumns.map((column) =>
        column.kind === 'payload'
          ? {
              id: column.id,
              kind: 'payload' as const,
              key: column.key,
              label: formatPayloadKeyLabel(column.key, payloadKeyLabels),
            }
          : { id: column.id, kind: 'builtin' as const, label: jobColumnLabel(column.id) },
      ),
    [visibleColumns, payloadKeyLabels, columnLabels, t],
  );

  const resizer: JobTableResizer = {
    onStart: beginColumnResize,
    onMove: moveColumnResize,
    onEnd: endColumnResize,
    onReset: resetColumnWidth,
    onNudge: nudgeColumn,
  };

  return (
    <PageLayout
      density="compact"
      width="full"
      title={t('control.jobs.title')}
      description={pageDescription}
    >
      <Stack gap="lg">
        {notice && (
          <Alert tone={notice.tone} onDismiss={() => setNotice(null)} dismissLabel={t('common.close')}>
            {notice.message}
          </Alert>
        )}

        {fleetResource.error != null && fleet != null && (
          <ErrorBanner error={fleetResource.error} onRetry={fleetResource.refresh} />
        )}

        {fleetResource.loading && !fleet ? (
          <LoadingState />
        ) : fleetResource.error != null && !fleet ? (
          <ErrorState
            error={fleetResource.error}
            title={t('control.jobs.loadFailed')}
            onRetry={fleetResource.refresh}
          />
        ) : selectedDeviceId && !selectedDevice ? (
          <EmptyState
            title={formatMsg(t('control.jobs.stationNotFound'), { id: selectedDeviceId })}
            action={
              <Button variant="primary" onClick={goOverview}>
                {t('control.jobs.backToOverview')}
              </Button>
            }
          />
        ) : (
          <>
            {/* Station bar: the page's only action row. */}
            <Panel padding="md" aria-label={t('control.jobs.stationBarLabel')}>
              <Inline gap="md">
                <SelectFilter
                  label={t('control.jobs.stationBarLabel')}
                  value={selectedDeviceId}
                  onValueChange={openStation}
                >
                  <option value="">
                    {formatMsg(t('control.jobs.allStationsWithCount'), { count: totalJobCount })}
                  </option>
                  {devices.map((device) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {formatMsg(t('control.jobs.stationOption'), {
                        name: stationTitle(device),
                        count: device.jobs.length,
                      })}
                    </option>
                  ))}
                </SelectFilter>

                {selectedDevice ? (
                  <>
                    <StatusIndicator
                      condition={selectedDevice.connectionState}
                      tone={selectedDevice.connectionState === 'ONLINE' ? 'ok' : 'down'}
                    >
                      {selectedDevice.connectionState === 'ONLINE'
                        ? t('control.jobs.connectionOnline')
                        : t('control.jobs.connectionOffline')}
                    </StatusIndicator>
                    {selectedDevice.appVersion && (
                      <Mono size="label" tone="muted" wrap>
                        v{selectedDevice.appVersion}
                      </Mono>
                    )}
                  </>
                ) : (
                  <StatusIndicator condition="all-stations" tone={allStationsTone}>
                    {formatMsg(t('control.jobs.stationSummary'), {
                      online: onlineDeviceCount,
                      total: devices.length,
                    })}
                  </StatusIndicator>
                )}

                <Freshness
                  lastSuccessAt={fleetResource.lastSuccessAt}
                  stale={fleetResource.stale}
                  refreshing={fleetResource.refreshing}
                  paused={fleetResource.paused}
                  onRefresh={fleetResource.refresh}
                />

                <Button variant="primary" busy={syncing} onClick={handleSync}>
                  {syncLabel}
                </Button>
                <Button variant="secondary" onClick={() => navigate('/control/devices')}>
                  {t('control.jobs.manageDevices')}
                </Button>
                <Button variant="secondary" onClick={() => setColumnsOpen(true)}>
                  {t('control.jobs.columnsButton')}
                </Button>
                {/*
                  Cinema controls are one group: they configure the wall board
                  and never change this page's own list, so they sit inside a
                  hairline frame instead of reading as two more page actions.
                */}
                <div
                  className="wcj-cinema-group"
                  role="group"
                  aria-label={t('control.cinema.groupLabel')}
                >
                  <Button variant="secondary" onClick={() => setFieldsOpen(true)}>
                    {t('control.cinema.fieldsButton')}
                  </Button>
                  <Button variant="secondary" onClick={openCinema}>
                    {t('control.cinema.enter')}
                  </Button>
                </div>
              </Inline>
            </Panel>

            {devices.length === 0 ? (
              <EmptyState
                title={t('control.jobs.noStations')}
                hint={t('control.jobs.noStationsHint')}
                action={
                  <Button variant="primary" busy={syncing} onClick={handleSync}>
                    {t('control.jobs.syncAll')}
                  </Button>
                }
              />
            ) : (
              <>
                {/* Compact real-time pipeline strip kept single-band so the first table row stays above the fold at 1024x768 */}
                {spotlightJob && (
                  <div className="wcj-live-strip" role="region" aria-label={t('control.jobs.spotlight.label')}>
                    <div className="wcj-live-strip__identity">
                      <span className="wcj-live-strip__title">{t('control.jobs.spotlight.label')}</span>
                      <StatusBadge status={spotlightJob.status} size="sm" />
                      <span className="wcj-live-strip__meta">
                        {`${spotlightStationLabel} · ${spotlightJob.requestId || spotlightJob.id} · ${spotlightJob.printerCode || spotlightJob.printerId}`}
                      </span>
                    </div>
                    <div className="wcj-live-strip__track">
                      <JobFlowTrack status={spotlightJob.status} surface="light" />
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setDrawerJobId(spotlightJob.id)}
                    >
                      {t('control.jobs.spotlight.inspect')}
                    </Button>
                  </div>
                )}

                {/* Status counts: the bucket is applied after the counts. */}
                <Toolbar label={t('control.jobs.countsLabel')}>
                  {(['ALL', 'NEEDS_REVIEW', 'IN_PROGRESS', 'PRINTED'] as StatusBucket[]).map(
                    (bucket) => (
                      <Chip
                        key={bucket}
                        selected={statusBucket === bucket}
                        onClick={() => selectStatusBucket(bucket)}
                      >
                        {statusBucketLabel(t, bucket)} ({bucketCounts[bucket]})
                      </Chip>
                    ),
                  )}
                  {bucketCounts.OTHER > 0 && (
                    <Chip
                      selected={statusBucket === 'OTHER'}
                      onClick={() => selectStatusBucket('OTHER')}
                    >
                      {t('control.jobs.countOther')} ({bucketCounts.OTHER})
                    </Chip>
                  )}
                  {counts.needsReview > 0 &&
                    groupBy === 'none' &&
                    statusBucket === 'ALL' &&
                    jobSort === 'attention' && (
                    <Text size="label" tone="muted">
                      {t('control.jobs.needsReviewFirstHint')}
                    </Text>
                  )}
                </Toolbar>

                {/* Sort, search and common dates. */}
                <Inline gap="sm">
                  <SelectFilter
                    hideLabel
                    label={t('control.jobs.sortLabel')}
                    value={jobSort}
                    onValueChange={(value) => setJobSort(value as JobSortMode)}
                  >
                    <option value="attention">{t('control.jobs.sortAttention')}</option>
                    <option value="newest">{t('control.jobs.sortNewest')}</option>
                    <option value="oldest">{t('control.jobs.sortOldest')}</option>
                  </SelectFilter>
                  <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                    <SearchField
                      label={t('control.jobs.searchLabel')}
                      placeholder={t('control.jobs.searchPlaceholder')}
                      value={jobSearch}
                      onValueChange={setJobSearch}
                    />
                  </div>
                  {DATE_PRESETS.map((preset) => (
                    <Chip
                      key={preset.value}
                      selected={
                        !hasCustomDate &&
                        (preset.value === 'all' ? datePreset === 'all' : datePreset === preset.value)
                      }
                      onClick={() => handleDatePreset(preset.value)}
                    >
                      {t(preset.key)}
                    </Chip>
                  ))}
                  {/* Acknowledged outcomes cut across the status buckets, so this
                      toggle lives with the filters, not in the "filter by status"
                      toolbar where it would read as a fifth bucket. It only
                      exists while the scope carries acknowledgements. */}
                  {reviewedCount > 0 && (
                    <Chip selected={reviewedOnly} onClick={toggleReviewedOnly}>
                      {formatMsg(t('control.jobs.reviewedOnly'), { count: reviewedCount })}
                    </Chip>
                  )}
                  <Button
                    variant="secondary"
                    aria-expanded={advancedOpen}
                    aria-controls={advancedPanelId}
                    onClick={() => setAdvancedOpen((previous) => !previous)}
                  >
                    {advancedToggleLabel}
                  </Button>
                  {/* Widths are per-visit, so the only way back from a mangled
                      table is this button or a reload. It appears once the
                      operator has actually resized something. */}
                  {hasCustomWidths && (
                    <Button variant="ghost" onClick={() => setColumnWidths({})}>
                      {t('control.jobs.widthsReset')}
                    </Button>
                  )}
                </Inline>

                {/* A search can match data the table is not showing. Saying so once,
                    above the rows, keeps every such row from looking like a bug. */}
                {searchHints.size > 0 && (
                  <Text size="label" tone="muted">
                    {formatMsg(t('control.jobs.searchHiddenHint'), { count: searchHints.size })}
                  </Text>
                )}

                {/* Advanced panel: custom dates, grouping and payload filters live only here. */}
                {advancedOpen && (
                  <Panel
                    id={advancedPanelId}
                    tone="subtle"
                    padding="md"
                    title={t('control.jobs.advancedTitle')}
                    description={t('control.jobs.advancedHint')}
                  >
                    <Stack gap="md">
                      <Grid columns={3} gap="md">
                        <FormField label={t('control.jobs.outcomeLabel')}>
                          {(control) => (
                            <Select
                              {...control}
                              value={outcomeFilter}
                              onChange={(event) =>
                                setOutcomeFilter(event.target.value as typeof outcomeFilter)
                              }
                            >
                              <option value="ALL">{t('control.jobs.outcomeAll')}</option>
                              <option value="AWAITING">{t('control.jobs.outcomeAwaiting')}</option>
                              <option value="PRINTED">{t('control.jobs.outcomePrinted')}</option>
                              <option value="NOT_PRINTED">
                                {t('control.jobs.outcomeNotPrinted')}
                              </option>
                            </Select>
                          )}
                        </FormField>
                        <FormField label={t('control.jobs.exactStatusLabel')}>
                          {(control) => (
                            <Select
                              {...control}
                              value={statusFilter}
                              onChange={(event) =>
                                setStatusFilter(event.target.value as JobStatus | 'ALL')
                              }
                            >
                              <option value="ALL">{t('control.jobs.exactStatusAll')}</option>
                              {JOB_STATUSES.map((status) => (
                                <option key={status} value={status}>
                                  {status}
                                </option>
                              ))}
                            </Select>
                          )}
                        </FormField>
                        <FormField
                          label={t('control.jobs.dateFromLabel')}
                          hint={t('control.jobs.dateFromHint')}
                        >
                          {(control) => (
                            <DatePicker
                              {...control}
                              locale={locale}
                              value={dateFrom}
                              max={dateTo || undefined}
                              labels={jobDatePickerLabels(t, t('control.jobs.dateFromLabel'))}
                              onChange={(next) => {
                                setDateFrom(next);
                                if (next) setDatePreset('all');
                              }}
                            />
                          )}
                        </FormField>
                        <FormField
                          label={t('control.jobs.dateToLabel')}
                          hint={t('control.jobs.dateToHint')}
                        >
                          {(control) => (
                            <DatePicker
                              {...control}
                              locale={locale}
                              value={dateTo}
                              min={dateFrom || undefined}
                              labels={jobDatePickerLabels(t, t('control.jobs.dateToLabel'))}
                              onChange={(next) => {
                                setDateTo(next);
                                if (next) setDatePreset('all');
                              }}
                            />
                          )}
                        </FormField>
                        <FormField label={t('control.jobs.groupByLabel')}>
                          {(control) => (
                            <Select
                              {...control}
                              value={groupBy}
                              onChange={(event) => setGroupBy(event.target.value as JobGroupBy)}
                            >
                              {groupOptions.map((option) => (
                                <option key={option.value} value={option.value}>
                                  {option.label}
                                </option>
                              ))}
                            </Select>
                          )}
                        </FormField>
                      </Grid>

                      {/* The technical fields are worth searching for support, but they
                          are also what makes a short word match rows that look
                          unrelated, so the operator decides. */}
                      <Checkbox
                        label={t('control.jobs.searchTechnicalLabel')}
                        description={t('control.jobs.searchTechnicalHint')}
                        checked={searchTechnical}
                        onChange={(event) => setSearchTechnical(event.target.checked)}
                      />

                      {filterablePayloadKeys.length > 0 && (
                        <Grid columns={3} gap="md">
                          <FormField label={t('control.jobs.keyFilterKeyLabel')}>
                            {(control) => (
                              <Select
                                {...control}
                                value={pendingKey}
                                onChange={(event) => {
                                  setPendingKey(event.target.value);
                                  setPendingValue('');
                                }}
                              >
                                <option value="">{t('control.jobs.keyFilterKeyPlaceholder')}</option>
                                {filterablePayloadKeys.map((key) => (
                                  <option key={key} value={key}>
                                    {formatPayloadKeyLabel(key, payloadKeyLabels, {
                                      includeRawKey: true,
                                    })}
                                  </option>
                                ))}
                              </Select>
                            )}
                          </FormField>
                          <FormField label={t('control.jobs.keyFilterValueLabel')}>
                            {(control) => (
                              <Select
                                {...control}
                                value=""
                                disabled={!pendingKey || suggestedPayloadValueCounts.length === 0}
                                onChange={(event) => handlePickPayloadValue(event.target.value)}
                              >
                                <option value="">
                                  {formatMsg(t('control.jobs.keyFilterPickValuePlaceholder'), {
                                    count: suggestedPayloadValueCounts.length,
                                  })}
                                </option>
                                {suggestedPayloadValueCounts.map((entry) => (
                                  <option key={entry.value} value={entry.value}>
                                    {entry.value} ({entry.count})
                                  </option>
                                ))}
                              </Select>
                            )}
                          </FormField>
                          <FormField label={t('control.jobs.keyFilterValueLabel')}>
                            {(control) => (
                              <>
                                <Input
                                  {...control}
                                  list={valueListId}
                                  placeholder={t('control.jobs.keyFilterValuePlaceholder')}
                                  value={pendingValue}
                                  disabled={!pendingKey}
                                  onChange={(event) => setPendingValue(event.target.value)}
                                  onKeyDown={(event) => {
                                    if (event.key === 'Enter') {
                                      event.preventDefault();
                                      handleAddKeyFilter();
                                    }
                                  }}
                                />
                                <datalist id={valueListId}>
                                  {suggestedPayloadValueCounts.map((entry) => (
                                    <option key={entry.value} value={entry.value} />
                                  ))}
                                </datalist>
                              </>
                            )}
                          </FormField>
                        </Grid>
                      )}

                      <Inline gap="sm">
                        {filterablePayloadKeys.length > 0 && (
                          <Button
                            variant="secondary"
                            disabled={!pendingKey || !pendingValue.trim()}
                            onClick={handleAddKeyFilter}
                          >
                            {t('control.jobs.addKeyFilter')}
                          </Button>
                        )}
                        <Button variant="secondary" onClick={() => setKeyLabelsOpen(true)}>
                          {keyLabelsButtonLabel}
                        </Button>
                      </Inline>
                    </Stack>
                  </Panel>
                )}

                {/* Every active condition is visible and removable on its own. */}
                {hasActiveConditions && (
                  <Toolbar label={t('control.jobs.activeFiltersLabel')}>
                    <Text size="label" tone="muted">
                      {t('control.jobs.activeFiltersLabel')}
                    </Text>
                    {searchCondition && (
                      <Chip aria-label={removeLabel(searchCondition)} onClick={() => setJobSearch('')}>
                        {searchCondition}
                        <span aria-hidden="true">{' ×'}</span>
                      </Chip>
                    )}
                    {statusCondition && (
                      <Chip
                        aria-label={removeLabel(statusCondition)}
                        onClick={() => setStatusBucket('ALL')}
                      >
                        {statusCondition}
                        <span aria-hidden="true">{' ×'}</span>
                      </Chip>
                    )}
                    {dateCondition && (
                      <Chip
                        aria-label={removeLabel(dateCondition)}
                        onClick={() => {
                          setDatePreset('all');
                          setDateFrom('');
                          setDateTo('');
                        }}
                      >
                        {dateCondition}
                        <span aria-hidden="true">{' ×'}</span>
                      </Chip>
                    )}
                    {groupCondition && (
                      <Chip aria-label={removeLabel(groupCondition)} onClick={() => setGroupBy('none')}>
                        {groupCondition}
                        <span aria-hidden="true">{' ×'}</span>
                      </Chip>
                    )}
                    {statusFilterCondition && (
                      <Chip
                        aria-label={removeLabel(statusFilterCondition)}
                        onClick={() => setStatusFilter('ALL')}
                      >
                        {statusFilterCondition}
                        <span aria-hidden="true">{' ×'}</span>
                      </Chip>
                    )}
                    {outcomeCondition && (
                      <Chip
                        aria-label={removeLabel(outcomeCondition)}
                        onClick={() => setOutcomeFilter('ALL')}
                      >
                        {outcomeCondition}
                        <span aria-hidden="true">{' ×'}</span>
                      </Chip>
                    )}
                    {technicalCondition && (
                      <Chip
                        aria-label={removeLabel(technicalCondition)}
                        onClick={() => setSearchTechnical(true)}
                      >
                        {technicalCondition}
                        <span aria-hidden="true">{' ×'}</span>
                      </Chip>
                    )}
                    {keyConditions.map((condition) => (
                      <Chip
                        key={`key:${condition.key}`}
                        aria-label={removeLabel(condition.label)}
                        onClick={() =>
                          setKeyFilters((previous) =>
                            previous.filter(
                              (filter) =>
                                !(
                                  filter.key === condition.key &&
                                  filter.value === condition.value
                                ),
                            ),
                          )
                        }
                      >
                        {condition.label}
                        <span aria-hidden="true">{' ×'}</span>
                      </Chip>
                    ))}
                    <Button size="sm" variant="ghost" onClick={clearAllFilters}>
                      {t('control.jobs.clearAllFilters')}
                    </Button>
                  </Toolbar>
                )}

                {/*
                  Batch bar: job:retry and a non-empty selection, in any scope.
                  It is fixed to the viewport bottom so the reprint action is
                  visible the moment a row is checked, even after scrolling.
                */}
                {canSelectRows && selectedCount > 0 && (
                  <SelectionBar
                    selectedCount={selectedCount}
                    reviewableCount={reviewableSelectedJobs.length}
                    acknowledgedCount={acknowledgedSelectedJobs.length}
                    busy={bulkReviewBusy}
                    onClear={() => setSelectedJobIds([])}
                    onMarkReviewed={() => void handleBulkReview(reviewableSelectedJobs, true)}
                    onUndoReview={() => void handleBulkReview(acknowledgedSelectedJobs, false)}
                    onReprint={() => openReprintDialog(selectedJobs)}
                    onHeightChange={handleSelectionBarHeight}
                  />
                )}

                {visibleJobs.length === 0 ? (
                  scopeJobs.length === 0 ? (
                    <EmptyState
                      title={t('control.jobs.emptyNoJobsTitle')}
                      hint={t('control.jobs.emptyNoJobsHint')}
                      action={
                        <Button variant="primary" busy={syncing} onClick={handleSync}>
                          {syncLabel}
                        </Button>
                      }
                    />
                  ) : (
                    <EmptyState
                      title={t('control.jobs.emptyNoMatchTitle')}
                      hint={t('control.jobs.emptyNoMatchHint')}
                      action={
                        <Button variant="secondary" onClick={clearAllFilters}>
                          {t('control.jobs.clearAllFilters')}
                        </Button>
                      }
                    />
                  )
                ) : groupBy === 'none' ? (
                  <Stack gap="sm">
                    <Panel padding="none">
                      <DataTable
                        label={t('control.jobs.tableLabel')}
                        className={tableClassName}
                        responsive
                      >
                        <JobTable
                          groupLabel={t('control.jobs.tableLabel')}
                          columns={columnViews}
                          rows={pagedVisibleJobs}
                          columnWidths={columnWidths}
                          selectable={canSelectRows}
                          selectedIds={selectedJobIds}
                          onToggleRow={toggleJobSelection}
                          onToggleAll={toggleSelectionFor}
                          renderCell={renderJobCell}
                          renderRowHint={renderRowHint}
                          hintColumnId={hintColumnId}
                          resizer={resizer}
                        />
                      </DataTable>
                    </Panel>
                    {totalPages > 1 && (
                      <Pagination
                        ariaLabel={t('page.jobQueue.pagination')}
                        page={currentPage}
                        totalPages={totalPages}
                        previousLabel={t('page.jobQueue.previous')}
                        nextLabel={t('page.jobQueue.next')}
                        status={formatMsg(t('page.jobQueue.pageOf'), {
                          page: currentPage,
                          total: totalPages,
                        })}
                        onPrevious={() => setPage(Math.max(1, currentPage - 1))}
                        onNext={() => setPage(Math.min(totalPages, currentPage + 1))}
                      />
                    )}
                  </Stack>
                ) : (
                  <Stack gap="lg">
                    {groupedJobs.map((group) => (
                      <Stack key={group.groupKey} gap="xs">
                        <Inline gap="sm">
                          <Text weight="semibold" wrap>
                            {group.groupLabel}
                          </Text>
                          <Text size="label" tone="muted">
                            {formatMsg(t('control.jobs.groupSummary'), { total: group.totalCount })}
                          </Text>
                        </Inline>
                        <Panel padding="none">
                          <DataTable
                            label={group.groupLabel}
                            className={tableClassName}
                            responsive
                          >
                          <JobTable
                            groupLabel={group.groupLabel}
                            columns={columnViews}
                            rows={group.jobs}
                            columnWidths={columnWidths}
                            selectable={canSelectRows}
                            selectedIds={selectedJobIds}
                            onToggleRow={toggleJobSelection}
                            onToggleAll={toggleSelectionFor}
                            renderCell={renderJobCell}
                            renderRowHint={renderRowHint}
                            hintColumnId={hintColumnId}
                            resizer={resizer}
                          />
                          </DataTable>
                        </Panel>
                      </Stack>
                    ))}
                  </Stack>
                )}
              </>
            )}
          </>
        )}
        {canSelectRows && selectedCount > 0 && (
          <div
            className="wcj-selection-spacer"
            aria-hidden="true"
            // Measured, not tokenised: the bar's height is a runtime fact (how many
            // actions wrapped), and this is the space it must not cover.
            style={
              selectionBarHeight > 0
                ? { height: `${Math.ceil(selectionBarHeight + 8)}px` }
                : undefined
            }
          />
        )}
      </Stack>

      {/* Job summary drawer: short answer first, evidence collapsed. */}
      <JobDetailDrawer
        job={drawerJob}
        stationName={drawerJob ? stationNameFor(drawerJob.deviceId) : ''}
        canReprint={canReprint}
        reviewBusy={drawerJob !== null && reviewBusyJobId === drawerJob.id}
        keyLabels={payloadKeyLabels}
        onClose={() => setDrawerJobId(null)}
        onPreviewPaper={(job) => {
          setDrawerJobId(null);
          setPreviewTarget({ id: job.id, deviceId: job.deviceId });
        }}
        onToggleReview={(job) => void handleReview(job, !job.reviewedAt)}
        onResolve={(job, outcome) => void handleReview(job, true, outcome)}
        onReprint={(job) => {
          setDrawerJobId(null);
          openReprintDialog([job]);
        }}
      />

      <JobPaperPreviewDialog<ControlSyncedJobItem>
        job={previewJob}
        stationName={previewJob ? stationNameFor(previewJob.deviceId) : ''}
        loadPreview={loadControlJobPreview}
        onClose={() => setPreviewTarget(null)}
      />

      {/* Reprint confirmation: never opened from a row, always explicit. */}
      <Dialog
        open={reprintTargets.length > 0}
        onClose={closeReprintDialog}
        title={
          reprintStationIds.length === 1
            ? formatMsg(t('control.jobs.reprintDialogTitle'), {
                name: reprintStationNames[0] ?? '',
              })
            : t('control.jobs.reprintDialogTitleGeneric')
        }
        closeLabel={t('common.close')}
        warning={
          hasUnknownOutcomeTarget
            ? t('control.jobs.reprintUnconfirmedWarning')
            : hasPrintedTarget
              ? t('control.jobs.reprintDuplicateWarning')
              : undefined
        }
        dismissOnBackdrop={false}
        footer={
          <>
            <Button variant="secondary" disabled={reprintBusy} onClick={closeReprintDialog}>
              {t('common.cancel')}
            </Button>
            <Button
              variant={hasUnknownOutcomeTarget || hasPrintedTarget ? 'danger' : 'primary'}
              busy={reprintBusy}
              busyLabel={t('control.jobs.reprintSubmitting')}
              disabled={!reprintCanSubmit}
              onClick={() => void handleSubmitReprint()}
            >
              {t('control.jobs.reprintSubmit')}
            </Button>
          </>
        }
      >
        <Stack gap="md">
          <Text size="body">
            {reprintTargets.length === 1
              ? formatMsg(t('control.jobs.reprintDialogSingleDesc'), {
                  id: reprintTargets[0]?.id ?? '',
                })
              : formatMsg(t('control.jobs.reprintDialogBatchDesc'), {
                  count: reprintTargets.length,
                })}
          </Text>
          {/*
            One row per target: short id, station status, destination and the
            copies it originally asked for. A batch can span stations, so no
            single destination line can stand in for all of them.
          */}
          <Stack gap="xs">
            <Text size="label" weight="semibold" tone="muted">
              {t('control.jobs.reprintTargetsLabel')}
            </Text>
            {reprintTargets.map((job) => (
              <Stack key={job.id} gap="xs">
                <Inline gap="sm">
                  <Mono>{shortJobId(job.id)}</Mono>
                  <StatusBadge status={job.status} size="sm" />
                  <Text wrap>
                    {formatMsg(t('control.jobs.destinationOnStation'), {
                      printer: job.printerCode || job.printerId,
                      station: stationNameFor(job.deviceId),
                    })}
                  </Text>
                </Inline>
                <Text size="label" tone="muted" wrap>
                  {formatMsg(t('control.jobs.reprintTargetCopies'), {
                    original: originalCopies(job),
                    planned: reprintCopiesPlanned,
                  })}
                </Text>
              </Stack>
            ))}
          </Stack>
          {reprintOutcomes && reprintSummary && !reprintSummary.allSucceeded && (
            <Alert tone="error" title={t('control.jobs.reprintResultsTitle')}>
              <Stack gap="xs">
                {reprintOutcomes.map((outcome) => (
                  <Inline key={outcome.jobId} gap="sm">
                    <Mono>{shortJobId(outcome.jobId)}</Mono>
                    {outcome.ok ? (
                      <Text>{t('control.jobs.reprintResultSent')}</Text>
                    ) : (
                      <Text tone="danger" wrap>
                        {formatMsg(t('control.jobs.reprintResultNotSent'), {
                          error: outcome.error ?? t('common.error'),
                        })}
                      </Text>
                    )}
                  </Inline>
                ))}
                <Text size="label" tone="muted" wrap>
                  {formatMsg(t('control.jobs.reprintResultsReason'), {
                    reason: reprintOutcomes[0]?.reason ?? reprintReason.trim(),
                  })}
                </Text>
              </Stack>
            </Alert>
          )}
          <FormField
            label={t('control.jobs.reprintCopiesLabel')}
            hint={t('control.jobs.reprintCopiesHint')}
          >
            {(control) => (
              <Input
                {...control}
                type="number"
                min={1}
                max={MAX_REPRINT_COPIES}
                value={reprintCopies}
                onChange={(event) => {
                  // Clamp in the state, not just the attribute: a typed 500
                  // must become 20 before it can reach the submit handler.
                  setReprintCopies(clampReprintCopies(event.target.value));
                  setReprintCopiesConfirmed(false);
                }}
              />
            )}
          </FormField>
          {reprintCopiesDeviationCount > 0 && (
            <Checkbox
              label={formatMsg(t('control.jobs.reprintCopiesConfirmLabel'), {
                count: reprintCopiesDeviationCount,
              })}
              checked={reprintCopiesConfirmed}
              onChange={(event) => setReprintCopiesConfirmed(event.target.checked)}
            />
          )}
          <FormField
            label={t('control.jobs.reprintReasonLabel')}
            required
            requiredLabel={t('common.required')}
            hint={t('control.jobs.reprintReasonHint')}
            error={
              reprintReasonTouched && reprintReasonIssue === 'required'
                ? t('control.jobs.reprintReasonRequired')
                : undefined
            }
          >
            {(control) => (
              <Input
                {...control}
                value={reprintReason}
                placeholder={t('control.jobs.reprintReasonPlaceholder')}
                onChange={(event) => setReprintReason(event.target.value)}
                onBlur={() => setReprintReasonTouched(true)}
              />
            )}
          </FormField>
          <Checkbox
            label={t('control.jobs.reprintConfirmDuplicateLabel')}
            checked={reprintConfirmed}
            onChange={(event) => setReprintConfirmed(event.target.checked)}
          />
        </Stack>
      </Dialog>

      <JobColumnsDialog
        open={columnsOpen}
        onClose={() => setColumnsOpen(false)}
        columns={jobColumns}
        incomingChoices={incomingColumnChoices}
        keyLabels={payloadKeyLabels}
        columnLabels={columnLabels}
        onManageKeyLabels={() => {
          setColumnsOpen(false);
          setKeyLabelsOpen(true);
        }}
        onToggle={toggleJobColumn}
        onReset={() => updateJobColumns([...DEFAULT_JOB_COLUMNS])}
      />

      <PayloadKeyLabelsDialog
        open={keyLabelsOpen}
        onClose={() => setKeyLabelsOpen(false)}
        labels={payloadKeyLabels}
        columnLabels={columnLabels}
        builtinColumnChoices={builtinColumnChoices}
        columns={jobColumns}
        incomingChoices={detectedIncomingChoices}
        onSave={updatePayloadKeyLabels}
      />

      <CinemaDisplayDialog
        open={fieldsOpen}
        onClose={() => setFieldsOpen(false)}
        fields={cinemaFields}
        fieldChoices={cinemaFieldChoices}
        keyLabels={payloadKeyLabels}
        showReference={cinemaShowReference}
        onShowReferenceChange={setCinemaShowReference}
        labelWidth={cinemaLabelWidth}
        onLabelWidthChange={setCinemaLabelWidth}
        panels={cinemaPanels}
        onToggleField={toggleCinemaField}
        onClearFields={() => setCinemaFields([])}
        onTogglePanel={toggleCinemaPanel}
        maxFields={CINEMA_MAX_FIELDS}
      />

      {cinemaOpen && !(selectedDeviceId && !selectedDevice) && (
        <CinemaBoard
          stations={cinemaStations}
          jobs={scopeJobs}
          displayFields={cinemaFields}
          showReference={cinemaShowReference}
          labelWidth={cinemaLabelWidth}
          scopeLabel={
            selectedDevice ? stationTitle(selectedDevice) : t('control.jobs.allStations')
          }
          lastSuccessAt={fleetResource.lastSuccessAt}
          panels={cinemaPanels}
          loading={fleetResource.loading && fleet == null}
          refreshing={fleetResource.refreshing}
          stale={fleetResource.stale}
          failed={fleetResource.error != null}
          onExit={closeCinema}
        />
      )}
    </PageLayout>
  );
}
