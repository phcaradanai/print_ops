/**
 * Calendar math and locale-aware formatting for the shared date picker.
 *
 * Filter state is always an ISO `YYYY-MM-DD` string, because the job filters
 * compare it against UTC timestamps and a custom range must mean the same day
 * the operator picked regardless of how it is displayed. Everything the
 * operator reads — month names, weekday names, the chosen day, the full
 * accessible day label — comes from `Intl` with the *application* locale, not
 * the browser's. That is the whole point of replacing the native date input,
 * whose calendar follows the browser locale and therefore disagreed with a page
 * running in the other language.
 *
 * Thai keeps the Buddhist calendar, which is what `th-TH` means in ICU and what
 * a Thai operator expects to read; English stays Gregorian. The value never
 * changes either way.
 */

import type { Locale } from '../i18n/translations.js';

const LOCALE_TAG: Record<Locale, string> = {
  en: 'en-GB',
  th: 'th-TH',
};

/** PrintOps weeks start on Monday, in both languages. */
export const WEEK_START_DAY = 1;

export interface PickerMonth {
  year: number;
  month: number;
  /** Six Monday-first weeks; `null` is a cell outside this month. */
  weeks: (string | null)[][];
}

export function dateLocaleTag(locale: Locale): string {
  return LOCALE_TAG[locale];
}

export function toYmd(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Local midnight for an ISO day, or `null` when the string is not a real day. */
export function fromYmd(ymd: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(year, month, day);
  if (
    date.getFullYear() !== year
    || date.getMonth() !== month
    || date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

export function isYmd(value: string | undefined | null): boolean {
  return typeof value === 'string' && fromYmd(value) !== null;
}

export function todayYmd(now: Date = new Date()): string {
  return toYmd(now);
}

export function monthOfYmd(ymd: string): { year: number; month: number } {
  const date = fromYmd(ymd) ?? new Date();
  return { year: date.getFullYear(), month: date.getMonth() };
}

export function addDays(ymd: string, days: number): string {
  const date = fromYmd(ymd);
  if (!date) return ymd;
  date.setDate(date.getDate() + days);
  return toYmd(date);
}

/** Same day-of-month next month, clamped to a day the target month has. */
export function addMonths(ymd: string, months: number): string {
  const date = fromYmd(ymd);
  if (!date) return ymd;
  const day = date.getDate();
  const target = new Date(date.getFullYear(), date.getMonth() + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day, lastDay));
  return toYmd(target);
}

/** Monday-first week index for a day, used by Home/End. */
export function weekdayIndexMondaysFirst(ymd: string): number {
  const date = fromYmd(ymd);
  if (!date) return 0;
  return (date.getDay() + 7 - WEEK_START_DAY) % 7;
}

export function buildPickerMonth(year: number, month: number): PickerMonth {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 7 - WEEK_START_DAY) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (string | null)[] = [];
  for (let index = 0; index < offset; index += 1) cells.push(null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(toYmd(new Date(year, month, day)));
  }
  while (cells.length % 7 !== 0) cells.push(null);
  // A fixed six rows keeps the panel from jumping between months, so the fixed
  // position computed on open stays correct while the operator pages through.
  while (cells.length < 42) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let index = 0; index < cells.length; index += 7) {
    weeks.push(cells.slice(index, index + 7));
  }
  return { year, month, weeks };
}

/** "24 Nov 2026" / "24 พ.ย. 2569" — the value shown on the trigger and chip. */
export function formatPickerDate(ymd: string, locale: Locale): string {
  const date = fromYmd(ymd);
  if (!date) return ymd;
  return new Intl.DateTimeFormat(dateLocaleTag(locale), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

/** "November 2026" / "พฤศจิกายน 2569" — the calendar's month heading. */
export function formatPickerMonth(year: number, month: number, locale: Locale): string {
  return new Intl.DateTimeFormat(dateLocaleTag(locale), {
    month: 'long',
    year: 'numeric',
  }).format(new Date(year, month, 1));
}

/** Full spoken label: "Tuesday 24 November 2026" / "วันอังคารที่ 24 พฤศจิกายน 2569". */
export function formatPickerDayLabel(ymd: string, locale: Locale): string {
  const date = fromYmd(ymd);
  if (!date) return ymd;
  return new Intl.DateTimeFormat(dateLocaleTag(locale), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

/** Monday-first short weekday headings: Mon…Sun / จ.…อา. */
export function pickerWeekdays(locale: Locale): string[] {
  const formatter = new Intl.DateTimeFormat(dateLocaleTag(locale), { weekday: 'short' });
  // 2024-01-01 was a Monday; the labels are the same every week.
  return Array.from({ length: 7 }, (_, index) => formatter.format(new Date(2024, 0, 1 + index)));
}
