/**
 * Which link clicks the unsaved-changes guard has to intercept.
 *
 * Kept as a pure decision function so the whole exclusion table — external
 * destinations, new tabs, downloads, in-page anchors, modified clicks — is
 * unit-testable without a browser, and so `UnsavedChangesProvider` only owns
 * the wiring (listener, dialog, navigation).
 */

/** Modifier state of the click being judged. */
export interface GuardClickModifiers {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** The parts of an `<a href>` element that decide whether it leaves the page. */
export interface GuardAnchor {
  /** Resolved absolute URL (`HTMLAnchorElement.href`). */
  href: string;
  /** Raw `href` attribute, so `#section` in-page jumps stay untouched. */
  rawHref: string | null;
  /** `target` attribute. */
  target: string | null;
  /** True when the element carries the `download` attribute. */
  download: boolean;
  /** `rel` attribute. */
  rel: string | null;
}

/**
 * Returns the in-app path a click would navigate to when the unsaved-changes
 * dialog must gate it, or `null` when the click is not a same-page route change
 * the guard owns.
 *
 * The rule is deliberately narrow: only a plain left click on an internal link
 * that actually changes the route is a navigation the operator could lose work
 * to. Everything the browser or the operator resolves elsewhere (a new tab, a
 * download, an external site, a middle/right click, a Ctrl/Shift click) is not
 * intercepted, and neither is a jump inside the current document.
 */
export function guardedNavigationPath(
  anchor: GuardAnchor,
  click: GuardClickModifiers,
  currentHref: string,
): string | null {
  // Modified and non-primary clicks are the operator explicitly choosing where
  // the destination opens; intercepting them would fight that choice.
  if (click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return null;
  // `_blank` (and any named frame) never replaces the page being edited.
  if (anchor.target && anchor.target !== '_self') return null;
  if (anchor.download) return null;
  if ((anchor.rel ?? '').split(/\s+/).includes('external')) return null;

  const raw = anchor.rawHref?.trim() ?? '';
  // `href="#"`, `href="#main-content"`: same document, nothing to lose.
  if (raw === '' || raw.startsWith('#')) return null;

  let url: URL;
  let current: URL;
  try {
    url = new URL(anchor.href);
    current = new URL(currentHref);
  } catch {
    return null;
  }
  // `mailto:`, `tel:`, `javascript:` and any other non-http scheme.
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.origin !== current.origin) return null;
  // Same route: a NavLink to the page already open does not navigate, and a
  // hash change on the current path is an in-page jump.
  if (url.pathname === current.pathname && url.search === current.search) return null;

  return `${url.pathname}${url.search}${url.hash}`;
}
