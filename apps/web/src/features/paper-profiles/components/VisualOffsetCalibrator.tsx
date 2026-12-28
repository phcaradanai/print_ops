import { useState } from 'react';
import { Alert } from '../../../components/ui/index.js';
import type { Translate } from './types.js';
import './VisualOffsetCalibrator.css';

export type CalibratorStep = '1dot' | '0.5mm' | '1mm';

export interface VisualOffsetCalibratorProps {
  widthMm: number;
  heightMm: number;
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  dpi: number;
  xOffsetDots: number;
  yOffsetDots: number;
  disabled?: boolean;
  onChangeOffsets: (next: { xOffsetDots: number; yOffsetDots: number }) => void;
  t: Translate;
}

export function dotsToMm(dots: number, dpi: number): number {
  const safeDpi = Number.isFinite(dpi) && dpi > 0 ? dpi : 203;
  const safeDots = Number.isFinite(dots) ? dots : 0;
  return (safeDots / safeDpi) * 25.4;
}

export function stepSizeToDots(step: CalibratorStep, dpi: number): number {
  const safeDpi = Number.isFinite(dpi) && dpi > 0 ? dpi : 203;
  if (step === '1dot') return 1;
  const targetMm = step === '0.5mm' ? 0.5 : 1;
  return Math.max(1, Math.round((targetMm * safeDpi) / 25.4));
}

function formatSignedDotMm(dots: number, mm: number): string {
  const dotSign = dots > 0 ? '+' : '';
  const mmSign = mm > 0 ? '+' : '';
  return `${dotSign}${Math.round(dots)} dots (${mmSign}${mm.toFixed(2)} mm)`;
}

