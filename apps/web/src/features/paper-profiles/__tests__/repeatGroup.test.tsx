// @vitest-environment node

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LocaleProvider } from '../../../i18n/index.js';
import { editorReducer } from '../state/editorReducer.js';
import { createEditorState } from '../state/editorState.js';
import { validateRepeatGroups } from '../model/validation.js';
import { buildPaperProfileSavePayload, serializeProfiles } from '../model/serialization.js';
import { buildPrintPreview } from '../model/labelGeometry.js';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { PaperCanvas } from '../components/PaperCanvas.js';
import { PrintPreview } from '../components/PrintPreview.js';
import { RepeatGroupSection, RepeatGroupSelectionAction } from '../studio/RepeatGroupInspector.js';
import type { DynamicField, PaperForm, PaperProfile } from '../model/types.js';

function summaryForm(rowsPerPage = 12): PaperForm {
  return {
    code: 'summary',
    name: 'Summary 75x100',
    widthMm: 75,
    heightMm: 100,
    marginTopMm: 0,
    marginRightMm: 0,
    marginBottomMm: 0,
    marginLeftMm: 0,
    dpi: 203,
    orientation: 'portrait',
    unit: 'mm',
    repeatGroups: [{
      id: 'rg_items',
      name: 'รายการยา',
      arrayKey: 'items',
      rowPitchMm: 4.5,
      rowsPerPage,
      direction: 'auto',
    }],
  };
}

function summaryFields(): DynamicField[] {
  return [
    { id: 'pg', key: '$page', label: 'Page', defaultValue: '', prefix: 'หน้า ', type: 'text', xMm: 8, yMm: 20, fontSize: 8, bold: false, color: '#000000', align: 'left', rotation: 270 },
    { id: 'tp', key: '$total_pages', label: 'Total', defaultValue: '', prefix: '/ ', type: 'text', xMm: 8, yMm: 10, fontSize: 8, bold: false, color: '#000000', align: 'left', rotation: 270 },
    { id: 'seq', repeatGroupId: 'rg_items', key: '$row_index', label: 'ลำดับ', defaultValue: '', type: 'text', xMm: 21.1, yMm: 96.2, fontSize: 8, bold: false, color: '#000000', align: 'left', rotation: 270 },
    { id: 'drug', repeatGroupId: 'rg_items', key: 'drug_name', label: 'ชื่อยา', defaultValue: '', type: 'text', xMm: 21.1, yMm: 77.9, fontSize: 8, bold: false, color: '#000000', align: 'left', rotation: 270, displayWidthMm: 66, shrinkToFit: true },
  ];
}

function makeItems(count: number) {
  return Array.from({ length: count }, (_, idx) => ({ drug_name: `Item ${idx + 1}` }));
}

