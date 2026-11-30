import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { hasHorizontalPageScroll, installHarness } from './support.js';

/**
 * Table alignment measurements.
 *
 * The data tables are the product's densest reading surface, and every column is
 * a promise: the header cell and the body cell below it share one pair of edges,
 * a numeric column ends on the same right edge as its heading, and the responsive
 * card view labels every value it renders instead of indenting an unlabelled one.
 * Those are geometry facts, so they are measured rather than inferred from a
 * screenshot:
 *
 *   - `/jobs` (the station queue on the `JobTable`), the Dashboard (two
 *     hand-written tables, including the numeric latency column) and
 *     `/audit-logs` (a `DataGrid`) are checked cell-for-cell at 1024px;
 *   - the numeric contract is read from `data-align` (emitted by the shared
 *     `DataHead`/`DataCell` primitives), not from cell text, so the assertion does
 *     not care what the value says;
 *   - each surface must also stay inside the page at 1024 and 390, and its card
 *     cells must all carry a label column at 640/390.
 *
 * The specs deliberately wait for the table itself: every measurement is taken
 * after the first body row exists, so a slow mock cannot turn a real defect into
 * a "no cells" pass.
 */

interface JobRow {
  id: string;
  requestId: string;
  printerId: string;
  printerCode: string;
  status: string;
  copies: number;
  templateCode: string;
  mimeType: string;
  createdAt: string;
  latency?: { totalLatencyMs?: number };
}

interface PrinterRow {
  id: string;
  code: string;
  name?: string;
  location?: string;
  isActive: boolean;
  status?: { code?: string; checkedAt?: string };
}

interface AuditRow {
  id: string;
  action: string;
  actorId?: string;
  resourceType: string;
  resourceId: string;
  occurredAt: string;
  traceId: string;
}

const JOBS: JobRow[] = [
  {
    id: 'job-unverified-0001',
    requestId: 'REQ-0001',
    printerId: 'p1',
    printerCode: 'ZEBRA_OPD_01',
    status: 'UNVERIFIED',
    copies: 1,
    templateCode: 'PATIENT_LABEL',
    mimeType: 'text/html',
    createdAt: '2026-11-18T09:00:00.000Z',
    latency: { totalLatencyMs: 1204 },
  },
  {
    id: 'job-success-0002',
    requestId: 'REQ-0002',
    printerId: 'p1',
    printerCode: 'ZEBRA_OPD_01',
    status: 'SUCCESS',
    copies: 1,
    templateCode: 'PATIENT_LABEL',
    mimeType: 'text/html',
    createdAt: '2026-11-18T08:30:00.000Z',
    latency: { totalLatencyMs: 7 },
  },
  {
    id: 'job-queued-0003',
    requestId: 'REQ-0003',
    printerId: 'p2',
    printerCode: 'RECEIPT_FRONT',
    status: 'QUEUED',
    copies: 2,
    templateCode: 'RECEIPT',
    mimeType: 'text/plain',
    createdAt: '2026-11-18T08:20:00.000Z',
  },
];

const PRINTERS: PrinterRow[] = [
  {
    id: 'p1',
    code: 'ZEBRA_OPD_01',
    name: 'OPD label printer',
    location: 'OPD',
    isActive: true,
    status: { code: 'ONLINE', checkedAt: '2026-11-18T09:00:00.000Z' },
  },
  {
    id: 'p2',
    code: 'RECEIPT_FRONT',
    name: 'Front desk receipt',
    location: 'Front',
    isActive: true,
    status: { code: 'PAPER_OUT', checkedAt: '2026-11-18T09:00:00.000Z' },
  },
];

const AUDIT_ROWS: AuditRow[] = [
  {
    id: 'audit-1',
    action: 'job.cancelled',
    actorId: 'user-12345678',
    resourceType: 'job',
    resourceId: 'job-unverified-0001',
    occurredAt: '2026-11-18T09:01:00.000Z',
    traceId: 'trace-1',
  },
  {
    id: 'audit-2',
    action: 'template.published',
    actorId: 'user-87654321',
    resourceType: 'template',
    resourceId: 'tpl-patient-label',
    occurredAt: '2026-11-18T09:02:00.000Z',
    traceId: 'trace-2',
  },
];

