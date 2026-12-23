import { describe, expect, it } from 'vitest';

import {
  DEFAULT_FIELD_ROTATION,
  FIELD_ROTATIONS,
  isFieldRotation,
} from './template.js';

/**
 * A field rotation is a stored quarter turn. The type is compile-time; this is
 * the runtime counterpart the API validator and the repository share, so a
 * client cannot smuggle an arbitrary angle into the model.
 */
describe('field rotation vocabulary', () => {
  it('accepts only the four stored quarter turns', () => {
    expect(FIELD_ROTATIONS).toEqual([0, 90, 180, 270]);
    expect(DEFAULT_FIELD_ROTATION).toBe(0);

    for (const value of [0, 90, 180, 270]) {
      expect(isFieldRotation(value), `${value} is a quarter turn`).toBe(true);
    }
    for (const value of [45, 1, -90, 360, 90.5, '90', null, undefined, Number.NaN, true]) {
      expect(isFieldRotation(value), `${String(value)} is not a quarter turn`).toBe(false);
    }
  });
});
