/**
 * Canva-style floating contextual pill over the design canvas when a single
 * element is selected. Uses `role="group"` (never `role="toolbar"`) so the
 * Studio keeps exactly one primary toolbar.
 */

import { normaliseFieldRotation } from '@printerops/shared';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { clampFontSize } from '../model/geometry.js';
import { PaperProfileIcon } from '../components/PaperProfileIcon.js';
import type { Translate } from '../components/types.js';

export function CanvasSelectionBar({
  editor,
  onStartInlineEdit,
  t,
}: {
  editor: PaperProfileEditor;
  onStartInlineEdit?: (id: string) => void;
  t: Translate;
}) {
  const field = editor.selectedField;
  if (!field || editor.selectedFieldIds.length !== 1) return null;

  const isTextLike = field.type === 'text' || field.type === 'date' || field.type === 'number';
  const update = (patch: Partial<typeof field>) => editor.updateField(field.id, patch);

  return (
    <div
      className="pp-studio__selection-bar"
      role="group"
      aria-label={t('studio.selectionBar.label')}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <span className="pp-studio__sel-type">
        {field.type === 'qrcode' ? 'QR' : field.type}
      </span>

      {isTextLike && onStartInlineEdit && !field.locked && (
        <button
          type="button"
          className="pp-studio__sel-btn"
          aria-label={t('studio.selectionBar.editText')}
          title={t('studio.selectionBar.editText')}
          onClick={() => onStartInlineEdit(field.id)}
        >
          <PaperProfileIcon name="edit" />
        </button>
      )}

      {isTextLike && (
        <>
          <span className="pp-studio__sel-sep" aria-hidden="true" />
          <div className="pp-studio__sel-stepper">
            <button
              type="button"
              className="pp-studio__sel-btn"
              aria-label={t('studio.selectionBar.decreaseFont')}
              title={t('studio.selectionBar.decreaseFont')}
              onClick={() => update({ fontSize: clampFontSize(field.fontSize - 1) })}
            >
              <PaperProfileIcon name="minus" />
            </button>
            <span className="pp-studio__sel-val">{`${field.fontSize} pt`}</span>
            <button
              type="button"
              className="pp-studio__sel-btn"
              aria-label={t('studio.selectionBar.increaseFont')}
              title={t('studio.selectionBar.increaseFont')}
              onClick={() => update({ fontSize: clampFontSize(field.fontSize + 1) })}
            >
              <PaperProfileIcon name="plus" />
            </button>
          </div>
          <button
            type="button"
            className="pp-studio__sel-btn pp-studio__sel-btn--bold"
            aria-pressed={field.bold}
            aria-label={t('page.paperProfiles.bold')}
            title={t('page.paperProfiles.bold')}
            onClick={() => update({ bold: !field.bold })}
          >
            B
          </button>
          <div className="pp-studio__sel-group" role="group" aria-label={t('page.paperProfiles.align')}>
            {(['left', 'center', 'right'] as const).map((align) => (
              <button
                key={align}
                type="button"
                className="pp-studio__sel-btn"
                aria-pressed={field.align === align}
                aria-label={t(`page.paperProfiles.align${align[0].toUpperCase()}${align.slice(1)}`)}
                title={t(`page.paperProfiles.align${align[0].toUpperCase()}${align.slice(1)}`)}
                onClick={() => update({ align })}
              >
                <svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                  {align === 'left' && <path d="M2 4h12M2 8h8M2 12h10" />}
                  {align === 'center' && <path d="M2 4h12M4 8h8M3 12h10" />}
                  {align === 'right' && <path d="M2 4h12M6 8h8M4 12h10" />}
                </svg>
              </button>
            ))}
          </div>
          <label className="pp-studio__sel-color" title={t('studio.inspector.textColor')}>
            <input
              type="color"
              aria-label={t('studio.inspector.textColor')}
              value={field.color}
              onChange={(event) => update({ color: event.target.value })}
            />
          </label>
        </>
      )}

      <span className="pp-studio__sel-sep" aria-hidden="true" />
      <button
        type="button"
        className="pp-studio__sel-btn"
        aria-label={t('studio.selectionBar.rotate90')}
        title={t('studio.selectionBar.rotate90')}
        disabled={Boolean(field.locked)}
        onClick={() => update({ rotation: normaliseFieldRotation((field.rotation ?? 0) + 90) })}
      >
        <PaperProfileIcon name="rotate-cw" />
      </button>
      <button
        type="button"
        className="pp-studio__sel-btn"
        aria-label={t('page.paperProfiles.duplicateField')}
        title={t('page.paperProfiles.duplicateField')}
        onClick={() => editor.duplicateField(field.id)}
      >
        <PaperProfileIcon name="copy" />
      </button>
      <button
        type="button"
        className="pp-studio__sel-btn"
        aria-pressed={Boolean(field.locked)}
        aria-label={t(field.locked ? 'page.paperProfiles.unlockField' : 'page.paperProfiles.lockField')}
        title={t(field.locked ? 'page.paperProfiles.unlockField' : 'page.paperProfiles.lockField')}
        onClick={() => editor.toggleLock(field.id)}
      >
        <PaperProfileIcon name={field.locked ? 'lock' : 'unlock'} />
      </button>
      <button
        type="button"
        className="pp-studio__sel-btn pp-studio__sel-btn--danger"
        aria-label={t('page.paperProfiles.remove')}
        title={t('page.paperProfiles.remove')}
        onClick={() => editor.deleteField(field.id)}
      >
        <PaperProfileIcon name="trash" />
      </button>
    </div>
  );
}