/** Answers every list page this spec opens; anything else is an empty list. */
async function api(url: URL, route: Route, method: string): Promise<boolean> {
  if (method !== 'GET') return false;
  const path = url.pathname.replace(/^\/api/, '');
  if (path === '/jobs') {
    await route.fulfill({ json: JOBS });
    return true;
  }
  if (path === '/printers') {
    await route.fulfill({ json: PRINTERS });
    return true;
  }
  if (path === '/runners') {
    await route.fulfill({ json: [{ id: 'runner-1', status: 'online' }] });
    return true;
  }
  if (path === '/audit-logs') {
    await route.fulfill({ json: AUDIT_ROWS });
    return true;
  }
  if (path.startsWith('/v1/')) {
    await route.fulfill({ json: [] });
    return true;
  }
  return false;
}

const SURFACES = [
  { path: '/jobs', region: 'Jobs on this station', label: 'job queue' },
  { path: '/audit-logs', region: 'Audit Logs', label: 'audit logs' },
  { path: '/', region: 'Recent Jobs', label: 'dashboard recent jobs' },
  { path: '/', region: 'Printer health', label: 'dashboard printer health' },
] as const;

async function openRoute(
  page: Page,
  path: string,
  width: number,
  height: number,
  locale: 'en' | 'th' = 'en',
): Promise<void> {
  await page.setViewportSize({ width, height });
  await installHarness(page, { locale, role: 'OWNER', api });
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

/** The accessible table frame is the region a `DataTable` renders. */
function tableFrame(page: Page, region: string): Locator {
  return page.getByRole('region', { name: region, exact: true });
}

async function waitForTable(page: Page, region: string): Promise<Locator> {
  const frame = tableFrame(page, region);
  await expect(frame).toBeVisible();
  await expect(frame.locator('table tbody tr').first()).toBeVisible();
  return frame;
}

/**
 * Card mode hides the header and turns each row into record cards. The card is
 * measured from the DOM (cells exist, labels are attached) rather than from
 * paint, so the assertion is about the contract, not about the capture.
 */
async function waitForCardList(page: Page, region: string): Promise<Locator> {
  const frame = tableFrame(page, region);
  await expect(frame).toHaveCount(1);
  await expect(frame.locator('table tbody td').first()).toBeAttached();
  return frame;
}

interface CellBox {
  index: number;
  left: number;
  width: number;
  top: number;
  height: number;
  textAlign: string;
  dataAlign: string | null;
  label: string;
  display: string;
  gridColumns: string;
}

/** Geometry of every matched cell, measured in viewport coordinates. */
async function cellBoxes(cells: Locator): Promise<CellBox[]> {
  return cells.evaluateAll((elements) => elements.map((element, index) => {
    const node = element as HTMLElement;
    const rect = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    return {
      index,
      left: rect.left,
      width: rect.width,
      top: rect.top,
      height: rect.height,
      textAlign: style.textAlign,
      dataAlign: node.getAttribute('data-align'),
      label: node.getAttribute('data-label') ?? '',
      display: style.display,
      gridColumns: style.gridTemplateColumns,
    };
  }));
}

function headerCells(frame: Locator): Locator {
  return frame.locator('table thead th');
}

function firstRowCells(frame: Locator): Locator {
  return frame.locator('table tbody tr').first().locator('td');
}

/**
 * Header cells and the first body row's cells share one column track each; the
 * body cells of a row share that row's top and height. One pixel of tolerance
 * covers sub-pixel layout rounding without hiding a real offset.
 */
async function expectColumnsAligned(frame: Locator, surface: string): Promise<void> {
  const headers = await cellBoxes(headerCells(frame));
  const cells = await cellBoxes(firstRowCells(frame));

  expect(headers.length, `${surface}: header cells`).toBeGreaterThan(0);
  expect(cells.length, `${surface}: body cells match the header row`).toBe(headers.length);

  headers.forEach((header, index) => {
    const cell = cells[index]!;
    expect(
      Math.abs(header.left - cell.left),
      `${surface}: column ${index + 1} left edge (header ${header.left.toFixed(2)} vs cell ${cell.left.toFixed(2)})`,
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(header.width - cell.width),
      `${surface}: column ${index + 1} width (header ${header.width.toFixed(2)} vs cell ${cell.width.toFixed(2)})`,
    ).toBeLessThanOrEqual(1);
  });

  // A row is one visual line: every cell in it starts and ends with the row.
  const rowTop = cells[0]!.top;
  const rowHeight = cells[0]!.height;
  cells.forEach((cell) => {
    expect(Math.abs(cell.top - rowTop), `${surface}: body cell ${cell.index + 1} shares the row top`).toBeLessThanOrEqual(1);
    expect(Math.abs(cell.height - rowHeight), `${surface}: body cell ${cell.index + 1} shares the row height`).toBeLessThanOrEqual(1);
  });
  const headerTop = headers[0]!.top;
  const headerHeight = headers[0]!.height;
  headers.forEach((header) => {
    expect(Math.abs(header.top - headerTop), `${surface}: header cell ${header.index + 1} shares the header top`).toBeLessThanOrEqual(1);
    expect(Math.abs(header.height - headerHeight), `${surface}: header cell ${header.index + 1} shares the header height`).toBeLessThanOrEqual(1);
  });
}

/**
 * A numeric column is identified by its stated alignment, never by its text, and
 * its figures must end on the column's right content edge — not merely carry
 * `text-align: right` while the value is padded away from the edge.
 */
async function expectNumericColumnRightAligned(frame: Locator, surface: string): Promise<void> {
  const headers = await cellBoxes(headerCells(frame));
  const numericIndex = headers.findIndex((header) => header.dataAlign === 'end');
  expect(numericIndex, `${surface}: a column states numeric alignment`).toBeGreaterThanOrEqual(0);

  const numericHeader = headers[numericIndex]!;
  expect(numericHeader.textAlign, `${surface}: numeric header text aligns to the end edge`).toBe('right');

  const cells = await cellBoxes(firstRowCells(frame));
  const numericCell = cells[numericIndex]!;
  expect(numericCell.dataAlign, `${surface}: numeric body cell states the same alignment`).toBe('end');
  expect(numericCell.textAlign, `${surface}: numeric body cell aligns to the end edge`).toBe('right');

  const content = await firstRowCells(frame).nth(numericIndex).evaluate((element) => {
    const node = element as HTMLTableCellElement;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    return {
      contentRight: range.getBoundingClientRect().right,
      contentBoxRight: box.right - parseFloat(style.paddingRight),
    };
  });

  expect(
    Math.abs(content.contentRight - content.contentBoxRight),
    `${surface}: numeric value ends on the column's right content edge`,
  ).toBeLessThanOrEqual(1);
}

test.describe('desktop table alignment', () => {
  for (const surface of SURFACES) {
    test(`${surface.label} header and body columns share one edge at 1024`, async ({ page }) => {
      await openRoute(page, surface.path, 1024, 768);
      const frame = await waitForTable(page, surface.region);
      await expectColumnsAligned(frame, surface.label);
      expect(await hasHorizontalPageScroll(page), `${surface.label} scrolls the page sideways`).toBe(false);
    });
  }

  test('the dashboard latency column is right-aligned in header and body', async ({ page }) => {
    await openRoute(page, '/', 1024, 768);
    const frame = await waitForTable(page, 'Recent Jobs');
    await expectNumericColumnRightAligned(frame, 'dashboard recent jobs');
  });

  test('a wide table scrolls inside its frame and the pinned action column stays on its header', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await installHarness(page, { locale: 'en', role: 'OWNER', api });
    // Force more columns than 1024px can hold, so the frame really does scroll:
    // that is the state in which a header and its body cells can drift apart.
    await page.addInitScript(() => {
      localStorage.setItem('printops-control-jobs-columns', JSON.stringify([
        'job', 'destination', 'received', 'copies', 'template', 'source', 'runner', 'error',
        'payload:hn', 'payload:patient_name', 'payload:note', 'payload:room',
      ]));
    });
    await page.goto('/jobs');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const frame = await waitForTable(page, 'Jobs on this station');

    const overflow = await frame.evaluate((element) => {
      const node = element as HTMLElement;
      return node.scrollWidth - node.clientWidth;
    });
    expect(overflow, 'the job table scrolls inside its frame').toBeGreaterThan(1);
    expect(await hasHorizontalPageScroll(page), 'the page itself must not scroll').toBe(false);

    // Scroll to the far edge: the action column is pinned to the frame's right
    // edge, so its header cell must be pinned too — otherwise the header scrolls
    // away above the cells it labels.
    await frame.evaluate((element) => {
      const node = element as HTMLElement;
      node.scrollLeft = node.scrollWidth;
    });
    await page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));

    const headers = await cellBoxes(headerCells(frame));
    const cells = await cellBoxes(firstRowCells(frame));
    expect(cells.length).toBe(headers.length);
    const last = headers.length - 1;
    expect(
      Math.abs(headers[last]!.left - cells[last]!.left),
      'pinned action header and action cells share one edge while scrolled',
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(headers[last]!.width - cells[last]!.width),
      'pinned action header and action cells share one width',
    ).toBeLessThanOrEqual(1);
  });
});

