/**
 * Pointer-interaction reproduction against the DEPLOYED artifact.
 *
 * Target: registry.pg.xenex.io/printops-app:0.1.88 served from the running
 * container on 127.0.0.1:8099, with real profiles that `seed.mjs` created through
 * the real HTTP API. Nothing is mocked: the token is a real JWT, the data is what
 * the container stored, and every gesture is real browser input (page.mouse or a
 * CDP touch pointer), never the app's reducer.
 *
 * The pointer path is instrumented from inside the page: capture-phase listeners
 * on document/window record every pointerdown/move/up/cancel with its target, and
 * EventTarget.prototype.addEventListener is wrapped so the suite can prove the
 * app's own document-level pointer listeners were reached.
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type Page } from '@playwright/test';

const OUT = join(process.cwd(), 'artifacts', 'browser', 'interaction-repro');
const TOKEN = readFileSync(join(OUT, 'token.txt'), 'utf8').trim();
const PROFILE_NAME = 'Repro 100 x 75 landscape';
/** Printable area of the seeded 100x75 profile with 2 mm margins. */
const PRINT_W_MM = 96;
const PRINT_H_MM = 71;

type Row = Record<string, any>;
const ROWS: Row[] = [];

/**
 * This file reproduces pointer interactions on the DEPLOYED 0.1.88 container
 * (127.0.0.1:8099, real HTTP API, seeded profiles) — not on the static bundle in
 * `apps/web/dist` that the regression gates serve. Without that container every
 * case here times out waiting for a profile to edit, so the file only runs when
 * the operator asks for it: `INTERACTION_REPRO=1` with the container up.
 */
test.skip(!process.env['INTERACTION_REPRO'], 'the deployed-container harness runs only with INTERACTION_REPRO=1 and its container up');

test.afterAll(() => {
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(ROWS, null, 1), 'utf8');
});

/**
 * Append-only evidence log.
 *
 * Playwright restarts a worker after a failed test, which discards module state:
 * an in-memory array silently drops every row recorded before the restart, and the
 * rows are exactly what this exercise is for. Every row is therefore written to
 * `results.jsonl` the moment it is recorded.
 */
const RESULTS_JSONL = join(OUT, 'results.jsonl');
function persist(row: Row): void {
  appendFileSync(RESULTS_JSONL, JSON.stringify(row) + '\n', 'utf8');
}

// ---------------------------------------------------------------------------
// Instrumentation
// ---------------------------------------------------------------------------

function probeScript(): void {
  const w = window as any;
  w.__pp = {
    events: [] as any[],
    counts: {} as Record<string, number>,
    listeners: {} as Record<string, number>,
    calls: {} as Record<string, number>,
    windowMoves: 0,
    marqueeSeen: false,
  };
  const describe = (target: EventTarget | null): string => {
    if (!(target instanceof Element)) return String(target);
    const cls = String((target as HTMLElement).className || '').split(/\s+/).filter(Boolean).slice(0, 3).join('.');
    const id = target.getAttribute('data-field-id');
    return `${target.tagName}${cls ? '.' + cls : ''}${id ? '[data-field-id=' + id + ']' : ''}`;
  };
  const record = (type: string, phase: string, event: Event): void => {
    w.__pp.counts[type] = (w.__pp.counts[type] || 0) + 1;
    const seen = w.__pp.events.filter((e: any) => e.type === type).length;
    if (type === 'pointermove' && seen >= 8) return;
    if (w.__pp.events.length > 200) return;
    const p = event as PointerEvent;
    w.__pp.events.push({
      type,
      phase,
      target: describe(event.target),
      x: Math.round(p.clientX ?? 0),
      y: Math.round(p.clientY ?? 0),
      buttons: p.buttons,
      pointerType: p.pointerType,
      trusted: event.isTrusted,
    });
  };
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'mousedown', 'click']) {
    document.addEventListener(type, (event) => record(type, 'document-capture', event), true);
  }
  for (const type of ['pointerdown', 'pointerup', 'pointercancel']) {
    document.addEventListener(type, (event) => record(type, 'document-bubble', event), false);
  }
  window.addEventListener('pointermove', () => { w.__pp.windowMoves += 1; }, false);

  const originalAdd = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function patchedAdd(
    this: EventTarget,
    type: string,
    listener: any,
    options?: boolean | AddEventListenerOptions,
  ): void {
    const watched = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'].includes(type);
    if (watched && typeof listener === 'function') {
      const host = this === document ? 'document' : this === window ? 'window' : ((this as any)?.tagName ?? 'node');
      const key = `${type}@${host}`;
      w.__pp.listeners[key] = (w.__pp.listeners[key] || 0) + 1;
      const wrapped = function wrapped(this: any, event: Event) {
        w.__pp.calls[key] = (w.__pp.calls[key] || 0) + 1;
        return listener.call(this, event);
      };
      return originalAdd.call(this, type, wrapped, options);
    }
    return originalAdd.call(this, type, listener, options);
  };

  w.__pp.reset = (): void => {
    w.__pp.events = [];
    w.__pp.counts = {};
    w.__pp.calls = {};
    w.__pp.windowMoves = 0;
    w.__pp.marqueeSeen = false;
  };
  w.__pp.snapshot = (): any => ({
    counts: { ...w.__pp.counts },
    listeners: { ...w.__pp.listeners },
    calls: { ...w.__pp.calls },
    windowMoves: w.__pp.windowMoves,
    marqueeSeen: w.__pp.marqueeSeen,
    events: w.__pp.events.slice(),
  });
}

async function prepare(page: Page): Promise<void> {
  await page.addInitScript(([token]) => {
    localStorage.setItem('token', token as string);
    localStorage.setItem('printops-locale', 'en');
  }, [TOKEN] as const);
  await page.addInitScript(probeScript);
}

async function openStudio(page: Page, profileName = PROFILE_NAME): Promise<void> {
  await prepare(page);
  await page.goto('/paper-profiles');
  await page.getByRole('button', { name: `Edit: ${profileName}` }).first().click();
  await page.locator('.pp-studio').waitFor();
  await page.locator('.pp-canvas-field').first().waitFor();
  await page.waitForTimeout(500);
}
// ---------------------------------------------------------------------------
// Measurement helpers
// ---------------------------------------------------------------------------

const fieldSelector = (id: string, root = 'body') => `${root} .pp-canvas-field[data-field-id="${id}"]`;

async function fieldState(page: Page, id: string, root = 'body'): Promise<any | null> {
  return page.evaluate(({ id, root }) => {
    const el = document.querySelector(`${root} .pp-canvas-field[data-field-id="${id}"]`) as HTMLElement | null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const label = el.getAttribute('aria-label') || '';
    const m = /at (-?[\d.]+), (-?[\d.]+) mm/.exec(label);
    const content = el.querySelector('.pp-canvas-field__content') as HTMLElement | null;
    return {
      label,
      xMm: m ? Number(m[1]) : null,
      yMm: m ? Number(m[2]) : null,
      rect: { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) },
      pressed: el.getAttribute('aria-pressed'),
      disabled: (el as HTMLButtonElement).disabled,
      pointerEvents: cs.pointerEvents,
      touchAction: cs.touchAction,
      userSelect: cs.userSelect,
      cursor: cs.cursor,
      transform: content ? getComputedStyle(content).transform : null,
    };
  }, { id, root });
}

