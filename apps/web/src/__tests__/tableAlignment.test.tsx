/**
 * The table alignment contract.
 *
 * Header and body cells live in one `<table>`, so the browser already gives them
 * the same column track. What used to drift was the *statement* of alignment: a
 * numeric column could be right-aligned in its header and left-aligned in its
 * numbers (or the other way round), and the responsive card view read its label
 * from a different place than the cell it belonged to. These tests pin the two
 * pieces of the contract that a page (and the e2e measurement spec) relies on:
 *
 *   - one alignment vocabulary (`start` / `end` / `center`) that maps the legacy
 *     HTML `align` spellings onto the same edge, emitted as `data-align` on both
 *     the header and the body cell;
 *   - `DataGrid` passes its column `align` through to both, so a grid column
 *     cannot be aligned on one side only.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DataCell, DataHead, resolveDataAlign } from '../components/ui/index.js';
import {
  DataGrid,
  type DataGridColumn,
} from '../components/organisms/DataGrid/index.js';
import { LocaleProvider } from '../i18n/index.js';
import { CallbackDeliveryLog } from '../features/webhooks/components/CallbackDeliveryLog.js';
import type { WebhookWorkspaceController } from '../features/webhooks/useWebhookWorkspace.js';

describe('resolveDataAlign', () => {
  it('keeps the explicit contract vocabulary', () => {
    expect(resolveDataAlign(undefined)).toBeUndefined();
    expect(resolveDataAlign('start')).toBe('start');
    expect(resolveDataAlign('end')).toBe('end');
    expect(resolveDataAlign('center')).toBe('center');
  });

  it('folds the deprecated HTML align spellings onto the same edges', () => {
    // A page that predates the contract passes the raw HTML attribute; it must
    // land on exactly the same edge as `end`/`start`, not become a third state.
    expect(resolveDataAlign('right')).toBe('end');
    expect(resolveDataAlign('left')).toBe('start');
    expect(resolveDataAlign('justify')).toBe('start');
    expect(resolveDataAlign('char')).toBe('start');
  });
});

describe('DataHead / DataCell alignment attributes', () => {
  it('publishes the same edge on the header and the cell below it', () => {
    const html = renderToStaticMarkup(
      <table>
        <thead>
          <tr><DataHead align="end">Duration</DataHead></tr>
        </thead>
        <tbody>
          <tr><DataCell label="Duration" align="end">1,204 ms</DataCell></tr>
        </tbody>
      </table>,
    );

    const header = html.slice(html.indexOf('<th'), html.indexOf('</th>'));
    const cell = html.slice(html.indexOf('<td'), html.indexOf('</td>'));
    expect(header).toContain('data-align="end"');
    expect(header).toContain('align="right"');
    expect(cell).toContain('data-align="end"');
    expect(cell).toContain('align="right"');
    // The card view reads its label off the cell itself.
    expect(cell).toContain('data-label="Duration"');
  });

  it('maps the legacy attribute instead of emitting a second vocabulary', () => {
    const html = renderToStaticMarkup(
      <table>
        <thead>
          <tr><DataHead align="right">Latency</DataHead></tr>
        </thead>
        <tbody>
          <tr><DataCell label="Latency" align="right">42</DataCell></tr>
        </tbody>
      </table>,
    );
    expect(html).not.toContain('data-align="right"');
    expect(html.match(/data-align="end"/g)).toHaveLength(2);
  });

  it('says nothing when a column has no explicit alignment', () => {
    const html = renderToStaticMarkup(
      <table>
        <thead>
          <tr><DataHead>Name</DataHead></tr>
        </thead>
        <tbody>
          <tr><DataCell label="Name">Ada</DataCell></tr>
        </tbody>
      </table>,
    );
    expect(html).not.toContain('data-align');
    expect(html).not.toContain('align=');
  });
});

interface Row {
  id: string;
  name: string;
  latency: number;
}

const ROWS: Row[] = [
  { id: 'job-1', name: 'REQ-0001', latency: 42 },
  { id: 'job-2', name: 'REQ-0002', latency: 7 },
];

const COLUMNS: Array<DataGridColumn<Row>> = [
  { id: 'name', header: 'Name', cell: (row) => row.name },
  {
    id: 'latency',
    header: 'Latency (ms)',
    align: 'end',
    sortValue: (row) => row.latency,
    cell: (row) => row.latency,
  },
];

describe('DataGrid column alignment', () => {
  it('aligns a column on both sides of the table', () => {
    const html = renderToStaticMarkup(
      <DataGrid
        label="Rows"
        columns={COLUMNS}
        rows={ROWS}
        rowId={(row) => row.id}
        empty={null}
      />,
    );

    // One `end` header and one `end` cell per row: two rows, so 1 + 2.
    expect(html.match(/data-align="end"/g)).toHaveLength(3);
    // The start column states no alignment at all.
    expect(html.match(/<th[^>]*data-align/g)).toHaveLength(1);
    expect(html).toContain('data-label="Latency (ms)"');
  });

  it('renders the same labelled card contract when responsive is on', () => {
    const html = renderToStaticMarkup(
      <DataGrid
        label="Rows"
        columns={COLUMNS}
        rows={ROWS}
        rowId={(row) => row.id}
        empty={null}
        responsive
      />,
    );
    expect(html).toContain('data-responsive="true"');
    // Every body cell carries its column's label for the card layout.
    expect(html.match(/data-label="Name"/g)).toHaveLength(2);
    expect(html.match(/data-label="Latency \(ms\)"/g)).toHaveLength(2);
  });
});

describe('CallbackDeliveryLog numeric columns', () => {
  const controller = {
    t: (key: string) => key,
    endpoints: [],
    callbackLogResource: { loading: false, refreshing: false, refresh: () => {} },
    logFilters: { failedOnly: false, transport: 'all', endpointId: '', trigger: 'all' },
    setLogFilters: () => {},
    visibleAttempts: [
      {
        id: 'delivery-success',
        endpointId: 'endpoint-1',
        endpointCode: 'labels-v1',
        transport: 'HTTP' as const,
        target: 'https://integration.example/callbacks/terminal-result',
        outcome: 'success' as const,
        httpStatus: 204,
        durationMs: 84,
        trigger: 'live' as const,
        occurredAt: '2026-11-18T09:00:00.000Z',
      },
      {
        id: 'delivery-skipped',
        endpointId: 'endpoint-1',
        endpointCode: 'labels-v1',
        transport: 'NATS' as const,
        target: 'printops.integration.labels.result',
        outcome: 'skipped' as const,
        durationMs: 3000,
        trigger: 'test' as const,
        occurredAt: '2026-11-18T09:00:01.000Z',
      },
    ],
    setSelectedAttempt: () => {},
  } as unknown as WebhookWorkspaceController;

  it('right-aligns HTTP status and duration in their header and every row', () => {
    const html = renderToStaticMarkup(
      <LocaleProvider>
        <CallbackDeliveryLog controller={controller} />
      </LocaleProvider>,
    );

    // The header states the edge once per numeric column, and each body cell
    // repeats it — a header-only alignment would leave the figures ragged.
    expect(html.match(/<th[^>]*data-align="end"/g)).toHaveLength(2);
    // Two rows × two numeric columns.
    expect(html.match(/<td[^>]*data-align="end"/g)).toHaveLength(4);
    // The non-numeric columns stay on the default start edge.
    expect(html).toContain('204');
    expect(html).toContain('84 ms');
  });
});
