import {
  isRepeatRowDirection,
  REPEAT_ROW_DIRECTIONS,
  type RepeatRowDirection,
} from '@printerops/domain';
import { MAX_REPEAT_GROUPS_PER_PROFILE, MAX_REPEAT_ROWS_PER_PAGE } from '@printerops/shared';
import { Alert, Badge, Button, Input, Select, Text, Textarea } from '../../../components/ui/index.js';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { formatValidationIssue, validateRepeatGroups } from '../model/validation.js';
import type { DynamicField, PaperProfileRepeatGroup } from '../model/types.js';
import { DraftNumberInput } from '../components/DraftNumberInput.js';
import { PaperProfileIcon } from '../components/PaperProfileIcon.js';
import type { Translate } from '../components/types.js';
import './repeat-group.css';

function createGroupId(): string {
  return `rg_${Math.random().toString(36).slice(2, 8)}`;
}

function defaultRepeatGroup(t: Translate): PaperProfileRepeatGroup {
  return {
    id: createGroupId(),
    name: t('studio.repeatGroup.defaultName'),
    arrayKey: 'items',
    rowPitchMm: 4.5,
    rowsPerPage: 10,
    direction: 'auto',
  };
}

const DIRECTION_LABEL_KEY: Record<RepeatRowDirection, string> = {
  auto: 'studio.repeatGroup.directionAuto',
  down: 'studio.repeatGroup.directionDown',
  right: 'studio.repeatGroup.directionRight',
  left: 'studio.repeatGroup.directionLeft',
  up: 'studio.repeatGroup.directionUp',
};

/**
 * Full Repeating Row / Table Group section shown in the Paper Studio Inspector
 * when the paper context is active.
 */