async function canvasScale(page: Page, root = 'body'): Promise<number> {
  return page.evaluate((root) => {
    const el = document.querySelector(`${root} .pp-canvas-viewport__content`);
    const v = el ? Number(el.getAttribute('data-canvas-scale')) : NaN;
    return Number.isFinite(v) && v > 0 ? v : 1;
  }, root);
}

async function zoomReadout(page: Page): Promise<any> {
  return page.evaluate(() => {
    const el = document.querySelector('.pp-canvas-zoom__value') as HTMLElement | null;
    const status = document.querySelector('.pp-studio__zoom-value') as HTMLElement | null;
    const content = document.querySelector('.pp-canvas-viewport__content');
    return {
      control: (el?.textContent || '').trim(),
      aria: el?.getAttribute('aria-label'),
      status: (status?.textContent || '').trim(),
      dataZoom: content ? Number(content.getAttribute('data-canvas-zoom')) : null,
      dataScale: content ? Number(content.getAttribute('data-canvas-scale')) : null,
    };
  });
}

async function probeAt(page: Page, x: number, y: number): Promise<any> {
  return page.evaluate(({ x, y }) => {
    const describe = (el: Element | null): any => {
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        tag: el.tagName,
        cls: String((el as HTMLElement).className || '').split(/\s+/).filter(Boolean).slice(0, 3).join('.'),
        fieldId: el.getAttribute('data-field-id'),
        ariaLabel: (el.getAttribute('aria-label') || '').slice(0, 40),
        pointerEvents: cs.pointerEvents,
        userSelect: cs.userSelect,
        touchAction: cs.touchAction,
        zIndex: cs.zIndex,
        position: cs.position,
        text: (el.textContent || '').trim().slice(0, 30),
      };
    };
    const top = describe(document.elementFromPoint(x, y));
    const stack = (document.elementsFromPoint(x, y) || []).slice(0, 6).map(describe);
    return {
      x: Math.round(x),
      y: Math.round(y),
      inViewport: x >= 0 && y >= 0 && x <= window.innerWidth && y <= window.innerHeight,
      viewport: { w: window.innerWidth, h: window.innerHeight },
      top,
      stack,
    };
  }, { x, y });
}

async function record(row: Row): Promise<Row> {
  ROWS.push(row);
  persist(row);
  const before = row.before ?? {};
  const after = row.after ?? {};
  console.log(`[${row.outcome}] ${row.group} :: ${row.gesture}`
    + ` | ${before.xMm ?? '-'},${before.yMm ?? '-'} -> ${after.xMm ?? '-'},${after.yMm ?? '-'}`
    + ` | expected ${row.expected?.dxMm ?? '-'}/${row.expected?.dyMm ?? '-'} mm`
    + ` | on ${row.pointer?.top?.tag ?? '-'}.${row.pointer?.top?.cls ?? '-'}`
    + ` | events ${JSON.stringify(row.events?.counts ?? {})}`
    + ` | appCalls ${JSON.stringify(row.events?.calls ?? {})}`);
  return row;
}

function classify(
  before: any,
  after: any,
  expected: { dxMm: number; dyMm: number },
  kind: 'move' | 'no-move' | 'either',
): { outcome: string; actual: { dxMm: number; dyMm: number }; errorMm: number } {
  const dx = after && before ? after.xMm - before.xMm : 0;
  const dy = after && before ? after.yMm - before.yMm : 0;
  const moved = Math.abs(dx) >= 0.05 || Math.abs(dy) >= 0.05;
  const magnitude = Math.hypot(dx, dy);
  const expectedMagnitude = Math.hypot(expected.dxMm, expected.dyMm);
  // The dot product is the honest direction test: comparing the dominant axis of
  // each vector flips on a diagonal drag whose two components are nearly equal,
  // and reports a correct drag as "moved wrongly".
  const dot = dx * expected.dxMm + dy * expected.dyMm;
  const error = Math.hypot(dx - expected.dxMm, dy - expected.dyMm);
  let outcome: string;
  if (kind === 'no-move') outcome = moved ? 'moved-unexpectedly' : 'did-not-move';
  else if (!moved) outcome = 'did-not-move';
  else if (expectedMagnitude > 0.5 && dot < -0.5) outcome = 'moved-wrongly';
  else if (expectedMagnitude > 0.5 && magnitude > expectedMagnitude * 1.6 + 2) outcome = 'moved-wrongly';
  else if (error > 2.5) outcome = 'moved-with-offset';
  else outcome = 'moved';
  return { outcome, actual: { dxMm: +dx.toFixed(2), dyMm: +dy.toFixed(2) }, errorMm: +error.toFixed(2) };
}

interface DragOptions {
  group: string;
  gesture: string;
  fieldId?: string;
  root?: string;
  dxPx?: number;
  dyPx?: number;
  targetMm?: { x: number; y: number };
  kind?: 'move' | 'no-move' | 'either';
  note?: string;
}

async function allFieldLabels(page: Page, root = 'body'): Promise<string[]> {
  return page.evaluate((root) => Array.from(document.querySelectorAll(`${root} .pp-canvas-field[data-field-id]`))
    .map((el) => `${el.getAttribute('data-field-id')}="${el.getAttribute('aria-label')}"`), root);
}

/**
 * A pointer start point that is really on the field.
 *
 * A field at the right or bottom edge of a zoomed sheet is clipped by the canvas
 * viewport, so its geometric centre can sit outside the visible area (over the
 * inspector, or past the window). A real operator grabs the part they can see, so
 * this takes the centre of the field's visible intersection and falls back to its
 * visible corners until elementFromPoint reports the field itself (or a child).
 */
