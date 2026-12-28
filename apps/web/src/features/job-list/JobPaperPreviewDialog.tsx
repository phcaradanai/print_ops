/**
 * Read-only printed paper preview dialog shared by the station Job Queue
 * (`/jobs`) and Web Control Incoming Jobs (`/control/jobs`).
 *
 * Opening or refreshing this dialog only renders a proof from the API — it
 * deliberately offers no print/reprint trigger so proof inspection and
 * physical output remain visually and operationally separate.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  Inline,
  LoadingState,
  Mono,
  Pagination,
  Stack,
  StatusBadge,
  Text,
} from '../../components/ui/index.js';
import { useLocale } from '../../i18n/index.js';
import { formatMessage } from '../../lib/formatMessage.js';
import { sanitizePreviewHtml } from '../../lib/previewHtml.js';
import type { DrawerJob } from './JobDetailDrawer.js';
import './jobPaperPreviewDialog.css';

export interface JobPaperPreviewPaperInfo {
  id?: string;
  code?: string;
  name?: string;
  widthMm: number;
  heightMm: number;
  orientation?: 'portrait' | 'landscape';
  dpi?: number;
  marginTopMm?: number;
  marginRightMm?: number;
  marginBottomMm?: number;
  marginLeftMm?: number;
}

export type JobPaperPreviewSource =
  | 'stored-html'
  | 'rendered-template'
  | 'stored-raw'
  | 'stored-image'
  | 'control-template-fallback'
  | 'unavailable';

export interface JobPaperPreviewData {
  jobId: string;
  available: boolean;
  source: JobPaperPreviewSource;
  renderedPreview?: string;
  engine?: string;
  templateCode?: string;
  mimeType?: string;
  paper?: JobPaperPreviewPaperInfo;
  warnings: string[];
  reasonCode?: string;
  reason?: string;
}

export interface JobPaperPreviewDialogProps<T extends DrawerJob = DrawerJob> {
  job: T | null;
  /** Localized station name on Web Control; empty on the station's own queue. */
  stationName?: string;
  /** Loads the read-only preview payload for the given job. */
  loadPreview: (job: T) => Promise<JobPaperPreviewData>;
  onClose: () => void;
}

const CSS_PX_PER_MM = 96 / 25.4;
const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5] as const;

function stepZoom(current: number, delta: -1 | 1): number {
  if (delta > 0) {
    const next = ZOOM_STEPS.find((step) => step > current + 0.01);
    return next ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
  }
  const reversed = [...ZOOM_STEPS].reverse();
  const prev = reversed.find((step) => step < current - 0.01);
  return prev ?? ZOOM_STEPS[0];
}

function formatMm(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, '');
}

function unavailableReasonKey(reasonCode?: string): string {
  switch (reasonCode) {
    case 'BINARY_PDF_UNSUPPORTED':
      return 'control.jobs.previewUnavailablePdf';
    case 'STATION_UNREACHABLE_NO_TEMPLATE':
    case 'STATION_UNREACHABLE_TEMPLATE_MISSING':
    case 'STATION_UNREACHABLE_PAPER_MISSING':
      return 'control.jobs.previewUnavailableStation';
    default:
      return 'control.jobs.previewUnavailableNoContent';
  }
}

