// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t as translate } from '../../../i18n/translations.js';
import {
  QUICK_START_MEDIA_PRESETS,
  QuickStartMediaShelf,
} from '../components/QuickStartMediaShelf.js';
import {
  VisualOffsetCalibrator,
  dotsToMm,
  stepSizeToDots,
} from '../components/VisualOffsetCalibrator.js';

const t = (key: string) => translate('en', key);
const tTh = (key: string) => translate('th', key);

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('VisualOffsetCalibrator math helpers', () => {
  it('converts printer dots to millimetres accurately at 203 and 300 DPI', () => {
    expect(dotsToMm(203, 203)).toBeCloseTo(25.4, 4);
    expect(dotsToMm(300, 300)).toBeCloseTo(25.4, 4);
    expect(dotsToMm(-8, 203)).toBeCloseTo((-8 / 203) * 25.4, 4);
  });

  it('resolves discrete step increments in whole printer dots', () => {
    expect(stepSizeToDots('1dot', 203)).toBe(1);
    expect(stepSizeToDots('0.5mm', 203)).toBe(4);
    expect(stepSizeToDots('1mm', 203)).toBe(8);
    expect(stepSizeToDots('1mm', 300)).toBe(12);
  });
});

describe('VisualOffsetCalibrator component', () => {
  it('nudges offsets by selected dot/mm step and resets to center', () => {
    const onChangeOffsets = vi.fn();

    act(() => {
      root.render(
        <VisualOffsetCalibrator
          widthMm={80}
          heightMm={50}
          marginTopMm={2}
          marginRightMm={2}
          marginBottomMm={2}
          marginLeftMm={2}
          dpi={203}
          xOffsetDots={8}
          yOffsetDots={-4}
          onChangeOffsets={onChangeOffsets}
          t={t}
        />,
      );
    });

    const halfMmBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === '0.5 mm',
    );
    expect(halfMmBtn).toBeDefined();
    act(() => {
      halfMmBtn!.click();
    });

    const rightBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Nudge print right"]');
    const downBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Nudge print down"]');
    const resetBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Reset offsets to 0, 0"]');

    act(() => {
      rightBtn!.click();
    });
    expect(onChangeOffsets).toHaveBeenLastCalledWith({ xOffsetDots: 12, yOffsetDots: -4 });

    act(() => {
      downBtn!.click();
    });
    expect(onChangeOffsets).toHaveBeenLastCalledWith({ xOffsetDots: 8, yOffsetDots: 0 });

    act(() => {
      resetBtn!.click();
    });
    expect(onChangeOffsets).toHaveBeenLastCalledWith({ xOffsetDots: 0, yOffsetDots: 0 });
  });

  it('shows clipping warning when offset exceeds label margins and supports Thai labels', () => {
    act(() => {
      root.render(
        <VisualOffsetCalibrator
          widthMm={80}
          heightMm={50}
          marginTopMm={2}
          marginRightMm={2}
          marginBottomMm={2}
          marginLeftMm={2}
          dpi={203}
          xOffsetDots={24}
          yOffsetDots={0}
          onChangeOffsets={() => {}}
          t={tTh}
        />,
      );
    });

    expect(container.textContent).toContain(tTh('page.paperProfiles.calibrator.clipWarning'));
  });
});

describe('QuickStartMediaShelf', () => {
  it('renders all 5 media twins with dot grids and triggers preset selection', () => {
    const onSelectPreset = vi.fn();

    act(() => {
      root.render(<QuickStartMediaShelf onSelectPreset={onSelectPreset} t={t} />);
    });

    const cards = container.querySelectorAll<HTMLButtonElement>('.pp-quick-shelf__card');
    expect(cards.length).toBe(QUICK_START_MEDIA_PRESETS.length);
    expect(container.textContent).toContain('80 × 50 mm · 203 DPI');
    expect(container.textContent).toContain('639 × 400 dots');

    act(() => {
      cards[0]!.click();
    });
    expect(onSelectPreset).toHaveBeenCalledWith(QUICK_START_MEDIA_PRESETS[0]);
  });
});