async function pointerStart(page: Page, id: string, root = 'body'): Promise<any> {
  return page.evaluate(({ sel }) => {
    const describe = (el: Element | null): string => {
      if (!el) return 'none';
      const id2 = el.getAttribute('data-field-id');
      const cls = String((el as HTMLElement).className || '').split(/\s+/).filter(Boolean).slice(0, 2).join('.');
      return `${el.tagName}${cls ? '.' + cls : ''}${id2 ? '[data-field-id=' + id2 + ']' : ''}`;
    };
    const el = document.querySelector(sel) as HTMLElement | null;
    if (!el) return { x: 0, y: 0, ok: false, reason: 'field-not-found' };
    const r = el.getBoundingClientRect();
    const left = Math.max(r.left, 0);
    const top = Math.max(r.top, 0);
    const right = Math.min(r.right, window.innerWidth);
    const bottom = Math.min(r.bottom, window.innerHeight);
    const rect = { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) };
    if (right - left < 4 || bottom - top < 4) {
      return { x: +(r.x + r.width / 2).toFixed(1), y: +(r.y + r.height / 2).toFixed(1), ok: false, reason: 'field-not-in-viewport', rect, hit: describe(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) };
    }
    const candidates: Array<[number, number]> = [
      [(left + right) / 2, (top + bottom) / 2],
      [left + 5, top + 5],
      [right - 5, top + 5],
      [left + 5, bottom - 5],
      [right - 5, bottom - 5],
      [(left + right) / 2, top + 5],
      [(left + right) / 2, bottom - 5],
    ];
    for (const [x, y] of candidates) {
      const hit = document.elementFromPoint(x, y);
      if (hit && (hit === el || el.contains(hit))) {
        return { x: +x.toFixed(1), y: +y.toFixed(1), ok: true, rect, hit: describe(hit), clipped: { left: r.left < 0, top: r.top < 0, right: r.right > window.innerWidth, bottom: r.bottom > window.innerHeight } };
      }
    }
    const [fx, fy] = candidates[0];
    return { x: +fx.toFixed(1), y: +fy.toFixed(1), ok: false, reason: 'target-not-under-pointer', rect, hit: describe(document.elementFromPoint(fx, fy)) };
  }, { sel: fieldSelector(id, root) });
}

async function dragField(page: Page, options: DragOptions): Promise<Row> {
  const { group, gesture, fieldId = 'f-header', root = 'body', kind = 'move', note } = options;
  const locator = page.locator(fieldSelector(fieldId, root)).first();
  if ((await locator.count()) === 0) {
    return record({
      group, gesture, outcome: 'skipped-no-field', note: `no ${fieldId} inside ${root}`,
      pointer: null, before: null, during: null, after: null, expected: null, events: null,
      zoom: await zoomReadout(page),
    });
  }
  await locator.scrollIntoViewIfNeeded().catch(() => undefined);
  const before = await fieldState(page, fieldId, root);
  const scale = await canvasScale(page, root);
  const dxPx = options.dxPx ?? ((options.targetMm!.x - before.xMm) * scale);
  const dyPx = options.dyPx ?? ((options.targetMm!.y - before.yMm) * scale);
  const startPoint = await pointerStart(page, fieldId, root);
  const sx = startPoint.x;
  const sy = startPoint.y;
  const pointer = await probeAt(page, sx, sy);
  const fieldsBefore = await allFieldLabels(page, root);
  await page.evaluate(() => (window as any).__pp.reset());

  await page.mouse.move(sx, sy);
  await page.waitForTimeout(40);
  await page.mouse.down();
  await page.waitForTimeout(50);
  const armed = await page.evaluate(() => ({
    pressed: document.querySelector('.pp-canvas-field[aria-pressed="true"]')?.getAttribute('data-field-id') ?? null,
    marquee: Boolean(document.querySelector('.pp-marquee')),
    activeTag: document.activeElement?.tagName ?? null,
  }));
  await page.mouse.move(sx + dxPx, sy + dyPx, { steps: 14 });
  await page.waitForTimeout(150);
  const during = await fieldState(page, fieldId, root);
  const marqueeDuring = await page.evaluate(() => Boolean(document.querySelector('.pp-marquee')));
  await page.mouse.up();
  await page.waitForTimeout(180);
  const after = await fieldState(page, fieldId, root);
  const events = await page.evaluate(() => (window as any).__pp.snapshot());
  const expected = { dxMm: +(dxPx / scale).toFixed(2), dyMm: +(dyPx / scale).toFixed(2) };
  const verdict = classify(before, after, expected, kind);

  let shot: string | null = null;
  if (kind === 'move' && verdict.outcome !== 'moved') {
    shot = join(OUT, 'screens', `${group.replace(/[^a-z0-9]+/gi, '-')}-${ROWS.length}.png`);
    await page.screenshot({ path: shot }).catch(() => undefined);
  }

  return record({
    group, gesture, fieldId, root, kind, note,
    zoom: await zoomReadout(page),
    scale: +scale.toFixed(4),
    pointer, startPoint, armed, marqueeDuring,
    fieldsBefore,
    fieldsAfter: await allFieldLabels(page, root),
    before, during, after, expected,
    actual: verdict.actual,
    errorMm: verdict.errorMm,
    outcome: verdict.outcome,
    events: {
      counts: events.counts,
      calls: events.calls,
      listeners: events.listeners,
      windowMoves: events.windowMoves,
      marqueeSeen: events.marqueeSeen,
      firstEvents: events.events.slice(0, 14),
    },
    screenshot: shot,
  });
}
// ---------------------------------------------------------------------------
// Small UI actions
// ---------------------------------------------------------------------------

async function clickField(page: Page, fieldId = 'f-header', root = 'body'): Promise<Row> {
  const locator = page.locator(fieldSelector(fieldId, root)).first();
  await locator.scrollIntoViewIfNeeded().catch(() => undefined);
  const before = await fieldState(page, fieldId, root);
  const startPoint = await pointerStart(page, fieldId, root);
  const x = startPoint.x;
  const y = startPoint.y;
  const pointer = await probeAt(page, x, y);
  await page.evaluate(() => (window as any).__pp.reset());
  await page.mouse.click(x, y);
  await page.waitForTimeout(220);
  const after = await fieldState(page, fieldId, root);
  const events = await page.evaluate(() => (window as any).__pp.snapshot());
  return record({
    group: 'selection',
    gesture: `click ${fieldId} to select it`,
    fieldId,
    zoom: await zoomReadout(page),
    pointer, startPoint, before, after,
    outcome: after?.pressed === 'true' ? 'selected' : 'not-selected',
    events: { counts: events.counts, calls: events.calls, firstEvents: events.events.slice(0, 8) },
  });
}

/** 100% zoom is the CSS 96 dpi ratio: one millimetre of paper, one of screen. */
const BASE_PX_PER_MM = 96 / 25.4;

/**
 * The zoom the canvas is really at.
 *
 * The status bar prints "Zoom 257%" and the hidden canvas-toolbar readout prints a
 * different number, so neither string is trustworthy on its own: the percentage is
 * derived from the same `data-canvas-scale` the drag maths uses.
 */
async function readZoomPercent(page: Page): Promise<number> {
  const scale = await canvasScale(page);
  return Math.round((scale / BASE_PX_PER_MM) * 1000) / 10;
}

async function pressZoom(page: Page, direction: 'in' | 'out'): Promise<boolean> {
  // The canvas-toolbar zoom buttons are 0x0 at 1440x900; the status-bar control is
  // the one an operator can actually press.
  const name = direction === 'in' ? 'Zoom in' : 'Zoom out';
  const control = page.locator(`.pp-studio__zoom button[aria-label="${name}"]:visible`).first();
  if ((await control.count()) === 0) return false;
  await control.click();
  await page.waitForTimeout(90);
  return true;
}

