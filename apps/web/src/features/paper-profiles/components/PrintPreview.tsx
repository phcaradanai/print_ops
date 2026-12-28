/**
 * Print preview: the label as the printer will produce it.
 *
 * It renders the *production* document (`buildPrintPreview` → the shared page
 * renderer, the same string an HTML transport receives) inside an iframe at true
 * physical scale, and states the numbers an operator needs to trust it: output
 * size in millimetres and printer dots, effective DPI, the applied transform, the
 * output policy and its scale, the calibration offsets in use, the printer feed
 * direction and any geometry problem.
 *
 * It is deliberately not a React re-drawing of the design: a second renderer is
 * exactly how the canvas and the paper drifted apart before.
 *
 * Barcode and QR fields are part of that document, not chrome around it:
 * `buildPrintPreview` draws them with the browser encoder by default (see
 * `renderPreviewSymbol`), so the iframe carries a real symbol wherever the paper
 * prints one. A field whose value cannot be encoded is marked
 * `data-printops-symbol-missing` instead of being drawn as an empty box.
 *
 * Reactivity: the document is rebuilt from the serialized form, never from object
 * identity. The editor hands a fresh `form` object for every keystroke, so an
 * identity dependency would either rebuild on every render or — worse — keep a
 * stale document equal-by-reference to the previous one.
 */

import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PaperOutputPolicy } from '@printerops/domain';
import { getErrorAdvice } from '../../../lib/jobErrorAdvice.js';
import { useLocale } from '../../../i18n/index.js';
import { Alert, Badge, Inline, Pagination, Panel, Stack, Text } from '../../../components/ui/index.js';
import { type DynamicField, type PaperForm } from '../model/types.js';
import { buildPrintPreview, type ResolvePaperGeometryOptions } from '../model/labelGeometry.js';
import { outputPolicyLabel } from '../model/outputPolicy.js';
import { CANVAS_FIT_PADDING_PX } from '../hooks/useCanvasViewport.js';
import './printPreview.css';

export interface PrintPreviewProps {
  form: PaperForm;
  fields: DynamicField[];
  /** Printer calibration actually stored for this printer × profile × dpi. */
  calibration?: ResolvePaperGeometryOptions['calibration'];
  /** Sample values so the preview shows real content instead of placeholders. */
  values?: Record<string, unknown>;
  /**
   * What the output does when the transform does not fit the media. Defaults to
   * `actual` (100%, overflow reported) in the geometry model.
   */
  outputPolicy?: PaperOutputPolicy;
  /** Side-by-side with the design canvas. */
  className?: string;
  /**
   * `fit` shrinks the sheet to its box, `linked` follows the design canvas zoom so
   * Split View compares like with like, `actual` is 1:1.
   */
  layout?: 'actual' | 'fit' | 'linked';
  /** Design-canvas zoom used by `linked`; 1 = 100 %. */
  linkedZoom?: number;
  /** `bare` renders the sheet only: the studio shows diagnostics in its status bar. */
  chrome?: 'full' | 'bare';
}

function mm(value: number): string {
  return `${Number(value.toFixed(2))} mm`;
}

/**
 * Zoom that fits the sheet into its stage without changing anything physical.
 * Applied as CSS `zoom` on the paper element (it participates in layout, so the
 * sheet stays centred); the document, its dots and the iframe keep their real size.
 *
 * The gutter is the design canvas's own `CANVAS_FIT_PADDING_PX`, so both fits keep
 * the same breathing room: a fixed 56 px used to hold the sheet at 23.6 % of the
 * output pane. The old cap at 100 % stays — an output preview must never claim
 * the paper is larger than life.
 */
