import type { PaperOutputPolicy } from '@printerops/domain';

/**
 * How an output that does not fit the fed sheet is resolved. The type is the
 * domain's, so the editor, the API and every transport whitelist one list.
 */
export type { PaperOutputPolicy };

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
  /** Clockwise rotation of this field on the label, in quarter turns. */
  rotation?: 0 | 90 | 180 | 270;
  align: 'left' | 'center' | 'right';
}

export interface PaperProfileLayout {
  columns: number;
  cellWidthMm: number;
  cellHeightMm: number;
  columnGapMm: number;
  rowPitchMm: number;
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
