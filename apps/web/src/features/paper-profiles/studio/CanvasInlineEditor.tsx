/**
 * Floating inline text editor opened when double-clicking a text-like element on
 * the canvas (or pressing Edit text in the floating selection bar). Updates the
 * live canvas as the operator types; Enter commits & closes, Escape reverts to
 * the original value before opening.
 */

import { useEffect, useRef } from 'react';
import { PaperProfileIcon } from '../components/PaperProfileIcon.js';
import type { Translate } from '../components/types.js';
import type { DynamicField } from '../model/types.js';

export function CanvasInlineEditor({
  field,
  onCommit,
  onCancel,
  onClose,
  t,
}: {
  field: DynamicField | null;
  onCommit: (id: string, value: string) => void;
  onCancel: (id: string, originalValue: string) => void;
  onClose: () => void;
  t: Translate;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const originalRef = useRef<{ id: string; value: string } | null>(null);

  useEffect(() => {
    if (!field) {
      originalRef.current = null;
      return;
    }
    originalRef.current = { id: field.id, value: field.defaultValue };
    const input = inputRef.current;
    if (input) {
      input.focus({ preventScroll: true });
      input.select();
    }
  }, [field?.id]);

  if (!field) return null;

  return (
    <div
      className="pp-studio__inline-editor"
      role="group"
      aria-label={t('studio.inlineEditor.label')}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <span className="pp-studio__inline-badge" aria-hidden="true">
        <PaperProfileIcon name="edit" />
      </span>
      <input
        ref={inputRef}
        type="text"
        className="pp-studio__inline-input"
        aria-label={t('studio.inlineEditor.label')}
        placeholder={t('studio.inlineEditor.placeholder')}
        value={field.defaultValue}
        onChange={(event) => onCommit(field.id, event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') {
            event.preventDefault();
            onClose();
            return;
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            const original = originalRef.current;
            if (original && original.id === field.id) {
              onCancel(field.id, original.value);
            }
            onClose();
          }
        }}
      />
      <span className="pp-studio__inline-hint">{t('studio.inlineEditor.hint')}</span>
      <button
        type="button"
        className="pp-studio__inline-done"
        onClick={onClose}
      >
        {t('studio.inlineEditor.done')}
      </button>
    </div>
  );
}
