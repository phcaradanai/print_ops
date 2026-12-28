import { describe, expect, it } from 'vitest';
import {
  computeTemplateMenuPosition,
  hasTriggerMoved,
  nextTemplateMenuIndex,
} from './TemplateRowMenu.js';

describe('Template row menu positioning', () => {
  it('places the menu below the trigger when the viewport has room', () => {
    expect(computeTemplateMenuPosition(
      { top: 100, right: 300, bottom: 132, left: 268, width: 32, height: 32 },
      { width: 176, height: 120 },
      1024,
      768,
    )).toEqual({ top: 136, left: 124 });
  });

  it('flips the menu above the trigger near the viewport bottom', () => {
    expect(computeTemplateMenuPosition(
      { top: 700, right: 1000, bottom: 732, left: 968, width: 32, height: 32 },
      { width: 176, height: 120 },
      1024,
      768,
    )).toEqual({ top: 576, left: 824 });
  });

  it('keeps the menu inside the horizontal viewport edges', () => {
    expect(computeTemplateMenuPosition(
      { top: 40, right: 50, bottom: 72, left: 18, width: 32, height: 32 },
      { width: 176, height: 120 },
      320,
      640,
    )).toEqual({ top: 76, left: 8 });
  });
});

describe('Template row menu keyboard navigation', () => {
  it('wraps ArrowDown and ArrowUp through all menu items', () => {
    expect(nextTemplateMenuIndex(2, 'ArrowDown', 3)).toBe(0);
    expect(nextTemplateMenuIndex(0, 'ArrowUp', 3)).toBe(2);
  });

  it('supports Home and End', () => {
    expect(nextTemplateMenuIndex(1, 'Home', 3)).toBe(0);
    expect(nextTemplateMenuIndex(1, 'End', 3)).toBe(2);
  });

  it('ignores unrelated keys and empty menus', () => {
    expect(nextTemplateMenuIndex(0, 'Enter', 3)).toBeNull();
    expect(nextTemplateMenuIndex(0, 'ArrowDown', 0)).toBeNull();
  });
});

describe('Template row menu scroll anchor guard', () => {
  it('ignores scroll events while the trigger coordinates remain unchanged or within sub-pixel rounding', () => {
    expect(hasTriggerMoved({ top: 590, left: 1129 }, { top: 590, left: 1129 })).toBe(false);
    expect(hasTriggerMoved({ top: 590, left: 1129 }, { top: 590.5, left: 1128.4 })).toBe(false);
  });

  it('flags displacement when the trigger shifts vertically or horizontally by at least 1px', () => {
    expect(hasTriggerMoved({ top: 590, left: 1129 }, { top: 588, left: 1129 })).toBe(true);
    expect(hasTriggerMoved({ top: 590, left: 1129 }, { top: 590, left: 1131 })).toBe(true);
  });
});
