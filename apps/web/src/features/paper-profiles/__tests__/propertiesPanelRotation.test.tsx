/**
 * The inspector's Rotation section, and its copy in both languages.
 *
 * Rotation is contextual like the rest of this panel: it exists only while a field
 * is selected, so the canvas never loses space to a permanent toolbar. The English
 * and Thai strings are asserted here, not only the keys: the operator-facing
 * statement that only quarter turns are storable - and the pivot the field turns
 * about - is the part a transliteration would destroy.
 */

import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PropertiesPanel } from '../components/PropertiesPanel.js';
import { DEFAULT_FORM, DEFAULT_UX, type PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { translations } from '../../../i18n/translations.js';
import type { DynamicField } from '../model/types.js';

const FIELD = {
  id: 'f1',
  key: 'hn',
  label: 'HN',
  type: 'text',
  xMm: 4,
  yMm: 6,
  fontSize: 12,
  bold: true,
  color: '#000000',
  align: 'center',
  defaultValue: '',
  rotation: 90,
} as DynamicField;

function render(selectedField: DynamicField | null): string {
  const editor = {
    form: DEFAULT_FORM,
    ux: { ...DEFAULT_UX, displayUnit: 'mm' },
    selectedField,
    selectedFieldIds: selectedField ? [selectedField.id] : [],
    state: { selectedFieldId: selectedField?.id ?? null },
  } as unknown as PaperProfileEditor;
  return renderToStaticMarkup(<PropertiesPanel editor={editor} t={(key) => key} />);
}

describe('properties panel rotation section', () => {
  it('offers the four storable angles and marks the stored one', () => {
    const html = render(FIELD);
    expect(html).toContain('page.paperProfiles.fieldRotationAngle');
    expect(html).toContain('role="group" aria-label="page.paperProfiles.fieldRotationPresets"');
    for (const angle of [0, 90, 180, 270]) {
      expect(html).toContain(`title="${angle}°"`);
    }
    expect(html).toMatch(/aria-pressed="true"[^>]*aria-label="90°"/);
    expect(html).toMatch(/aria-pressed="false"[^>]*aria-label="0°"/);
  });

  it('states the pivot and the quarter-turn rule in a tooltip, not a permanent paragraph', () => {
    const html = render(FIELD);
    expect(html).toContain('page.paperProfiles.fieldRotationPivot');
    expect(html).toContain('page.paperProfiles.fieldRotationQuarterTurnOnly');
    // The explanation lives in a `title`, so it does not permanently occupy the
    // 288 px inspector column; the visible controls are the angle box and presets.
    expect(html).toMatch(/title="[^"]*page\.paperProfiles\.fieldRotationPivot/);
    expect(html).toMatch(/title="[^"]*page\.paperProfiles\.fieldRotationQuarterTurnOnly/);
    expect(html).not.toMatch(/<p class="pp-props__label">[^<]*fieldRotationPivot/);
  });

  it('is contextual: no rotation UI without a selected field', () => {
    const html = render(null);
    expect(html).not.toContain('page.paperProfiles.fieldRotationPresets');
    expect(html).not.toContain('page.paperProfiles.fieldRotationPivot');
  });

  it('shows the turn as the rounded angle, never a float', () => {
    const html = render({ ...FIELD, rotation: 45 as DynamicField['rotation'] });
    expect(html).toContain('value="90"');
  });
});

const COPY_KEYS = [
  'page.paperProfiles.fieldRotation',
  'page.paperProfiles.fieldRotationAngle',
  'page.paperProfiles.fieldRotationPresets',
  'page.paperProfiles.fieldRotationPivot',
  'page.paperProfiles.fieldRotationQuarterTurnOnly',
  'page.paperProfiles.rotateFieldHint',
  'page.paperProfiles.geometryInspector.fieldRotation',
  'page.paperProfiles.geometryInspector.note.fieldTurn',
] as const;

/** Thai script, so a transliteration or a pasted English string fails here. */
const THAI_SCRIPT = /[\u0E00-\u0E7F]/;

describe('rotation copy in both languages', () => {
  it.each(COPY_KEYS)('%s exists in en and th', (key) => {
    expect(translations.en[key], `missing English copy for ${key}`).toBeTruthy();
    expect(translations.th[key], `missing Thai copy for ${key}`).toBeTruthy();
  });

  it('is real Thai, not transliteration or the English string', () => {
    for (const key of COPY_KEYS) {
      const thai = translations.th[key]!;
      expect(thai, `${key} has no Thai characters`).toMatch(THAI_SCRIPT);
      expect(thai, `${key} is just the English string`).not.toBe(translations.en[key]);
    }
  });

  it('states the quarter-turn rule in both languages', () => {
    for (const locale of ['en', 'th'] as const) {
      const rule = translations[locale]['page.paperProfiles.fieldRotationQuarterTurnOnly']!;
      for (const angle of ['0°', '90°', '180°', '270°']) {
        expect(rule, `${locale} rule omits ${angle}`).toContain(angle);
      }
    }
  });

  it('stays short enough to wrap in a 288 px inspector column', () => {
    // Two hint sentences and a grip tooltip: budgeted so each wraps to at most a
    // couple of lines beside the canvas rather than pushing the column wider.
    const budgets: Array<[string, number]> = [
      ['page.paperProfiles.fieldRotationPivot', 90],
      ['page.paperProfiles.fieldRotationQuarterTurnOnly', 90],
      ['page.paperProfiles.rotateFieldHint', 70],
    ];
    for (const [key, budget] of budgets) {
      for (const locale of ['en', 'th'] as const) {
        const text = translations[locale][key]!;
        expect(text.length, `${locale} ${key} is ${text.length} chars`).toBeLessThanOrEqual(budget);
      }
    }
  });
});
