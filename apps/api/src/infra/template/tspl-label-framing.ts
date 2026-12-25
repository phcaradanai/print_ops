import type { PaperProfile } from '@printerops/domain';
import { paperProfileForCell, resolvePaperProfileGeometry } from '@printerops/domain';

/**
 * TSPL framing for authored label templates.
 *
 * A TSPL printer receives a label as one command stream that has to be framed:
 * `SIZE` states the media, `CLS` clears the image buffer and `PRINT` is the only
 * command that actually feeds a label. An operator who authors just the content
 * (`TEXT …`, `BARCODE …`) — which is what the template editor invites, and what
 * every other engine accepts — therefore sends a stream the printer buffers and
 * never prints: the socket write succeeds, PrintOps reports SUCCESS, and no
 * paper comes out. The TSPL test page on Printer Detail has always been framed
 * (`buildTsplTestLabel`); template jobs were not.
 *
 * The bound paper profile is the physical truth for the media the job is
 * printed on. A native template's `SIZE` is a copy of that truth that travels
 * with the template and goes stale the moment the template is reused on another
 * sticker: a label authored as 4 × 6 inch on a 100 × 50 mm roll feeds three
 * labels' worth of media, and a label authored as 100 × 150 mm on a 100 × 50 mm
 * roll prints one sticker per inch of nothing. When the two disagree the profile
 * wins — that is what "print at the sticker's size" means for an operator — and
 * the override is reported so the template can be corrected.
 */

const CRLF = '\r\n';
/** Media sizes within this distance are the same sticker, not a contradiction. */
const SIZE_TOLERANCE_MM = 0.5;

/** One TSPL framing command this renderer can add to an authored label. */
export type TsplFramingCommand = 'SIZE' | 'GAP' | 'CLS' | 'PRINT';

/** The size an authored `SIZE` line contradicted, and the one printed instead. */
export interface TsplSizeOverride {
  authoredWidthMm: number;
  authoredHeightMm: number;
  widthMm: number;
  heightMm: number;
}

/**
 * Where the authored coordinates reach, in printer dots, against the label's
 * dot grid. TSPL positions are absolute dots: a template copied from another
 * roll prints whatever fraction of this sticker its coordinates happen to cover,
 * and nothing in the stream says so. Measured, not guessed: widths/heights are
 * only counted where the command states them (`BAR`, `BOX`, `ERASE`,
 * `REVERSE`, `BARCODE` height), so text extents are anchor-only.
 */
export interface TsplContentExtent {
  maxXDots: number;
  maxYDots: number;
  labelWidthDots: number;
  labelHeightDots: number;
}

export interface TsplLabelFraming {
  /** The payload with CRLF line endings and the missing framing commands added. */
  payload: string;
  /** Framing commands that had to be added; empty when the template framed itself. */
  added: TsplFramingCommand[];
  /** Present when the authored SIZE contradicted the bound paper profile. */
  sizeOverride?: TsplSizeOverride;
  /** Present when the template draws at least one positioned object. */
  extent?: TsplContentExtent;
}

// TSPL keywords are case-insensitive at the start of a command line. `\b` keeps
// longer commands that merely begin with the same letters (`GAPDETECT`,
// `PRINTMODE`) out of the match.
const HAS_SIZE = /^[ \t]*SIZE\b/im;
const HAS_GAP = /^[ \t]*GAP\b/im;
// `GAPDETECT` measures the stock instead of stating it: adding a fixed GAP next
// to it would override the measurement the operator asked for.
const HAS_GAP_DETECT = /^[ \t]*GAPDETECT\b/im;
const HAS_CLS = /^[ \t]*CLS\b/im;
const HAS_PRINT = /^[ \t]*PRINT\b/im;

/**
 * `SIZE m,n` where each operand may carry its own unit. TSPL's default unit is
 * **inch** (`SIZE 4,6`), which is why an unqualified number cannot be taken as
 * millimetres.
 */
const SIZE_LINE =
  /^([ \t]*SIZE[ \t]+)([0-9]+(?:\.[0-9]+)?)(?:[ \t]*(mm|inch|in|"))?[ \t]*,[ \t]*([0-9]+(?:\.[0-9]+)?)(?:[ \t]*(mm|inch|in|"))?[ \t]*$/im;

/** Commands whose first two operands are the object's dot coordinates. */
const POSITIONED_COMMANDS = new Set([
  'TEXT', 'BARCODE', 'BAR', 'BOX', 'ERASE', 'REVERSE', 'QRCODE',
]);

/** TSPL accepts CRLF; authored templates arrive with whatever the editor saved. */
function toCrlf(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').join(CRLF);
}

/** Millimetres as TSPL writes them: `100` or `99.5`, never `100.0`. */
export function formatMillimetres(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, '');
}

/** One SIZE operand in millimetres; a bare number is TSPL's inch default. */
function operandToMillimetres(value: number, unit: string | undefined): number {
  if ((unit ?? '').toLowerCase() === 'mm') return value;
  // 6 in is 152.4 mm, not 152.39999999999998: a warning that names the size has
  // to read like the label the operator holds.
  return Math.round(value * 25.4 * 10) / 10;
}

