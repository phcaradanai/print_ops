import { describe, expect, it } from 'vitest';
import { t } from '../i18n/translations.js';
import {
  buildFirstPrintSteps,
  firstPrintProgress,
} from '../features/onboarding/firstPrint.js';

const EMPTY = { printers: 0, paperProfiles: 0, templates: 0, bindings: 0 };

describe('first print setup guide', () => {
  it('starts at the printer and keeps every step pending on a fresh station', () => {
    const steps = buildFirstPrintSteps(EMPTY);
    expect(steps.map((step) => step.id)).toEqual([
      'printer',
      'paperProfile',
      'template',
      'binding',
    ]);
    expect(steps.every((step) => !step.done)).toBe(true);
    expect(steps[0]!.to).toBe('/printers');
    expect(firstPrintProgress(steps)).toEqual({ done: 0, total: 4, complete: false });
  });

  it('marks steps done from live counts, not from visit order', () => {
    const steps = buildFirstPrintSteps({
      printers: 1,
      paperProfiles: 2,
      templates: 0,
      bindings: 0,
    });
    expect(steps[0]!.done).toBe(true);
    expect(steps[1]!.done).toBe(true);
    expect(steps[2]!.done).toBe(false);
    expect(steps[3]!.done).toBe(false);
    expect(firstPrintProgress(steps).done).toBe(2);
  });

  it('reports completion only when all four facts exist', () => {
    const steps = buildFirstPrintSteps({
      printers: 1,
      paperProfiles: 1,
      templates: 1,
      bindings: 1,
    });
    expect(firstPrintProgress(steps)).toEqual({ done: 4, total: 4, complete: true });
  });

  it('exposes every copy key used by the guide', () => {
    const steps = buildFirstPrintSteps(EMPTY);
    for (const step of steps) {
      expect(step.titleKey).toMatch(/^firstPrint\./);
      expect(step.hintKey).toMatch(/^firstPrint\./);
      expect(step.actionKey).toMatch(/^firstPrint\./);
      expect(step.to.startsWith('/')).toBe(true);
      for (const key of [step.titleKey, step.hintKey, step.actionKey]) {
        expect(t('en', key)).not.toBe(key);
        expect(t('th', key)).not.toBe(key);
      }
    }
    for (const key of ['firstPrint.title', 'firstPrint.subtitle', 'firstPrint.progress', 'firstPrint.done', 'firstPrint.dismiss']) {
      expect(t('en', key)).not.toBe(key);
      expect(t('th', key)).not.toBe(key);
    }
  });
});
