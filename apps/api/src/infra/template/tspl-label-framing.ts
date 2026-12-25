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
 * This module adds only the commands that are genuinely absent, so a template
 * that already frames itself (SIZE/PRINT authored by hand) is untouched — that
 * is what keeps existing, working labels byte-identical.
 */

const CRLF = '\r\n';

/** One TSPL framing command this renderer can add to an authored label. */
export type TsplFramingCommand = 'SIZE' | 'GAP' | 'CLS' | 'PRINT';

export interface TsplLabelFraming {
  /** The payload with CRLF line endings and the missing framing commands added. */
  payload: string;
  /** Framing commands that had to be added; empty when the template framed itself. */
  added: TsplFramingCommand[];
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

/** TSPL accepts CRLF; authored templates arrive with whatever the editor saved. */
function toCrlf(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').join(CRLF);
}

/** Millimetres as TSPL writes them: `100` or `99.5`, never `100.0`. */
function millimetres(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, '');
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
  const body = toCrlf(content).replace(/^(?:\r\n)+/, '').replace(/(?:\r\n)+$/, '');
  if (body.trim().length === 0) return { payload: '', added: [] };

  const geometry = resolvePaperProfileGeometry(paperProfileForCell(paperProfile));
  const added: TsplFramingCommand[] = [];
  const prefix: string[] = [];

  if (!HAS_SIZE.test(body)) {
    prefix.push(`SIZE ${millimetres(geometry.widthMm)} mm, ${millimetres(geometry.heightMm)} mm`);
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
    prefix.push(`GAP ${millimetres(gapMm)} mm, 0 mm`);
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
  return { payload: `${lines.join(CRLF)}${CRLF}`, added };
}
