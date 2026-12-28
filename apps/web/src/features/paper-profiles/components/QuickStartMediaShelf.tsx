import type { Translate } from './types.js';
import './QuickStartMediaShelf.css';

export interface QuickStartMediaPreset {
  id: string;
  nameKey: string;
  category: 'gap' | 'continuous' | 'sheet';
  widthMm: number;
  heightMm: number;
  dpi: number;
  gapMm: number;
  orientation: 'portrait' | 'landscape';
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
}

export const QUICK_START_MEDIA_PRESETS: readonly QuickStartMediaPreset[] = [
  {
    id: 'pharmacy-label',
    nameKey: 'page.paperProfiles.quickShelf.pharmacyLabel',
    category: 'gap',
    widthMm: 80,
    heightMm: 50,
    dpi: 203,
    gapMm: 3,
    orientation: 'landscape',
    marginTopMm: 2,
    marginRightMm: 2,
    marginBottomMm: 2,
    marginLeftMm: 2,
  },
  {
    id: 'large-label',
    nameKey: 'page.paperProfiles.quickShelf.largeLabel',
    category: 'gap',
    widthMm: 100,
    heightMm: 75,
    dpi: 203,
    gapMm: 3,
    orientation: 'landscape',
    marginTopMm: 2,
    marginRightMm: 2,
    marginBottomMm: 2,
    marginLeftMm: 2,
  },
  {
    id: 'barcode-tag',
    nameKey: 'page.paperProfiles.quickShelf.barcodeLabel',
    category: 'gap',
    widthMm: 60,
    heightMm: 40,
    dpi: 203,
    gapMm: 2,
    orientation: 'landscape',
    marginTopMm: 2,
    marginRightMm: 2,
    marginBottomMm: 2,
    marginLeftMm: 2,
  },
  {
    id: 'thermal-receipt',
    nameKey: 'page.paperProfiles.quickShelf.thermalReceipt',
    category: 'continuous',
    widthMm: 80,
    heightMm: 200,
    dpi: 203,
    gapMm: 0,
    orientation: 'portrait',
    marginTopMm: 2,
    marginRightMm: 2,
    marginBottomMm: 2,
    marginLeftMm: 2,
  },
  {
    id: 'a4-document',
    nameKey: 'page.paperProfiles.quickShelf.a4Document',
    category: 'sheet',
    widthMm: 210,
    heightMm: 297,
    dpi: 300,
    gapMm: 0,
    orientation: 'portrait',
    marginTopMm: 5,
    marginRightMm: 5,
    marginBottomMm: 5,
    marginLeftMm: 5,
  },
];

function computeDots(mm: number, dpi: number): number {
  return Math.max(1, Math.round((mm * dpi) / 25.4));
}

function fitMediaRect(widthMm: number, heightMm: number) {
  const maxW = 68;
  const maxH = 52;
  const ratio = Math.min(maxW / Math.max(1, widthMm), maxH / Math.max(1, heightMm));
  const w = Math.max(22, Math.round(widthMm * ratio));
  const h = Math.max(20, Math.round(heightMm * ratio));
  const x = Math.round((96 - w) / 2);
  const y = Math.round((76 - h) / 2);
  return { x, y, w, h };
}

