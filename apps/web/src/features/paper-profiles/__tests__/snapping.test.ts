/**
 * Smart alignment and snapping: every switch, independently.
 *
 * One `snapPoint` decides for drag, resize, nudge and the rotation grip, so this
 * file tests that one function rather than a gesture. The two promises it makes
 * are asserted directly: a switch that is off contributes nothing (a 0.37 mm
 * offset survives untouched), and a guide is only produced by a snap that
 * actually happened.
 */

import { describe, expect, it } from 'vitest';
import {
  commitDragCoord,
  DEFAULT_SNAP_OPTIONS,
  loadSnapOptions,
  normaliseAngleDegrees,
  rotationDragResult,
  saveSnapOptions,
  snapFootprintForBoxes,
  snapOptionsOf,
  snapPoint,
  SNAP_THRESHOLD_MM,
  type SnapContext,
  type SnapOptions,
} from '../model/snapping.js';

const printable = { xMm: 0, yMm: 0, widthMm: 100, heightMm: 50 };
const paper = { xMm: -5, yMm: -5, widthMm: 110, heightMm: 60 };
const other = { id: 'other', rect: { xMm: 30, yMm: 20, widthMm: 10, heightMm: 10 } };

function context(options: Partial<SnapOptions>, extra: Partial<SnapContext> = {}): SnapContext {
  return {
    options,
    paper,
    printable,
    fields: [other],
    gridMm: 10,
    ...extra,
  };
}

const off: SnapOptions = {
  smartGuides: true,
  snapToPaper: false,
  snapToPrintable: false,
  snapToFields: false,
  snapToGrid: false,
  rotationSnapping: true,
};

describe('each snap target, on its own', () => {
  it('snaps to the printable boundary and names it', () => {
    const result = snapPoint({ xMm: 0.6, yMm: 12 }, context({ ...off, snapToPrintable: true }));
    expect(result.xMm).toBe(0);
    expect(result.yMm).toBe(12);
    expect(result.snappedX).toBe(true);
    expect(result.guides).toEqual([
      expect.objectContaining({ axis: 'x', kind: 'printable', positionMm: 0 }),
    ]);
  });

  it('snaps to the paper boundary, which can sit outside the printable area', () => {
    const result = snapPoint({ xMm: -4.4, yMm: 12 }, context({ ...off, snapToPaper: true }));
    expect(result.xMm).toBe(-5);
    expect(result.guides[0]).toMatchObject({ axis: 'x', kind: 'paper', positionMm: -5 });
  });

  it('snaps to another field, including its centre and far edge', () => {
    const left = snapPoint({ xMm: 29.4, yMm: 12 }, context({ ...off, snapToFields: true }));
    expect(left.xMm).toBe(30);
    expect(left.guides[0]).toMatchObject({ kind: 'field', positionMm: 30 });

    const centre = snapPoint({ xMm: 34.6, yMm: 12 }, context({ ...off, snapToFields: true }));
    expect(centre.xMm).toBe(35);

    const bottom = snapPoint({ xMm: 12, yMm: 30.9 }, context({ ...off, snapToFields: true }));
    expect(bottom.yMm).toBe(30);
  });

  it('snaps to grid lines anchored on the printable origin', () => {
    const result = snapPoint({ xMm: 40.6, yMm: 12 }, context({ ...off, snapToGrid: true }));
    expect(result.xMm).toBe(40);
    expect(result.guides[0]).toMatchObject({ kind: 'grid', positionMm: 40 });
    // A point halfway between lines is not captured.
    expect(snapPoint({ xMm: 45.2, yMm: 12 }, context({ ...off, snapToGrid: true })).xMm).toBe(45.2);
  });

  it('snaps by the moving footprint, not the anchor point', () => {
    // The box is 20 mm wide and starts 20 mm left of the point, so its *left*
    // edge is the candidate that lands on the printable edge: the point ends at
    // 20 mm even though 20 mm is nowhere near a boundary on its own.
    const result = snapPoint(
      { xMm: 20.4, yMm: 12 },
      context({ ...off, snapToPrintable: true }, { footprint: { xMm: -20, yMm: -2, widthMm: 20, heightMm: 4 } }),
    );
    expect(result.xMm).toBe(20);
  });
});

describe('turning a switch off removes it from the decision', () => {
  it.each([
    ['printable', { snapToPrintable: true }, { xMm: 0.6, yMm: 12 }, 0],
    ['paper', { snapToPaper: true }, { xMm: -4.4, yMm: 12 }, -5],
    ['field', { snapToFields: true }, { xMm: 29.4, yMm: 12 }, 30],
    ['grid', { snapToGrid: true }, { xMm: 40.6, yMm: 12 }, 40],
  ] as const)('%s: on captures, off leaves the pointer position', (_name, on, point, snapped) => {
    expect(snapPoint(point, context({ ...off, ...on })).xMm).toBe(snapped);
    expect(snapPoint(point, context(off)).xMm).toBe(point.xMm);
  });

  it('keeps a sub-millimetre offset exactly when snapping is disabled', () => {
    const point = { xMm: 10.37, yMm: 7.37 };
    // Nothing within the 2 mm threshold, and every switch off: not one digit may move.
    expect(snapPoint(point, context(off))).toEqual({
      xMm: 10.37,
      yMm: 7.37,
      snappedX: false,
      snappedY: false,
      guides: [],
    });
    // The same point next to a grid line stays exact too, because the switch is off.
    expect(snapPoint({ xMm: 40.37, yMm: 7.37 }, context(off)).xMm).toBe(40.37);
  });

  it('commits the pointer coordinate to the hundredth, so 0.37 mm survives', () => {
    // The pipeline's last step, after the snap decision: a disabled snap is not a
    // quantiser. A drag to 10.37 mm stores 10.37 mm - not the nearest tenth, and
    // not a snapped line.
    expect(commitDragCoord(10.37)).toBe(10.37);
    expect(commitDragCoord(1037 / 100)).toBe(10.37);
    expect(commitDragCoord(snapPoint({ xMm: 10.37, yMm: 0 }, context(off)).xMm)).toBe(10.37);
    expect(commitDragCoord(10.37)).not.toBe(10.4);
  });

  it('honours the threshold for every target', () => {
    const beyond = snapPoint({ xMm: SNAP_THRESHOLD_MM + 0.01, yMm: 12 }, context({ ...off, snapToPrintable: true }));
    expect(beyond.snappedX).toBe(false);
    expect(beyond.xMm).toBe(SNAP_THRESHOLD_MM + 0.01);
    const custom = snapPoint({ xMm: 0.6, yMm: 12 }, context({ ...off, snapToPrintable: true }, { thresholdMm: 0.5 }));
    expect(custom.snappedX).toBe(false);
  });
});