/**
 * Walks the zoom ladder and returns the stop nearest the requested percentage.
 *
 * Zoom is multiplicative (x1.25), so 25 / 100 / 164 / 250 / 400 are not all stops.
 * The reached stop is reported instead of the requested number.
 */
async function setZoom(page: Page, targetPercent: number): Promise<{ reached: number; stops: number[] }> {
  const stops: number[] = [];
  let current = await readZoomPercent(page);
  stops.push(current);
  for (let step = 0; step < 30; step += 1) {
    if (Math.abs(current - targetPercent) <= Math.max(1, targetPercent * 0.03)) break;
    const direction: 'in' | 'out' = targetPercent > current ? 'in' : 'out';
    if (!(await pressZoom(page, direction))) break;
    const next = await readZoomPercent(page);
    stops.push(next);
    if (next === current) break;
    const overshot = Math.abs(next - targetPercent) > Math.abs(current - targetPercent);
    current = next;
    if (overshot) {
      // The ladder stepped past the target: the previous stop was the nearest one.
      await pressZoom(page, direction === 'in' ? 'out' : 'in');
      current = await readZoomPercent(page);
      break;
    }
  }
  return { reached: current, stops };
}

/** Drives a switch to a requested state: a blind toggle cannot promise one. */
async function setToggle(
  page: Page,
  label: string,
  on: boolean,
): Promise<{ label: string; before: string | null; after: string | null }> {
  const button = page.locator(`button[aria-label="${label}"]:visible`).first();
  if ((await button.count()) === 0) return { label, before: null, after: null };
  const before = await button.getAttribute('aria-pressed').catch(() => null);
  if (before !== (on ? 'true' : 'false')) {
    await button.click();
    await page.waitForTimeout(160);
  }
  const after = await button.getAttribute('aria-pressed').catch(() => null);
  return { label, before, after };
}

// ---------------------------------------------------------------------------
// Workflow 1 - the report's basic gesture, plus each corner and undo/redo
// ---------------------------------------------------------------------------

test('design: select, 60x40 px drag, four corners, footer, undo/redo', async ({ page }) => {
  test.setTimeout(180_000);
  await openStudio(page);
  await clickField(page, 'f-header');

  await dragField(page, { group: 'design-basic', gesture: 'drag header by 60,40 px', dxPx: 60, dyPx: 40 });

  const corners: Array<[string, { x: number; y: number }]> = [
    ['top-left of printable area', { x: 0, y: 0 }],
    ['top-right of printable area', { x: PRINT_W_MM, y: 0 }],
    ['bottom-right of printable area', { x: PRINT_W_MM, y: PRINT_H_MM }],
    ['bottom-left of printable area', { x: 0, y: PRINT_H_MM }],
  ];
  for (const [name, target] of corners) {
    await dragField(page, { group: 'design-basic', gesture: `drag header to the ${name}`, targetMm: target });
  }

  await dragField(page, { group: 'design-basic', gesture: 'drag footer by 60,40 px', fieldId: 'f-footer', dxPx: 60, dyPx: 40 });
  await dragField(page, { group: 'design-basic', gesture: 'drag barcode by 40,30 px', fieldId: 'f-barcode', dxPx: 40, dyPx: 30 });
  await dragField(page, { group: 'design-basic', gesture: 'drag QR by -40,-30 px', fieldId: 'f-qr', dxPx: -40, dyPx: -30 });

  // A reload drops the studio: it is component state on /paper-profiles, so the
  // profile has to be opened again.
  await page.reload();
  await page.getByRole('button', { name: `Edit: ${PROFILE_NAME}` }).first().click();
  await page.locator('.pp-studio').waitFor();
  await page.locator('.pp-canvas-field').first().waitFor();
  await page.waitForTimeout(900);
  await clickField(page, 'f-header');
  const beforeUndo = await fieldState(page, 'f-header');
  const undoDrag = await dragField(page, { group: 'design-undo', gesture: 'drag header (the step to undo)', dxPx: 40, dyPx: 25 });
  const undoButton = page.getByRole('button', { name: 'Undo (Ctrl/Cmd+Z)' }).first();
  const undoEnabled = { disabled: await undoButton.isDisabled(), pressedBefore: undoDrag?.armed ?? null };
  await page.getByRole('button', { name: 'Undo (Ctrl/Cmd+Z)' }).first().click();
  await page.waitForTimeout(300);
  const afterUndo = await fieldState(page, 'f-header');
  await record({
    group: 'design-undo', gesture: 'undo the drag',
    zoom: await zoomReadout(page), before: beforeUndo, after: afterUndo, undoEnabled,
    fieldsAfter: await allFieldLabels(page),
    outcome: afterUndo && beforeUndo
      && Math.abs(afterUndo.xMm - beforeUndo.xMm) < 0.05 && Math.abs(afterUndo.yMm - beforeUndo.yMm) < 0.05
      ? 'undone' : 'undo-failed',
  });
  await page.getByRole('button', { name: 'Redo (Ctrl/Cmd+Shift+Z)' }).first().click();
  await page.waitForTimeout(300);
  const afterRedo = await fieldState(page, 'f-header');
  await record({
    group: 'design-undo', gesture: 'redo the drag',
    zoom: await zoomReadout(page), before: afterUndo, after: afterRedo,
    outcome: afterRedo && afterUndo && Math.abs(afterRedo.xMm - afterUndo.xMm) > 0.05 ? 'redone' : 'redo-failed',
  });
});

// ---------------------------------------------------------------------------
// Workflow 2 - the nine position presets and persistent anchoring
// ---------------------------------------------------------------------------

test('design: nine position presets, a drag after each, then anchoring on/off', async ({ page }) => {
  test.setTimeout(240_000);
  await openStudio(page);
  await clickField(page, 'f-header');
  const presets = ['Top left', 'Top', 'Top right', 'Left', 'Center', 'Right', 'Bottom left', 'Bottom', 'Bottom right'];
  for (const preset of presets) {
    const button = page.locator(`button[aria-label="${preset}"]:visible`).first();
    if ((await button.count()) === 0) {
      await record({ group: 'presets', gesture: `apply preset ${preset}`, outcome: 'preset-missing', zoom: await zoomReadout(page) });
      continue;
    }
    await button.click();
    await page.waitForTimeout(240);
    const placed = await fieldState(page, 'f-header');
    await record({
      group: 'presets', gesture: `apply preset ${preset}`, before: placed, after: placed,
      outcome: 'preset-applied', zoom: await zoomReadout(page),
      note: `field placed at ${placed?.xMm},${placed?.yMm} mm`,
    });
    const onRight = /right/i.test(preset);
    const onBottom = /bottom/i.test(preset);
    await dragField(page, {
      group: 'presets', gesture: `drag after preset ${preset}`,
      dxPx: onRight ? -50 : 50, dyPx: onBottom ? -35 : 35,
    });
  }

  const anchor = page.locator('button[aria-label="Keep position when the size changes"]:visible').first();
  if ((await anchor.count()) > 0 && (await anchor.getAttribute('aria-pressed')) !== 'true') await anchor.click();
  await page.waitForTimeout(220);
  const anchorOn = await page.evaluate(() => document.querySelector('[data-field-anchor]')?.getAttribute('data-field-anchor') ?? null);
  await dragField(page, { group: 'anchoring', gesture: 'drag with persistent anchoring ON', dxPx: 45, dyPx: 30, note: `anchor=${anchorOn}` });
  if ((await anchor.count()) > 0 && (await anchor.getAttribute('aria-pressed')) === 'true') await anchor.click();
  await page.waitForTimeout(220);
  const anchorOff = await page.evaluate(() => document.querySelector('[data-field-anchor]')?.getAttribute('data-field-anchor') ?? null);
  await dragField(page, { group: 'anchoring', gesture: 'drag with persistent anchoring OFF', dxPx: 45, dyPx: 30, note: `anchor=${anchorOff}` });
});
// ---------------------------------------------------------------------------
// Workflow 3 - the snapping switches
// ---------------------------------------------------------------------------

