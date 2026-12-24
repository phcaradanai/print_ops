import { describe, expect, it } from 'vitest';

import {
  fieldContentBounds,
  fieldContentFitsPaper,
  maxFieldContentMm,
  maxFieldSymbolSizeMm,
  type FieldContentBox,
} from './field-limits.js';
import {
  fieldTransformCss,
  fieldTransformOriginCss,
  getOrientedPaperGeometry,
  resolveRenderTransformFrame,
  rotatedFieldBoxSize,
  rotatedFieldOffsetRect,
  rotateFieldClockwise,
  type PaperGeometry,
  type RenderTransform,
} from './rendering.js';

const paper = (overrides: Partial<Parameters<typeof getOrientedPaperGeometry>[0]> = {}): PaperGeometry =>
  getOrientedPaperGeometry({
    widthMm: 100,
    heightMm: 50,
    marginTopMm: 0,
    marginRightMm: 0,
    marginBottomMm: 0,
    marginLeftMm: 0,
    orientation: 'landscape',
    ...overrides,
  });

const turn = (rotation: number, flips: Partial<RenderTransform> = {}): RenderTransform => ({
  rotation,
  flipHorizontal: false,
  flipVertical: false,
  ...flips,
});

const qrBox = (xMm: number, yMm: number, outerSizeMm = 13.81): FieldContentBox => ({
  xMm,
  yMm,
  widthMm: outerSizeMm,
  heightMm: outerSizeMm,
  align: 'left',
});

describe('field content bounds', () => {
  it('keeps a centered box inside the frame through every quarter turn', () => {
    const box: FieldContentBox = { xMm: 40, yMm: 20, widthMm: 20, heightMm: 10, align: 'left' };

    for (const rotation of [0, 90, 180, 270]) {
      const transform = turn(rotation);
      const frame = resolveRenderTransformFrame(100, 50, transform);
      const bounds = fieldContentBounds(paper(), transform, box);

      expect(fieldContentFitsPaper(paper(), transform, box)).toBe(true);
      expect(bounds.minX).toBeGreaterThanOrEqual(-0.0001);
      expect(bounds.minY).toBeGreaterThanOrEqual(-0.0001);
      expect(bounds.maxX).toBeLessThanOrEqual(frame.width + 0.0001);
      expect(bounds.maxY).toBeLessThanOrEqual(frame.height + 0.0001);
    }
  });

  it('keeps a flipped box inside the frame', () => {
    const transform = turn(90, { flipHorizontal: true, flipVertical: true });
    const box: FieldContentBox = { xMm: 40, yMm: 20, widthMm: 20, heightMm: 10, align: 'left' };

    expect(fieldContentFitsPaper(paper(), transform, box)).toBe(true);
  });

  it('moves the box with its alignment', () => {
    const box: FieldContentBox = { xMm: 50, yMm: 20, widthMm: 20, heightMm: 10, align: 'center' };

    expect(fieldContentBounds(paper(), turn(0), box).minX).toBe(40);
    expect(fieldContentFitsPaper(paper(), turn(0), box)).toBe(true);
    expect(fieldContentFitsPaper(paper(), turn(0), { ...box, xMm: 95, align: 'right' })).toBe(true);
    expect(fieldContentFitsPaper(paper(), turn(0), { ...box, xMm: 95, align: 'left' })).toBe(false);
  });

  it('treats unmeasurable paper as fitting rather than reporting every field', () => {
    const broken = paper({ widthMm: Number.NaN });
    const box: FieldContentBox = { xMm: 10, yMm: 10, widthMm: 900, heightMm: 900, align: 'left' };

    expect(fieldContentFitsPaper(broken, turn(0), box)).toBe(true);
    expect(maxFieldContentMm(broken, turn(0), box)).toEqual({ maxWidthMm: 0, maxHeightMm: 0 });
    expect(maxFieldSymbolSizeMm(broken, turn(0), box)).toEqual({ maxWidthMm: 0, maxHeightMm: 0 });
  });
});

describe('field content limits', () => {
  it('quotes the square symbol that still fits at an overflowing anchor', () => {
    // A QR code on a 100 × 50 label turned 90°: the anchor is on the paper, the
    // 13.81 mm quiet-zone box is not, and only 5 mm of it still prints.
    const transform = turn(90);
    const box = qrBox(95, 20);

    expect(fieldContentFitsPaper(paper(), transform, box)).toBe(false);
    expect(maxFieldSymbolSizeMm(paper(), transform, box)).toEqual({ maxWidthMm: 5, maxHeightMm: 5 });
    expect(fieldContentFitsPaper(paper(), transform, { ...box, widthMm: 5, heightMm: 5 })).toBe(true);
  });

  it('searches one side at a time but keeps the configured aspect ratio', () => {
    const box: FieldContentBox = { xMm: 62, yMm: 32, widthMm: 28, heightMm: 12, align: 'left' };

    expect(maxFieldContentMm(paper(), turn(0), box)).toEqual({ maxWidthMm: 38, maxHeightMm: 18 });
    expect(maxFieldSymbolSizeMm(paper(), turn(0), box)).toEqual({ maxWidthMm: 38, maxHeightMm: 16.2 });
  });

  it('reports zero on an axis whose current size already overflows', () => {
    const transform = turn(90);
    const box = qrBox(95, 20);
    const singleLineBox = { ...box, widthMm: 0, heightMm: 13.81 };

    expect(maxFieldContentMm(paper(), transform, box)).toEqual({ maxWidthMm: 5, maxHeightMm: 0 });
    expect(maxFieldContentMm(paper(), transform, singleLineBox)).toEqual({ maxWidthMm: 5, maxHeightMm: 30 });
  });

  it('quotes nothing when the anchor itself is off the paper', () => {
    const box = qrBox(120, 20);

    expect(maxFieldContentMm(paper(), turn(0), box)).toEqual({ maxWidthMm: 0, maxHeightMm: 0 });
    expect(maxFieldSymbolSizeMm(paper(), turn(0), box)).toEqual({ maxWidthMm: 0, maxHeightMm: 0 });
  });
});

