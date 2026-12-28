import { statusTone, type StatusTone } from '../ui/status.js';
import type { ActivePrinterJob } from '../../hooks/useLivePrintEvents.js';
import { useLocale } from '../../i18n/index.js';
import './PrinterHardwareVisual.css';

export type PrinterHardwareKind = 'thermal-label' | 'thermal-receipt' | 'office-document';

export interface HardwareInferenceInput {
  protocol?: string | null;
  language?: string | null;
  model?: string | null;
  name?: string | null;
  paperWidthMm?: number | null;
  paperHeightMm?: number | null;
}

/**
 * Infer a physical device silhouette strictly from observed metadata/protocol.
 */
export function inferPrinterHardwareKind(input: HardwareInferenceInput): PrinterHardwareKind {
  const protocol = (input.protocol ?? '').toLowerCase();
  const language = (input.language ?? '').toLowerCase();
  const label = `${input.model ?? ''} ${input.name ?? ''}`.toLowerCase();

  if (
    language === 'escpos'
    || protocol.includes('escpos')
    || /\btm[-\s]?(t|m|u|l)|\breceipt|\bslip|80\s*mm|pos\b/.test(label)
  ) {
    return 'thermal-receipt';
  }

  if (
    language === 'zpl'
    || language === 'tspl'
    || language === 'dpl'
    || protocol.includes('zpl')
    || protocol.includes('tspl')
    || protocol.includes('datamax')
    || /\bhoneywell|pc42|zebra|zd\d|gk\d|zt\d|tsc|godex|postek|label|sticker|barcode/.test(label)
  ) {
    return 'thermal-label';
  }

  if (
    protocol.includes('ipp')
    || protocol.includes('winspool')
    || protocol.includes('windows')
    || /\bbrother|canon|epson\s*l\d|hp\s*laser|laser|a4|a5|document/.test(label)
  ) {
    return 'office-document';
  }

  if (
    input.paperWidthMm != null
    && input.paperHeightMm != null
    && input.paperWidthMm <= 115
    && input.paperHeightMm <= 150
  ) {
    return 'thermal-label';
  }

  if (protocol.includes('raw-tcp') || protocol.includes('raw_tcp') || protocol.includes('cups')) {
    return 'thermal-label';
  }

  return 'office-document';
}

export interface PrinterHardwareVisualProps {
  kind?: PrinterHardwareKind;
  inference?: HardwareInferenceInput;
  condition?: string | null;
  tone?: StatusTone;
  paperLabel?: string;
  paperAspect?: number;
  activeJob?: ActivePrinterJob | null;
  compact?: boolean;
  showStatusPill?: boolean;
}

function ledColorForTone(tone: StatusTone): string {
  switch (tone) {
    case 'ok':
      return 'var(--device-ok)';
    case 'busy':
      return 'var(--device-busy)';
    case 'down':
      return 'var(--device-down)';
    case 'unknown':
    default:
      return 'var(--device-unknown)';
  }
}