test.describe('responsive table alignment', () => {
  for (const surface of SURFACES) {
    test(`${surface.label} renders labelled cards at 390 without sideways scroll`, async ({ page }) => {
      await openRoute(page, surface.path, 390, 844);
      const frame = await waitForCardList(page, surface.region);

      const cards = await frame.locator('table tbody td').evaluateAll((elements) => elements.map((element) => {
        const node = element as HTMLTableCellElement;
        const style = getComputedStyle(node);
        return {
          label: node.getAttribute('data-label') ?? '',
          colspan: node.hasAttribute('colspan'),
          display: style.display,
          gridColumns: style.gridTemplateColumns,
          textAlign: style.textAlign,
        };
      }));

      expect(cards.length, `${surface.label}: card cells`).toBeGreaterThan(0);
      for (const card of cards) {
        if (card.colspan || card.display !== 'grid') continue;
        // The label track is what makes a card readable; a value without a label
        // is indented one column to the right of its neighbours.
        expect(card.label.trim(), `${surface.label}: every card cell has a label`).not.toBe('');
        // At 390 the label sits above its value: one grid track, not two.
        expect(card.gridColumns.trim().split(/\s+/).length, `${surface.label}: card stacks label above value`).toBe(1);
        // A card is label/value pairs, so a former right-aligned numeric value
        // starts on the same left edge as every other value.
        expect(card.textAlign, `${surface.label}: card values share one left edge`).toBe('start');
      }

      expect(await hasHorizontalPageScroll(page), `${surface.label} scrolls the page sideways`).toBe(false);
      const frameOverflow = await frame.evaluate((element) => {
        const node = element as HTMLElement;
        return node.scrollWidth - node.clientWidth;
      });
      expect(frameOverflow, `${surface.label} overflows its card list sideways`).toBeLessThanOrEqual(1);
    });
  }

  test('card cells keep their label/value split at 640', async ({ page }) => {
    await openRoute(page, '/jobs', 640, 900);
    const frame = await waitForCardList(page, 'Jobs on this station');
    const cards = await frame.locator('table tbody tr').first().locator('td').evaluateAll((elements) => elements.map((element) => {
      const node = element as HTMLTableCellElement;
      const style = getComputedStyle(node);
      return {
        label: node.getAttribute('data-label') ?? '',
        display: style.display,
        gridColumns: style.gridTemplateColumns,
      };
    }));

    const gridCells = cards.filter((card) => card.display === 'grid');
    expect(gridCells.length).toBeGreaterThan(1);
    const firstTemplate = gridCells[0]!.gridColumns;
    for (const card of gridCells) {
      expect(card.label.trim(), 'every card cell has a label').not.toBe('');
      // A label/value split, not a single stacked track: the label column is the
      // same width for every cell in the card.
      expect(card.gridColumns.trim().split(/\s+/).length, 'card keeps two tracks at 640').toBe(2);
      expect(card.gridColumns, 'card cells share one label column').toBe(firstTemplate);
    }
  });
});