export function VisualOffsetCalibrator({
  widthMm,
  heightMm,
  marginTopMm,
  marginRightMm,
  marginBottomMm,
  marginLeftMm,
  dpi,
  xOffsetDots,
  yOffsetDots,
  disabled = false,
  onChangeOffsets,
  t,
}: VisualOffsetCalibratorProps) {
  const [step, setStep] = useState<CalibratorStep>('1dot');
  const safeWidthMm = Math.max(1, widthMm);
  const safeHeightMm = Math.max(1, heightMm);
  const xMm = dotsToMm(xOffsetDots, dpi);
  const yMm = dotsToMm(yOffsetDots, dpi);

  const stepDots = stepSizeToDots(step, dpi);
  const nudge = (dxDots: number, dyDots: number) => {
    if (disabled) return;
    onChangeOffsets({
      xOffsetDots: Math.round(xOffsetDots + dxDots),
      yOffsetDots: Math.round(yOffsetDots + dyDots),
    });
  };

  // Detect if offset pushes printed frame past margin safety edges
  const clipped =
    (xMm < 0 && Math.abs(xMm) > Math.max(0.5, marginLeftMm))
    || (xMm > 0 && xMm > Math.max(0.5, marginRightMm))
    || (yMm < 0 && Math.abs(yMm) > Math.max(0.5, marginTopMm))
    || (yMm > 0 && yMm > Math.max(0.5, marginBottomMm));

  // Project sheet into 220x150 SVG viewport
  const scale = Math.min(170 / safeWidthMm, 110 / safeHeightMm);
  const sheetW = Math.round(safeWidthMm * scale);
  const sheetH = Math.round(safeHeightMm * scale);
  const sheetX = Math.round((220 - sheetW) / 2);
  const sheetY = Math.round((156 - sheetH) / 2);

  const padL = Math.max(4, marginLeftMm * scale);
  const padR = Math.max(4, marginRightMm * scale);
  const padT = Math.max(4, marginTopMm * scale);
  const padB = Math.max(4, marginBottomMm * scale);
  const frameX = sheetX + padL;
  const frameY = sheetY + padT;
  const frameW = Math.max(18, sheetW - padL - padR);
  const frameH = Math.max(18, sheetH - padT - padB);

  const shiftPxX = Math.max(-28, Math.min(28, xMm * scale));
  const shiftPxY = Math.max(-24, Math.min(24, yMm * scale));

  const stepOptions: ReadonlyArray<{ id: CalibratorStep; labelKey: string }> = [
    { id: '1dot', labelKey: 'page.paperProfiles.calibrator.step1Dot' },
    { id: '0.5mm', labelKey: 'page.paperProfiles.calibrator.stepHalfMm' },
    { id: '1mm', labelKey: 'page.paperProfiles.calibrator.stepOneMm' },
  ];

  return (
    <section
      className="pp-calibrator"
      aria-label={t('page.paperProfiles.calibrator.title')}
    >
      <div className="pp-calibrator__head">
        <div>
          <h4 className="pp-calibrator__title">{t('page.paperProfiles.calibrator.title')}</h4>
          <p className="pp-calibrator__subtitle">{t('page.paperProfiles.calibrator.subtitle')}</p>
        </div>
      </div>

      <div className="pp-calibrator__body">
        <div className="pp-calibrator__controls">
          <div className="pp-calibrator__step-row">
            <span className="pp-calibrator__step-label">{t('page.paperProfiles.calibrator.stepLabel')}</span>
            <div className="pp-calibrator__steps" role="group" aria-label={t('page.paperProfiles.calibrator.stepLabel')}>
              {stepOptions.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className="pp-calibrator__step-btn"
                  aria-pressed={step === option.id}
                  onClick={() => setStep(option.id)}
                  disabled={disabled}
                >
                  {t(option.labelKey)}
                </button>
              ))}
            </div>
          </div>

          <div className="pp-calibrator__dpad">
            <button
              type="button"
              className="pp-calibrator__nudge pp-calibrator__nudge--up"
              aria-label={t('page.paperProfiles.calibrator.nudgeUp')}
              title={`${t('page.paperProfiles.calibrator.nudgeUp')} (-${stepDots} dots)`}
              onClick={() => nudge(0, -stepDots)}
              disabled={disabled}
            >
              ↑
            </button>
            <button
              type="button"
              className="pp-calibrator__nudge pp-calibrator__nudge--left"
              aria-label={t('page.paperProfiles.calibrator.nudgeLeft')}
              title={`${t('page.paperProfiles.calibrator.nudgeLeft')} (-${stepDots} dots)`}
              onClick={() => nudge(-stepDots, 0)}
              disabled={disabled}
            >
              ←
            </button>
            <button
              type="button"
              className="pp-calibrator__nudge pp-calibrator__nudge--center"
              aria-label={t('page.paperProfiles.calibrator.resetCenter')}
              title={t('page.paperProfiles.calibrator.resetCenter')}
              onClick={() => onChangeOffsets({ xOffsetDots: 0, yOffsetDots: 0 })}
              disabled={disabled || (xOffsetDots === 0 && yOffsetDots === 0)}
            >
              0,0
            </button>
            <button
              type="button"
              className="pp-calibrator__nudge pp-calibrator__nudge--right"
              aria-label={t('page.paperProfiles.calibrator.nudgeRight')}
              title={`${t('page.paperProfiles.calibrator.nudgeRight')} (+${stepDots} dots)`}
              onClick={() => nudge(stepDots, 0)}
              disabled={disabled}
            >
              →
            </button>
            <button
              type="button"
              className="pp-calibrator__nudge pp-calibrator__nudge--down"
              aria-label={t('page.paperProfiles.calibrator.nudgeDown')}
              title={`${t('page.paperProfiles.calibrator.nudgeDown')} (+${stepDots} dots)`}
              onClick={() => nudge(0, stepDots)}
              disabled={disabled}
            >
              ↓
            </button>
          </div>

          <div className="pp-calibrator__readout" role="status" aria-live="polite">
            <span>{t('page.paperProfiles.calibrator.offsetSummary')}</span>
            <strong>{`X: ${formatSignedDotMm(xOffsetDots, xMm)}`}</strong>
            <strong>{`Y: ${formatSignedDotMm(yOffsetDots, yMm)}`}</strong>
          </div>
        </div>

        <div className="pp-calibrator__stage">
          <svg
            className="pp-calibrator__svg"
            viewBox="0 0 220 156"
            role="img"
            aria-label={t('page.paperProfiles.calibrator.title')}
          >
            {/* Feed direction marker */}
            <path d={`M110 ${Math.max(4, sheetY - 12)} L115 ${Math.max(10, sheetY - 4)} L105 ${Math.max(10, sheetY - 4)} Z`} fill="var(--accent)" />

            {/* Physical media sheet */}
            <rect
              x={sheetX}
              y={sheetY}
              width={sheetW}
              height={sheetH}
              rx="5"
              fill="var(--neutral-surface)"
              stroke="var(--primary)"
              strokeWidth="1.6"
            />

            {/* Uncalibrated reference dashed frame */}
            <rect
              x={frameX}
              y={frameY}
              width={frameW}
              height={frameH}
              rx="2"
              fill="none"
              stroke="var(--neutral-text-muted)"
              strokeDasharray="3 2.5"
              strokeWidth="1.2"
            />

            {/* Live shifted print frame */}
            <g transform={`translate(${shiftPxX.toFixed(2)}, ${shiftPxY.toFixed(2)})`}>
              <rect
                x={frameX}
                y={frameY}
                width={frameW}
                height={frameH}
                rx="2"
                fill={clipped ? 'color-mix(in srgb, var(--state-warning-text) 16%, transparent)' : 'color-mix(in srgb, var(--accent) 14%, transparent)'}
                stroke={clipped ? 'var(--state-warning-text)' : 'var(--accent)'}
                strokeWidth="1.8"
              />
              {/* Simulated label lines inside frame */}
              <line
                x1={frameX + 6}
                y1={frameY + 10}
                x2={frameX + Math.max(14, frameW * 0.55)}
                y2={frameY + 10}
                stroke={clipped ? 'var(--state-warning-text)' : 'var(--primary)'}
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <line
                x1={frameX + 6}
                y1={frameY + 17}
                x2={frameX + Math.max(12, frameW * 0.72)}
                y2={frameY + 17}
                stroke="var(--neutral-text-muted)"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </g>
          </svg>

          <div className="pp-calibrator__legend">
            <span className="pp-calibrator__legend-item">
              <span className="pp-calibrator__swatch pp-calibrator__swatch--ref" aria-hidden="true" />
              <span>{t('page.paperProfiles.calibrator.originalFrame')}</span>
            </span>
            <span className="pp-calibrator__legend-item">
              <span
                className={`pp-calibrator__swatch ${clipped ? 'pp-calibrator__swatch--warn' : 'pp-calibrator__swatch--shifted'}`}
                aria-hidden="true"
              />
              <span>{t('page.paperProfiles.calibrator.shiftedFrame')}</span>
            </span>
          </div>
        </div>
      </div>

      {clipped && (
        <Alert tone="warning">{t('page.paperProfiles.calibrator.clipWarning')}</Alert>
      )}
    </section>
  );
}
