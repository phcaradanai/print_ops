import type { FieldRotation, PaperOutputPolicy, PaperProfileRepeatGroup, RepeatRowDirection } from '@printerops/domain';

/**
 * How an output that does not fit the fed sheet is resolved. The type is the
 * domain's, so the editor, the API and every transport whitelist one list.
 */
export type { FieldRotation, PaperOutputPolicy, PaperProfileRepeatGroup, RepeatRowDirection };

export type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';
export type PaperOrientation = 'portrait' | 'landscape';
export type DisplayUnit = 'mm' | 'cm' | 'px';
export type ImportPhase = 'select' | 'analyzing' | 'review' | 'importing' | 'success' | 'error';
export type ImportFitMode = 'contain' | 'cover' | 'stretch';
export type ImportFitModeLabel =
  | 'page.paperProfiles.importFitContain'
  | 'page.paperProfiles.importFitCover'
  | 'page.paperProfiles.importFitStretch';
export type DynamicFieldType = 'text' | 'barcode' | 'qrcode' | 'date' | 'number' | 'shape' | 'image';

/**
 * Where a field sits inside its position target, named the way an operator
 * reads a nine-square pad. The presets are one-time moves; a persisted
 * `FieldAnchor` re-applies one when the surface changes size.
 */
export type FieldPositionPreset =
  | 'top-left' | 'top' | 'top-right'
  | 'left' | 'center' | 'right'
  | 'bottom-left' | 'bottom' | 'bottom-right';

/**
 * The surface a position preset measures against.
 *
 * `printable` is the whole printable area of the sheet. `cell` is the current
 * label cell, which only exists while the multi-column tiling is on; a
 * single-label profile's design surface *is* the printable area.
 */
export type FieldPositionTarget = 'printable' | 'cell';

/**
 * A field's optional persistent anchoring.
 *
 * `preset` and `target` say which relationship the operator asked for, and the
 * two offsets are the footprint point (the corner/edge/centre of the field's
 * *transformed* box) measured from the field's own anchor, in millimetres of
 * design-canvas space. Storing the offset instead of a measured box means the
 * reducer can re-project the field on a pure resize, without a DOM measurement
 * and without a second transform path.
 */
export interface FieldAnchor {
  preset: FieldPositionPreset;
  target: FieldPositionTarget;
  /** Footprint point X minus the field anchor X, mm (design-canvas space). */
  offsetXMm: number;
  /** Footprint point Y minus the field anchor Y, mm (design-canvas space). */
  offsetYMm: number;
}

/**
 * Where a text-like field's lines sit inside its own box. `top` is the
 * historical behaviour and reproduces it byte for byte; the other two only
 * exist when the operator chose them.
 */
export type TextVerticalAlign = 'top' | 'middle' | 'bottom';
export type DynamicFieldBarcodeSymbology = 'code128' | 'code39' | 'ean13' | 'datamatrix';

export interface DynamicField {
  id: string;
  key: string;
  label: string;
  defaultValue: string;
  type: DynamicFieldType;
  barcodeSymbology?: DynamicFieldBarcodeSymbology;
  barcodeHeightMm?: number;
  barcodeWidthMm?: number;
  qrSizeMm?: number;
  xMm: number;
  yMm: number;
  fontSize: number;
  bold: boolean;
  color: string;
  displayWidthMm?: number;
  bgColor?: string;
  shrinkToFit?: boolean;
  /** Text-like fields with displayWidthMm: wrap onto up to this many lines (unset/1 = one line). */
  maxLines?: number;
  /** Editor-only: a locked field can't be dragged, nudged, aligned or resized. */
  locked?: boolean;
  /** shape/image fields: fixed box size in mm. */
  boxWidthMm?: number;
  boxHeightMm?: number;
  /** shape fields: outline thickness in mm (0 = fill only), drawn in `color`; fill is bgColor. */
  borderMm?: number;
  /** image fields: a PNG or JPEG data URI (logo), drawn contained in the box. */
  imageDataUri?: string;
  /** Text-like fields: printed before/after the value. */
  prefix?: string;
  suffix?: string;
  /** number fields: fixed decimal places; thousands groups with ",". */
  decimals?: number;
  thousands?: boolean;
  /** date fields: e.g. DD/MM/BBBB (BBBB = Buddhist year). Value must be ISO yyyy-mm-dd[Thh:mm]. */
  dateFormat?: string;
  align: 'left' | 'center' | 'right';
  /**
   * Text-like fields only: where the printed lines sit inside the field's own
   * line box. Omitted means `top`, the behaviour every legacy profile prints.
   */
  verticalAlign?: TextVerticalAlign;
  /**
   * Optional persistent anchoring. Absent means the field is free: its saved
   * X/Y never move when the paper or cell is resized. Present means the reducer
   * re-projects the field so the named relationship survives that resize.
   */
  anchor?: FieldAnchor;
  /** Quarter turn of this field about its own anchor, independent of the paper's rotation. */
  rotation?: FieldRotation;
  /** Optional repeating row group id; `key` resolves relative to each array item. */
  repeatGroupId?: string;
}

