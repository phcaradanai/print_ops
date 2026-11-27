import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  buildPickerMonth,
  formatPickerDate,
  formatPickerDayLabel,
  formatPickerMonth,
  fromYmd,
  isYmd,
  monthOfYmd,
  pickerWeekdays,
  todayYmd,
  weekdayIndexMondaysFirst,
} from '../lib/datePickerModel.js';

describe('date picker calendar math', () => {
  it('lays a month out Monday-first with blank leading cells', () => {
    // 1 November 2026 is a Sunday, so six blanks precede it.
    const month = buildPickerMonth(2026, 10);
    expect(month.weeks).toHaveLength(6);
    expect(month.weeks[0]![0]).toBeNull();
    expect(month.weeks[0]![5]).toBeNull();
    expect(month.weeks[0]![6]).toBe('2026-11-01');
    expect(month.weeks.flat().filter((day) => day !== null)).toHaveLength(30);
  });

  it('pads every month to six rows so the panel never changes height', () => {
    for (const month of [0, 1, 4, 8, 11]) {
      for (const year of [2024, 2026, 2027]) {
        const grid = buildPickerMonth(year, month);
        expect(grid.weeks, `${year}-${month + 1}`).toHaveLength(6);
        expect(grid.weeks.every((week) => week.length === 7)).toBe(true);
      }
    }
  });

  it('steps days and months across year edges, clamping short months', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-11-01', -1)).toBe('2026-10-31');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
  });

  it('rejects impossible days instead of rolling them over', () => {
    expect(fromYmd('2026-02-30')).toBeNull();
    expect(fromYmd('2026-13-01')).toBeNull();
    expect(fromYmd('not-a-date')).toBeNull();
    expect(fromYmd('2026-11-24')?.getDate()).toBe(24);
    expect(isYmd('2026-11-24')).toBe(true);
    expect(isYmd('')).toBe(false);
    expect(monthOfYmd('2026-11-24')).toEqual({ year: 2026, month: 10 });
  });

  it('derives the Monday-first weekday index used by Home and End', () => {
    expect(weekdayIndexMondaysFirst('2026-11-23')).toBe(0); // Monday
    expect(weekdayIndexMondaysFirst('2026-11-24')).toBe(1); // Tuesday
    expect(weekdayIndexMondaysFirst('2026-11-29')).toBe(6); // Sunday
  });

  it('formats the same value in the application language, not the browser one', () => {
    expect(formatPickerDate('2026-11-24', 'en')).toBe('24 Nov 2026');
    const thai = formatPickerDate('2026-11-24', 'th');
    expect(thai).toContain('พ.ย.');
    // Thai reads the Buddhist era, as `th-TH` does everywhere else in ICU.
    expect(thai).toContain('2569');
    expect(formatPickerMonth(2026, 10, 'en')).toBe('November 2026');
    expect(formatPickerMonth(2026, 10, 'th')).toContain('พฤศจิกายน');
  });

  it('gives every day a full spoken label in its own language', () => {
    expect(formatPickerDayLabel('2026-11-24', 'en')).toBe('Tuesday, 24 November 2026');
    const thai = formatPickerDayLabel('2026-11-24', 'th');
    expect(thai).toContain('อังคาร');
    expect(thai).toContain('24');
    expect(thai).toContain('2569');
  });

  it('heads the week with Monday in both languages', () => {
    expect(pickerWeekdays('en')).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    const thai = pickerWeekdays('th');
    expect(thai).toHaveLength(7);
    expect(thai[0]).toMatch(/^จ/);
    expect(thai[6]).toMatch(/^อา/);
  });

  it('reads today from the workstation calendar day', () => {
    expect(todayYmd(new Date(2026, 10, 24, 23, 30))).toBe('2026-11-24');
  });
});
