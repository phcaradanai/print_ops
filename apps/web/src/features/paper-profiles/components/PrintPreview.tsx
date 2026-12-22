/**
 * Print preview: the label as the printer will produce it.
 *
 * It renders the *production* document (`buildPrintPreview` → the shared page
 * renderer, the same string an HTML transport receives) inside an iframe at true
 * physical scale, and states the numbers an operator needs to trust it: output
 * size in millimetres and printer dots, effective DPI, the applied transform, the
 * calibration offsets in use and any geometry problem.
 *
 * It is deliberately not a React re-drawing of the design: a second renderer is
 * exactly how the canvas and the paper drifted apart before.
 */

import { useMemo } from 'react';
import { getErrorAdvice } from '../../../lib/jobErrorAdvice.js';
import { useLocale } from '../../../i18n/index.js';
import { Inline, Panel, Stack, Text } from '../../../components/ui/index.js';
import { type DynamicField, type PaperForm } from '../model/types.js';
import { buildPrintPreview, type ResolvePaperGeometryOptions } from '../model/labelGeometry.js';
import './printPreview.css';

export interface PrintPreviewProps {
  form: PaperForm;
  fields: DynamicField[];
  /** Printer calibration actually stored for this printer × profile × dpi. */
  calibration?: ResolvePaperGeometryOptions['calibration'];
  /** Sample values so the preview shows real content instead of placeholders. */
  values?: Record<string, unknown>;
  /** Side-by-side with the design canvas. */
  className?: string;
}

function mm(value: number): string {
  return `${Number(value.toFixed(2))} mm`;
}

export function PrintPreview({ form, fields, calibration, values, className }: PrintPreviewProps) {
  const { t } = useLocale();
  const preview = useMemo(
    () => buildPrintPreview(form, fields, {
      ...(calibration ? { calibration } : {}),
      ...(values ? { values } : {}),
    }),
    [form, fields, calibration, values],
  );
  const { geometry, summary, issues } = preview;
  const transform = geometry.transform;
  const transformLabel = [
    `${transform.rotation}°`,
    transform.flipHorizontal ? t('page.paperProfiles.previewFlipH') : undefined,
    transform.flipVertical ? t('page.paperProfiles.previewFlipV') : undefined,
  ].filter(Boolean).join(' · ');

  return (
    <div className={`print-preview${className ? ` ${className}` : ''}`} data-printops-print-preview="true">
      <div className="print-preview__stage">
        <div className="print-preview__paper" style={{
          // The iframe is sized in real CSS millimetres: 100% zoom is 1:1 with the
          // sheet, so a printer that prints 1 mm at the wrong place is visible here.
          width: `${geometry.output.widthMm}mm`,
          height: `${geometry.output.heightMm}mm`,
        }}>
          <iframe
            className="print-preview__frame"
            title={t('page.paperProfiles.previewFrameTitle')}
            data-printops-preview-html="true"
            srcDoc={preview.html}
            sandbox=""
          />
        </div>
      </div>

      <Panel tone="subtle" padding="md" className="print-preview__diagnostics">
        <Stack gap="sm">
          <Text weight="semibold">{t('page.paperProfiles.previewOutputTitle')}</Text>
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
            <Stack gap="xs" className="print-preview__issues" role="alert">
              {issues.map((issue) => (
                <Text key={issue.code} size="label" tone="danger">
                  {t(issue.messageKey as never)}
                </Text>
              ))}
            </Stack>
          )}
        </Stack>
      </Panel>
    </div>
  );
}

/** Wording reuse: a failed job's native-render advice explains the same pipeline. */
export function previewAdviceFor(errorCode: string | undefined) {
  return getErrorAdvice(errorCode);
}