export function RepeatGroupSection({
  editor,
  sampleJson,
  onSampleJsonChange,
  sampleError,
  t,
}: {
  editor: PaperProfileEditor;
  sampleJson: string;
  onSampleJsonChange: (value: string) => void;
  sampleError: boolean;
  t: Translate;
}) {
  const groups = editor.form.repeatGroups ?? [];
  const group = groups[0];
  const issues = validateRepeatGroups(editor.form, editor.ux.dynamicFields);
  const memberFields = group
    ? editor.ux.dynamicFields.filter((field) => field.repeatGroupId === group.id)
    : [];

  return (
    <section className="pp-repeat-section" aria-label={t('studio.repeatGroup.title')}>
      <div className="pp-repeat-section__head">
        <h3 className="pp-repeat-section__title">{t('studio.repeatGroup.title')}</h3>
        {group && (
          <Badge tone="info">{t('studio.repeatGroup.memberCount').replace('{count}', String(memberFields.length))}</Badge>
        )}
      </div>

      {!group ? (
        <>
          <p className="pp-repeat-section__hint">{t('studio.repeatGroup.emptyHint')}</p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => editor.createRepeatGroup(defaultRepeatGroup(t), editor.selectedFieldIds)}
          >
            <PaperProfileIcon name="plus" />
            <span>{t('studio.repeatGroup.create')}</span>
          </Button>
        </>
      ) : (
        <>
          <div className="pp-repeat-section__field">
            <label className="pp-repeat-section__label" htmlFor="pp-repeat-name">
              {t('studio.repeatGroup.name')}
            </label>
            <Input
              id="pp-repeat-name"
              controlSize="sm"
              value={group.name}
              onChange={(event) => editor.updateRepeatGroup(group.id, { name: event.target.value })}
            />
          </div>

          <div className="pp-repeat-section__field">
            <label className="pp-repeat-section__label" htmlFor="pp-repeat-array-key">
              {t('studio.repeatGroup.arrayKey')}
            </label>
            <Input
              id="pp-repeat-array-key"
              controlSize="sm"
              mono
              placeholder="items"
              value={group.arrayKey}
              onChange={(event) => editor.updateRepeatGroup(group.id, { arrayKey: event.target.value })}
            />
          </div>

          <div className="pp-repeat-section__grid">
            <div className="pp-repeat-section__field">
              <label className="pp-repeat-section__label" htmlFor="pp-repeat-pitch">
                {t('studio.repeatGroup.rowPitchMm')}
              </label>
              <DraftNumberInput
                id="pp-repeat-pitch"
                controlSize="sm"
                value={group.rowPitchMm}
                min={0.5}
                step={0.5}
                normalize={(v) => Math.max(0.5, Number(v.toFixed(2)))}
                onValueChange={(rowPitchMm) => editor.updateRepeatGroup(group.id, { rowPitchMm })}
              />
            </div>

            <div className="pp-repeat-section__field">
              <label className="pp-repeat-section__label" htmlFor="pp-repeat-rows">
                {t('studio.repeatGroup.rowsPerPage')}
              </label>
              <DraftNumberInput
                id="pp-repeat-rows"
                controlSize="sm"
                value={group.rowsPerPage}
                min={1}
                max={MAX_REPEAT_ROWS_PER_PAGE}
                step={1}
                normalize={(v) => Math.max(1, Math.min(MAX_REPEAT_ROWS_PER_PAGE, Math.round(v)))}
                onValueChange={(rowsPerPage) => editor.updateRepeatGroup(group.id, { rowsPerPage })}
              />
            </div>
          </div>

          <div className="pp-repeat-section__field">
            <label className="pp-repeat-section__label" htmlFor="pp-repeat-direction">
              {t('studio.repeatGroup.direction')}
            </label>
            <Select
              id="pp-repeat-direction"
              controlSize="sm"
              value={group.direction ?? 'auto'}
              onChange={(event) => {
                const next = event.target.value;
                if (isRepeatRowDirection(next)) {
                  editor.updateRepeatGroup(group.id, { direction: next });
                }
              }}
            >
              {REPEAT_ROW_DIRECTIONS.map((dir) => (
                <option key={dir} value={dir}>{t(DIRECTION_LABEL_KEY[dir])}</option>
              ))}
            </Select>
          </div>

          {issues.length > 0 && (
            <Alert tone="error">
              {formatValidationIssue(t, issues[0]!)}
            </Alert>
          )}

          <div className="pp-repeat-section__field">
            <span className="pp-repeat-section__label">{t('studio.repeatGroup.members')}</span>
            {memberFields.length === 0 ? (
              <p className="pp-repeat-section__hint">{t('studio.repeatGroup.noMembersHint')}</p>
            ) : (
              <ul className="pp-repeat-section__members">
                {memberFields.map((member) => (
                  <li key={member.id} className="pp-repeat-section__member">
                    <span className="pp-repeat-section__member-key">
                      {member.key || member.label || member.id}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => editor.removeFieldsFromRepeatGroup([member.id])}
                    >
                      {t('studio.repeatGroup.removeMember')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="pp-repeat-actions">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => editor.deleteRepeatGroup(group.id)}
            >
              <PaperProfileIcon name="trash" />
              <span>{t('studio.repeatGroup.deleteGroup')}</span>
            </Button>
          </div>
          <p className="pp-repeat-section__hint">{t('studio.repeatGroup.deleteKeepsFields')}</p>
        </>
      )}

      <details className="pp-repeat-sample">
        <summary>{t('studio.repeatGroup.samplePreviewTitle')}</summary>
        <div className="pp-repeat-section__field">
          <Textarea
            controlSize="sm"
            mono
            rows={4}
            invalid={sampleError}
            aria-label={t('studio.repeatGroup.samplePreviewTitle')}
            placeholder={'{\n  "items": [\n    { "drug_name": "Paracetamol", "qty": "2" }\n  ]\n}'}
            value={sampleJson}
            onChange={(event) => onSampleJsonChange(event.target.value)}
          />
          <Text size="label" tone={sampleError ? 'danger' : 'muted'}>
            {t(sampleError ? 'page.paperProfiles.sampleDataInvalid' : 'studio.repeatGroup.samplePreviewHint')}
          </Text>
        </div>
      </details>
    </section>
  );
}

/**
 * Compact Repeating Row action block rendered in PropertiesPanel when one or
 * more fields are selected.
 */
export function RepeatGroupSelectionAction({
  editor,
  field,
  t,
}: {
  editor: PaperProfileEditor;
  field?: DynamicField;
  t: Translate;
}) {
  const groups = editor.form.repeatGroups ?? [];
  const group = groups[0];
  const atLimit = groups.length >= MAX_REPEAT_GROUPS_PER_PROFILE;
  const targetIds = field ? [field.id] : editor.selectedFieldIds;
  const allInGroup = Boolean(
    group && targetIds.length > 0 && targetIds.every((id) => (
      editor.ux.dynamicFields.find((f) => f.id === id)?.repeatGroupId === group.id
    )),
  );
  const inGroup = Boolean(field && group && field.repeatGroupId === group.id);

  return (
    <section className="pp-repeat-section" aria-label={t('studio.repeatGroup.title')}>
      <div className="pp-repeat-section__head">
        <h4 className="pp-repeat-section__title">{t('studio.repeatGroup.title')}</h4>
        {inGroup && group && <Badge tone="info">{group.name}</Badge>}
      </div>

      <div className="pp-repeat-actions">
        {!atLimit ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => editor.createRepeatGroup(defaultRepeatGroup(t), targetIds)}
          >
            <PaperProfileIcon name="plus" />
            <span>{t('studio.repeatGroup.createFromSelection')}</span>
          </Button>
        ) : (
          <>
            {group && !allInGroup && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => editor.assignFieldsToRepeatGroup(group.id, targetIds)}
              >
                {t('studio.repeatGroup.addToGroup')}
              </Button>
            )}
            {group && allInGroup && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => editor.removeFieldsFromRepeatGroup(targetIds)}
              >
                {t('studio.repeatGroup.removeFromGroup')}
              </Button>
            )}
            {!field && (
              <p className="pp-repeat-section__hint">{t('studio.repeatGroup.limitReached')}</p>
            )}
          </>
        )}
      </div>

      {field && (
        <div className="pp-repeat-section__tokens" role="group" aria-label={t('studio.repeatGroup.tokensLabel')}>
          {inGroup && (
            <button
              type="button"
              className="pp-repeat-token-btn"
              onClick={() => editor.updateField(field.id, { key: '$row_index' })}
            >
              $row_index
            </button>
          )}
          <button
            type="button"
            className="pp-repeat-token-btn"
            onClick={() => editor.updateField(field.id, { key: '$page' })}
          >
            $page
          </button>
          <button
            type="button"
            className="pp-repeat-token-btn"
            onClick={() => editor.updateField(field.id, { key: '$total_pages' })}
          >
            $total_pages
          </button>
        </div>
      )}
    </section>
  );
}
