import type { RefObject } from 'react';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { IconButton } from '../../../components/ui/index.js';
import { Section } from './editorPrimitives.js';
import { FieldCard } from './FieldCard.js';
import { PaperProfileIcon } from './PaperProfileIcon.js';
import type { Translate } from './types.js';
import { perfBegin, perfEnd } from '../model/perfTrace.js';

export function DynamicFieldsSection({ editor, t, anchorRef, onNotice }: {
  editor: PaperProfileEditor;
  t: Translate;
  anchorRef: RefObject<HTMLDivElement>;
  onNotice: (message: string) => void;
}) {
  const __ppRenderStart = perfBegin('DynamicFieldsSection');
  const fields = editor.ux.dynamicFields;
  // Per-card primitives: building the selection set once keeps the mapping O(n)
  // and lets the memoised cards bail out unless their own flags moved.
  const selectedFieldId = editor.state.selectedFieldId;
  const selectedIds = new Set(editor.selectedFieldIds);
  const add = () => {
    editor.addField();
    onNotice(t('page.paperProfiles.addedFieldNote'));
  };
  const __ppTree = (
    <div ref={anchorRef} className="pp-section-anchor">
      <Section title={t('page.paperProfiles.fieldsCount').replace('{n}', String(fields.length))} icon={<PaperProfileIcon name="fields" />}
        open={editor.state.sectionsOpen.fields}
        onToggle={() => editor.setSection('fields', !editor.state.sectionsOpen.fields)}>
        {fields.length === 0 && (
          <div className="pp-fields-empty">
            <div className="pp-fields-empty__copy">
              <span className="pp-fields-empty__icon" aria-hidden="true"><PaperProfileIcon name="fields" /></span>
              <div><strong>{t('page.paperProfiles.noCustomFields')}</strong><p>{t('page.paperProfiles.clickAddField')}</p></div>
            </div>
            <IconButton variant="primary" className="pp-tool-btn"
              label={t('page.paperProfiles.addField')} onClick={add}>
              <PaperProfileIcon name="plus" />
            </IconButton>
          </div>
        )}
        <p className="pp-preview-only-hint">{t('page.paperProfiles.previewOnlyHint')}</p>
        {/* Each card states its own blocking reason, next to the field it is
            about, instead of listing them all away from the offending field. */}
        <div className="pp-field-list">
          {fields.map((field) => (
          <FieldCard
            key={field.id}
            field={field}
            editor={editor}
            form={editor.form}
            selected={field.id === selectedFieldId}
            inSelection={selectedIds.has(field.id)}
            t={t}
          />
        ))}
        </div>
        {fields.length > 0 && (
          <IconButton variant="primary" className="pp-add-field"
            label={t('page.paperProfiles.addField')} onClick={add}>
            <PaperProfileIcon name="plus" />
          </IconButton>
        )}
      </Section>
    </div>
  );
  perfEnd('DynamicFieldsSection', __ppRenderStart);
  return __ppTree;
}