describe('guides explain a snap and only a snap', () => {
  it('draws nothing when nothing snapped', () => {
    const result = snapPoint({ xMm: 12.5, yMm: 12.5 }, context({ ...DEFAULT_SNAP_OPTIONS, snapToFields: true }));
    expect(result.snappedX).toBe(false);
    expect(result.snappedY).toBe(false);
    expect(result.guides).toEqual([]);
  });

  it('draws one guide per snapped axis, spanning both boxes', () => {
    const result = snapPoint(
      { xMm: 29.4, yMm: 19.6 },
      context({ ...off, snapToFields: true }, { footprint: { xMm: 0, yMm: 0, widthMm: 4, heightMm: 4 } }),
    );
    expect(result.guides).toHaveLength(2);
    const [vertical, horizontal] = result.guides;
    expect(vertical).toMatchObject({ axis: 'x', positionMm: 30, kind: 'field' });
    // The vertical guide spans the union of the two footprints' Y extents.
    expect(vertical!.fromMm).toBeCloseTo(19.6, 6);
    expect(vertical!.toMm).toBeCloseTo(30, 6);
    expect(horizontal).toMatchObject({ axis: 'y', positionMm: 20, kind: 'field' });
    expect(horizontal!.fromMm).toBeCloseTo(29.4, 6);
    expect(horizontal!.toMm).toBeCloseTo(40, 6);
  });

  it('snaps but draws nothing when smart guides are off', () => {
    const result = snapPoint({ xMm: 0.6, yMm: 12 }, context({ ...off, snapToPrintable: true, smartGuides: false }));
    expect(result.xMm).toBe(0);
    expect(result.guides).toEqual([]);
  });
});

describe('rotation snapping', () => {
  it('detents at quarter turns while it is on', () => {
    expect(rotationDragResult(0, 0, 89, true)).toEqual({ previewDegrees: 90, rotation: 90, snapped: true });
    expect(rotationDragResult(0, 0, 44, true)).toEqual({ previewDegrees: 0, rotation: 0, snapped: true });
    // Already on a quarter turn: nothing to snap, nothing to explain.
    expect(rotationDragResult(90, 0, 0, true)).toEqual({ previewDegrees: 90, rotation: 90, snapped: false });
  });

  it('follows the pointer while it is off and still stores a quarter turn', () => {
    const result = rotationDragResult(0, 0, 89, false);
    expect(result.previewDegrees).toBe(89);
    expect(result.rotation).toBe(90);
    expect(result.snapped).toBe(true);
    expect(rotationDragResult(0, 0, 37, false).previewDegrees).toBe(37);
  });

  it('normalises negative and over-full angles', () => {
    expect(normaliseAngleDegrees(-90)).toBe(270);
    expect(normaliseAngleDegrees(450)).toBe(90);
    expect(normaliseAngleDegrees(Number.NaN)).toBe(0);
  });
});

describe('footprint and options plumbing', () => {
  it('measures a group footprint around the anchor it is dragged by', () => {
    const footprint = snapFootprintForBoxes(
      [
        { xMm: 10, yMm: 5, widthMm: 10, heightMm: 4 },
        { xMm: 24, yMm: 2, widthMm: 6, heightMm: 8 },
      ],
      { xMm: 10, yMm: 5 },
    );
    expect(footprint).toEqual({ xMm: 0, yMm: -3, widthMm: 20, heightMm: 8 });
  });

  it('reads defaults for an options object written before the switches existed', () => {
    expect(snapOptionsOf(undefined)).toEqual(DEFAULT_SNAP_OPTIONS);
    expect(snapOptionsOf({})).toEqual(DEFAULT_SNAP_OPTIONS);
    expect(snapOptionsOf({ snapToGrid: true })).toEqual({ ...DEFAULT_SNAP_OPTIONS, snapToGrid: true });
  });

  it('persists the switches and survives unreadable storage', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
    };
    saveSnapOptions({ ...DEFAULT_SNAP_OPTIONS, snapToGrid: true, smartGuides: false }, storage);
    expect(loadSnapOptions(storage)).toEqual({ ...DEFAULT_SNAP_OPTIONS, snapToGrid: true, smartGuides: false });
    store.set('printops.paperStudio.snapOptions', '{not json');
    expect(loadSnapOptions(storage)).toEqual({});
  });
});
