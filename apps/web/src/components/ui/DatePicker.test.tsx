// @vitest-environment jsdom

import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatePicker, jobDatePickerLabels, type DatePickerLabels } from './DatePicker.js';
import { translations } from '../../i18n/translations.js';

const en = (key: string) => translations.en[key] ?? key;
const th = (key: string) => translations.th[key] ?? key;

const LABELS: DatePickerLabels = {
  placeholder: 'Select a date',
  fieldLabel: 'From date',
  previousMonth: 'Previous month',
  nextMonth: 'Next month',
  close: 'Close calendar',
  today: 'Today',
  clear: 'Clear date',
  hint: 'Pick a day from the calendar.',
  selected: 'Selected date',
};

let container: HTMLDivElement | undefined;
let root: Root | undefined;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  if (!globalThis.PointerEvent) {
    Object.defineProperty(globalThis, 'PointerEvent', { value: MouseEvent, configurable: true });
  }
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  container?.remove();
  document.body.innerHTML = '';
  root = undefined;
  container = undefined;
});

function render(element: ReactElement) {
  if (!root) throw new Error('DatePicker test root is not initialized');
  act(() => root?.render(element));
}

function trigger(label = 'From date'): HTMLButtonElement {
  const element = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!element) throw new Error('DatePicker trigger was not rendered');
  return element;
}

async function openPicker(label = 'From date') {
  await act(async () => {
    trigger(label).click();
    await Promise.resolve();
  });
}

function panel(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[role="dialog"]');
}

function day(ymd: string): HTMLButtonElement | null {
  return document.querySelector<HTMLButtonElement>(`[data-day="${ymd}"]`);
}

