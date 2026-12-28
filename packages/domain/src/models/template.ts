export type TemplateEngine =
  | 'RAW_TEXT'
  | 'DPL'
  | 'ZPL'
  | 'TSPL'
  | 'EPL'
  | 'HTML'
  | 'PDF_LIKE_PREVIEW'
  | 'JSON_LAYOUT';

export type TemplateStatus = 'DRAFT' | 'PUBLISHED' | 'DISABLED' | 'ARCHIVED';
export type Orientation = 'portrait' | 'landscape';
export type PaperUnit = 'mm' | 'inch';

/**
 * How an output that does not fit the fed sheet is resolved.
 *
 * - `actual` (default): print at 100%. Element sizes never change; anything that
 *   leaves the sheet is reported as a geometry issue instead of silently shrunk.
 * - `rotate-media`: turn the document and swap the output page dimensions, so it
 *   still prints at 100% when the printer can be fed that way.
 * - `fit`: uniformly scale down (never up) so everything fits. Explicit opt-in.
 * - `crop`: keep 100% and clip to the sheet, with the clipped area reported.
 */
export type PaperOutputPolicy = 'actual' | 'rotate-media' | 'fit' | 'crop';

/** The four stored policies, for whitelisting a request body. */
export const PAPER_OUTPUT_POLICIES: readonly PaperOutputPolicy[] = ['actual', 'rotate-media', 'fit', 'crop'];

/** The default every profile without an explicit policy prints with. */
export const DEFAULT_PAPER_OUTPUT_POLICY: PaperOutputPolicy = 'actual';

/** True only for one of the four stored policies. */
export function isPaperOutputPolicy(value: unknown): value is PaperOutputPolicy {
  return typeof value === 'string' && (PAPER_OUTPUT_POLICIES as readonly string[]).includes(value);
}

/** A stored/loose value to a usable policy: anything unknown prints at 100%. */
export function toPaperOutputPolicy(value: unknown): PaperOutputPolicy {
  return isPaperOutputPolicy(value) ? value : DEFAULT_PAPER_OUTPUT_POLICY;
}
export type WebhookAuthMode = 'NONE' | 'API_KEY';

