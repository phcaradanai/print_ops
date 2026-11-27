/**
 * Localized calendar picker.
 *
 * The native `<input type="date">` was replaced because its calendar, month
 * names and format hint follow the *browser* locale. On a workstation whose
 * Windows locale is English but whose PrintOps language is Thai (or the other
 * way round) the control contradicted the rest of the page: English month
 * names, mm/dd/yyyy order, and no localized explanation of what the field does.
 *
 * So this component is a picker, not a text field: the trigger opens a calendar
 * grid, the only way to set a value is to pick a day, and every readable string
 * — month heading, weekday headings, day labels, guidance, actions — is passed
 * in already translated by the caller. Month and weekday *names* come from
 * `Intl` with the application locale, in the calendar that locale uses.
 *
 * The value contract stays an ISO `YYYY-MM-DD` string (or `''`), so the filters
 * that consume it are untouched.
 *
 * Accessibility: the trigger is a labelled button with `aria-haspopup="dialog"`
 * and `aria-expanded`; the panel is a labelled non-modal dialog containing a
 * real `grid` with a roving tab index, arrow-key day navigation, Page Up/Down
 * month navigation, Escape to close, focus containment while open, and focus
 * restored to the trigger on close. Days outside an optional min/max range are
 * disabled rather than validated after the fact.
 */

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { Locale } from '../../i18n/translations.js';
import { ActionIcon } from '../ActionIcon.js';
import { Button } from '../Button.js';
import { IconButton } from './IconButton.js';
import {
  addDays,
  addMonths,
  buildPickerMonth,
  formatPickerDate,
  formatPickerDayLabel,
  formatPickerMonth,
  isYmd,
  monthOfYmd,
  pickerWeekdays,
  todayYmd,
  weekdayIndexMondaysFirst,
} from '../../lib/datePickerModel.js';
import './DatePicker.css';

const PANEL_EDGE = 8;
const PANEL_GAP = 6;

export interface DatePickerLabels {
  /** Shown on the trigger before a day is chosen. */
  placeholder: string;
  /** Accessible name of the trigger and of the calendar panel. */
  fieldLabel: string;
  previousMonth: string;
  nextMonth: string;
  /** Visible close action in the panel header. */
  close: string;
  today: string;
  clear: string;
  /** One-line keyboard guidance inside the panel. */
  hint: string;
  /** Prefix for the description that carries the current value to a screen reader. */
  selected: string;
}

export interface DatePickerProps {
  /** ISO `YYYY-MM-DD`, or `''` for "no date". */
  value: string;
  onChange: (value: string) => void;
  locale: Locale;
  labels: DatePickerLabels;
  /** Earliest selectable day, ISO. */
  min?: string;
  /** Latest selectable day, ISO. */
  max?: string;
  disabled?: boolean;
  invalid?: boolean;
  id?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
}

interface PanelPosition {
  top: number;
  left: number;
}