function useFitZoom(enabled: boolean, widthMm: number, heightMm: number) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    if (!enabled) { setZoom(1); return; }
    const element = stageRef.current;
    if (!element) return;
    const measure = () => {
      const box = element.getBoundingClientRect();
      const paperWidth = widthMm * (96 / 25.4);
      const paperHeight = heightMm * (96 / 25.4);
      if (!(box.width > 0) || !(box.height > 0) || !(paperWidth > 0) || !(paperHeight > 0)) return;
      const usableWidth = Math.max(1, box.width - CANVAS_FIT_PADDING_PX * 2);
      const usableHeight = Math.max(1, box.height - CANVAS_FIT_PADDING_PX * 2);
      const next = Math.min(1, usableWidth / paperWidth, usableHeight / paperHeight);
      setZoom((current) => {
        if (!(Number.isFinite(next) && next > 0)) return current === 1 ? current : 1;
        const rounded = Number(next.toFixed(4));
        // Sub-pixel jitter must not re-render the pane.
        return Math.abs(rounded - current) < 0.0015 ? current : rounded;
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    // A hidden pane has no box; measure again as soon as it is painted so entering
    // Split View never leaves the sheet at the wrong zoom.
    const frame = requestAnimationFrame(measure);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [enabled, widthMm, heightMm]);
  return { stageRef, zoom };
}

/** A third change inside this window starts trailing-edge coalescing. */
const BURST_WINDOW_MS = 300;
const BURST_THRESHOLD = 3;
const TRAILING_COMMIT_MS = 180;

export function PrintPreview({
  form,
  fields,
  calibration,
  values,
  outputPolicy,
  className,
  layout = 'actual',
  chrome = 'full',
  linkedZoom,
}: PrintPreviewProps) {
  const { t } = useLocale();
  // Serialized inputs, not object identity — see the header comment. The
  // signature changes exactly when a printed value does.
  // Identity-based dependencies: the editor reducer replaces only the objects it
  // changes, so this is O(1) per render instead of serializing the document.
  const deferredForm = useDeferredValue(form);
  const deferredFields = useDeferredValue(fields);
  const preview = useMemo(
    () => buildPrintPreview(deferredForm, deferredFields, {
      ...(calibration ? { calibration } : {}),
      ...(values ? { values } : {}),
      ...(outputPolicy ? { outputPolicy } : {}),
    }),
    [deferredForm, deferredFields, calibration, values, outputPolicy],
  );
  const { geometry, summary, issues, pageCount, pageDocuments, pageLimitExceeded } = preview;
  const [page, setPage] = useState(1);
  const effectiveTotalPages = pageLimitExceeded ? 1 : Math.max(1, pageCount);
  const currentPage = Math.min(page, effectiveTotalPages);
  const activeHtml = pageDocuments[currentPage - 1] ?? preview.html;
  // Hold the last committed document: a new document is swapped in on the next frame,
  // so the pane never blanks between renders. React compares the string, so an
  // unchanged document never touches the iframe at all.
  // Commit policy: a discrete edit reaches the production preview immediately, but no
  // swap happens while a pointer gesture is in flight - the document is committed once
  // on release, so dragging and resizing never re-load the sandboxed document.
  const [committedHtml, setCommittedHtml] = useState(activeHtml);
  const gestureRef = useRef(false);
  const commitTimesRef = useRef<number[]>([]);
  const trailingRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (activeHtml === committedHtml || gestureRef.current) return undefined;
    const now = Date.now();
    const recent = commitTimesRef.current.filter((time) => now - time < BURST_WINDOW_MS);
    commitTimesRef.current = recent;
    // A burst (typing, holding an arrow key) commits on the trailing edge so the
    // sandboxed document is not reloaded per keystroke; a discrete edit stays instant.
    if (recent.length >= BURST_THRESHOLD) {
      if (trailingRef.current !== null) window.clearTimeout(trailingRef.current);
      trailingRef.current = window.setTimeout(() => {
        trailingRef.current = null;
        commitTimesRef.current.push(Date.now());
        setCommittedHtml(activeHtml);
      }, TRAILING_COMMIT_MS);
      return undefined;
    }
    recent.push(now);
    setCommittedHtml(activeHtml);
    return undefined;
  }, [activeHtml, committedHtml]);
  useEffect(() => () => {
    if (trailingRef.current !== null) window.clearTimeout(trailingRef.current);
  }, []);
  useEffect(() => {
    // A press anywhere in the studio holds the preview; release commits the final
    // document immediately.
    const end = () => {
      if (!gestureRef.current) return;
      gestureRef.current = false;
      setCommittedHtml((current) => (current === activeHtml ? current : activeHtml));
    };
    const start = (event: PointerEvent) => {
      if (event.button !== 0) return;
      gestureRef.current = true;
    };
    document.addEventListener('pointerdown', start, true);
    document.addEventListener('pointerup', end, true);
    document.addEventListener('pointercancel', end, true);
    return () => {
      document.removeEventListener('pointerdown', start, true);
      document.removeEventListener('pointerup', end, true);
      document.removeEventListener('pointercancel', end, true);
    };
  }, [activeHtml]);
  const fit = useFitZoom(layout === 'fit', geometry.output.widthMm, geometry.output.heightMm);
  // Linked scale: the sheet is displayed at exactly the design canvas's zoom, so the
  // two panes can be compared without a mental conversion.
  const zoom = layout === 'linked' && linkedZoom && linkedZoom > 0 ? linkedZoom : fit.zoom;
  const transform = geometry.transform;
  const transformLabel = [
    `${transform.rotation}°`,
    transform.flipHorizontal ? t('page.paperProfiles.previewFlipH') : undefined,
    transform.flipVertical ? t('page.paperProfiles.previewFlipV') : undefined,
  ].filter(Boolean).join(' · ');
  const policyLabel = outputPolicyLabel(t, geometry.outputPolicy);
  const feedLabel = `${t(geometry.orientation === 'portrait' ? 'studio.feed.portrait' : 'studio.feed.landscape')} · ${transform.rotation}°`;

  return (
    <div
      className={`print-preview${className ? ` ${className}` : ''}`}
      data-printops-print-preview="true"
      data-output-policy={geometry.outputPolicy}
    >
      {pageLimitExceeded && (
        <div className="pp-repeat-limit-alert">
          <Alert tone="warning">
            {t('studio.repeatGroup.pageLimitExceeded')
              .replace('{pages}', String(pageLimitExceeded.pageCount))
              .replace('{max}', String(pageLimitExceeded.maxPages))}
          </Alert>
        </div>
      )}
      {!pageLimitExceeded && effectiveTotalPages > 1 && (
        <div className="pp-repeat-pagination" data-testid="print-preview-pagination">
          <Pagination
            ariaLabel={t('studio.repeatGroup.paginationLabel')}
            page={currentPage}
            totalPages={effectiveTotalPages}
            previousLabel={t('studio.repeatGroup.prevPage')}
            nextLabel={t('studio.repeatGroup.nextPage')}
            status={t('studio.repeatGroup.pageStatus')
              .replace('{page}', String(currentPage))
              .replace('{total}', String(effectiveTotalPages))}
            onPrevious={() => setPage((current) => Math.max(1, current - 1))}
            onNext={() => setPage((current) => Math.min(effectiveTotalPages, current + 1))}
          />
        </div>
      )}
      <div className="print-preview__stage" ref={fit.stageRef}>
        <div className="print-preview__paper" style={{ zoom,
          // The iframe is sized in real CSS millimetres: 100% zoom is 1:1 with the
          // sheet, so a printer that prints 1 mm at the wrong place is visible here.
          // Under `rotate-media` the page is the turned box, which is the document
          // the renderer now composes for that policy.
          width: `${geometry.output.widthMm}mm`,
          height: `${geometry.output.heightMm}mm`,
        }}>
          <iframe
            className="print-preview__frame"
            title={t('page.paperProfiles.previewFrameTitle')}
            data-printops-preview-html="true"
            srcDoc={committedHtml}
            sandbox=""
          />
        </div>
      </div>

      {chrome === 'full' && (
      <Panel tone="subtle" padding="md" className="print-preview__diagnostics">
        <Stack gap="sm">
          <Inline gap="sm" align="center" className="print-preview__heading">
            <Text weight="semibold">{t('page.paperProfiles.previewOutputTitle')}</Text>
            <Badge
              tone="neutral"
              className="print-preview__policy"
              data-output-policy={geometry.outputPolicy}
            >
              {t('page.paperProfiles.previewPolicy').replace('{policy}', policyLabel)}
            </Badge>
            <Badge tone="info" className="print-preview__feed" title={t('studio.feed.label')}>
              {feedLabel}
            </Badge>
          </Inline>
          <Inline gap="lg" className="print-preview__facts">
            <Text size="label" tone="muted">
              {t('page.paperProfiles.previewOutputSize')
                .replace('{mm}', `${mm(geometry.output.widthMm)} × ${mm(geometry.output.heightMm)}`)}
            </Text>
            <Text size="label" tone="muted">
              {t('page.paperProfiles.previewOutputDots')
                .replace('{dots}', `${geometry.output.widthDots} × ${geometry.output.heightDots}`)}
            </Text>
            <Text size="label" tone="muted">
              {t('page.paperProfiles.previewDpi').replace('{dpi}', String(summary.dpi))}
            </Text>
            <Text size="label" tone="muted">
              {t('page.paperProfiles.previewTransform').replace('{transform}', transformLabel)}
            </Text>
            {geometry.fitScale !== 1 && (
              <Text size="label" tone="muted">
                {t('page.paperProfiles.previewFitScale')
                  .replace('{percent}', String(Math.round(geometry.fitScale * 100)))
                  .replace('{dpi}', String(Math.round(summary.effectiveDpiX)))}
              </Text>
            )}
            {(geometry.calibration.xOffsetDots !== 0 || geometry.calibration.yOffsetDots !== 0) && (
              <Text size="label" tone="muted">
                {t('page.paperProfiles.previewCalibration')
                  .replace('{x}', String(geometry.calibration.xOffsetDots))
                  .replace('{y}', String(geometry.calibration.yOffsetDots))}
              </Text>
            )}
          </Inline>

          {issues.length > 0 && (
            <Inline gap="sm" className="print-preview__issues" role="alert">
              {issues.map((issue) => (
                <Badge
                  key={issue.code}
                  tone="warning"
                  className="print-preview__issue"
                  title={issue.hintKey ? t(issue.hintKey) : undefined}
                >
                  {t(issue.messageKey)}
                </Badge>
              ))}
            </Inline>
          )}
        </Stack>
      </Panel>
      )}
    </div>
  );
}

/** Wording reuse: a failed job's native-render advice explains the same pipeline. */
export function previewAdviceFor(errorCode: string | undefined) {
  return getErrorAdvice(errorCode);
}