describe('per-field rotation helpers and bounds', () => {
  it('cycles field rotation clockwise 0 -> 90 -> 180 -> 270 -> 0', () => {
    expect(rotateFieldClockwise(undefined)).toBe(90);
    expect(rotateFieldClockwise(0)).toBe(90);
    expect(rotateFieldClockwise(90)).toBe(180);
    expect(rotateFieldClockwise(180)).toBe(270);
    expect(rotateFieldClockwise(270)).toBe(0);
    expect(rotateFieldClockwise(0, -1)).toBe(270);
  });

  it('swaps box dimensions only on quarter turns', () => {
    expect(rotatedFieldBoxSize(17.33, 4.23, 0)).toEqual({ widthMm: 17.33, heightMm: 4.23 });
    expect(rotatedFieldBoxSize(17.33, 4.23, 90)).toEqual({ widthMm: 4.23, heightMm: 17.33 });
    expect(rotatedFieldBoxSize(17.33, 4.23, 180)).toEqual({ widthMm: 17.33, heightMm: 4.23 });
    expect(rotatedFieldBoxSize(17.33, 4.23, 270)).toEqual({ widthMm: 4.23, heightMm: 17.33 });
  });

  it('emits reading-direction-pinned transforms for every rotation and alignment', () => {
    expect(fieldTransformCss('left', 0)).toBeUndefined();
    expect(fieldTransformCss('center', 0)).toBe('translateX(-50%)');
    expect(fieldTransformCss('right', 0)).toBe('translateX(-100%)');
    expect(fieldTransformOriginCss('center', 0)).toBe('center top');
    expect(fieldTransformOriginCss('right', 0)).toBe('right top');

    expect(fieldTransformCss('left', 90)).toBe('rotate(90deg) translateY(-100%)');
    expect(fieldTransformCss('center', 90)).toBe('rotate(90deg) translate(-50%, -100%)');
    expect(fieldTransformCss('right', 90)).toBe('rotate(90deg) translate(-100%, -100%)');

    expect(fieldTransformCss('left', 180)).toBe('rotate(180deg) translateY(-100%)');
    expect(fieldTransformCss('center', 180)).toBe('rotate(180deg) translate(-50%, -100%)');
    expect(fieldTransformCss('right', 180)).toBe('rotate(180deg) translate(-100%, -100%)');

    expect(fieldTransformCss('left', 270)).toBe('rotate(270deg)');
    expect(fieldTransformCss('center', 270)).toBe('rotate(270deg) translateX(-50%)');
    expect(fieldTransformCss('right', 270)).toBe('rotate(270deg) translateX(-100%)');

    for (const rot of [90, 180, 270] as const) {
      for (const align of ['left', 'center', 'right'] as const) {
        expect(fieldTransformOriginCss(align, rot)).toBe('left top');
      }
    }

    expect(rotatedFieldOffsetRect(20, 4, 'left', 270)).toEqual({ offsetXMm: 0, offsetYMm: -20, widthMm: 4, heightMm: 20 });
    expect(rotatedFieldOffsetRect(20, 4, 'center', 270)).toEqual({ offsetXMm: 0, offsetYMm: -10, widthMm: 4, heightMm: 20 });
    expect(rotatedFieldOffsetRect(20, 4, 'right', 270)).toEqual({ offsetXMm: 0, offsetYMm: 0, widthMm: 4, heightMm: 20 });
    expect(rotatedFieldOffsetRect(20, 4, 'right', 90)).toEqual({ offsetXMm: 0, offsetYMm: -20, widthMm: 4, heightMm: 20 });
    expect(rotatedFieldOffsetRect(20, 4, 'left', 180)).toEqual({ offsetXMm: -20, offsetYMm: 0, widthMm: 20, heightMm: 4 });
  });

  it('keeps a 17.33 x 4.23 mm text field at (1, 98) on 75 x 100 mm inside paper when rotated 270°', () => {
    const chgPaper = getOrientedPaperGeometry({
      widthMm: 75,
      heightMm: 100,
      marginTopMm: 0,
      marginRightMm: 0,
      marginBottomMm: 3,
      marginLeftMm: 0,
      orientation: 'portrait',
    });
    const box: FieldContentBox = {
      xMm: 1,
      yMm: 98,
      widthMm: 17.33,
      heightMm: 4.23,
      align: 'left',
      rotation: 270,
    };
    const bounds = fieldContentBounds(chgPaper, turn(0), box);
    expect(bounds.minX).toBeCloseTo(1, 5);
    expect(bounds.minY).toBeCloseTo(80.67, 5);
    expect(bounds.maxX).toBeCloseTo(5.23, 5);
    expect(bounds.maxY).toBeCloseTo(98, 5);
    expect(fieldContentFitsPaper(chgPaper, turn(0), box)).toBe(true);
    expect(maxFieldContentMm(chgPaper, turn(0), box).maxWidthMm).toBe(98);
  });
});