function decodeHtmlAttr(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

describe('repeat group reducer, validation, and serialization', () => {
  it('supports create, update, assign, remove, delete (preserving fields), and undo/redo', () => {
    const initial = createEditorState();
    const f1: DynamicField = { ...summaryFields()[2]!, repeatGroupId: undefined };
    const f2: DynamicField = { ...summaryFields()[3]!, repeatGroupId: undefined };
    let state = editorReducer(initial, { type: 'ADD_FIELDS', fields: [f1, f2] });

    const group = { id: 'rg_1', name: 'Items', arrayKey: 'items', rowPitchMm: 4.5, rowsPerPage: 12, direction: 'auto' as const };
    state = editorReducer(state, { type: 'CREATE_REPEAT_GROUP', group, fieldIds: [f1.id] });
    expect(state.form.repeatGroups).toEqual([group]);
    expect(state.ux.dynamicFields[0]!.repeatGroupId).toBe('rg_1');
    expect(state.ux.dynamicFields[1]!.repeatGroupId).toBeUndefined();

    // Enforces max 1 group in v1.
    const ignored = editorReducer(state, {
      type: 'CREATE_REPEAT_GROUP',
      group: { ...group, id: 'rg_2' },
      fieldIds: [f2.id],
    });
    expect(ignored.form.repeatGroups).toHaveLength(1);

    state = editorReducer(state, { type: 'ASSIGN_FIELDS_TO_REPEAT_GROUP', groupId: 'rg_1', fieldIds: [f2.id] });
    expect(state.ux.dynamicFields[1]!.repeatGroupId).toBe('rg_1');

    state = editorReducer(state, { type: 'UPDATE_REPEAT_GROUP', id: 'rg_1', patch: { rowsPerPage: 10 } });
    expect(state.form.repeatGroups![0]!.rowsPerPage).toBe(10);

    // Delete restores fields to ordinary static fields instead of deleting them.
    state = editorReducer(state, { type: 'DELETE_REPEAT_GROUP', id: 'rg_1' });
    expect(state.form.repeatGroups).toEqual([]);
    expect(state.ux.dynamicFields).toHaveLength(2);
    expect(state.ux.dynamicFields[0]!.repeatGroupId).toBeUndefined();
    expect(state.ux.dynamicFields[1]!.repeatGroupId).toBeUndefined();

    // Undo restores the deleted group and membership.
    state = editorReducer(state, { type: 'UNDO' });
    expect(state.form.repeatGroups).toHaveLength(1);
    expect(state.ux.dynamicFields[0]!.repeatGroupId).toBe('rg_1');
    expect(state.ux.dynamicFields[1]!.repeatGroupId).toBe('rg_1');

    // Redo removes it again.
    state = editorReducer(state, { type: 'REDO' });
    expect(state.form.repeatGroups).toEqual([]);
  });

  it('validates last row boundary for summary 75x100 rotation 270', () => {
    expect(validateRepeatGroups(summaryForm(12), summaryFields())).toEqual([]);
    const overflow = validateRepeatGroups(summaryForm(13), summaryFields());
    expect(overflow.some((issue) => issue.messageKey === 'validation.repeatGroupLastRowOverflow')).toBe(true);

    const dangling = validateRepeatGroups({ ...summaryForm(12), repeatGroups: [] }, summaryFields());
    expect(dangling.some((issue) => issue.messageKey === 'validation.repeatGroupDanglingField')).toBe(true);
  });

  it('preserves repeatGroups and repeatGroupId in save payload and export JSON', () => {
    const form = summaryForm(12);
    const fields = summaryFields();
    const savePayload = buildPaperProfileSavePayload(form, fields);
    expect(savePayload.repeatGroups).toEqual(form.repeatGroups);
    expect(savePayload.fields[2]!.repeatGroupId).toBe('rg_items');

    const profile: PaperProfile = {
      ...form,
      id: 'p-1',
      fields,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const exported = serializeProfiles([profile], '2026-12-28T00:00:00.000Z');
    expect(exported.profiles[0]!.repeatGroups).toEqual(form.repeatGroups);
  });
});

describe('PaperCanvas ghost rows, PrintPreview pagination, and RepeatGroupInspector SSR', () => {
  it('draws rowsPerPage - 1 ghost rows along +xMm for rotation 270 with numbered $row_index cells', () => {
    const form = summaryForm(12);
    const fields = summaryFields();
    const html = renderToStaticMarkup(
      <LocaleProvider>
        <PaperCanvas
          form={form}
          ux={{
            displayUnit: 'mm',
            fontSize: 8,
            fontWeight: 'normal',
            fontColor: '#000000',
            bgColor: '#ffffff',
            watermarkText: '',
            watermarkOpacity: 10,
            dynamicFields: fields,
          }}
          scale={2}
          samplePayload={{ items: makeItems(15) }}
        />
      </LocaleProvider>,
    );

    const seqMatches = [...html.matchAll(/<span[^>]*data-repeat-source-field="seq"[^>]*>([^<]*)<\/span>/g)];
    const drugMatches = [...html.matchAll(/<span[^>]*data-repeat-source-field="drug"[^>]*>([^<]*)<\/span>/g)];
    expect(seqMatches).toHaveLength(11);
    expect(drugMatches).toHaveLength(11);
    expect(seqMatches[0]![1]).toBe('2');
    expect(seqMatches[10]![1]).toBe('12');
    // xMm shifts +4.5mm per row: row 1 is (21.1 + 4.5) * 2 = 51.2px; row 11 is (21.1 + 49.5) * 2 = 141.2px
    expect(seqMatches[0]![0]).toContain('left:51.2px');
    expect(seqMatches[10]![0]).toContain('left:141.2px');
    expect(drugMatches[0]![1]).toBe('Item 2');
  });

  it('builds 2-page preview, renders pagination controls, and warns when exceeding MAX_LABEL_PAGES', () => {
    const form = summaryForm(12);
    const fields = summaryFields();

    const model = buildPrintPreview(form, fields, { values: { items: makeItems(15) } });
    expect(model.pageCount).toBe(2);
    expect(model.pageDocuments[0]).toContain('หน้า 1');
    expect(model.pageDocuments[0]).toContain('Item 12');
    expect(model.pageDocuments[1]).toContain('หน้า 2');
    expect(model.pageDocuments[1]).toContain('Item 13');

    const html15 = renderToStaticMarkup(
      <LocaleProvider>
        <PrintPreview form={form} fields={fields} values={{ items: makeItems(15) }} />
      </LocaleProvider>,
    );
    expect(html15).toContain('data-testid="print-preview-pagination"');
    expect(html15).toContain('1 / 2');
    const srcdocMatch = html15.match(/srcdoc="([^"]*)"/i);
    expect(srcdocMatch).not.toBeNull();
    const srcdoc = decodeHtmlAttr(srcdocMatch![1]!);
    expect(srcdoc).toContain('หน้า 1');
    expect(srcdoc).toContain('Item 12');

    const model97 = buildPrintPreview(form, fields, { values: { items: makeItems(97) } });
    expect(model97.pageLimitExceeded).toEqual({ pageCount: 9, maxPages: 8 });

    const html97 = renderToStaticMarkup(
      <LocaleProvider>
        <PrintPreview form={form} fields={fields} values={{ items: makeItems(97) }} />
      </LocaleProvider>,
    );
    const alertMatch = html97.match(/role="alert"[^>]*>([\s\S]*?)<\/div>/);
    expect(alertMatch).not.toBeNull();
    expect(alertMatch![1]).toContain('9');
    expect(alertMatch![1]).toContain('8');
  });

  it('renders RepeatGroupSection member list and RepeatGroupSelectionAction token buttons', () => {
    const form = summaryForm(12);
    const fields = summaryFields();
    const editor = {
      form,
      ux: { dynamicFields: fields },
      selectedFieldIds: ['seq'],
      createRepeatGroup: () => {},
      updateRepeatGroup: () => {},
      deleteRepeatGroup: () => {},
      assignFieldsToRepeatGroup: () => {},
      removeFieldsFromRepeatGroup: () => {},
      updateField: () => {},
    } as unknown as PaperProfileEditor;

    const sectionHtml = renderToStaticMarkup(
      <RepeatGroupSection
        editor={editor}
        sampleJson=""
        onSampleJsonChange={() => {}}
        sampleError={false}
        t={(key) => key}
      />,
    );
    expect(sectionHtml).toContain('studio.repeatGroup.members');
    expect(sectionHtml).toContain('$row_index');
    expect(sectionHtml).toContain('drug_name');

    const actionHtml = renderToStaticMarkup(
      <RepeatGroupSelectionAction
        editor={editor}
        field={fields[2]}
        t={(key) => key}
      />,
    );
    expect(actionHtml).toContain('$row_index');
    expect(actionHtml).toContain('$page');
    expect(actionHtml).toContain('$total_pages');
  });
});