test('design: every snapping switch off, drag, then back on and drag', async ({ page }) => {
  test.setTimeout(180_000);
  await openStudio(page);
  await clickField(page, 'f-header');
  const details = page.locator('.pp-props__details').first();
  if ((await details.count()) > 0) {
    await details.locator('summary').first().click().catch(() => undefined);
    await page.waitForTimeout(220);
  }
  const switches = ['Smart guides', 'Sheet edges', 'Printable edges', 'Other fields', 'Grid'];
  const states: any[] = [];
  for (const label of switches) states.push(await setToggle(page, label, false));
  await record({
    group: 'snapping', gesture: 'turn every object-snap switch OFF',
    outcome: states.every((state) => state.after === 'false') ? 'switches-off' : 'switch-toggle-mismatch',
    note: JSON.stringify(states), zoom: await zoomReadout(page),
  });
  await dragField(page, { group: 'snapping', gesture: 'drag with snapping OFF', dxPx: 37, dyPx: 23, note: 'expect the exact unsnapped delta' });

  const back: any[] = [];
  for (const label of switches) back.push(await setToggle(page, label, true));
  await record({
    group: 'snapping', gesture: 'turn every object-snap switch back ON',
    outcome: back.every((state) => state.after === 'true') ? 'switches-on' : 'switch-toggle-mismatch',
    note: JSON.stringify(back), zoom: await zoomReadout(page),
  });
  await dragField(page, { group: 'snapping', gesture: 'drag with snapping ON', dxPx: 37, dyPx: 23, note: 'a snap may pull the field up to 2 mm' });
});

// ---------------------------------------------------------------------------
// Workflow 4 - resize grips, the rotation grip, then drag a turned field
// ---------------------------------------------------------------------------

