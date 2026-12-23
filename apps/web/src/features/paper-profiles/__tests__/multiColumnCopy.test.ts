import { describe, expect, it } from 'vitest';

import { translations } from '../../../i18n/translations.js';

/**
 * The inspector column is at least 288 px wide (INSPECTOR_MIN_PX). The switch and
 * the sizing option add copy there, so each sentence is budgeted like the field
 * rotation hints: it may wrap to a couple of lines beside the canvas, it may not
 * need a wider column. Thai and English are budgeted identically.
 */
const THAI_SCRIPT = /[\u0E00-\u0E7F]/;

const COPY_KEYS = [
  'page.paperProfiles.layoutEnable',
  'page.paperProfiles.layoutEnableHint',
  'page.paperProfiles.layoutEnabledHint',
  'page.paperProfiles.layoutDisabledHint',
  'page.paperProfiles.layoutSizing',
  'page.paperProfiles.layoutSizingAuto',
  'page.paperProfiles.layoutSizingManual',
  'page.paperProfiles.layoutSizingHint',
  'page.paperProfiles.layoutRemaining',
] as const;

const BUDGETS: Record<(typeof COPY_KEYS)[number], number> = {
  'page.paperProfiles.layoutEnable': 34,
  'page.paperProfiles.layoutEnableHint': 90,
  'page.paperProfiles.layoutEnabledHint': 90,
  'page.paperProfiles.layoutDisabledHint': 90,
  'page.paperProfiles.layoutSizing': 30,
  'page.paperProfiles.layoutSizingAuto': 30,
  'page.paperProfiles.layoutSizingManual': 30,
  'page.paperProfiles.layoutSizingHint': 120,
  'page.paperProfiles.layoutRemaining': 40,
};

describe('multi-column copy', () => {
  it('exists in both locales', () => {
    for (const key of COPY_KEYS) {
      expect(translations.en[key], `missing en ${key}`).toBeTruthy();
      expect(translations.th[key], `missing th ${key}`).toBeTruthy();
    }
  });

  it('stays short enough to wrap in a 288 px inspector column', () => {
    for (const key of COPY_KEYS) {
      for (const locale of ['en', 'th'] as const) {
        const text = translations[locale][key]!;
        expect(text.length, `${locale} ${key} is ${text.length} chars`).toBeLessThanOrEqual(BUDGETS[key]);
      }
    }
  });

  it('is real Thai, not transliteration or the English string', () => {
    for (const key of COPY_KEYS) {
      expect(translations.th[key], `${key} has no Thai characters`).toMatch(THAI_SCRIPT);
      expect(translations.th[key], `${key} is just the English string`).not.toBe(translations.en[key]);
    }
  });

  it('explains how cell size, gaps, row pitch and paper width relate', () => {
    for (const locale of ['en', 'th'] as const) {
      const hint = translations[locale]['page.paperProfiles.layoutSizingHint']!;
      // The four terms the copy has to connect, in each language.
      const words = locale === 'en'
        ? ['width', 'columns', 'gap', 'row pitch']
        : ['กว้าง', 'คอลัมน์', 'ระยะห่าง', 'ก้าวแถว'];
      for (const word of words) {
        expect(hint.toLowerCase(), `${locale} hint omits "${word}"`).toContain(word);
      }
    }
  });

  it('keeps the remaining-space and overflow copy placeholders in both locales', () => {
    expect(translations.en['page.paperProfiles.layoutOverflowWidth']).toContain('{mm}');
    expect(translations.th['page.paperProfiles.layoutOverflowWidth']).toContain('{mm}');
    expect(translations.en['layout.diagnostic.multiColumnDisabled']).toContain('{columns}');
    expect(translations.th['layout.diagnostic.multiColumnDisabled']).toContain('{columns}');
  });
});