export function PrinterHardwareVisual({
  kind,
  inference,
  condition,
  tone,
  paperLabel,
  paperAspect,
  activeJob,
  compact = false,
  showStatusPill = true,
}: PrinterHardwareVisualProps) {
  const { t } = useLocale();
  const resolvedKind = kind ?? inferPrinterHardwareKind(inference ?? {});
  const isPrinting = Boolean(activeJob);
  const resolvedTone: StatusTone = isPrinting ? 'busy' : (tone ?? statusTone(condition));
  const ledColor = ledColorForTone(resolvedTone);
  const bodyFill = resolvedTone === 'down' ? '#334155' : '#181c24';
  const topFill = resolvedTone === 'down' ? '#475569' : '#252b36';

  const mediaWidth = paperAspect
    ? Math.max(34, Math.min(62, Math.round(44 * Math.sqrt(paperAspect))))
    : 52;
  const mediaX = 60 - Math.round(mediaWidth / 2);

  const kindLabel = resolvedKind === 'thermal-receipt'
    ? t('hardware.kind.thermalReceipt')
    : resolvedKind === 'office-document'
      ? t('hardware.kind.officeDocument')
      : t('hardware.kind.thermalLabel');

  const ledText = isPrinting && activeJob
    ? t('hardware.printingNow').replace('{jobId}', activeJob.jobId)
    : t(`hardware.led.${resolvedTone}`);

  return (
    <div
      className={`hw-visual${compact ? ' hw-visual--compact' : ''}${isPrinting ? ' hw-visual--printing' : ''}`}
      data-hardware-kind={resolvedKind}
      data-hardware-tone={resolvedTone}
      data-printing={isPrinting ? 'true' : 'false'}
      aria-label={`${kindLabel} — ${ledText}`}
    >
      {(showStatusPill || paperLabel) && (
        <div className="hw-visual__header">
          {showStatusPill && (
            <span className={`hw-visual__led hw-visual__led--${resolvedTone}`}>
              <span className="hw-visual__led-dot" aria-hidden="true" />
              <span>{condition || ledText}</span>
            </span>
          )}
          {paperLabel && (
            <span className="hw-visual__paper-meta" title={paperLabel}>
              {paperLabel}
            </span>
          )}
        </div>
      )}

      <div className="hw-visual__stage">
        {resolvedKind === 'thermal-receipt' && (
          <svg className="hw-visual__svg" viewBox="0 0 120 90" aria-hidden="true">
            <g className="hw-visual__media">
              <rect x="28" y="8" width="64" height="26" rx="4" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
              <line x1="36" y1="15" x2="72" y2="15" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" />
              <line x1="36" y1="22" x2="62" y2="22" stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round" />
            </g>
            <rect x="18" y="28" width="84" height="48" rx="11" fill={bodyFill} />
            <rect x="22" y="32" width="76" height="16" rx="6" fill={topFill} />
            <rect x="30" y="30" width="60" height="4" rx="2" fill="#0f172a" />
            <circle cx="88" cy="59" r="4" fill={ledColor} />
            <rect x="28" y="56" width="26" height="6" rx="3" fill="#334155" />
          </svg>
        )}

        {resolvedKind === 'office-document' && (
          <svg className="hw-visual__svg" viewBox="0 0 120 90" aria-hidden="true">
            <rect x="30" y="10" width="60" height="20" rx="3" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
            <rect x="14" y="26" width="92" height="42" rx="9" fill="#e2e8f0" stroke="#cbd5e1" strokeWidth="1.5" />
            <rect x="22" y="32" width="76" height="14" rx="4" fill="#f8fafc" />
            <g className="hw-visual__media">
              <rect x="28" y="52" width="64" height="16" rx="3" fill="#ffffff" stroke="#94a3b8" strokeWidth="1.2" />
              <rect x="36" y="58" width="48" height="4" rx="2" fill="#cbd5e1" />
            </g>
            <circle cx="92" cy="40" r="3.5" fill={ledColor} />
          </svg>
        )}

        {resolvedKind === 'thermal-label' && (
          <svg className="hw-visual__svg" viewBox="0 0 120 90" aria-hidden="true">
            <rect x="16" y="22" width="88" height="52" rx="12" fill={bodyFill} />
            <path d="M22 24h76c4 0 8 3 8 8v10H14V32c0-5 4-8 8-8z" fill={topFill} />
            <rect x="30" y="39" width="60" height="5" rx="2.5" fill="#0b0e14" />
            <g className="hw-visual__media">
              <rect x={mediaX} y="42" width={mediaWidth} height="34" rx="4" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.4" />
              <rect x={mediaX + 6} y="48" width={Math.max(18, mediaWidth - 26)} height="4" rx="2" fill="#0f172a" />
              <rect x={mediaX + 6} y="55" width={Math.max(20, mediaWidth - 14)} height="3" rx="1.5" fill="#94a3b8" />
              <rect x={mediaX + 6} y="61" width={Math.max(16, mediaWidth - 22)} height="3" rx="1.5" fill="#cbd5e1" />
              <path d={`M${mediaX + 6} 67h2v5h-2zm4 0h1v5h-1zm3 0h3v5h-3zm5 0h1v5h-1zm3 0h2v5h-2zm4 0h1v5h-1z`} fill="#1e293b" />
            </g>
            <circle cx="92" cy="33" r="4" fill={ledColor} />
          </svg>
        )}
      </div>

      {isPrinting && activeJob && (
        <span className="hw-visual__active-pill" role="status">
          {t('hardware.printingNow').replace('{jobId}', activeJob.jobId)}
        </span>
      )}
    </div>
  );
}