test('design: rotate with the grip, drag the turned field, then resize with the grips', async ({ page }) => {
  test.setTimeout(180_000);
  await openStudio(page);
  await clickField(page, 'f-header');

  const firstHandles = await page.evaluate(() => Array.from(document.querySelectorAll('.pp-resize-handle')).map((el) => {
    const r = el.getBoundingClientRect();
    return {
      cls: String((el as HTMLElement).className),
      x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height,
    };
  }));
  await record({
    group: 'resize', gesture: 'inventory the resize grips', before: null, after: null,
    outcome: firstHandles.length === 0 ? 'no-grips' : 'grips-found',
    note: `${firstHandles.length} grip(s): ${JSON.stringify(firstHandles)}`, zoom: await zoomReadout(page),
  });

  // Rotation first, on a field that has not been resized: the grip orbits the field's
  // own anchor, so a resize earlier in the same page would change the radius.
  const handles: any[] = [];
  for (let index = 0; index < 0; index += 1) {
    const handle = handles[index];
    const locator = page.locator('.pp-resize-handle').nth(index);
    await locator.scrollIntoViewIfNeeded().catch(() => undefined);
    const box = await locator.boundingBox();
    if (!box) continue;
    const hx = box.x + box.width / 2;
    const hy = box.y + box.height / 2;
    const before = await fieldState(page, 'f-header');
    const pointer = await probeAt(page, hx, hy);
    await page.evaluate(() => (window as any).__pp.reset());
    await page.mouse.move(hx, hy);
    await page.waitForTimeout(40);
    await page.mouse.down();
    await page.mouse.move(hx + 40, hy + 30, { steps: 12 });
    await page.waitForTimeout(160);
    const during = await fieldState(page, 'f-header');
    await page.mouse.up();
    await page.waitForTimeout(200);
    const after = await fieldState(page, 'f-header');
    const events = await page.evaluate(() => (window as any).__pp.snapshot());
    const changed = before && after
      && (Math.abs(after.rect.w - before.rect.w) > 1 || Math.abs(after.rect.h - before.rect.h) > 1);
    await record({
      group: 'resize', gesture: `drag resize grip #${index + 1} (${handle.cls})`,
      zoom: await zoomReadout(page), pointer, before, during, after,
      outcome: changed ? 'resized' : 'did-not-resize',
      note: `box ${before?.rect?.w}x${before?.rect?.h} -> ${after?.rect?.w}x${after?.rect?.h} px`,
      events: { counts: events.counts, calls: events.calls, firstEvents: events.events.slice(0, 10) },
    });
  }

  const grip = await page.evaluate(() => {
    const el = document.querySelector('.pp-rotate-handle') as HTMLElement | null;
    // The rotation grip sits on the turned content's top-right corner; orbiting it
    // a quarter turn around the field's anchor is the gesture the inspector documents.
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const field = document.querySelector('.pp-canvas-field[data-field-id="f-header"]') as HTMLElement;
    // The printed-area div is the field button's parent, so its top-left IS the
    // printable origin: the anchor is origin + (xMm, yMm) at the current scale.
    const printable = field.parentElement as HTMLElement;
    const origin = printable.getBoundingClientRect();
    const match = /at (-?[\d.]+), (-?[\d.]+) mm/.exec(field.getAttribute('aria-label') || '');
    const scale = Number(document.querySelector('.pp-canvas-viewport__content')?.getAttribute('data-canvas-scale') ?? 1);
    const xMm = match ? Number(match[1]) : 0;
    const yMm = match ? Number(match[2]) : 0;
    return {
      x: r.x + r.width / 2,
      y: r.y + r.height / 2,
      pivotX: origin.x + xMm * scale,
      pivotY: origin.y + yMm * scale,
      xMm, yMm, scale,
    };
  });
  if (grip) {
    const radius = Math.hypot(grip.x - grip.pivotX, grip.y - grip.pivotY);
    const angle = Math.atan2(grip.y - grip.pivotY, grip.x - grip.pivotX);
    const targetAngle = angle + Math.PI / 2;
    const before = await fieldState(page, 'f-header');
    const pointer = await probeAt(page, grip.x, grip.y);
    await page.evaluate(() => (window as any).__pp.reset());
    await page.mouse.move(grip.x, grip.y);
    await page.waitForTimeout(40);
    await page.mouse.down();
    await page.mouse.move(grip.pivotX + radius * Math.cos(targetAngle), grip.pivotY + radius * Math.sin(targetAngle), { steps: 16 });
    await page.waitForTimeout(200);
    await page.mouse.up();
    await page.waitForTimeout(250);
    const after = await fieldState(page, 'f-header');
    const presets = await page.evaluate(() => Array.from(document.querySelectorAll('.pp-rotation-preset[aria-pressed="true"]')).map((el) => el.textContent));
    const events = await page.evaluate(() => (window as any).__pp.snapshot());
    await record({
      group: 'rotation', gesture: 'drag the rotation grip a quarter turn',
      zoom: await zoomReadout(page), pointer, before, after,
      outcome: before && after && before.transform !== after.transform ? 'rotated' : 'did-not-rotate',
      note: `active rotation preset ${JSON.stringify(presets)}; transform ${before?.transform} -> ${after?.transform}`,
      events: { counts: events.counts, calls: events.calls, firstEvents: events.events.slice(0, 10) },
    });
    const rotated = await fieldState(page, 'f-header');
    const turned = Boolean(rotated?.transform) && rotated.transform !== 'none'
      && !/^matrix\(1, 0, 0, 1/.test(rotated.transform);
    if (!turned) {
      const preset = page.locator('button[aria-label="90°"]:visible').first();
      if ((await preset.count()) > 0) {
        await preset.click();
        await page.waitForTimeout(300);
        await record({
          group: 'rotation', gesture: 'fallback: click the 90 degree rotation preset',
          outcome: 'rotation-applied-via-preset', zoom: await zoomReadout(page),
          after: await fieldState(page, 'f-header'),
        });
      }
    }
    const turnedState = await fieldState(page, 'f-header');
    await record({
      group: 'rotation', gesture: 'state of the field before the turned drag',
      outcome: 'measured', zoom: await zoomReadout(page), after: turnedState,
      note: `transform ${turnedState?.transform}`,
    });
    await dragField(page, { group: 'rotation', gesture: 'drag the 90 degree field', dxPx: 45, dyPx: 30 });
  } else {
    await record({ group: 'rotation', gesture: 'rotation grip', outcome: 'no-grip-found', zoom: await zoomReadout(page) });
  }

  // Now the resize grips, on a fresh page, so nothing from the rotation gesture is left.
  await openStudio(page);
  await clickField(page, 'f-header');
  const resizeHandles = await page.evaluate(() => Array.from(document.querySelectorAll('.pp-resize-handle')).map((el) => {
    const r = el.getBoundingClientRect();
    return { cls: String((el as HTMLElement).className), w: r.width, h: r.height };
  }));
  await record({
    group: 'resize', gesture: 'count the resize grips on a selected field',
    outcome: resizeHandles.length === 0 ? 'no-grips' : 'grips-found',
    note: `${resizeHandles.length} grip(s): ${JSON.stringify(resizeHandles)} `
      + '(the studio exposes one grip per field, on the side the alignment grows away from -- not the eight of a full bounding box)',
    zoom: await zoomReadout(page),
  });
  for (let index = 0; index < resizeHandles.length; index += 1) {
    const locator = page.locator('.pp-resize-handle').nth(index);
    await locator.scrollIntoViewIfNeeded().catch(() => undefined);
    const box = await locator.boundingBox();
    if (!box) continue;
    const hx = box.x + box.width / 2;
    const hy = box.y + box.height / 2;
    const before = await fieldState(page, 'f-header');
    const pointer = await probeAt(page, hx, hy);
    await page.evaluate(() => (window as any).__pp.reset());
    await page.mouse.move(hx, hy);
    await page.waitForTimeout(40);
    await page.mouse.down();
    await page.mouse.move(hx + 40, hy + 30, { steps: 12 });
    await page.waitForTimeout(160);
    const during = await fieldState(page, 'f-header');
    await page.mouse.up();
    await page.waitForTimeout(200);
    const after = await fieldState(page, 'f-header');
    const events = await page.evaluate(() => (window as any).__pp.snapshot());
    const changed = before && after
      && (Math.abs(after.rect.w - before.rect.w) > 1 || Math.abs(after.rect.h - before.rect.h) > 1);
    await record({
      group: 'resize', gesture: `drag resize grip #${index + 1} (${resizeHandles[index].cls})`,
      zoom: await zoomReadout(page), pointer, before, during, after,
      outcome: changed ? 'resized' : 'did-not-resize',
      note: `box ${before?.rect?.w}x${before?.rect?.h} -> ${after?.rect?.w}x${after?.rect?.h} px`,
      events: { counts: events.counts, calls: events.calls, firstEvents: events.events.slice(0, 10) },
    });
  }
});
// ---------------------------------------------------------------------------
// Workflow 5 - the zoom matrix
// ---------------------------------------------------------------------------

test('design: drag at 25, 100, 164, 250 and 400 percent zoom', async ({ page }) => {
  test.setTimeout(240_000);
  await openStudio(page);
  await clickField(page, 'f-header');
  for (const target of [25, 100, 164, 250, 400]) {
    const { reached, stops } = await setZoom(page, target);
    const scale = await canvasScale(page);
    const header = await fieldState(page, 'f-header');
    const footer = await fieldState(page, 'f-footer');
    const derived = header && footer && footer.xMm !== header.xMm
      ? (footer.rect.x - header.rect.x) / (footer.xMm - header.xMm)
      : null;
    await record({
      group: 'zoom', gesture: `set zoom nearest to ${target}% (reached ${reached}%)`,
      outcome: 'zoom-set', zoom: await zoomReadout(page), scale: +scale.toFixed(4),
      note: `requested ${target}%; reached ${reached}%; ladder walked ${stops.join(' -> ')}; `
        + `data-canvas-scale ${scale.toFixed(4)} px/mm; derived from the field pitch ${derived ? derived.toFixed(4) : 'n/a'} px/mm`,
    });
    await dragField(page, {
      group: 'zoom', gesture: `drag at ${reached}% zoom`, dxPx: 12 * scale, dyPx: 9 * scale,
      note: `a 12x9 mm screen delta at ${reached}%`,
    });
  }
});

// ---------------------------------------------------------------------------
// Workflow 6 - the view modes
// ---------------------------------------------------------------------------

test('mode: Live Output (expect no dragging there)', async ({ page }) => {
  test.setTimeout(120_000);
  await openStudio(page);
  await page.getByRole('tab', { name: 'Live Output', exact: true }).first().click();
  await page.waitForTimeout(800);
  const inventory = await page.evaluate(() => ({
    canvasFields: document.querySelectorAll('.pp-canvas-field[data-field-id]').length,
    previewStage: Boolean(document.querySelector('.pp-preview-stage, .pp-preview-panel, .pp-studio__pane--output')),
    outputPane: Boolean(document.querySelector('.pp-studio__pane--output')),
  }));
  await record({ group: 'mode-live', gesture: 'switch to Live Output', outcome: 'mode-switched', note: JSON.stringify(inventory), zoom: await zoomReadout(page) });
  const header = await fieldState(page, 'f-header');
  if (header) {
    await dragField(page, { group: 'mode-live', gesture: 'drag the header in Live Output', dxPx: 60, dyPx: 40, kind: 'no-move' });
  } else {
    const stage = await page.evaluate(() => {
      const el = document.querySelector('.pp-preview-stage, .pp-studio__pane--output, .pp-studio__pane--output > *') as HTMLElement | null;
      const r = el?.getBoundingClientRect();
      return r ? { x: r.x + r.width / 2, y: r.y + Math.min(r.height / 2, 220) } : null;
    });
    if (stage) {
      const pointer = await probeAt(page, stage.x, stage.y);
      await page.evaluate(() => (window as any).__pp.reset());
      await page.mouse.move(stage.x, stage.y);
      await page.mouse.down();
      await page.mouse.move(stage.x + 60, stage.y + 40, { steps: 12 });
      await page.waitForTimeout(160);
      await page.mouse.up();
      const events = await page.evaluate(() => (window as any).__pp.snapshot());
      await record({
        group: 'mode-live', gesture: 'drag on the Live Output surface',
        outcome: 'no-editable-field', pointer,
        note: 'Live Output renders the print preview; there is no .pp-canvas-field to move',
        events: { counts: events.counts, calls: events.calls, firstEvents: events.events.slice(0, 10) },
        zoom: await zoomReadout(page),
      });
    }
  }
});

test('mode: Split View', async ({ page }) => {
  test.setTimeout(120_000);
  await openStudio(page);
  await page.getByRole('tab', { name: 'Split View', exact: true }).first().click();
  await page.waitForTimeout(800);
  const panes = await page.evaluate(() => ({
    design: Boolean(document.querySelector('.pp-studio__pane--design')),
    output: Boolean(document.querySelector('.pp-studio__pane--output')),
    canvasFields: document.querySelectorAll('.pp-canvas-field[data-field-id]').length,
  }));
  await record({ group: 'mode-split', gesture: 'switch to Split View', outcome: 'mode-switched', note: JSON.stringify(panes), zoom: await zoomReadout(page) });
  const root = (await page.locator('.pp-studio__pane--design .pp-canvas-field[data-field-id="f-header"]').count()) > 0
    ? '.pp-studio__pane--design' : 'body';
  await dragField(page, { group: 'mode-split', gesture: 'drag in the Split View design pane', dxPx: 60, dyPx: 40, root });
});

test('mode: focus canvas', async ({ page }) => {
  test.setTimeout(120_000);
  await openStudio(page);
  await page.getByRole('button', { name: 'Hide panels (focus canvas)' }).first().click();
  await page.waitForTimeout(800);
  await record({
    group: 'mode-focus', gesture: 'enter focus canvas', outcome: 'mode-switched',
    note: JSON.stringify(await page.evaluate(() => ({
      pressed: document.querySelector('button[aria-label="Hide panels (focus canvas)"]')?.getAttribute('aria-pressed'),
      canvasFields: document.querySelectorAll('.pp-canvas-field[data-field-id]').length,
    }))),
    zoom: await zoomReadout(page),
  });
  await dragField(page, { group: 'mode-focus', gesture: 'drag in focus mode', dxPx: 60, dyPx: 40 });
});

test('mode: expanded canvas dialog', async ({ page }) => {
  test.setTimeout(120_000);
  await openStudio(page);
  // The studio menu (or the page-header icon) is the real trigger; the .pp-canvas-fit
  // button inside the collapsed canvas toolbar is 0x0 at this width.
  // NOTE: the page-header "Full-screen preview" icon is underneath the studio command
  // bar here -- Playwright refuses the click because the studio's own (disabled) Redo
  // button intercepts the pointer. The studio menu is the trigger an operator can use.
  await page.locator('.pp-studio__menu > summary').first().click();
  await page.getByRole('menuitem', { name: 'Expand canvas' }).first().click();
  await page.locator('[role="dialog"]').first().waitFor();
  await page.waitForTimeout(1000);
  const root = '.paper-preview-modal';
  const fields = await page.evaluate(() => document.querySelectorAll('.paper-preview-modal .pp-canvas-field[data-field-id]').length);
  await record({
    group: 'mode-expanded', gesture: 'open the expanded canvas dialog',
    outcome: fields > 0 ? 'dialog-open' : 'no-fields-in-dialog',
    note: `fields in the dialog: ${fields}`, zoom: await zoomReadout(page),
  });
  if (fields > 0) {
    await dragField(page, { group: 'mode-expanded', gesture: 'drag in the expanded dialog', dxPx: 60, dyPx: 40, root });
  }
});
// ---------------------------------------------------------------------------
// Workflow 7 - save, reload, compare with what the API stored
// ---------------------------------------------------------------------------

test('persistence: save, reload, compare stored coordinates', async ({ page }) => {
  test.setTimeout(180_000);
  await openStudio(page);
  await clickField(page, 'f-header');
  const dragRow = await dragField(page, { group: 'persistence', gesture: 'drag the header to a known position', dxPx: 70, dyPx: 45 });
  const measured = await fieldState(page, 'f-header');

  const saved = page.waitForResponse((response) =>
    /\/api\/v1\/paper-profiles\/[^/]+$/.test(new URL(response.url()).pathname)
    && ['PUT', 'PATCH', 'POST'].includes(response.request().method()), { timeout: 25_000 }).catch(() => null);
  await page.getByRole('button', { name: 'Save', exact: true }).first().click();
  const response = await saved;
  await page.waitForTimeout(1000);

  const stored = await page.evaluate(async () => {
    const list = await fetch('/api/v1/paper-profiles', {
      headers: { authorization: `Bearer ${localStorage.getItem('token')}` },
    }).then((r) => r.json());
    const profile = list.find((item: any) => item.code === 'REPRO_100X75');
    const field = profile?.fields?.find((item: any) => item.id === 'f-header');
    return { profileId: profile?.id, xMm: field?.xMm, yMm: field?.yMm, updatedAt: profile?.updatedAt };
  }).catch(() => null);

  await page.reload();
  await page.getByRole('button', { name: `Edit: ${PROFILE_NAME}` }).first().click();
  await page.locator('.pp-studio').waitFor();
  await page.locator('.pp-canvas-field').first().waitFor();
  await page.waitForTimeout(900);
  const afterReload = await fieldState(page, 'f-header');
  await record({
    group: 'persistence',
    gesture: 'save, reload, compare measured vs stored coordinates',
    zoom: await zoomReadout(page),
    before: measured, after: afterReload,
    responseStatus: response ? response.status() : null,
    stored,
    dragOutcome: dragRow?.outcome,
    outcome: afterReload && measured
      && Math.abs(afterReload.xMm - measured.xMm) < 0.05 && Math.abs(afterReload.yMm - measured.yMm) < 0.05
      ? 'persisted-exactly' : 'changed-after-reload',
    note: `measured ${measured?.xMm},${measured?.yMm} mm; API stored ${stored?.xMm},${stored?.yMm} mm; after reload ${afterReload?.xMm},${afterReload?.yMm} mm`,
  });
});

// ---------------------------------------------------------------------------
// Workflow 8 - the flipHorizontal variant and a real touch pointer
// ---------------------------------------------------------------------------

test('design: the flipHorizontal profile drags identically', async ({ page }) => {
  test.setTimeout(120_000);
  await openStudio(page, 'Repro 100 x 75 landscape flipH');
  await clickField(page, 'f-header');
  const flip = await page.evaluate(() => Array.from(document.querySelectorAll('button[aria-label="Flip horizontally"]'))
    .map((button) => button.getAttribute('aria-pressed')));
  await record({
    group: 'flip-profile', gesture: 'open the flipHorizontal profile', outcome: 'opened',
    note: `flip-horizontal buttons: ${JSON.stringify(flip)}`, zoom: await zoomReadout(page),
  });
  await dragField(page, { group: 'flip-profile', gesture: 'drag the header in the flipHorizontal profile', dxPx: 60, dyPx: 40 });
});

test('touch: the same drag delivered as a real touch pointer', async ({ page, context }) => {
  test.setTimeout(120_000);
  await openStudio(page);
  await clickField(page, 'f-header');
  const before = await fieldState(page, 'f-header');
  const startPoint = await pointerStart(page, 'f-header');
  const sx = startPoint.x;
  const sy = startPoint.y;
  const scale = await canvasScale(page);
  const pointer = await probeAt(page, sx, sy);
  const viewportBefore = await page.evaluate(() =>
    (document.querySelector('.pp-canvas-viewport__content') as HTMLElement | null)?.style.transform ?? null);
  await page.evaluate(() => (window as any).__pp.reset());

  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: sx, y: sy, id: 1 }] });
  await page.waitForTimeout(60);
  for (let step = 1; step <= 10; step += 1) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: sx + (60 * step) / 10, y: sy + (40 * step) / 10, id: 1 }],
    });
    await page.waitForTimeout(25);
  }
  const during = await fieldState(page, 'f-header');
  await page.waitForTimeout(120);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(300);
  const after = await fieldState(page, 'f-header');
  const events = await page.evaluate(() => (window as any).__pp.snapshot());
  const viewportAfter = await page.evaluate(() =>
    (document.querySelector('.pp-canvas-viewport__content') as HTMLElement | null)?.style.transform ?? null);
  const expected = { dxMm: +(60 / scale).toFixed(2), dyMm: +(40 / scale).toFixed(2) };
  const verdict = classify(before, after, expected, 'move');
  await record({
    group: 'touch', gesture: 'drag the header with a real touch pointer',
    viewportTransform: { before: viewportBefore, after: viewportAfter },
    zoom: await zoomReadout(page), pointer, before, during, after,
    expected, actual: verdict.actual, errorMm: verdict.errorMm, outcome: verdict.outcome,
    note: `touch-action on the field is "${before?.touchAction}"; the finger swiped 60x40 px and the field moved `
      + `${verdict.actual.dxMm}x${verdict.actual.dyMm} mm instead of the ${expected.dxMm}x${expected.dyMm} mm the scale implies`
      + ` (${(Math.hypot(verdict.actual.dxMm, verdict.actual.dyMm) / Math.hypot(expected.dxMm, expected.dyMm)).toFixed(3)}x); `
      + `canvas transform ${JSON.stringify(viewportBefore)} -> ${JSON.stringify(viewportAfter)}`,
    events: { counts: events.counts, calls: events.calls, firstEvents: events.events.slice(0, 16) },
  });
});
// ---------------------------------------------------------------------------
// Workflow 9 - the two operator-side reasons a mouse drag can look broken
// ---------------------------------------------------------------------------

