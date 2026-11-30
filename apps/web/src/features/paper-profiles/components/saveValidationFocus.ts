/**
 * Reveals the control a failed save points at.
 *
 * A validation issue names a logical field (`name`, `layout.cellWidthMm`,
 * `fields.<id>`); this maps it onto the editor section that owns the control
 * (so a collapsed section can be opened first) and onto the live DOM node, then
 * scrolls it into view and gives it focus. Keeping the DOM lookup here means
 * the model stays pure and the mapping can be tested without a render.
 */

import type { PaperProfileFormField, PaperProfileSaveTarget } from '../model/saveValidation.js';
import { formFieldControlName } from '../model/saveValidation.js';
import type { SectionKey } from '../state/editorState.js';

/** Editor section that owns a form control. */
export function sectionForFormField(field: PaperProfileFormField): SectionKey {
  if (field === 'code' || field === 'name') return 'basicInfo';
  if (field.startsWith('margin')) return 'margins';
  return 'dimensions';
}

export function sectionForSaveTarget(target: PaperProfileSaveTarget): SectionKey {
  return target.kind === 'formField' ? sectionForFormField(target.field) : 'fields';
}

function scrollAndFocus(element: HTMLElement | null): boolean {
  if (!element) return false;
  // jsdom (and older browsers) may lack scrollIntoView: focus must still land.
  element.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  element.focus({ preventScroll: true });
  return true;
}

/**
 * Focus and scroll to the control (or dynamic field card) a save issue belongs
 * to. Returns `false` when nothing is in the document yet — e.g. the owning
 * section was collapsed and only just re-opened, in which case the caller
 * retries on the next frame.
 */
export function focusSaveTarget(target: PaperProfileSaveTarget, root: Document = document): boolean {
  if (target.kind === 'dynamicField') {
    // Field cards are focusable (`tabIndex=0`) and focusing one selects it.
    return scrollAndFocus(root.getElementById(`paper-field-${target.id}`));
  }
  return scrollAndFocus(root.querySelector<HTMLElement>(`[name="${formFieldControlName(target.field)}"]`));
}