describe('DatePicker', () => {
  it('is a picker, not a text field', async () => {
    render(<DatePicker value="" onChange={vi.fn()} locale="en" labels={LABELS} />);

    expect(trigger().getAttribute('aria-haspopup')).toBe('dialog');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(trigger().textContent).toContain('Select a date');
    // No free-text entry point exists anywhere in the control.
    expect(document.querySelector('input')).toBeNull();

    await openPicker();
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(panel()).not.toBeNull();
    expect(document.querySelector('input')).toBeNull();
  });

  it('opens on the value month and marks the chosen day', async () => {
    render(<DatePicker value="2026-11-24" onChange={vi.fn()} locale="en" labels={LABELS} />);

    expect(trigger().textContent).toContain('24 Nov 2026');
    await openPicker();

    expect(document.querySelector('.ui-date-picker__month')?.textContent).toBe('November 2026');
    const weekdays = Array.from(document.querySelectorAll('[role="columnheader"]')).map((cell) => cell.textContent);
    expect(weekdays).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);

    const selected = day('2026-11-24');
    expect(selected?.classList.contains('is-selected')).toBe(true);
    expect(selected?.closest('[role="gridcell"]')?.getAttribute('aria-selected')).toBe('true');
    expect(selected?.getAttribute('aria-label')).toBe('Tuesday, 24 November 2026');
  });

  it('commits an ISO day, closes, and returns focus to the trigger', async () => {
    const onChange = vi.fn();
    render(<DatePicker value="2026-11-24" onChange={onChange} locale="en" labels={LABELS} />);
    await openPicker();

    const target = day('2026-11-10');
    expect(target).not.toBeNull();
    await act(async () => {
      target?.click();
      await Promise.resolve();
    });

    expect(onChange).toHaveBeenCalledWith('2026-11-10');
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('closes on Escape and on an outside pointer press', async () => {
    const onChange = vi.fn();
    render(<DatePicker value="" onChange={onChange} locale="en" labels={LABELS} />);

    await openPicker();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await Promise.resolve();
    });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(trigger());

    await openPicker();
    await act(async () => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      await Promise.resolve();
    });
    expect(panel()).toBeNull();
    // An outside press must not pull focus back to the trigger.
    expect(onChange).not.toHaveBeenCalled();
  });

  it('moves by day, week and month with the keyboard', async () => {
    render(<DatePicker value="2026-11-24" onChange={vi.fn()} locale="en" labels={LABELS} />);
    await openPicker();

    const grid = document.querySelector<HTMLElement>('[role="grid"]');
    const press = async (key: string, shiftKey = false) => {
      await act(async () => {
        grid?.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true }));
        await Promise.resolve();
      });
    };

    await press('ArrowRight');
    expect(document.activeElement).toBe(day('2026-11-25'));
    await press('ArrowDown');
    expect(document.activeElement).toBe(day('2026-12-02'));
    // Crossing a month edge re-renders the grid for December.
    expect(document.querySelector('.ui-date-picker__month')?.textContent).toBe('December 2026');

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[aria-label="Previous month"]')?.click();
      await Promise.resolve();
    });
    expect(document.querySelector('.ui-date-picker__month')?.textContent).toBe('November 2026');

    await press('PageDown');
    expect(document.querySelector('.ui-date-picker__month')?.textContent).toBe('December 2026');
    await press('PageUp', true);
    expect(document.querySelector('.ui-date-picker__month')?.textContent).toBe('December 2025');
  });

  it('disables days outside the allowed range instead of validating afterwards', async () => {
    render(
      <DatePicker
        value="2026-11-15"
        onChange={vi.fn()}
        locale="en"
        labels={LABELS}
        min="2026-11-10"
        max="2026-11-20"
      />,
    );
    await openPicker();

    expect(day('2026-11-09')?.disabled).toBe(true);
    expect(day('2026-11-10')?.disabled).toBe(false);
    expect(day('2026-11-20')?.disabled).toBe(false);
    expect(day('2026-11-21')?.disabled).toBe(true);
  });

  it('renders the calendar in the selected language', async () => {
    const labels = jobDatePickerLabels(th, th('control.jobs.dateFromLabel'));
    render(<DatePicker value="2026-11-24" onChange={vi.fn()} locale="th" labels={labels} />);

    expect(trigger(th('control.jobs.dateFromLabel')).getAttribute('aria-label')).toBe(
      th('control.jobs.dateFromLabel'),
    );
    expect(trigger(th('control.jobs.dateFromLabel')).textContent).toContain('พ.ย.');
    await openPicker(th('control.jobs.dateFromLabel'));

    expect(panel()?.getAttribute('aria-label')).toBe(th('control.jobs.dateFromLabel'));
    expect(document.querySelector('.ui-date-picker__month')?.textContent).toContain('พฤศจิกายน');
    expect(document.querySelector('[role="columnheader"]')?.textContent).toMatch(/^จ/);
    expect(document.querySelector('.ui-date-picker__hint')?.textContent).toBe(
      th('control.jobs.datePickerHint'),
    );
    expect(document.querySelector<HTMLButtonElement>('[aria-label="เดือนก่อนหน้า"]')).not.toBeNull();
  });

  it('offers Today and Clear as localized panel actions', async () => {
    const onChange = vi.fn();
    render(<DatePicker value="2026-11-24" onChange={onChange} locale="en" labels={LABELS} />);
    await openPicker();

    const today = Array.from(document.querySelectorAll<HTMLButtonElement>('.ui-date-picker__actions button'))
      .find((button) => button.textContent === 'Today');
    const clear = Array.from(document.querySelectorAll<HTMLButtonElement>('.ui-date-picker__actions button'))
      .find((button) => button.textContent === 'Clear date');
    expect(today).toBeDefined();
    expect(clear).toBeDefined();

    await act(async () => {
      clear?.click();
      await Promise.resolve();
    });
    expect(onChange).toHaveBeenCalledWith('');
  });

  it('keeps the guidance and the field hint in the label contract', () => {
    const labels = jobDatePickerLabels(en, en('control.jobs.dateFromLabel'));
    expect(labels.placeholder).toBe(en('control.jobs.datePickerPlaceholder'));
    expect(labels.hint).toBe(en('control.jobs.datePickerHint'));
    expect(labels.hint).toContain('Arrow keys');
    expect(jobDatePickerLabels(th, th('control.jobs.dateFromLabel')).hint).toContain('ลูกศร');
  });
});
