import { AppError } from './errors.js';
import { normaliseFieldRotation } from './label-geometry.js';

/** Hard page ceiling shared by every print transport (HTML, CUPS, Windows Spooler, Raw TCP 9100). */
export const MAX_LABEL_PAGES = 8;

/** v1 limits each paper profile to one repeating row group while keeping the schema array-shaped. */
export const MAX_REPEAT_GROUPS_PER_PROFILE = 1;

/** Upper bound on rows per page to prevent runaway layout loops and validation stalls. */
export const MAX_REPEAT_ROWS_PER_PAGE = 100;

/** HTML attribute marking a repeating row group inside a companion template. */
export const REPEAT_GROUP_MARKER_ATTR = 'data-printops-repeat-group';

export type RepeatRowDirection = 'auto' | 'down' | 'right' | 'left' | 'up';

export const REPEAT_ROW_DIRECTIONS: readonly RepeatRowDirection[] = ['auto', 'down', 'right', 'left', 'up'];

export function isRepeatRowDirection(value: unknown): value is RepeatRowDirection {
  return typeof value === 'string' && (REPEAT_ROW_DIRECTIONS as readonly string[]).includes(value);
}

/**
 * A fixed-pitch repeating row group on a paper profile.
 *
 * Member fields carry `repeatGroupId === group.id` and author row 0 (`rowIdx = 0`);
 * subsequent rows advance by `rowPitchMm` perpendicular to the text direction.
 */
export interface LabelRepeatGroup {
  id: string;
  name: string;
  arrayKey: string;
  rowPitchMm: number;
  rowsPerPage: number;
  direction?: RepeatRowDirection;
}

export class RenderPageLimitExceededError extends AppError {
  constructor(
    public readonly pageCount: number,
    public readonly maxPages: number = MAX_LABEL_PAGES,
    public readonly itemCount?: number,
    public readonly rowsPerPage?: number,
  ) {
    super(
      'RENDER_PAGE_LIMIT_EXCEEDED',
      `Document requires ${pageCount} pages, exceeding the maximum of ${maxPages} pages per print job.`,
      422,
      {
        pageCount,
        maxPages,
        ...(itemCount !== undefined ? { itemCount } : {}),
        ...(rowsPerPage !== undefined ? { rowsPerPage } : {}),
      },
    );
    this.name = 'RenderPageLimitExceededError';
  }
}

export type ResolvedRepeatDirection = Exclude<RepeatRowDirection, 'auto'>;

export interface RepeatStepMm {
  dxMm: number;
  dyMm: number;
  direction: ResolvedRepeatDirection;
}

function cleanMm(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Resolve the effective row progression direction.
 *
 * `'auto'` derives the perpendicular progression from the first member field's
 * quarter turn, matching `packages/shared/src/field-limits.ts`:
 *   0°   -> down  (0, +rowPitchMm)
 *   270° -> right (+rowPitchMm, 0)
 *   90°  -> left  (-rowPitchMm, 0)
 *   180° -> up    (0, -rowPitchMm)
 */
export function resolveRepeatDirection(
  group: Pick<LabelRepeatGroup, 'direction'>,
  memberFields: readonly { rotation?: number }[] = [],
): ResolvedRepeatDirection {
  const explicit = group.direction;
  if (explicit === 'down' || explicit === 'right' || explicit === 'left' || explicit === 'up') {
    return explicit;
  }
  const rotation = normaliseFieldRotation(memberFields[0]?.rotation);
  switch (rotation) {
    case 270: return 'right';
    case 90: return 'left';
    case 180: return 'up';
    default: return 'down';
  }
}

/** Per-row millimetre delta `(dxMm, dyMm)` for a repeating row group. */
export function resolveRepeatStepMm(
  group: Pick<LabelRepeatGroup, 'rowPitchMm' | 'direction'>,
  memberFields: readonly { rotation?: number }[] = [],
): RepeatStepMm {
  const direction = resolveRepeatDirection(group, memberFields);
  const pitch = Number.isFinite(group.rowPitchMm) ? group.rowPitchMm : 0;
  switch (direction) {
    case 'right': return { dxMm: cleanMm(pitch), dyMm: 0, direction };
    case 'left': return { dxMm: cleanMm(-pitch), dyMm: 0, direction };
    case 'up': return { dxMm: 0, dyMm: cleanMm(-pitch), direction };
    default: return { dxMm: 0, dyMm: cleanMm(pitch), direction: 'down' };
  }
}

/** Return a copy of `field` shifted to row `rowIndex` (0-based). */
export function offsetFieldForRow<T extends { xMm: number; yMm: number }>(
  field: T,
  step: Pick<RepeatStepMm, 'dxMm' | 'dyMm'>,
  rowIndex: number,
): T {
  if (rowIndex === 0) return field;
  return {
    ...field,
    xMm: cleanMm(field.xMm + step.dxMm * rowIndex),
    yMm: cleanMm(field.yMm + step.dyMm * rowIndex),
  };
}

/** True when HTML template content declares a repeating row group marker. */
export function hasRepeatGroupMarker(templateContent: string): boolean {
  return templateContent.includes(REPEAT_GROUP_MARKER_ATTR);
}