test('locked field: a locked position selects but never moves', async ({ page }) => {
  test.setTimeout(120_000);
  await openStudio(page);
  await clickField(page, 'f-header');
  const lock = page.locator('button[aria-label="Lock position (Ctrl/Cmd+Shift+L)"]:visible').first();
  if ((await lock.count()) === 0) {
    await record({ group: 'locked', gesture: 'lock the field', outcome: 'lock-control-missing', zoom: await zoomReadout(page) });
    return;
  }
  await lock.click();
  await page.waitForTimeout(250);
  const locked = await page.evaluate(() => document.querySelector('.pp-canvas-field[data-field-id="f-header"]')?.getAttribute('aria-label'));
  await dragField(page, {
    group: 'locked', gesture: 'drag a locked field', dxPx: 60, dyPx: 40, kind: 'no-move',
    note: `field ${locked}; the lock control is the inspector's Lock position button, and a locked field is documented to select only`,
  });
  const unlock = page.locator('button[aria-label="Unlock position (Ctrl/Cmd+Shift+L)"]:visible').first();
  if ((await unlock.count()) > 0) {
    await unlock.click();
    await page.waitForTimeout(200);
  }
  await dragField(page, { group: 'locked', gesture: 'drag the same field after unlocking', dxPx: 60, dyPx: 40 });
});

