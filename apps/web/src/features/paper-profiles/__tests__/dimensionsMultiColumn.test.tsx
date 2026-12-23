import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

import { DimensionsSection } from '../components/DimensionsSection.js';
import { DEFAULT_FORM, DEFAULT_UX, type PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { createEditorState } from '../state/editorState.js';
import type { PaperForm, PaperProfileLayout } from '../model/types.js';

/**
 * The inspector half of the multi-column setting.
 *
 * The switch is the only control that decides the mode; when it is OFF the
 * column/row controls (and the sizing option) are hidden, not merely disabled, and
 * the numbers the profile still stores are not offered for editing. When it is ON
 * the same section shows the cell/row controls, the computed total width, the
 * remaining printable width, and the shared layout diagnostic.
 *
 * The control names are the real ones the save-validation focus helper looks up
 * (`formFieldControlName('layout.columns')` and friends).
 */
const BASE: PaperForm = {
  ...DEFAULT_FORM,
  code: 'INSPECTOR_2UP',
  name: 'Inspector 2-up',
  widthMm: 104,
  heightMm: 30,
  orientation: 'landscape',
  marginTopMm: 1,
  marginRightMm: 2,
  marginBottomMm: 1,
  marginLeftMm: 2,
};

const LAYOUT: PaperProfileLayout = {
  columns: 2,
  cellWidthMm: 48,
  cellHeightMm: 25,
  columnGapMm: 4,
  rowPitchMm: 28,
};

const COLUMNS_INPUT = 'name="pp-field-layout-columns"';
const CELL_WIDTH_INPUT = 'name="pp-field-layout-cellWidthMm"';
const CELL_HEIGHT_INPUT = 'name="pp-field-layout-cellHeightMm"';
const COLUMN_GAP_INPUT = 'name="pp-field-layout-columnGapMm"';
const ROW_PITCH_INPUT = 'name="pp-field-layout-rowPitchMm"';

function render(form: PaperForm): string {
  const initial = createEditorState();
  const editor = {
    form,
    ux: DEFAULT_UX,
    state: { ...initial, form, sectionsOpen: { ...initial.sectionsOpen, dimensions: true } },
    patchForm: () => {},
    patchUx: () => {},
    setSection: () => {},
    setMultiColumn: () => {},
  } as unknown as PaperProfileEditor;
  return renderToStaticMarkup(
    <DimensionsSection editor={editor} t={(key) => key} anchorRef={{ current: null }} />,
  );
}

/** The control's tag, so a test can read its attributes. */
function controlBy(markup: string, name: string): string {
  return markup.match(new RegExp(`<input[^>]*${name}[^>]*>`))?.[0] ?? '';
}

describe('dimensions inspector — multi-column switch', () => {
  it('shows the switch and hides every column/row control when it is off', () => {
    const html = render({ ...BASE, layout: { ...LAYOUT, enabled: false } });
    expect(html).toContain('page.paperProfiles.layoutEnable');
    expect(html).toContain('data-layout-enabled="false"');
    // Hidden, not disabled: the controls are irrelevant in the single-label workflow.
    expect(html).not.toContain(COLUMNS_INPUT);
    expect(html).not.toContain(CELL_WIDTH_INPUT);
    expect(html).not.toContain(CELL_HEIGHT_INPUT);
    expect(html).not.toContain(COLUMN_GAP_INPUT);
    expect(html).not.toContain(ROW_PITCH_INPUT);
    expect(html).not.toContain('page.paperProfiles.layoutSizingAuto');
    // The preserved block is explained instead of being silently deleted.
    expect(html).toContain('page.paperProfiles.layoutDisabledHint');
    expect(html).toContain('layout.diagnostic.fix.turnOnMultiColumn');
  });

  it('shows the sizing option, the numbers and the totals when it is on', () => {
    const html = render({ ...BASE, layout: LAYOUT });
    expect(html).toContain('data-layout-enabled="true"');
    expect(html).toContain(COLUMNS_INPUT);
    expect(html).toContain(CELL_WIDTH_INPUT);
    expect(html).toContain(CELL_HEIGHT_INPUT);
    expect(html).toContain(COLUMN_GAP_INPUT);
    expect(html).toContain(ROW_PITCH_INPUT);
    expect(html).toContain('page.paperProfiles.layoutSizingAuto');
    expect(html).toContain('page.paperProfiles.layoutSizingManual');
    expect(html).toContain('page.paperProfiles.layoutSizingHint');
    // 2 x 48 mm cells + 4 mm gap = 100 mm of a 100 mm printable width.
    expect(html).toContain('data-layout-remaining-mm="0.00"');
  });

  it('reads a legacy block with no flag as the multi-column workflow', () => {
    const html = render({ ...BASE, layout: LAYOUT });
    expect(html).toContain('data-layout-enabled="true"');
  });

  it('locks the cell width while equal-width sizing owns it', () => {
    const auto = render({ ...BASE, layout: { ...LAYOUT, sizing: 'auto' } });
    expect(controlBy(auto, CELL_WIDTH_INPUT)).toContain('disabled=""');
    const manual = render({ ...BASE, layout: { ...LAYOUT, sizing: 'manual' } });
    expect(controlBy(manual, CELL_WIDTH_INPUT)).not.toContain('disabled=""');
  });

  it('reports overflow instead of a remaining width when the cells do not fit', () => {
    const overflowing = render({ ...BASE, layout: { ...LAYOUT, cellWidthMm: 52 } });
    // 2 x 52 mm cells + 4 mm gap = 108 mm on a 100 mm printable width.
    expect(overflowing).toContain('data-layout-remaining-mm="-8.00"');
    expect(overflowing).toContain('page.paperProfiles.layoutOverflowWidth');
  });

  it('explains a switched-off tiling in the diagnostic card', () => {
    const html = render({ ...BASE, layout: { ...LAYOUT, enabled: false } });
    expect(html).toContain('layout.diagnostic.category.layoutDisabled');
    expect(html).toContain('layout.diagnostic.mode.single');
  });
});
