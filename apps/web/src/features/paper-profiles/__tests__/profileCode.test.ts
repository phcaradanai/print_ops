import { describe, expect, it } from 'vitest';
import {
  paperProfileCodeIssues,
  resolvePaperProfileCode,
  slugifyPaperProfileCode,
} from '../model/profileCode.js';

describe('paper profile code slug', () => {
  it('turns a human name into a lower-case ASCII identifier', () => {
    expect(slugifyPaperProfileCode('Label 100 × 50 mm')).toBe('label_100_50_mm');
    expect(slugifyPaperProfileCode('  Receipt / 80mm  ')).toBe('receipt_80mm');
  });

  it('folds accents instead of dropping the letter', () => {
    expect(slugifyPaperProfileCode('Café Étiquette')).toBe('cafe_etiquette');
  });

  it('produces nothing for a name with no ASCII characters', () => {
    expect(slugifyPaperProfileCode('ป้ายชื่อ')).toBe('');
    expect(slugifyPaperProfileCode('—')).toBe('');
  });
});

describe('paper profile code resolution', () => {
  it('keeps an explicit integration code verbatim (trimmed)', () => {
    expect(resolvePaperProfileCode('CLIENT_50X30', 'Label 100 × 50')).toBe('CLIENT_50X30');
    expect(resolvePaperProfileCode('  client-50x30  ', 'Label 100 × 50')).toBe('client-50x30');
  });

  it('derives an ASCII code from the name when the code is blank', () => {
    expect(resolvePaperProfileCode('', 'Label 100 × 50 mm')).toBe('label_100_50_mm');
    expect(resolvePaperProfileCode('   ', 'Label 100 × 50 mm')).toBe('label_100_50_mm');
  });

  it('never derives Thai text with underscores', () => {
    // The old derivation produced "ป้ายชื่อ" here, an identity no integration
    // can pass through a URL, NATS subject or JSON key.
    expect(resolvePaperProfileCode('', 'ป้ายชื่อ')).toBeNull();
  });
});

describe('paper profile code save issues', () => {
  it('asks for an explicit code when the name has no ASCII to derive from', () => {
    expect(paperProfileCodeIssues('', 'ป้ายชื่อ')).toEqual([
      { field: 'code', messageKey: 'common.required' },
    ]);
  });

  it('accepts a derivable or explicit code', () => {
    expect(paperProfileCodeIssues('', 'Label 100 × 50')).toEqual([]);
    expect(paperProfileCodeIssues('CLIENT_50X30', 'ป้ายชื่อ')).toEqual([]);
    expect(paperProfileCodeIssues('  client_50x30  ', 'Label')).toEqual([]);
  });

  it('leaves a blank name to the name-required rule', () => {
    expect(paperProfileCodeIssues('', '')).toEqual([]);
    expect(paperProfileCodeIssues('', '   ')).toEqual([]);
  });
});