test('zoom control: the status-bar Zoom in / Zoom out buttons', async ({ page }) => {
  test.setTimeout(120_000);
  await openStudio(page);
  await clickField(page, 'f-header');
  const step = async (label: string, action: () => Promise<void>, note: string): Promise<void> => {
    const before = await readZoomPercent(page);
    await action();
    await page.waitForTimeout(250);
    const after = await readZoomPercent(page);
    const scale = await canvasScale(page);
    await record({
      group: 'zoom-control', gesture: label,
      outcome: before === after ? 'zoom-unchanged' : 'zoom-changed',
      before: { xMm: before, yMm: scale }, after: { xMm: after, yMm: scale },
      note: `${note} | percent ${before}% -> ${after}%; data-canvas-scale ${scale.toFixed(4)} px/mm`,
      zoom: await zoomReadout(page),
    });
  };
  await step('initial state of the studio canvas',
    async () => { /* read only */ },
    'the studio opens fitted to the pane');
  await step('press Zoom in once',
    async () => { await page.locator('.pp-studio__zoom button[aria-label="Zoom in"]:visible').first().click(); },
    'zoomIn is registered as zoomBy(1), and zoomBy multiplies');
  await step('press Zoom out once',
    async () => { await page.locator('.pp-studio__zoom button[aria-label="Zoom out"]:visible').first().click(); },
    'zoomOut is registered as zoomBy(-1); a negative zoom clamps to 1.0 = 100%');
  await step('press Zoom in again',
    async () => { await page.locator('.pp-studio__zoom button[aria-label="Zoom in"]:visible').first().click(); },
    'from 100%: still x1, so still a no-op');
  await step('press Fit page to recover',
    async () => { await page.locator('.pp-studio__zoom button[aria-label="Fit page"]:visible').first().click(); },
    'fitPage calls zoomToFit, which is a real action');
});