export function DatePicker({
  value,
  onChange,
  locale,
  labels,
  min,
  max,
  disabled = false,
  invalid = false,
  id,
  'aria-describedby': describedBy,
  'aria-invalid': ariaInvalid,
}: DatePickerProps) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const valueId = `${controlId}-value`;
  const hintId = `${controlId}-calendar-hint`;
  const headingId = `${controlId}-month`;

  const today = useMemo(() => todayYmd(), []);
  const selected = isYmd(value) ? value : '';
  const [open, setOpen] = useState(false);
  /** The roving day: where focus sits and which month the panel shows. */
  const [active, setActive] = useState(() => (selected || today));
  const [position, setPosition] = useState<PanelPosition | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const month = monthOfYmd(active);
  const grid = useMemo(() => buildPickerMonth(month.year, month.month), [month.year, month.month]);
  const weekdays = useMemo(() => pickerWeekdays(locale), [locale]);
  const monthTitle = formatPickerMonth(month.year, month.month, locale);
  const display = selected ? formatPickerDate(selected, locale) : labels.placeholder;

  const isUnavailable = useCallback(
    (ymd: string) => (min != null && ymd < min) || (max != null && ymd > max),
    [min, max],
  );

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    setPosition(null);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  const openPanel = useCallback(() => {
    const start = selected || today;
    setActive(start);
    setPosition(null);
    setOpen(true);
  }, [selected, today]);

  const chooseDay = useCallback((ymd: string) => {
    if (isUnavailable(ymd)) return;
    onChange(ymd);
    close(true);
  }, [close, isUnavailable, onChange]);

  // Dismissal: a click outside the panel and its trigger, or Escape.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      close(true);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [close, open]);

  // Fixed placement keeps the panel out of any clipping ancestor (the advanced
  // filters live inside a Panel) and inside the viewport on a 390px screen.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const trigger = triggerRef.current;
      const panel = panelRef.current;
      if (!trigger || !panel) return;
      const anchor = trigger.getBoundingClientRect();
      const size = panel.getBoundingClientRect();
      let top = anchor.bottom + PANEL_GAP;
      if (top + size.height > window.innerHeight - PANEL_EDGE) {
        const above = anchor.top - size.height - PANEL_GAP;
        top = above >= PANEL_EDGE
          ? above
          : Math.max(PANEL_EDGE, window.innerHeight - size.height - PANEL_EDGE);
      }
      let left = anchor.left;
      if (left + size.width > window.innerWidth - PANEL_EDGE) {
        left = window.innerWidth - size.width - PANEL_EDGE;
      }
      left = Math.max(PANEL_EDGE, left);
      setPosition({ top, left });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, month.year, month.month]);

  // Focus follows the roving day, so arrow keys can move across a month edge.
  useEffect(() => {
    if (!open) return;
    const target = gridRef.current?.querySelector<HTMLElement>(`[data-day="${active}"]`);
    (target ?? panelRef.current)?.focus();
  }, [active, open]);

  const onGridKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowLeft'
      ? -1
      : event.key === 'ArrowRight'
        ? 1
        : event.key === 'ArrowUp'
          ? -7
          : event.key === 'ArrowDown'
            ? 7
            : null;
    if (step !== null) {
      event.preventDefault();
      setActive(addDays(active, step));
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const offset = weekdayIndexMondaysFirst(active);
      setActive(addDays(active, event.key === 'Home' ? -offset : 6 - offset));
      return;
    }
    if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      const months = event.shiftKey ? 12 : 1;
      setActive(addMonths(active, event.key === 'PageUp' ? -months : months));
    }
  };

  // Focus containment, per the shared overlay contract. The panel is not modal,
  // so Tab wraps inside it instead of reaching the page behind the calendar.
  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab' || !panelRef.current) return;
    const controls = Array.from(panelRef.current.querySelectorAll<HTMLElement>('button:not(:disabled)'));
    if (controls.length === 0) return;
    const first = controls[0]!;
    const last = controls[controls.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const describedByIds = [describedBy, valueId].filter(Boolean).join(' ');

  return (
    <div className="ui-date-picker">
      <button
        ref={triggerRef}
        type="button"
        id={controlId}
        className={`ui-date-picker__trigger${invalid ? ' ui-date-picker__trigger--invalid' : ''}`}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={labels.fieldLabel}
        aria-describedby={describedByIds || undefined}
        aria-invalid={ariaInvalid ?? (invalid || undefined)}
        onClick={() => (open ? close(false) : openPanel())}
      >
        <span className={selected ? 'ui-date-picker__value' : 'ui-date-picker__value ui-date-picker__value--empty'}>
          {display}
        </span>
        <ActionIcon name="calendar" />
      </button>
      <span id={valueId} className="ui-visually-hidden">
        {selected ? `${labels.selected}: ${display}` : ''}
      </span>

      {open && createPortal(
        <div
          ref={panelRef}
          className="ui-date-picker__panel"
          role="dialog"
          aria-modal="false"
          aria-label={labels.fieldLabel}
          aria-describedby={hintId}
          tabIndex={-1}
          style={{
            top: position?.top ?? 0,
            left: position?.left ?? 0,
            visibility: position ? 'visible' : 'hidden',
          }}
          onKeyDown={onPanelKeyDown}
        >
          <div className="ui-date-picker__header">
            <IconButton
              size="sm"
              label={labels.previousMonth}
              onClick={() => setActive(addMonths(active, -1))}
            >
              <span className="ui-date-picker__chevron ui-date-picker__chevron--back">
                <ActionIcon name="chevron" />
              </span>
            </IconButton>
            <h3 className="ui-date-picker__month" id={headingId} aria-live="polite">
              {monthTitle}
            </h3>
            <IconButton
              size="sm"
              label={labels.nextMonth}
              onClick={() => setActive(addMonths(active, 1))}
            >
              <ActionIcon name="chevron" />
            </IconButton>
            <IconButton size="sm" label={labels.close} onClick={() => close(true)}>
              <ActionIcon name="close" />
            </IconButton>
          </div>

          <div
            ref={gridRef}
            className="ui-date-picker__grid"
            role="grid"
            aria-labelledby={headingId}
            onKeyDown={onGridKeyDown}
          >
            <div className="ui-date-picker__week" role="row">
              {weekdays.map((weekday, index) => (
                <span key={`${weekday}-${index}`} role="columnheader" className="ui-date-picker__weekday">
                  {weekday}
                </span>
              ))}
            </div>
            {grid.weeks.map((week, weekIndex) => (
              <div className="ui-date-picker__week" role="row" key={`week-${weekIndex}`}>
                {week.map((day, dayIndex) => {
                  if (day === null) {
                    return (
                      <span
                        key={`empty-${dayIndex}`}
                        role="gridcell"
                        aria-hidden="true"
                        className="ui-date-picker__cell ui-date-picker__cell--empty"
                      />
                    );
                  }
                  const isSelected = day === selected;
                  return (
                    <span
                      key={day}
                      role="gridcell"
                      aria-selected={isSelected}
                      className="ui-date-picker__cell"
                    >
                      <button
                        type="button"
                        data-day={day}
                        className={
                          'ui-date-picker__day'
                          + (isSelected ? ' is-selected' : '')
                          + (day === today ? ' is-today' : '')
                        }
                        tabIndex={day === active ? 0 : -1}
                        disabled={isUnavailable(day)}
                        aria-current={day === today ? 'date' : undefined}
                        aria-label={formatPickerDayLabel(day, locale)}
                        onClick={() => chooseDay(day)}
                      >
                        {Number(day.slice(-2))}
                      </button>
                    </span>
                  );
                })}
              </div>
            ))}
          </div>

          <p className="ui-date-picker__hint" id={hintId}>
            {labels.hint}
          </p>

          <div className="ui-date-picker__actions">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={isUnavailable(today)}
              onClick={() => chooseDay(today)}
            >
              {labels.today}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={selected === ''}
              onClick={() => {
                onChange('');
                close(true);
              }}
            >
              {labels.clear}
            </Button>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

/**
 * Copy builder for the two job-filter date fields.
 *
 * Both the Incoming Jobs page and the station drill-down render the same pair,
 * so the keys live in one place instead of being retyped (and drifting) per
 * page. `fieldLabel` is the visible field label already translated by the page.
 */
export function jobDatePickerLabels(
  t: (key: string) => string,
  fieldLabel: string,
): DatePickerLabels {
  return {
    placeholder: t('control.jobs.datePickerPlaceholder'),
    fieldLabel,
    previousMonth: t('control.jobs.datePickerPreviousMonth'),
    nextMonth: t('control.jobs.datePickerNextMonth'),
    close: t('control.jobs.datePickerClose'),
    today: t('control.jobs.datePickerToday'),
    clear: t('control.jobs.datePickerClear'),
    hint: t('control.jobs.datePickerHint'),
    selected: t('control.jobs.datePickerSelected'),
  };
}