export interface PrintTemplate {
  id: string;
  templateCode: string;
  name: string;
  description?: string;
  engine: TemplateEngine;
  content: string;
  version: number;
  status: TemplateStatus;
  paperProfileId?: string;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export type CreatePrintTemplateInput = Omit<
  PrintTemplate,
  'id' | 'version' | 'status' | 'createdAt' | 'updatedAt' | 'updatedBy'
> & {
  status?: TemplateStatus;
  version?: number;
  updatedBy?: string;
};

/**
 * A field's own quarter turn, about its own anchor and independent of the
 * paper's rotation.
 *
 * Quarter turns only: that is the vocabulary every transport in the pipeline can
 * print — the HTML and raster paths, TSPL object rotation and Datamax DPL object
 * rotation — and a thermal printer has no meaningful arbitrary angle. An editor
 * may offer a free-angle control, but it must snap the angle to one of these four
 * before the value reaches the stored profile (see `normaliseFieldRotation` in
 * @printerops/shared); the model never carries a float.
 */
export type FieldRotation = 0 | 90 | 180 | 270;

/** The four stored field rotations, for whitelisting a request body. */
export const FIELD_ROTATIONS: readonly FieldRotation[] = [0, 90, 180, 270];

/** The default every field without an explicit rotation prints with. */
export const DEFAULT_FIELD_ROTATION: FieldRotation = 0;

/** True only for one of the four stored quarter turns. */
export function isFieldRotation(value: unknown): value is FieldRotation {
  return value === 0 || value === 90 || value === 180 || value === 270;
}

/** shape (box/line) and image (logo) are static: they print the same on every label. */
export type PaperProfileFieldType = 'text' | 'barcode' | 'qrcode' | 'date' | 'number' | 'shape' | 'image';

/** 1D symbologies supported for a 'barcode' field. Ignored for 'qrcode' fields
 * (QR is always its own symbology). Defaults to 'code128' when unset. */
export type BarcodeSymbology = 'code128' | 'code39' | 'ean13' | 'datamatrix';

/** Direction consecutive rows advance inside a repeating row group. */
export type RepeatRowDirection = 'auto' | 'down' | 'right' | 'left' | 'up';

export const REPEAT_ROW_DIRECTIONS: readonly RepeatRowDirection[] = ['auto', 'down', 'right', 'left', 'up'];

export function isRepeatRowDirection(value: unknown): value is RepeatRowDirection {
  return typeof value === 'string' && (REPEAT_ROW_DIRECTIONS as readonly string[]).includes(value);
}

/** A fixed-pitch repeating row group on a paper profile (v1 allows at most 1 per profile). */
export interface PaperProfileRepeatGroup {
  id: string;
  name: string;
  arrayKey: string;
  rowPitchMm: number;
  rowsPerPage: number;
  direction?: RepeatRowDirection;
}

/**
 * A named print position on a paper profile — set up visually in the paper
 * profile editor, referenced as {{key}} by the profile's companion template.
 */
export interface PaperProfileField {
  id: string;
  key: string;
  label: string;
  defaultValue: string;
  type: PaperProfileFieldType;
  /** When set, this field belongs to a repeating row group and `key` resolves against each array item. */
  repeatGroupId?: string;
  /** Only meaningful when type === 'barcode'. */
  barcodeSymbology?: BarcodeSymbology;
  /** Only meaningful when type === 'barcode'. Bar height in mm. Defaults to 12mm when unset. */
  barcodeHeightMm?: number;
  /** Only meaningful when type === 'barcode'. Bounding-box width in mm. When
   * unset, the barcode keeps its natural width. */
  barcodeWidthMm?: number;
  /** Only meaningful when type === 'qrcode'. Side length in mm. Defaults to 20mm when unset. */
  qrSizeMm?: number;
  xMm: number;
  yMm: number;
  fontSize: number;
  bold: boolean;
  color: string;
  /** Text-like fields only: fixed box width in mm; longer text is clipped. Unset = natural width. */
  displayWidthMm?: number;
  /** Text-like fields only: box background as #rrggbb. Unset = transparent. */
  bgColor?: string;
  /** Text-like fields with displayWidthMm only: shrink the font so the printed value fits the box instead of clipping. */
  shrinkToFit?: boolean;
  /** Text-like fields with displayWidthMm: wrap onto up to this many lines (unset/1 = one line). */
  maxLines?: number;
  /** Editor-only: a locked field can't be moved or resized in the editor. Not used when printing. */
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
   * Quarter turn of this field about its own anchor (xMm, yMm), independent of
   * the paper rotation. Omitted means upright, so every legacy profile keeps
   * printing exactly as before.
   */
  rotation?: FieldRotation;
}

/**
 * Physical repeated-label layout. Omitting it preserves legacy one-cell
 * profiles; consumers resolve that case from the printable media area.
 */
export interface PaperProfileLayout {
  columns: number;
  cellWidthMm: number;
  cellHeightMm: number;
  columnGapMm: number;
  /** Distance between the origins of consecutive feed rows. */
  rowPitchMm: number;
  /**
   * THE PERSISTED MULTI-COLUMN SWITCH.
   *
   * Stored inside the layout block, not at the profile's top level, because
   * the block is what every save payload, import, export, duplication, version
   * snapshot and job snapshot copies wholesale: the switch can never travel
   * without the cell numbers it governs, or the numbers without the switch.
   *
   * - absent: a legacy profile. Multi-column printing is ON iff `columns > 1`,
   *   which is exactly what keeps a legacy 2-up/3-up profile printing as before
   *   and keeps `columns: 1` a single label.
   * - `false`: OFF. The single-label workflow; cells, gaps and row pitch are
   *   preserved untouched for a later reactivation and ignored by geometry.
   * - `true`: ON. The column/row controls stay available even while `columns`
   *   is 1, so the operator can add columns.
   *
   * `isMultiColumnEnabled` / `isTilingPaperLayout` below are the only readers;
   * `resolvePaperProfileLayout` normalises the mode on read.
   */
  enabled?: boolean;
  /**
   * How the cell width is derived: `auto` keeps it equal to
   * `(printable − gaps) / columns`; `manual` lets the operator type it.
   * Absent means the editor infers it from the stored numbers. Carried so an
   * operator's choice survives save/import/export like the switch does.
   */
  sizing?: 'auto' | 'manual';
}

/**
 * Whether multi-column printing is switched ON for a stored layout.
 *
 * The one migration rule of this feature: a profile written before the switch
 * existed is ON iff it has more than one column. Do not test `columns` alone
 * anywhere else — a profile switched off still stores its columns.
 */
export function isMultiColumnEnabled(layout?: PaperProfileLayout | null): boolean {
  if (typeof layout?.enabled === 'boolean') return layout.enabled;
  const columns = layout?.columns;
  return typeof columns === 'number' && Number.isFinite(columns) && columns > 1;
}

/** A real tiling: the switch is ON and there is more than one column. */
export function isTilingPaperLayout(layout?: PaperProfileLayout | null): boolean {
  return isMultiColumnEnabled(layout)
    && typeof layout?.columns === 'number'
    && Number.isFinite(layout.columns)
    && layout.columns > 1;
}

/**
 * Read migration for a stored block: make the effective switch explicit
 * (`enabled`) without touching any number, so every API consumer receives the
 * mode instead of having to re-derive it from `columns`. Identity for no layout.
 */
export function normaliseStoredPaperLayout(
  layout?: PaperProfileLayout | null,
): PaperProfileLayout | undefined {
  if (!layout) return undefined;
  return { ...layout, enabled: isMultiColumnEnabled(layout) };
}

export interface PaperProfile {
  id: string;
  code: string;
  name: string;
  widthMm: number;
  /** Non-printing gap after the label in the feed direction, in mm. */
  gapMm?: number;
  heightMm: number;
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  dpi: number;
  orientation: Orientation;
  unit: PaperUnit;
  rotation?: number;
  flipHorizontal?: boolean;
  flipVertical?: boolean;
  /**
   * What happens when the rotated/mirrored page does not fit the fed sheet.
   * Omitted means `actual` — the stored geometry is unchanged and an over-sized
   * output is reported instead of being silently shrunk.
   */
  outputPolicy?: PaperOutputPolicy;
  /** Optional so existing stored profiles remain valid as a one-cell layout. */
  layout?: PaperProfileLayout;
  /** Optional repeating row groups (v1 allows at most 1 group; stored as an array for future growth). */
  repeatGroups?: PaperProfileRepeatGroup[];
  fields: PaperProfileField[];
  createdAt: Date;
  updatedAt: Date;
}

export type CreatePaperProfileInput = Omit<PaperProfile, 'id' | 'createdAt' | 'updatedAt' | 'fields'> & {
  fields?: PaperProfileField[];
};

export interface PrinterTemplateBinding {
  id: string;
  printerCode: string;
  templateCode: string;
  paperProfileId: string;
  isDefault: boolean;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type CreatePrinterTemplateBindingInput = Omit<PrinterTemplateBinding, 'id' | 'createdAt' | 'updatedAt'>;

export interface MatchRule {
  field: string;
  op: 'eq';
  value: string | number | boolean;
}

export interface WebhookRoutePolicy {
  id: string;
  policyCode: string;
  name: string;
  matchRules: { when: MatchRule[] };
  printerMapping: Record<string, unknown>;
  templateMapping: Record<string, unknown>;
  payloadMapping: Record<string, string>;
  priorityMapping?: Record<string, unknown>;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type CreateWebhookRoutePolicyInput = Omit<WebhookRoutePolicy, 'id' | 'createdAt' | 'updatedAt'>;

/**
 * The fields PrintOps itself contributes to an acceptance callback — the shape
 * of the intake response, which is the only `result` ever handed to a
 * templatable callback. A `callbackPayloadTemplate` reaches these with the
 * `$$.field` namespace; `$.field` stays reserved for the caller's own intake
 * payload. Terminal result callbacks resolve the same template against the v2
 * envelope (so `$$.status` carries the real final status).
 *
 * Shared so the API resolves and the Webhooks page offers exactly the same
 * seven keys — a UI that advertises a field the resolver cannot supply is how
 * the fabricated `$.event` / `$.printerId` list happened in the first place.
 */
export const ACCEPTANCE_CALLBACK_SYSTEM_FIELDS = [
  'print_job_id',
  'job_id',
  'request_id',
  'trace_id',
  'source_system',
  'created_at',
  'queued_at',
  'resolved_printer_code',
  'resolved_template_code',
  'location_code',
  'printer_ip',
  'status',
  'duplicate',
] as const;

export type AcceptanceCallbackSystemField = (typeof ACCEPTANCE_CALLBACK_SYSTEM_FIELDS)[number];

/**
 * Every key of the unified v2 callback envelope (see
 * apps/api/src/services/callback-payload.ts). These are the keys a receiver
 * sees in ANY status; the acceptance-template resolver can supply them all,
 * including the ones that are not direct intake-response fields
 * (`event_type`, `occurred_at`, `timeline.*`, `delivery.*`, …).
 *
 * Shared so the Webhooks page offers the complete v2 vocabulary as
 * `$$.field` tokens instead of only the raw intake-response subset.
 */
export const CALLBACK_ENVELOPE_SYSTEM_FIELDS = [
  'version',
  'event_type',
  'occurred_at',
  'request_id',
  'job_id',
  'source_system',
  'client_id',
  'status',
  'data_quality',
  'missing_fields',
  'render_warnings',
  'printer_code',
  'location_code',
  'printer_ip',
  'runner_id',
  'trace_id',
  'duplicate',
  'error',
  'timeline.accepted_at',
  'timeline.queued_at',
  'timeline.started_at',
  'timeline.terminal_at',
  'delivery.transports',
  'delivery.nats_mode',
] as const;

export type CallbackEnvelopeSystemField = (typeof CALLBACK_ENVELOPE_SYSTEM_FIELDS)[number];

export interface WebhookEndpoint {
  id: string;
  endpointCode: string;
  name: string;
  sourceSystem: string;
  authMode: WebhookAuthMode;
  apiKey?: string;
  enabled: boolean;
  routePolicyId: string;
  /**
   * How PrintOps notifies the caller after the job is created (and, optionally,
   * after the print result is known). Supports BOTH an HTTP callback (POST to a
   * URL) and a NATS reply on a subject — the same endpoint can fan out to
   * either or both transports independently.
   */
  callbackTransport?: 'NONE' | 'HTTP' | 'NATS' | 'BOTH';
  /** HTTP callback target. May be a literal URL or a `$.field` path into the intake payload (dynamic per request). */
  callbackUrl?: string;
  /** NATS reply subject template. May be a literal subject or a `$.field` path into the intake payload. */
  callbackNatsSubject?: string;
  /**
   * Optional JSON payload template sent to the ACCEPTANCE callback. Keys map to
   * literal values; `$.field` resolves from the ORIGINAL intake payload (so the
   * caller gets back what they sent) and `$$.field` resolves from the intake
   * response PrintOps produced (see ACCEPTANCE_CALLBACK_SYSTEM_FIELDS), so a
   * custom template can carry both instead of trading one for the other. When
   * empty, a default envelope `{ request_id, print_job_id, status, trace_id,
   * duplicate }` is used.
   */
  callbackPayloadTemplate?: Record<string, unknown>;
  /** Send the callback only after the print result (success/failure) is known, instead of immediately after job creation. Defaults to false. */
  callbackOnPrintResult?: boolean;
  /** Environment-backed secret reference. The secret itself is never stored. */
  callbackSigningSecretRef?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type CreateWebhookEndpointInput = Omit<WebhookEndpoint, 'id' | 'createdAt' | 'updatedAt'>;

/**
 * A render warning a transport can key on, alongside the prose every caller
 * already shows.
 */
export type TemplateRenderWarningCode = 'FIELD_ROTATION_UNSUPPORTED' | 'REPEAT_GROUP_UNSUPPORTED';

export interface TemplateRenderWarning {
  code: TemplateRenderWarningCode;
  /** The engine that produced the warning, e.g. 'ZPL' or 'Datamax DPL'. */
  engine: string;
  /** Key of the offending field or repeat group arrayKey. */
  fieldKey: string;
  /** The field's stored quarter turn (for FIELD_ROTATION_UNSUPPORTED). */
  rotationDeg?: FieldRotation;
  /** The repeat group id (for REPEAT_GROUP_UNSUPPORTED). */
  repeatGroupId?: string;
  /** Human-readable prose; the same text is pushed into the plain `warnings`. */
  message: string;
}

/** One warning for a field whose quarter turn an engine cannot print. */
export function fieldRotationUnsupportedWarning(
  engine: string,
  fieldKey: string,
  rotationDeg: FieldRotation,
): TemplateRenderWarning {
  return {
    code: 'FIELD_ROTATION_UNSUPPORTED',
    engine,
    fieldKey,
    rotationDeg,
    message: `FIELD_ROTATION_UNSUPPORTED: the ${engine} engine cannot rotate a field, so '${fieldKey}' `
      + `will print upright instead of ${rotationDeg}°; use an HTML template to print it turned.`,
  };
}

/** One warning when a native engine encounters a paper profile with repeating row groups. */
export function repeatGroupUnsupportedWarning(
  engine: string,
  groupName: string,
  arrayKey: string,
  repeatGroupId?: string,
): TemplateRenderWarning {
  return {
    code: 'REPEAT_GROUP_UNSUPPORTED',
    engine,
    fieldKey: arrayKey,
    ...(repeatGroupId ? { repeatGroupId } : {}),
    message: `REPEAT_GROUP_UNSUPPORTED: the ${engine} engine does not support repeating row group '${groupName}' `
      + `('${arrayKey}'); use an HTML template for repeating rows and multi-page pagination.`,
  };
}

/** The prose form of a typed render warning, for the existing `warnings` channel. */
export function formatRenderWarning(warning: TemplateRenderWarning): string {
  return warning.message;
}

/** What rendering one label produced: the payload, warnings and timing. */
export interface RenderPrintPayloadResult {
  renderedPrintPayload: string;
  warnings: string[];
  /** The same warnings, machine-readable; omitted when there are none. */
  renderWarnings?: TemplateRenderWarning[];
  /** Total physical label pages emitted for this job (defaults to 1). */
  pageCount?: number;
  renderTimeMs: number;
}

export interface TemplatePreview {
  templateCode: string;
  paperProfile: PaperProfile;
  samplePayload: Record<string, unknown>;
  renderedPreview: string;
  renderedPrintPayload: string;
  warnings: string[];
  /** Machine-readable subset of `warnings`; omitted when there are none. */
  renderWarnings?: TemplateRenderWarning[];
  /** Total physical label pages emitted for this preview (defaults to 1). */
  pageCount?: number;
  renderTimeMs: number;
}