/** Millimetres to printer dots at the profile's own resolution. */
function millimetresToDots(value: number, dpi: number): number {
  return Math.round((value * dpi) / 25.4);
}

/** Far edge of every positioned object, in dots. */
function measureExtent(body: string): { maxXDots: number; maxYDots: number } {
  let maxXDots = 0;
  let maxYDots = 0;
  const note = (x: number, y: number, width = 0, height = 0): void => {
    if (Number.isFinite(x)) maxXDots = Math.max(maxXDots, x + (Number.isFinite(width) ? width : 0));
    if (Number.isFinite(y)) maxYDots = Math.max(maxYDots, y + (Number.isFinite(height) ? height : 0));
  };
  for (const rawLine of body.split(CRLF)) {
    // TSPL separates the command from its first operand with a space
    // (`TEXT 40,40,…`) and every further operand with a comma.
    const [head = '', ...rest] = rawLine.trim().split(',');
    const words = head.trim().split(/\s+/);
    const command = (words[0] ?? '').toUpperCase();
    if (!POSITIONED_COMMANDS.has(command)) continue;
    const operands = [...words.slice(1), ...rest];
    const operand = (index: number): number => Number.parseFloat((operands[index] ?? '').trim());
    switch (command) {
      case 'BARCODE':
        // x,y,"symbology",barHeight,…
        note(operand(0), operand(1), 0, operand(3));
        break;
      case 'BAR':
      case 'ERASE':
      case 'REVERSE':
        note(operand(0), operand(1), operand(2), operand(3));
        break;
      case 'BOX':
        // x,y,x2,y2: the second corner is the far edge, not a size.
        note(operand(0), operand(1));
        note(operand(2), operand(3));
        break;
      default:
        // TEXT / QRCODE: the anchor is all the command states.
        note(operand(0), operand(1));
    }
  }
  return { maxXDots, maxYDots };
}

/**
 * Return a complete TSPL label for `content`, framed for `paperProfile`.
 *
 * An empty template stays empty: framing it would print a blank label, and the
 * caller's existing "nothing to send" handling is the honest answer.
 */
export function frameTsplLabel(
  content: string,
  paperProfile: PaperProfile,
): TsplLabelFraming {
  let body = toCrlf(content).replace(/^(?:\r\n)+/, '').replace(/(?:\r\n)+$/, '');
  if (body.trim().length === 0) return { payload: '', added: [] };

  const geometry = resolvePaperProfileGeometry(paperProfileForCell(paperProfile));
  const added: TsplFramingCommand[] = [];
  const prefix: string[] = [];

  let sizeOverride: TsplSizeOverride | undefined;
  const authoredSize = SIZE_LINE.exec(body);
  if (authoredSize) {
    const authoredWidthMm = operandToMillimetres(Number(authoredSize[2]), authoredSize[3]);
    const authoredHeightMm = operandToMillimetres(Number(authoredSize[4]), authoredSize[5]);
    const contradicts =
      Math.abs(authoredWidthMm - geometry.widthMm) > SIZE_TOLERANCE_MM
      || Math.abs(authoredHeightMm - geometry.heightMm) > SIZE_TOLERANCE_MM;
    if (contradicts) {
      body = body.replace(
        SIZE_LINE,
        `SIZE ${formatMillimetres(geometry.widthMm)} mm, ${formatMillimetres(geometry.heightMm)} mm`,
      );
      sizeOverride = {
        authoredWidthMm,
        authoredHeightMm,
        widthMm: geometry.widthMm,
        heightMm: geometry.heightMm,
      };
    }
  }

  if (!HAS_SIZE.test(body)) {
    prefix.push(`SIZE ${formatMillimetres(geometry.widthMm)} mm, ${formatMillimetres(geometry.heightMm)} mm`);
    added.push('SIZE');
  }
  // The media gap is a property of the stock, not of the label: only the profile
  // can state it. Without it the printer's own GAP calibration stays in charge,
  // which is what an operator who calibrated the device expects.
  const gapMm = paperProfile.gapMm;
  if (
    !HAS_GAP.test(body)
    && !HAS_GAP_DETECT.test(body)
    && typeof gapMm === 'number'
    && Number.isFinite(gapMm)
    && gapMm > 0
  ) {
    prefix.push(`GAP ${formatMillimetres(gapMm)} mm, 0 mm`);
    added.push('GAP');
  }
  if (!HAS_CLS.test(body)) {
    prefix.push('CLS');
    added.push('CLS');
  }

  const suffix: string[] = [];
  if (!HAS_PRINT.test(body)) {
    suffix.push('PRINT 1,1');
    added.push('PRINT');
  }

  const lines = [...prefix, body, ...suffix].filter((line) => line.length > 0);
  const measured = measureExtent(body);
  const extent: TsplContentExtent | undefined = measured.maxXDots === 0 && measured.maxYDots === 0
    ? undefined
    : {
        ...measured,
        labelWidthDots: millimetresToDots(geometry.widthMm, geometry.dpi),
        labelHeightDots: millimetresToDots(geometry.heightMm, geometry.dpi),
      };
  return {
    payload: `${lines.join(CRLF)}${CRLF}`,
    added,
    ...(sizeOverride ? { sizeOverride } : {}),
    ...(extent ? { extent } : {}),
  };
}
