import type { HTMLAttributes, ReactNode, TableHTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from 'react';

/**
 * Table alignment contract.
 *
 * A column is a promise that the header and every body cell below it share one
 * pair of edges. The DOM already guarantees that for a single table, but two
 * things still drifted per page: how a column says "I am numeric" and how the
 * responsive card view reads the same cell. Both are settled here — one
 * `align` vocabulary on the cells, and the card label carried by the cell that
 * owns it — so a page only has to state the meaning, never re-derive the
 * geometry.
 */

/** Which edge of its column a cell's content sits on. */
export type DataAlign = 'start' | 'end' | 'center';

/**
 * The deprecated HTML `align` attribute still arrives from pages written before
 * this contract, and it is the attribute the table primitives used to pass
 * straight through. It is mapped onto the three semantics above rather than
 * being allowed to become a fourth spelling of the same thing.
 */
export type LegacyDataAlign = 'left' | 'right' | 'justify' | 'char';

const NATIVE_ALIGN: Record<DataAlign, 'left' | 'center' | 'right'> = {
  start: 'left',
  end: 'right',
  center: 'center',
};

/**
 * Resolve every accepted spelling onto `start | end | center`.
 *
 * `undefined` means "no explicit alignment": the cell keeps the table default
 * (start edge) and emits no attribute, so a default cell does not pretend to
 * have an opinion and cannot disagree with its header.
 */
export function resolveDataAlign(align?: DataAlign | LegacyDataAlign): DataAlign | undefined {
  switch (align) {
    case 'end':
    case 'right':
      return 'end';
    case 'center':
      return 'center';
    case 'start':
    case 'left':
    case 'justify':
    case 'char':
      return 'start';
    default:
      return undefined;
  }
}

export interface DataTableProps extends TableHTMLAttributes<HTMLTableElement> {
  label?: string;
  responsive?: boolean;
  children: ReactNode;
}

export function DataTable({ label, responsive = false, className = '', children, ...props }: DataTableProps) {
  return (
    <div className="ui-data-table-frame" data-responsive={responsive || undefined} tabIndex={0} role="region" aria-label={label}>
      <table
        {...props}
        className={`data-table ui-data-table${className ? ` ${className}` : ''}`}
        aria-label={label}
        data-responsive={responsive || undefined}
      >
        {children}
      </table>
    </div>
  );
}

export interface DataHeadProps extends Omit<ThHTMLAttributes<HTMLTableCellElement>, 'align'> {
  /**
   * The edge this column's header text sits on. Pass the same value to the
   * body cells below it: a numeric column says `end` in both places so the
   * header label and its figures end on the same line.
   */
  align?: DataAlign | LegacyDataAlign;
}

export function DataHead({ align, className = '', ...props }: DataHeadProps) {
  const resolved = resolveDataAlign(align);
  return (
    <th
      {...props}
      align={resolved ? NATIVE_ALIGN[resolved] : undefined}
      data-align={resolved}
      className={`ui-data-head${className ? ` ${className}` : ''}`}
      scope={props.scope ?? 'col'}
    />
  );
}

export interface DataCellProps extends Omit<TdHTMLAttributes<HTMLTableCellElement>, 'align'> {
  /** Column name used as the label on the responsive record card. */
  label?: string;
  /** Marks the row-command cell so it can be pinned and kept on one line. */
  actions?: boolean;
  /** Same edge as the column's `DataHead` above it. */
  align?: DataAlign | LegacyDataAlign;
}

export function DataCell({ label, actions, align, className = '', ...props }: DataCellProps) {
  const resolved = resolveDataAlign(align);
  return (
    <td
      {...props}
      align={resolved ? NATIVE_ALIGN[resolved] : undefined}
      data-align={resolved}
      data-label={label}
      data-actions={actions || undefined}
      className={`ui-data-cell${className ? ` ${className}` : ''}`}
    />
  );
}

export interface TableEmptyProps {
  /** Must match the table's column count so the row spans the full width. */
  columns: number;
  children: ReactNode;
}

/**
 * The empty body of a table.
 *
 * Every list page spelled this the same way by hand —
 * `<tr><td colSpan={7}><EmptyState …/></td></tr>` — and got the number wrong
 * often enough to matter, which silently narrows the row. Passing `columns`
 * keeps the count next to the header it has to match, and the cell opts out of
 * the responsive per-cell label so the empty message is not prefixed with a
 * column name on mobile.
 */
export function TableEmpty({ columns, children }: TableEmptyProps) {
  return (
    <tr className="ui-table-empty">
      <td colSpan={columns} className="ui-data-cell ui-table-empty__cell">
        {children}
      </td>
    </tr>
  );
}

export function RecordList({ className = '', ...props }: HTMLAttributes<HTMLUListElement>) {
  return <ul {...props} className={`ui-record-list${className ? ` ${className}` : ''}`} />;
}

export function RecordCard({ className = '', ...props }: HTMLAttributes<HTMLLIElement>) {
  return <li {...props} className={`ui-record-card${className ? ` ${className}` : ''}`} />;
}

export function RecordHeader({ className = '', ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={`ui-record-header${className ? ` ${className}` : ''}`} />;
}

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export function Badge({ tone = 'neutral', className = '', ...props }: HTMLAttributes<HTMLSpanElement> & { tone?: BadgeTone }) {
  return <span {...props} className={`ui-badge ui-badge--${tone}${className ? ` ${className}` : ''}`} />;
}