function MediaTwinSvg({ preset }: { preset: QuickStartMediaPreset }) {
  const { x, y, w, h } = fitMediaRect(preset.widthMm, preset.heightMm);
  const padX = Math.max(3, Math.round((preset.marginLeftMm / preset.widthMm) * w));
  const padY = Math.max(3, Math.round((preset.marginTopMm / preset.heightMm) * h));
  const innerW = Math.max(10, w - padX * 2);
  const innerH = Math.max(10, h - padY * 2);

  return (
    <svg className="pp-quick-shelf__svg" viewBox="0 0 96 76" aria-hidden="true">
      {/* Feed axis micro-arrow */}
      <path d="M48 3 L51 8 L45 8 Z" fill="var(--accent)" />

      {preset.category === 'gap' && (
        <>
          {/* Liner strip with die-cut gap separation above and below */}
          <rect
            x={x - 5}
            y={Math.max(9, y - 5)}
            width={w + 10}
            height={h + 10}
            rx="3"
            fill="var(--neutral-subtle)"
            stroke="var(--neutral-border-strong)"
            strokeWidth="1"
          />
          <line
            x1={x - 5}
            y1={y - 2}
            x2={x + w + 5}
            y2={y - 2}
            stroke="var(--neutral-border-strong)"
            strokeDasharray="2 2"
            strokeWidth="1"
          />
          <rect
            x={x}
            y={y}
            width={w}
            height={h}
            rx="4"
            fill="var(--neutral-surface)"
            stroke="var(--primary)"
            strokeWidth="1.4"
          />
        </>
      )}

      {preset.category === 'continuous' && (
        <>
          <path
            d={`M${x} ${y} H${x + w} V${y + h - 4} l-5 4 -5 -4 -5 4 -5 -4 -5 4 -5 -4 -5 4 -5 -4 Z`}
            fill="var(--neutral-surface)"
            stroke="var(--primary)"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <line x1={x + 5} y1={y + 8} x2={x + w - 5} y2={y + 8} stroke="var(--neutral-border-strong)" strokeWidth="1.2" />
          <line x1={x + 5} y1={y + 13} x2={x + w - 9} y2={y + 13} stroke="var(--neutral-border)" strokeWidth="1.2" />
        </>
      )}

      {preset.category === 'sheet' && (
        <>
          <path
            d={`M${x} ${y} H${x + w - 7} L${x + w} ${y + 7} V${y + h} H${x} Z`}
            fill="var(--neutral-surface)"
            stroke="var(--primary)"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path
            d={`M${x + w - 7} ${y} V${y + 7} H${x + w}`}
            fill="none"
            stroke="var(--neutral-border-strong)"
            strokeWidth="1.1"
          />
        </>
      )}

      {/* Safe printable inset */}
      <rect
        x={x + padX}
        y={y + padY}
        width={innerW}
        height={innerH}
        rx="1.5"
        fill="none"
        stroke="var(--accent)"
        strokeDasharray="2.5 2"
        strokeWidth="1"
      />
    </svg>
  );
}

export function QuickStartMediaShelf({
  onSelectPreset,
  t,
}: {
  onSelectPreset: (preset: QuickStartMediaPreset) => void;
  t: Translate;
}) {
  return (
    <section
      className="pp-quick-shelf"
      aria-label={t('page.paperProfiles.quickShelf.title')}
    >
      <div className="pp-quick-shelf__head">
        <div>
          <h2 className="pp-quick-shelf__title">{t('page.paperProfiles.quickShelf.title')}</h2>
          <p className="pp-quick-shelf__subtitle">{t('page.paperProfiles.quickShelf.subtitle')}</p>
        </div>
      </div>

      <div className="pp-quick-shelf__grid">
        {QUICK_START_MEDIA_PRESETS.map((preset) => {
          const widthDots = computeDots(preset.widthMm, preset.dpi);
          const heightDots = computeDots(preset.heightMm, preset.dpi);
          const dotsPerMm = (preset.dpi / 25.4).toFixed(1);
          const mediaTypeLabel = preset.category === 'gap'
            ? t('page.paperProfiles.quickShelf.gapStrip').replace('{gap}', String(preset.gapMm))
            : preset.category === 'continuous'
              ? t('page.paperProfiles.quickShelf.rollContinuous')
              : t('page.paperProfiles.quickShelf.cutSheet');

          return (
            <button
              key={preset.id}
              type="button"
              className="pp-quick-shelf__card"
              onClick={() => onSelectPreset(preset)}
              data-preset-id={preset.id}
            >
              <div className="pp-quick-shelf__preview">
                <MediaTwinSvg preset={preset} />
              </div>

              <div>
                <h3 className="pp-quick-shelf__card-name">{t(preset.nameKey)}</h3>
                <div className="pp-quick-shelf__dims">
                  {`${preset.widthMm} × ${preset.heightMm} mm · ${preset.dpi} DPI`}
                </div>
              </div>

              <div className="pp-quick-shelf__dots" title={t('page.paperProfiles.quickShelf.dotsPerMm').replace('{value}', dotsPerMm)}>
                {`${widthDots} × ${heightDots} dots`}
              </div>

              <div className="pp-quick-shelf__foot">
                <span>{mediaTypeLabel}</span>
                <span className="pp-quick-shelf__cta">{t('page.paperProfiles.quickShelf.usePreset')} →</span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
