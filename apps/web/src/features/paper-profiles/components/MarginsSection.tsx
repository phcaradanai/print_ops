import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { Section } from './editorPrimitives.js';
import { DimensionInput } from './DimensionsSection.js';
import type { PaperProfileFieldMessages } from '../model/saveValidation.js';
import type { Translate } from './types.js';
import { PaperProfileIcon } from './PaperProfileIcon.js';

export function MarginsSection({ editor, t, anchorRef, fieldErrors }: {
  editor: PaperProfileEditor;
  t: Translate;
  anchorRef: React.RefObject<HTMLDivElement>;
  /** Inline messages from the last blocked save, keyed by form field. */
  fieldErrors?: PaperProfileFieldMessages;
}) {
  return (
    <div ref={anchorRef} className="pp-section-anchor">
      <Section title={t('page.paperProfiles.margins')} icon={<PaperProfileIcon name="margins" />}
        open={editor.state.sectionsOpen.margins}
        onToggle={() => editor.setSection('margins', !editor.state.sectionsOpen.margins)}>
        <div className="pp-form-grid pp-form-grid--four">
          <DimensionInput editor={editor} field="marginTopMm" label="page.paperProfiles.top" t={t}
            error={fieldErrors?.marginTopMm} />
          <DimensionInput editor={editor} field="marginRightMm" label="page.paperProfiles.right" t={t}
            error={fieldErrors?.marginRightMm} />
          <DimensionInput editor={editor} field="marginBottomMm" label="page.paperProfiles.bottom" t={t}
            error={fieldErrors?.marginBottomMm} />
          <DimensionInput editor={editor} field="marginLeftMm" label="page.paperProfiles.left" t={t}
            error={fieldErrors?.marginLeftMm} />
        </div>
      </Section>
    </div>
  );
}