export interface PaperProfileLayout {
  columns: number;
  cellWidthMm: number;
  cellHeightMm: number;
  columnGapMm: number;
  rowPitchMm: number;
  /**
   * Persisted multi-column switch, stored inside the layout block so it is
   * saved, imported, exported, duplicated and snapshotted with the numbers it
   * governs. Absent means "legacy": ON iff `columns > 1` — see
   * `isMultiColumnEnabled` in @printerops/shared, the one rule every layer reads.
   */
  enabled?: boolean;
  /** Equal-width sizing option: 'auto' keeps the cell width equal across columns. */
  sizing?: 'auto' | 'manual';
}

export interface PaperForm {
  code: string;
  name: string;
  widthMm: number;
  gapMm?: number;
  heightMm: number;
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  dpi: number;
  orientation: PaperOrientation;
  unit: 'mm' | 'inch';
  rotation?: number;
  flipHorizontal?: boolean;
  flipVertical?: boolean;
  /**
   * What happens when the rotated page does not fit the sheet. Omitted means
   * `actual`: print at 100% and report the overflow instead of shrinking it.
   */
  outputPolicy?: PaperOutputPolicy;
  layout?: PaperProfileLayout;
  repeatGroups?: PaperProfileRepeatGroup[];
}

export interface PaperProfile extends Omit<PaperForm, 'rotation' | 'flipHorizontal' | 'flipVertical' | 'outputPolicy'> {
  id: string;
  rotation?: number;
  flipHorizontal?: boolean;
  flipVertical?: boolean;
  outputPolicy?: PaperOutputPolicy;
  fields: DynamicField[];
  createdAt: Date;
  updatedAt: Date;
}

export interface PaperProfileUx {
  displayUnit: DisplayUnit;
  fontSize: number;
  fontWeight: 'normal' | 'bold';
  fontColor: string;
  bgColor: string;
  watermarkText: string;
  watermarkOpacity: number;
  dynamicFields: DynamicField[];
}


export interface ImportAnalyzeResult {
  detectedMimeType: string;
  fileSizeBytes: number;
  sha256: string;
  pixelWidth: number;
  pixelHeight: number;
  detectedDpi: number | null;
  suggestedDpi: number;
  suggestedWidthMm: number;
  suggestedHeightMm: number;
  warnings: string[];
}

export interface ImportResult {
  profile: PaperProfile;
  artwork: { id: string; fitMode: ImportFitMode };
  duplicate: boolean;
}

export interface ArtworkData {
  dataBase64: string;
  mimeType: string;
  pixelWidth: number;
  pixelHeight: number;
  fitMode: ImportFitMode;
}

export interface ImportRequestBody {
  fileName: string;
  declaredMimeType: string;
  dataBase64: string;
  profile: PaperForm;
  fitMode: ImportFitMode;
}

/** A problem in the editor, located at `field` and phrased by `messageKey`
 * with `{name}`-style placeholders filled from `params`. */
export interface ValidationIssue {
  field: string;
  messageKey: string;
  params?: Record<string, string | number>;
}