export function JobPaperPreviewDialog<T extends DrawerJob = DrawerJob>({
  job,
  stationName = '',
  loadPreview,
  onClose,
}: JobPaperPreviewDialogProps<T>) {
  const { t } = useLocale();
  const [preview, setPreview] = useState<JobPaperPreviewData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [fitMode, setFitMode] = useState(true);
  const [manualZoom, setManualZoom] = useState(1);
  const [stageWidthPx, setStageWidthPx] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const requestIdRef = useRef(0);
  const loadPreviewRef = useRef(loadPreview);
  useEffect(() => {
    loadPreviewRef.current = loadPreview;
  }, [loadPreview]);

  const fetchPreview = useCallback(async (target: T) => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const data = await loadPreviewRef.current(target);
      if (requestIdRef.current !== reqId) return;
      setPreview(data);
    } catch (err) {
      if (requestIdRef.current !== reqId) return;
      setError(err);
      setPreview(null);
    } finally {
      if (requestIdRef.current === reqId) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!job) {
      requestIdRef.current += 1;
      setPreview(null);
      setError(null);
      setLoading(false);
      return;
    }
    setFitMode(true);
    setManualZoom(1);
    setCurrentPage(1);
    void fetchPreview(job);
  }, [job?.id, fetchPreview]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || !job) return;
    const measure = () => {
      const style = window.getComputedStyle(el);
      const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      setStageWidthPx(Math.max(0, el.clientWidth - padX - 4));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [job, preview?.available]);

  const sanitizedHtml = useMemo(
    () => (preview?.available && preview.renderedPreview ? sanitizePreviewHtml(preview.renderedPreview) : ''),
    [preview],
  );
  const previewPages = useMemo(() => {
    if (!sanitizedHtml || typeof DOMParser === 'undefined') return [];
    const doc = new DOMParser().parseFromString(sanitizedHtml, 'text/html');
    const sections = Array.from(doc.querySelectorAll('section[data-printops-page]'));
    if (sections.length <= 1) return [];
    const fontStyle = doc.querySelector('style[data-printops-font]')?.outerHTML ?? '';
    return sections.map((section) => `${fontStyle}${section.innerHTML}`);
  }, [sanitizedHtml]);
  const totalPages = previewPages.length > 1 ? previewPages.length : 1;
  const activePage = Math.min(currentPage, totalPages);
  const activeHtml = previewPages.length > 1 ? previewPages[activePage - 1]! : sanitizedHtml;

  const paper = preview?.paper;
  const effectiveZoom = useMemo(() => {
    if (!fitMode) return manualZoom;
    if (!paper || stageWidthPx <= 0) return 1;
    const paperPx = paper.widthMm * CSS_PX_PER_MM;
    if (paperPx <= stageWidthPx) return 1;
    return Math.max(0.25, Math.min(1, stageWidthPx / paperPx));
  }, [fitMode, manualZoom, paper, stageWidthPx]);

  const zoomPercent = Math.round(effectiveZoom * 100);

  const handleZoomOut = () => {
    setFitMode(false);
    setManualZoom(stepZoom(effectiveZoom, -1));
  };

  const handleZoomIn = () => {
    setFitMode(false);
    setManualZoom(stepZoom(effectiveZoom, 1));
  };

  const handleZoomReset = () => {
    setFitMode(false);
    setManualZoom(1);
  };

  const handleFitToggle = () => {
    setFitMode(true);
    setManualZoom(1);
  };

  const destinationLabel = job
    ? stationName
      ? formatMessage(t('control.jobs.destinationOnStation'), {
          printer: job.printerCode || job.printerId,
          station: stationName,
        })
      : job.printerCode || job.printerId
    : '';

  const templateLabel = preview?.templateCode || job?.resolvedTemplateCode || job?.templateCode;
  const paperSummary = paper
    ? [
        formatMessage(t('control.jobs.previewPaperSize'), {
          width: formatMm(paper.widthMm),
          height: formatMm(paper.heightMm),
        }),
        paper.dpi ? formatMessage(t('control.jobs.previewPaperDpi'), { dpi: paper.dpi }) : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : null;

  const isScaled = Boolean(paper && Math.abs(effectiveZoom - 1) > 0.005);

  return (
    <Dialog
      open={job !== null}
      onClose={onClose}
      title={t('control.jobs.previewTitle')}
      closeLabel={t('common.close')}
      className="wcj-paper-preview-dialog"
      footer={
        <>
          {job && (
            <Button
              variant="secondary"
              busy={loading}
              onClick={() => void fetchPreview(job)}
            >
              {t('control.jobs.previewRefresh')}
            </Button>
          )}
          <Button variant="primary" onClick={onClose}>
            {t('common.close')}
          </Button>
        </>
      }
    >
      {job && (
        <Stack gap="md">
          <div className="wcj-paper-preview-meta">
            <div className="wcj-paper-preview-meta__facts">
              <Mono size="label" weight="semibold" wrap>
                {job.requestId || job.id}
              </Mono>
              <StatusBadge status={job.status} size="sm" />
              <Text size="label" tone="muted" wrap>
                {destinationLabel}
              </Text>
              {templateLabel && (
                <Badge tone="neutral">{templateLabel}</Badge>
              )}
              {preview?.engine && (
                <Badge tone="info">{preview.engine}</Badge>
              )}
            </div>
            <Text size="label" tone="muted">
              {t('control.jobs.detailCopies')}: {job.copies}
            </Text>
          </div>

          <Text size="label" tone="muted" wrap>
            {t('control.jobs.previewReadOnlyNote')}
          </Text>

          {loading && !preview ? (
            <LoadingState label={t('control.jobs.previewLoading')} />
          ) : error != null ? (
            <ErrorState
              error={error}
              title={t('control.jobs.previewLoadFailed')}
              onRetry={() => void fetchPreview(job)}
            />
          ) : preview && !preview.available ? (
            <EmptyState
              title={t('control.jobs.previewUnavailableTitle')}
              hint={t(unavailableReasonKey(preview.reasonCode))}
            />
          ) : preview && sanitizedHtml ? (
            <>
              <div className="wcj-paper-preview-toolbar">
                <Text size="label" tone="muted" wrap>
                  {[paper?.name || paper?.code, paperSummary].filter(Boolean).join(' · ') ||
                    t('control.jobs.previewStageLabel')}
                </Text>
                <div
                  className="wcj-paper-preview-zoom"
                  role="toolbar"
                  aria-label={t('control.jobs.previewZoomToolbar')}
                >
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={t('control.jobs.previewZoomOut')}
                    disabled={effectiveZoom <= ZOOM_STEPS[0]}
                    onClick={handleZoomOut}
                  >
                    −
                  </Button>
                  <Button
                    size="sm"
                    variant={!fitMode && zoomPercent === 100 ? 'primary' : 'secondary'}
                    aria-label={t('control.jobs.previewZoomReset')}
                    onClick={handleZoomReset}
                  >
                    {zoomPercent}%
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={t('control.jobs.previewZoomIn')}
                    disabled={effectiveZoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
                    onClick={handleZoomIn}
                  >
                    +
                  </Button>
                  <Button
                    size="sm"
                    variant={fitMode ? 'primary' : 'secondary'}
                    onClick={handleFitToggle}
                  >
                    {t('control.jobs.previewZoomFit')}
                  </Button>
                </div>
              </div>

              {preview.source === 'control-template-fallback' && (
                <Alert tone="info">{t('control.jobs.previewFallbackNote')}</Alert>
              )}

              {preview.source === 'stored-raw' && (
                <Alert tone="info">{t('control.jobs.previewRawNote')}</Alert>
              )}

              {totalPages > 1 && (
                <div className="wcj-paper-preview-pagination">
                  <Pagination
                    ariaLabel={t('studio.repeatGroup.paginationLabel')}
                    page={activePage}
                    totalPages={totalPages}
                    previousLabel={t('studio.repeatGroup.prevPage')}
                    nextLabel={t('studio.repeatGroup.nextPage')}
                    status={t('studio.repeatGroup.pageStatus')
                      .replace('{page}', String(activePage))
                      .replace('{total}', String(totalPages))}
                    onPrevious={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    onNext={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  />
                </div>
              )}

              <div
                ref={stageRef}
                className="wcj-paper-preview-stage"
                role="region"
                aria-label={t('control.jobs.previewStageLabel')}
              >
                <div className="wcj-paper-preview-stage__canvas">
                  <div
                    className="wcj-paper-preview-sheet-scaler"
                    style={
                      isScaled && paper
                        ? {
                            width: `${paper.widthMm * effectiveZoom}mm`,
                            height: `${paper.heightMm * effectiveZoom}mm`,
                          }
                        : undefined
                    }
                  >
                    <div
                      className="wcj-paper-preview-sheet"
                      style={
                        isScaled
                          ? {
                              transform: `scale(${effectiveZoom})`,
                              transformOrigin: 'top left',
                            }
                          : undefined
                      }
                      dangerouslySetInnerHTML={{ __html: activeHtml }}
                    />
                  </div>
                </div>
              </div>

              {preview.warnings.length > 0 && (
                <Alert tone="warning" title={t('control.jobs.previewWarningsTitle')}>
                  <ul className="wcj-paper-preview-warnings">
                    {preview.warnings.map((warning, idx) => (
                      <li key={idx}>{warning}</li>
                    ))}
                  </ul>
                </Alert>
              )}
            </>
          ) : (
            <EmptyState
              title={t('control.jobs.previewUnavailableTitle')}
              hint={t('control.jobs.previewUnavailableNoContent')}
            />
          )}
        </Stack>
      )}
    </Dialog>
  );
}
