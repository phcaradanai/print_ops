import { FormField, Grid, Input } from '../../../components/ui/index.js';
import { Section } from './editorPrimitives.js';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { formFieldControlName, type PaperProfileFieldMessages } from '../model/saveValidation.js';
import type { Translate } from './types.js';
import { PaperProfileIcon } from './PaperProfileIcon.js';

export function BasicInfoSection({ editor, t, anchorRef, fieldErrors }: {
  editor: PaperProfileEditor;
  t: Translate;
  anchorRef: React.RefObject<HTMLDivElement>;
  /** Inline messages from the last blocked save, keyed by form field. */
  fieldErrors?: PaperProfileFieldMessages;
}) {
  return (
    <div ref={anchorRef} className="pp-section-anchor">
      <Section title={t('page.paperProfiles.basicInfo')} icon={<PaperProfileIcon name="profile" />}
        open={editor.state.sectionsOpen.basicInfo}
        onToggle={() => editor.setSection('basicInfo', !editor.state.sectionsOpen.basicInfo)}>
        <Grid columns={2} gap="md">
          <FormField label={t('page.paperProfiles.codeLabel')} error={fieldErrors?.code}>
            {(control) => (
              <Input
                {...control}
                name={formFieldControlName('code')}
                value={editor.form.code}
                onChange={(event) => editor.patchForm('code', event.target.value)}
                placeholder={t('page.paperProfiles.codePlaceholder')}
              />
            )}
          </FormField>
          <FormField label={t('page.paperProfiles.nameLabel')} required error={fieldErrors?.name}>
            {(control) => (
              <Input
                {...control}
                name={formFieldControlName('name')}
                value={editor.form.name}
                onChange={(event) => editor.patchForm('name', event.target.value)}
                placeholder={t('page.paperProfiles.namePlaceholder')}
              />
            )}
          </FormField>
        </Grid>
      </Section>
    </div>
  );
}
