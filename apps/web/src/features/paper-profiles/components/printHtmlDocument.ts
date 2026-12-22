/**
 * Prints a standalone label document — the calibration sheet — without adding
 * a dependency.
 *
 * A calibration sheet is a complete document: it carries its own `@page` size
 * and the profile transform. Rendering it inside the dashboard would inherit
 * the SPA's print styles and the operator would print a page that is not the
 * page the printer produces, which defeats the measurement. A zero-sized,
 * `aria-hidden` iframe keeps the document out of the layout while still giving
 * the browser a real print target.
 */
const PRINT_FRAME_LIFETIME_MS = 60_000;

export function printHtmlDocument(html: string): void {
  if (typeof document === 'undefined' || !document.body) return;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('tabindex', '-1');
  frame.style.position = 'fixed';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.style.visibility = 'hidden';
  document.body.append(frame);

  const frameDocument = frame.contentDocument;
  if (!frameDocument) {
    frame.remove();
    return;
  }
  frameDocument.open();
  frameDocument.write(html);
  frameDocument.close();

  const view = frame.contentWindow;
  try {
    view?.focus();
    view?.print();
  } catch {
    // Printing is best-effort: the document is still loaded in the frame, so
    // the operator can print again. Swallowing this must not break the panel.
  }
  // The print dialog blocks the main thread while the job reads the document;
  // keep the frame alive for it, then clean up.
  setTimeout(() => frame.remove(), PRINT_FRAME_LIFETIME_MS);
}
