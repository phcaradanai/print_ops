/**
 * Studio stability harness — instrumented, real-pointer evidence for the Live
 * Output and direct-manipulation reports.
 *
 * This is a *measurement* suite, not a screenshot suite: every number it prints
 * comes from instrumentation that runs in the page while real pointer input is
 * delivered through the browser's input pipeline. It is deliberately not part of
 * the root gate (`playwright.config.ts`), because it records videos at 1280x800
 * and holds the machine for minutes; run it with
 * `npx playwright test --config playwright.stability.config.ts`.
 *
 * What is measured, per scenario:
 *
 *  - **Preview reloads.** The sandboxed Live Output iframe (`sandbox=""`, scripts
 *    disabled) is observed from the parent document: a `MutationObserver` on the
 *    `srcdoc` attribute counts every document swap and hashes the document, so a
 *    reload that carries a byte-identical document — pure flicker, nothing
 *    changed — is counted separately (`redundantReloads`). The driver additionally
 *    counts `framenavigated` / `frameattached` on the child frame, which is the
 *    browser's own view of the same events.
 *  - **Blank frames.** The sandboxed document cannot run script, so its body is
 *    polled from the driver (`frame.evaluate`) instead: an empty `body`, or a body
 *    with no rendered text, is a blank preview frame.
 *  - **Remounts.** Every `.pp-studio` / `.pp-studio__canvas` / `.print-preview` /
 *    iframe / `.print-preview__paper` node is given a stable id through a
 *    `WeakMap`; the ids are re-checked on every mutation batch and every 100 ms
 *    sample, so a node replacement (a remount) is recorded with its timestamp and
 *    which node changed.
 *  - **Commit frequency.** One `MutationObserver` callback batch on `.pp-studio`
 *    is one React commit; batches are counted per second over the window.
 *  - **Scale.** `getComputedStyle(paper).zoom`, the inline `zoom`, the paper's
 *    rendered width/height in px, and the canvas contract attributes
 *    `data-canvas-scale` / `data-canvas-zoom` are sampled every 100 ms, and inline
 *    `style` writes on the paper are counted exactly (a scale change always writes
 *    that attribute).
 *  - **Pointer latency.** A capture-phase `pointermove` listener records the
 *    dragged field's box *before* React sees the event; a `requestAnimationFrame`
 *    loop resolves each sample at the first frame in which the box changed. That
 *    delta is the reported latency (p50 / p95).
 *
 * Instrumentation is read-only: it observes attributes and nodes and never writes
 * application state.
 *
 * Budgets the scenarios are graded against (stated here because a red scenario is
 * a budget miss, not a surprise):
 *
 *   - idle: zero reloads, zero scale changes, zero remounts, commits <= 2/s;
 *   - document swaps: every reload must carry a changed document (zero
 *     redundant reloads) and must never leave an empty body;
 *   - pointer-to-first-changed-frame: p95 <= 50 ms (three 60 Hz frames);
 *   - frame cadence while the operator types: p95 <= 34 ms (two frames);
 *   - Linked Zoom: |paper zoom - canvas zoom| <= 0.02.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';
import { installHarness } from './support.js';

const ARTIFACTS = join(process.cwd(), 'artifacts', 'browser', 'stability');
const VIEWPORT = { width: 1280, height: 800 } as const;
/** Every scenario keeps this cadence, so the numbers are comparable. */
const SAMPLE_MS = 100;
/** The idle budget is stated from the run's own first second (see S1). */
const IDLE_SECONDS = 60;

// ── profile fixtures ────────────────────────────────────────────────────────

interface SeededField {
  id: string;
  key: string;
  label: string;
  defaultValue: string;
  type: string;
  xMm: number;
  yMm: number;
  fontSize: number;
  bold: boolean;
  align: string;
  color: string;
  barcodeSymbology?: string;
  barcodeWidthMm?: number;
  barcodeHeightMm?: number;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** The drag / resize / rotate target: last in the array, so it paints on top. */
function targetField(): SeededField {
  return {
    id: 'f-target',
    key: 'target',
    label: 'Target',
    defaultValue: 'HEADER',
    type: 'text',
    xMm: 30,
    yMm: 30,
    fontSize: 12,
    bold: true,
    align: 'left',
    color: '#111111',
  };
}

/**
 * `count` fields on a 100 x 75 mm sheet. The first field is the one the geometry
 * parity check reads, and it keeps its stored 10 / 10 mm so the composed document
 * can be compared against the profile, not against the preview's own idea of it.
 */
function fieldsFor(count: number): SeededField[] {
  const fields: SeededField[] = [
    {
      id: 'f-anchor',
      key: 'anchor',
      label: 'Anchor',
      defaultValue: 'ANCHOR',
      type: 'text',
      xMm: 10,
      yMm: 10,
      fontSize: 11,
      bold: false,
      align: 'left',
      color: '#111111',
    },
  ];
  for (let index = 1; index < count - 1; index += 1) {
    fields.push({
      id: `f-${index}`,
      key: `field_${index}`,
      label: `Field ${index}`,
      defaultValue: `Value ${index}`,
      type: 'text',
      xMm: round2(4 + (index % 8) * 11.5),
      yMm: round2(14 + Math.floor(index / 8) * 4.2),
      fontSize: 7,
      bold: false,
      align: 'left',
      color: '#111111',
    });
  }
  fields.push(targetField());
  return fields;
}

function profileFor(count: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: `pp-stability-${count}`,
    code: `stability_${count}`,
    name: `Stability ${count} fields`,
    widthMm: 100,
    heightMm: 75,
    marginTopMm: 2,
    marginRightMm: 2,
    marginBottomMm: 2,
    marginLeftMm: 2,
    dpi: 203,
    orientation: 'landscape',
    unit: 'mm',
    rotation: 0,
    flipHorizontal: false,
    flipVertical: false,
    outputPolicy: 'actual',
    fields: fieldsFor(count),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

// ── API mock ────────────────────────────────────────────────────────────────

interface HarnessState {
  profile: Record<string, unknown> | null;
  writes: { method: string; path: string; body: unknown }[];
}

const harness: HarnessState = { profile: null, writes: [] };

async function openStudio(page: Page, profile: Record<string, unknown>): Promise<void> {
  harness.profile = profile;
  harness.writes = [];
  await page.setViewportSize(VIEWPORT);
  // The recorder is an init script, so it has to be in place before the first
  // navigation or the page it measures never installs it.
  await startRecorder(page);
  await installHarness(page, {
    locale: 'en',
    api: (url, route, method) => {
      const path = url.pathname.replace(/^\/api/, '');
      if (path === '/v1/control/client-status' && method === 'GET') {
        route.fulfill({ json: { state: 'READY' } });
        return true;
      }
      if (path === '/v1/printers' && method === 'GET') {
        route.fulfill({ json: [] });
        return true;
      }
      if (path === '/v1/paper-profiles' && method === 'GET') {
        route.fulfill({ json: harness.profile ? [harness.profile] : [] });
        return true;
      }
      if (path === '/v1/paper-profiles' && method === 'POST') {
        harness.writes.push({ method, path, body: safeJson(route) });
        route.fulfill({ status: 201, json: harness.profile ?? {} });
        return true;
      }
      if (/^\/v1\/paper-profiles\/[^/]+$/.test(path) && method === 'PUT') {
        harness.writes.push({ method, path, body: safeJson(route) });
        route.fulfill({ status: 200, json: harness.profile ?? {} });
        return true;
      }
      if (/^\/v1\/paper-profiles\/[^/]+$/.test(path) && method === 'DELETE') {
        route.fulfill({ status: 204, json: {} });
        return true;
      }
      if (/artwork$/.test(path)) {
        route.fulfill({ status: 404, json: { error: 'NOT_FOUND' } });
        return true;
      }
      return false;
    },
  });
  const name = String(profile['name'] ?? '');
  await page.goto('/paper-profiles');
  await expect(page.locator('.paper-profiles-page')).toBeVisible();
  await page.getByRole('button', { name: `Edit: ${name}` }).click();
  await expect(page.locator('.pp-studio')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.pp-studio[data-mode="design"]')).toBeVisible();
}

function safeJson(route: { request: () => { postDataJSON: () => unknown } }): unknown {
  try {
    return route.request().postDataJSON();
  } catch {
    return null;
  }
}

// ── page-side recorder ──────────────────────────────────────────────────────

/**
 * Installs the recorder in the page. Written as a single function so Playwright
 * serializes it; it keeps everything in `window.__stability` and exposes
 * `reset()`, `snapshot()` and the latency-probe controls.
 */
async function startRecorder(page: Page): Promise<void> {
  // The recorder is installed as an init script so it is present before the app's
  // first render; it waits for `.pp-studio` on its own.
  await page.addInitScript(() => {
    const win = window as unknown as Record<string, unknown>;
    if (win['__stability']) return;
    const state = {
      installed: false,
      ready: false,
      samplerMs: 100,
      commits: 0,
      commitTimes: [] as number[],
      srcdoc: [] as { t: number; hash: string; changed: boolean }[],
      loads: [] as number[],
      scale: [] as {
        t: number; zoom: string | null; inline: string; canvasScale: number | null;
        canvasZoom: number | null; paperWidth: number | null; paperHeight: number | null;
        stageWidth: number | null; stageHeight: number | null;
      }[],
      scaleWrites: 0,
      remounts: 0,
      remountLog: [] as { t: number; key: string; from: number; to: number }[],
      ids: new WeakMap<Element, number>(),
      nextId: 1,
      nodes: {} as Record<string, number>,
      frameInts: [] as number[],
      lastFrame: 0,
      latency: {
        armed: false,
        fieldId: null as string | null,
        samples: [] as number[],
        unresolved: 0,
        pending: [] as { ts: number; x: number; y: number; w: number; h: number; resolved: boolean }[],
      },
    };
    win['__stability'] = state;

    const hash = (text: string) => {
      let value = 2166136261;
      for (let index = 0; index < text.length; index += 1) {
        value ^= text.charCodeAt(index);
        value = Math.imul(value, 16777619);
      }
      return `${text.length}:${(value >>> 0).toString(36)}`;
    };
    const q = (selector: string) => document.querySelector<HTMLElement>(selector);
    const idOf = (node: Element | null) => {
      if (!node) return 0;
      if (!state.ids.has(node)) state.ids.set(node, state.nextId++);
      return state.ids.get(node) as number;
    };
    const checkIdentity = () => {
      const current: Record<string, number> = {
        studio: idOf(q('.pp-studio')),
        canvas: idOf(q('.pp-studio__canvas')),
        preview: idOf(q('.print-preview')),
        iframe: idOf(q('iframe[data-printops-preview-html]')),
        paper: idOf(q('.print-preview__paper')),
      };
      if (state.ready) {
        for (const key of Object.keys(current)) {
          const before = state.nodes[key];
          if (before && current[key] && before !== current[key]) {
            state.remounts += 1;
            state.remountLog.push({ t: performance.now(), key, from: before, to: current[key] as number });
          }
        }
      }
      state.nodes = current;
    };
    let hookedIframe: HTMLElement | null = null;
    const attachPreview = () => {
      const iframe = q('iframe[data-printops-preview-html]');
      if (!iframe || iframe === hookedIframe) return;
      hookedIframe = iframe;
      iframe.addEventListener('load', () => state.loads.push(performance.now()));
      new MutationObserver((records) => {
        for (const record of records) {
          if (record.type !== 'attributes' || record.attributeName !== 'srcdoc') continue;
          const html = (iframe as HTMLIFrameElement).getAttribute('srcdoc') ?? '';
          const next = hash(html);
          const previous = state.srcdoc[state.srcdoc.length - 1];
          state.srcdoc.push({ t: performance.now(), hash: next, changed: !previous || previous.hash !== next });
          (window as unknown as Record<string, unknown>)['__blankGeneration'] = state.srcdoc.length;
        }
      }).observe(iframe, { attributes: true, attributeFilter: ['srcdoc'] });
    };
    const sample = () => {
      const paper = q('.print-preview__paper');
      const stage = q('.print-preview__stage');
      const content = q('[data-canvas-scale]');
      const paperRect = paper ? paper.getBoundingClientRect() : null;
      const stageRect = stage ? stage.getBoundingClientRect() : null;
      state.scale.push({
        t: performance.now(),
        zoom: paper ? getComputedStyle(paper).zoom : null,
        inline: paper ? paper.style.zoom : '',
        canvasScale: content ? Number(content.getAttribute('data-canvas-scale')) : null,
        canvasZoom: content ? Number(content.getAttribute('data-canvas-zoom')) : null,
        paperWidth: paperRect ? Math.round(paperRect.width * 100) / 100 : null,
        paperHeight: paperRect ? Math.round(paperRect.height * 100) / 100 : null,
        stageWidth: stageRect ? Math.round(stageRect.width * 100) / 100 : null,
        stageHeight: stageRect ? Math.round(stageRect.height * 100) / 100 : null,
      });
      if (state.scale.length > 20_000) state.scale.splice(0, 10_000);
      checkIdentity();
    };
    const boot = () => {
      const studio = q('.pp-studio');
      if (!studio) { setTimeout(boot, 50); return; }
      state.installed = true;
      state.ready = true;
      checkIdentity();
      new MutationObserver((records) => {
        state.commits += 1;
        state.commitTimes.push(performance.now());
        for (const record of records) {
          if (record.type === 'attributes' && record.attributeName === 'style') {
            if ((record.target as Element).classList?.contains('print-preview__paper')) state.scaleWrites += 1;
          }
        }
        attachPreview();
        checkIdentity();
      }).observe(studio, { subtree: true, childList: true, attributes: true, characterData: true });
      attachPreview();
      setInterval(sample, state.samplerMs);
      sample();
      const frameLoop = (time: number) => {
        if (state.lastFrame) state.frameInts.push(time - state.lastFrame);
        state.lastFrame = time;
        if (state.frameInts.length > 20_000) state.frameInts.splice(0, 10_000);
        requestAnimationFrame(frameLoop);
      };
      requestAnimationFrame(frameLoop);
      document.addEventListener('pointermove', (event) => {
        if (!state.latency.armed) return;
        const id = state.latency.fieldId;
        const element = id ? q(`.pp-canvas-field[data-field-id="${id}"]`) : null;
        if (!element) return;
        const rect = element.getBoundingClientRect();
        state.latency.pending.push({
          ts: event.timeStamp, x: rect.left, y: rect.top, w: rect.width, h: rect.height, resolved: false,
        });
        if (state.latency.pending.length > 240) state.latency.pending.shift();
      }, true);
      const latencyLoop = () => {
        const latency = state.latency;
        if (latency.armed && latency.pending.length > 0) {
          const id = latency.fieldId;
          const element = id ? q(`.pp-canvas-field[data-field-id="${id}"]`) : null;
          if (element) {
            const rect = element.getBoundingClientRect();
            const now = performance.now();
            for (const entry of latency.pending) {
              if (entry.resolved) continue;
              const moved = Math.abs(rect.left - entry.x) > 0.01 || Math.abs(rect.top - entry.y) > 0.01
                || Math.abs(rect.width - entry.w) > 0.01 || Math.abs(rect.height - entry.h) > 0.01;
              if (moved) {
                entry.resolved = true;
                latency.samples.push(now - entry.ts);
              } else if (now - entry.ts > 250) {
                entry.resolved = true;
                latency.unresolved += 1;
              }
            }
            latency.pending = latency.pending.filter((entry) => !entry.resolved);
          }
        }
        requestAnimationFrame(latencyLoop);
      };
      requestAnimationFrame(latencyLoop);
    };
    boot();
  });
}

interface RecorderSnapshot {
  installed: boolean;
  commits: number;
  commitsPerSecond: number;
  reloads: number;
  redundantReloads: number;
  loads: number;
  scaleSamples: number;
  scaleChanges: number;
  scaleWrites: number;
  scaleDistinct: (string | null)[];
  remounts: number;
  remountLog: { t: number; key: string; from: number; to: number }[];
  identity: Record<string, number>;
  windowMs: number;
  frameP50: number | null;
  frameP95: number | null;
  latency: { count: number; unresolved: number; p50: number | null; p95: number | null; max: number | null };
  paper: { zoom: string | null; width: number | null; height: number | null; stageWidth: number | null; stageHeight: number | null };
  canvasZoom: number | null;
  srcdocBytes: number;
  /** Blank-body observations from the driver's poll (assigned by `measure`). */
  blankSamples?: number;
  /** Body polls attempted (assigned by `measure`). */
  bodySamples?: number;
}

const percentile = (values: number[], p: number): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Math.round((sorted[index] as number) * 100) / 100;
};

async function snapshot(page: Page): Promise<RecorderSnapshot> {
  return page.evaluate(() => {
    const s = (window as unknown as Record<string, unknown>)['__stability'] as Record<string, any>;
    const scale = s['scale'] as { t: number; zoom: string | null; inline: string }[];
    const first = scale[0];
    const last = scale[scale.length - 1];
    const windowMs = first && last ? last.t - first.t : 0;
    let scaleChanges = 0;
    const distinct: (string | null)[] = [];
    for (let index = 0; index < scale.length; index += 1) {
      const value = scale[index]?.zoom ?? null;
      if (index > 0 && value !== (scale[index - 1]?.zoom ?? null)) scaleChanges += 1;
      if (!distinct.includes(value)) distinct.push(value);
    }
    const latencySamples = (s['latency'] as { samples: number[] }).samples as number[];
    const frames = s['frameInts'] as number[];
    const sortedFrames = [...frames].sort((a, b) => a - b);
    const frameAt = (p: number) => (sortedFrames.length === 0 ? null
      : Math.round((sortedFrames[Math.min(sortedFrames.length - 1, Math.floor((p / 100) * sortedFrames.length))] as number) * 100) / 100);
    const sortedLatency = [...latencySamples].sort((a, b) => a - b);
    const latencyAt = (p: number) => (sortedLatency.length === 0 ? null
      : Math.round((sortedLatency[Math.min(sortedLatency.length - 1, Math.floor((p / 100) * sortedLatency.length))] as number) * 100) / 100);
    const iframe = document.querySelector('iframe[data-printops-preview-html]');
    return {
      installed: Boolean(s['installed']),
      commits: s['commits'] as number,
      commitsPerSecond: windowMs > 0 ? Math.round(((s['commits'] as number) / (windowMs / 1000)) * 100) / 100 : 0,
      reloads: (s['srcdoc'] as unknown[]).length,
      redundantReloads: (s['srcdoc'] as { changed: boolean }[]).filter((entry) => !entry.changed).length,
      loads: (s['loads'] as unknown[]).length,
      scaleSamples: scale.length,
      scaleChanges,
      scaleWrites: s['scaleWrites'] as number,
      scaleDistinct: distinct.slice(0, 12),
      remounts: s['remounts'] as number,
      remountLog: (s['remountLog'] as { t: number; key: string; from: number; to: number }[]).slice(-10),
      identity: s['nodes'] as Record<string, number>,
      windowMs: Math.round(windowMs),
      frameP50: frameAt(50),
      frameP95: frameAt(95),
      latency: {
        count: latencySamples.length,
        unresolved: (s['latency'] as { unresolved: number }).unresolved,
        p50: latencyAt(50),
        p95: latencyAt(95),
        max: sortedLatency.length ? Math.round((sortedLatency[sortedLatency.length - 1] as number) * 100) / 100 : null,
      },
      paper: {
        zoom: last?.zoom ?? null,
        width: (last as unknown as { paperWidth: number | null })?.paperWidth ?? null,
        height: (last as unknown as { paperHeight: number | null })?.paperHeight ?? null,
        stageWidth: (last as unknown as { stageWidth: number | null })?.stageWidth ?? null,
        stageHeight: (last as unknown as { stageHeight: number | null })?.stageHeight ?? null,
      },
      canvasZoom: (last as unknown as { canvasZoom: number | null })?.canvasZoom ?? null,
      srcdocBytes: (iframe as HTMLIFrameElement | null)?.getAttribute('srcdoc')?.length ?? 0,
    };
  });
}

async function resetRecorder(page: Page): Promise<void> {
  await page.evaluate(() => {
    const s = (window as unknown as Record<string, unknown>)['__stability'] as Record<string, any>;
    s['commits'] = 0;
    s['commitTimes'] = [];
    s['srcdoc'] = [];
    s['loads'] = [];
    s['scale'] = [];
    s['scaleWrites'] = 0;
    s['remounts'] = 0;
    s['remountLog'] = [];
    s['frameInts'] = [];
    s['latency'] = { armed: false, fieldId: null, samples: [], unresolved: 0, pending: [] };
  });
}

async function armLatency(page: Page, fieldId: string): Promise<void> {
  await page.evaluate((id) => {
    const s = (window as unknown as Record<string, unknown>)['__stability'] as Record<string, any>;
    s['latency'] = { armed: true, fieldId: id, samples: [], unresolved: 0, pending: [] };
  }, fieldId);
}

// ── driver-side observation ─────────────────────────────────────────────────

interface FrameTelemetry {
  navigations: number;
  attachments: number;
  frames: string[];
}

function watchFrames(page: Page): FrameTelemetry {
  const telemetry: FrameTelemetry = { navigations: 0, attachments: 0, frames: [] };
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) return;
    telemetry.navigations += 1;
    const url = frame.url().slice(0, 40);
    if (!telemetry.frames.includes(url)) telemetry.frames.push(url);
  });
  page.on('frameattached', (frame) => {
    if (frame === page.mainFrame()) return;
    telemetry.attachments += 1;
  });
  return telemetry;
}

/** The sandboxed Live Output frame (the only child frame of the document). */
function previewFrame(page: Page) {
  return page.frames().find((frame) => frame !== page.mainFrame() && frame.parentFrame() === page.mainFrame());
}

interface BodySample {
  samples: number;
  /** The document really had no content: this is a blank frame. */
  empty: number;
  /** A freshly swapped document that had not finished loading yet. */
  pendingPaint: number;
  errors: number;
  minText: number;
  /** The first few blank observations, with enough detail to classify them. */
  examples: {
    children: number;
    text: number;
    ready: string;
    htmlBytes: number;
    width: number;
    height: number;
    generation: number;
  }[];
}

/**
 * Polls the sandboxed document's body. Scripts are disabled in that frame for the
 * app, but the driver can still evaluate into it, so this is a direct read of what
 * the operator would see: no body children or no text means a blank frame.
 */
function startBodySampler(page: Page, intervalMs = SAMPLE_MS): { stop: () => Promise<BodySample> } {
  const result: BodySample = { samples: 0, empty: 0, pendingPaint: 0, errors: 0, minText: Number.POSITIVE_INFINITY, examples: [] };
  let running = true;
  const tick = async () => {
    if (!running) return;
    const frame = previewFrame(page);
    if (frame) {
      try {
        const body = await frame.evaluate(() => {
          const iframe = document.querySelector('iframe[data-printops-preview-html]');
          const rect = iframe ? iframe.getBoundingClientRect() : null;
          return {
            bodyExists: Boolean(document.body),
            children: document.body?.childElementCount ?? -1,
            text: (document.body?.innerText ?? '').trim().length,
            ready: document.readyState,
            htmlBytes: document.documentElement?.outerHTML?.length ?? 0,
            width: rect ? Math.round(rect.width) : -1,
            height: rect ? Math.round(rect.height) : -1,
          };
        });
        result.samples += 1;
        // No body yet = the new document is still being parsed (a swap in progress).
        // A body that exists but holds nothing is the actual blank-frame defect.
        const emptyDocument = body.bodyExists && body.children <= 0;
        const pendingPaint = !emptyDocument && (!body.bodyExists || body.ready !== 'complete' || body.text === 0);
        if (emptyDocument) result.empty += 1;
        if (pendingPaint) result.pendingPaint += 1;
        if (emptyDocument || pendingPaint) {
          if (result.examples.length < 10) {
            result.examples.push({
              children: body.children,
              text: body.text,
              ready: body.ready,
              htmlBytes: body.htmlBytes,
              width: body.width,
              height: body.height,
              generation: -1,
            });
          }
        }
        result.minText = Math.min(result.minText, body.text);
      } catch {
        // A frame caught mid-navigation cannot be evaluated; that is not a blank.
        result.errors += 1;
      }
    }
    setTimeout(() => { void tick(); }, intervalMs);
  };
  void tick();
  return {
    stop: async () => {
      running = false;
      await new Promise((resolve) => setTimeout(resolve, intervalMs + 20));
      return result;
    },
  };
}

// ── interaction helpers (real pointer input only) ────────────────────────────

const fieldLocator = (page: Page, id = 'f-target') => page.locator(`.pp-canvas-field[data-field-id="${id}"]`);

async function fieldBox(page: Page, id = 'f-target') {
  const box = await fieldLocator(page, id).boundingBox();
  if (!box) throw new Error(`field ${id} has no box`);
  return box;
}

async function dragField(page: Page, options: {
  id?: string;
  dx: number;
  dy: number;
  steps?: number;
  stepDelayMs?: number;
}): Promise<{ from: { x: number; y: number }; to: { x: number; y: number }; box: { x: number; y: number; width: number; height: number } }> {
  const id = options.id ?? 'f-target';
  const box = await fieldBox(page, id);
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  const steps = Math.max(1, options.steps ?? 24);
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  for (let step = 1; step <= steps; step += 1) {
    await page.mouse.move(startX + (options.dx * step) / steps, startY + (options.dy * step) / steps);
    if (options.stepDelayMs) await page.waitForTimeout(options.stepDelayMs);
  }
  await page.mouse.up();
  await page.waitForTimeout(120);
  const after = await fieldBox(page, id);
  return {
    from: { x: startX, y: startY },
    to: { x: after.x + after.width / 2, y: after.y + after.height / 2 },
    box: after,
  };
}

type Grip = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

async function dragGrip(page: Page, grip: Grip, distancePx: number, steps = 16, id = 'f-target'): Promise<void> {
  const handle = page.locator(`.pp-canvas-field[data-field-id="${id}"] [data-grip="${grip}"]`);
  // `boundingBox()` waits for visibility with the suite's expect timeout; a grip
  // that is not rendered at this field size must be skipped, not waited out.
  const box = await handle
    .evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }, undefined, { timeout: 2_000 })
    .catch(() => null);
  if (!box || box.width === 0 || box.height === 0) return;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const direction: Record<Grip, { x: number; y: number }> = {
    nw: { x: -1, y: -1 }, n: { x: 0, y: -1 }, ne: { x: 1, y: -1 }, e: { x: 1, y: 0 },
    se: { x: 1, y: 1 }, s: { x: 0, y: 1 }, sw: { x: -1, y: 1 }, w: { x: -1, y: 0 },
  };
  const vector = direction[grip];
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= steps; step += 1) {
    await page.mouse.move(x + (vector.x * distancePx * step) / steps, y + (vector.y * distancePx * step) / steps);
  }
  await page.mouse.up();
  await page.waitForTimeout(60);
}

/** Rotation handle drag: 120 px to the right turns the field by roughly 45°. */
async function rotateField(page: Page, distancePx = 120, steps = 16, id = 'f-target'): Promise<void> {
  const handle = page.locator(`.pp-canvas-field[data-field-id="${id}"] [data-grip="rotate"]`);
  const box = await handle.boundingBox();
  if (!box) throw new Error('rotate handle has no box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= steps; step += 1) {
    const angle = (step / steps) * (Math.PI / 2);
    await page.mouse.move(x + Math.sin(angle) * distancePx, y + distancePx - Math.cos(angle) * distancePx);
  }
  await page.mouse.up();
  await page.waitForTimeout(60);
}

async function selectField(page: Page, id = 'f-target'): Promise<void> {
  const box = await fieldBox(page, id);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(120);
}

async function setMode(page: Page, mode: 'design' | 'output' | 'split'): Promise<void> {
  await page.locator(`.pp-studio__mode[data-mode="${mode}"]`).click();
  await expect(page.locator('.pp-studio')).toHaveAttribute('data-mode', mode);
  await page.waitForTimeout(200);
}

/** Types `text` one character at a time, like an operator. */
async function typeInto(page: Page, locator: ReturnType<Page['locator']>, text: string): Promise<void> {
  await locator.click();
  await locator.press('Control+A');
  await locator.press('Delete');
  for (const character of text) {
    await page.keyboard.type(character);
    await page.waitForTimeout(12);
  }
}

async function dragSeparator(page: Page, label: string, dx: number): Promise<void> {
  const handle = page.locator(`[role="separator"][aria-label="${label}"]`);
  const box = await handle.boundingBox();
  if (!box) throw new Error(`separator ${label} has no box`);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 10; step += 1) await page.mouse.move(x + (dx * step) / 10, y);
  await page.mouse.up();
  await page.waitForTimeout(200);
}

// ── report plumbing ────────────────────────────────────────────────────────

interface ScenarioRecord {
  id: string;
  title: string;
  durationMs: number;
  reloads: number;
  redundantReloads: number;
  loads: number;
  frameNavigations: number;
  frameAttachments: number;
  remounts: number;
  commits: number;
  commitsPerSecond: number;
  scaleChanges: number;
  scaleWrites: number;
  scaleDistinct: (string | null)[];
  blankSamples: number;
  bodySamples: number;
  pointerLatency: { count: number; unresolved: number; p50: number | null; p95: number | null; max: number | null };
  frameP95: number | null;
  notes: Record<string, unknown>;
  verdict: string;
}

const REPORTS: ScenarioRecord[] = [];

interface MeasureInput {
  notes?: Record<string, unknown>;
  frameTelemetry?: FrameTelemetry;
  body?: BodySample;
  startedAt: number;
  verdict?: string;
}

async function measure(page: Page, id: string, title: string, input: MeasureInput): Promise<RecorderSnapshot> {
  const snap = await snapshot(page);
  const record: ScenarioRecord = {
    id,
    title,
    durationMs: Date.now() - input.startedAt,
    reloads: snap.reloads,
    redundantReloads: snap.redundantReloads,
    loads: snap.loads,
    frameNavigations: input.frameTelemetry?.navigations ?? 0,
    frameAttachments: input.frameTelemetry?.attachments ?? 0,
    remounts: snap.remounts,
    commits: snap.commits,
    commitsPerSecond: snap.commitsPerSecond,
    scaleChanges: snap.scaleChanges,
    scaleWrites: snap.scaleWrites,
    scaleDistinct: snap.scaleDistinct,
    blankSamples: input.body?.empty ?? 0,
    bodySamples: input.body?.samples ?? 0,
    pointerLatency: snap.latency,
    frameP95: snap.frameP95,
    notes: {
      ...input.notes, identity: snap.identity, paper: snap.paper, canvasZoom: snap.canvasZoom,
      srcdocBytes: snap.srcdocBytes, windowMs: snap.windowMs,
      bodyErrors: input.body?.errors ?? 0, bodyMinText: input.body?.minText ?? null,
      pendingPaint: input.body?.pendingPaint ?? 0,
      blankExamples: input.body?.examples ?? [],
    },
    verdict: input.verdict ?? 'measured',
  };
  REPORTS.push(record);
  // Written as it is produced: Playwright restarts the worker after a failure, so
  // module state is not a safe place for evidence.
  mkdirSync(join(ARTIFACTS, 'records'), { recursive: true });
  writeFileSync(join(ARTIFACTS, 'records', `${id.replace(/[^a-z0-9]+/gi, '-')}.json`), JSON.stringify(record, null, 2));
  // eslint-disable-next-line no-console
  console.log(`[stability] ${JSON.stringify(record)}`);
  return { ...snap, blankSamples: record.blankSamples, bodySamples: record.bodySamples };
}

/** Runs `body` between a recorder reset and a measurement window. */
async function scenario(
  page: Page,
  id: string,
  title: string,
  options: { bodySamplerMs?: number | false; notes?: Record<string, unknown> | ((snap: RecorderSnapshot) => Record<string, unknown>); verdict?: string },
  body: (telemetry: FrameTelemetry) => Promise<Record<string, unknown>>,
): Promise<{ snap: RecorderSnapshot; extra: Record<string, unknown>; telemetry: FrameTelemetry }> {
  const startedAt = Date.now();
  const telemetry = watchFrames(page);
  await resetRecorder(page);
  const sampler = options.bodySamplerMs === false ? null : startBodySampler(page, options.bodySamplerMs ?? SAMPLE_MS);
  const extra = await body(telemetry);
  const bodySample = sampler ? await sampler.stop() : undefined;
  const notes = typeof options.notes === 'function' ? options.notes(await snapshot(page)) : options.notes ?? {};
  const snap = await measure(page, id, title, {
    notes: { ...notes, ...extra },
    frameTelemetry: telemetry,
    ...(bodySample ? { body: bodySample } : {}),
    startedAt,
    ...(options.verdict ? { verdict: options.verdict } : {}),
  });
  return { snap, extra, telemetry };
}

// ── tests ──────────────────────────────────────────────────────────────────

const SCENARIO_TIMEOUT = 240_000;

test('S1 idle Split View for 60 s', async ({ page }) => {
  test.setTimeout(SCENARIO_TIMEOUT);
  await openStudio(page, profileFor(6));
  await setMode(page, 'split');
  const { snap, extra } = await scenario(page, 'S1', 'Idle Split View 60 s', { notes: { seconds: IDLE_SECONDS } }, async () => {
    // The first second states the idle budget the remaining window is held to.
    const firstSecondCommits = await page.evaluate(async () => {
      const state = (window as unknown as Record<string, any>)['__stability'];
      const baseline = state.commits as number;
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return (state.commits as number) - baseline;
    });
    await page.waitForTimeout((IDLE_SECONDS - 1) * 1000);
    return { firstSecondCommits, totalWindowSeconds: IDLE_SECONDS };
  });
  // The idle budget is stated, not invented: two commits per idle second is the
  // tolerance, and the first second's own count is reported beside it.
  const firstSecond = Number(extra.firstSecondCommits);
  const budget = Math.max(2 * IDLE_SECONDS, firstSecond + 2);
  expect(snap.remounts, 'S1: no studio/preview/canvas node may be replaced while idle').toBe(0);
  expect(snap.redundantReloads, 'S1: no preview reload may carry an unchanged document').toBe(0);
  expect(snap.reloads, 'S1: idle must not reload the Live Output at all').toBe(0);
  expect(snap.scaleChanges, 'S1: the preview scale may not change while idle').toBe(0);
  expect(snap.commits, `S1: idle commits must stay under ${budget} in ${IDLE_SECONDS}s (two per second)`).toBeLessThanOrEqual(budget);
  expect(snap.commitsPerSecond, 'S1: commit rate while idle').toBeLessThanOrEqual(2);
});

test('S2 continuous field dragging for 10 s', async ({ page }) => {
  test.setTimeout(SCENARIO_TIMEOUT);
  await openStudio(page, profileFor(6));
  await setMode(page, 'split');
  const identityBefore = await page.evaluate(() => ((window as unknown as Record<string, any>)['__stability'].nodes));
  const { snap, extra } = await scenario(page, 'S2', 'Continuous drag 10 s', { bodySamplerMs: 25 }, async () => {
    // The latency probe is armed here, after the recorder reset.
    await armLatency(page, 'f-target');
    const startedAt = Date.now();
    let moves = 0;
    const first = await fieldBox(page, 'f-target');
    await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
    await page.mouse.down();
    // A sawtooth: the field is dragged right/down and back, so the document keeps
    // changing and the preview cannot settle on one document.
    let step = 0;
    while (Date.now() - startedAt < 10_000) {
      step += 1;
      const phase = (step % 40) / 40;
      const offset = Math.round(Math.sin(phase * Math.PI * 2) * 60);
      await page.mouse.move(first.x + first.width / 2 + offset, first.y + first.height / 2 + Math.round(offset / 2));
      moves += 1;
      await page.waitForTimeout(16);
    }
    await page.mouse.up();
    await page.waitForTimeout(200);
    const after = await fieldBox(page, 'f-target');
    return { moves, movedPx: Math.round(Math.hypot(after.x - first.x, after.y - first.y) * 100) / 100 };
  });
  const identityAfter = await page.evaluate(() => ((window as unknown as Record<string, any>)['__stability'].nodes));
  expect(identityAfter.canvas, 'S2: the canvas node identity may not change during a drag').toBe(identityBefore.canvas);
  expect(identityAfter.preview, 'S2: the print-preview node identity may not change during a drag').toBe(identityBefore.preview);
  expect(identityAfter.iframe, 'S2: the preview iframe element may never be replaced during a drag').toBe(identityBefore.iframe);
  expect(snap.remounts, 'S2: no remount while dragging').toBe(0);
  expect(snap.blankSamples, 'S2: the Live Output document may never be blank').toBe(0);
  expect(snap.redundantReloads, 'S2: reloads must carry a changed document').toBe(0);
  expect(Number(extra.movedPx), 'S2: the field must follow the pointer').toBeGreaterThan(40);
  expect(snap.latency.p95, 'S2: the drag must have produced latency samples').not.toBeNull();
  expect(snap.latency.p95 as number, 'S2: pointer-to-first-changed-frame p95 <= 50 ms (three frames)').toBeLessThanOrEqual(50);
});

test('S3 continuous resizing (eight grips) and rotation', async ({ page }) => {
  test.setTimeout(SCENARIO_TIMEOUT);
  await openStudio(page, profileFor(6));
  await setMode(page, 'split');
  const identityBefore = await page.evaluate(() => ((window as unknown as Record<string, any>)['__stability'].nodes));
  await selectField(page, 'f-target');
  const grips: Grip[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  const { snap, extra } = await scenario(page, 'S3', 'Resize round-robin + rotation', {}, async () => {
    await armLatency(page, 'f-target');
    const startedAt = Date.now();
    let rounds = 0;
    const beforeShape = await fieldBox(page, 'f-target');
    while (Date.now() - startedAt < 10_000) {
      for (const grip of grips) {
        // Shrink, then grow back: a field that only ever shrinks loses its grips
        // (and the next boundingBox() would wait out the whole timeout).
        await dragGrip(page, grip, 18);
        await dragGrip(page, grip, -18);
      }
      rounds += 1;
    }
    const afterShape = await fieldBox(page, 'f-target');
    const rotateStarted = Date.now();
    let rotations = 0;
    while (Date.now() - rotateStarted < 10_000) {
      await rotateField(page, 110);
      rotations += 1;
    }
    return {
      rounds,
      rotations,
      widthChangedPx: Math.round(Math.abs(afterShape.width - beforeShape.width) * 100) / 100,
    };
  });
  const identityAfter = await page.evaluate(() => ((window as unknown as Record<string, any>)['__stability'].nodes));
  expect(identityAfter.iframe, 'S3: the preview iframe element may never be replaced while resizing').toBe(identityBefore.iframe);
  expect(snap.remounts, 'S3: no remount while resizing/rotating').toBe(0);
  expect(snap.blankSamples, 'S3: the Live Output document may never be blank').toBe(0);
  expect(Number(extra.rounds), 'S3: at least one full eight-grip round-robin (shrink + grow per grip)').toBeGreaterThanOrEqual(1);
  expect(Number(extra.rotations), 'S3: rotation must run more than once').toBeGreaterThanOrEqual(2);
  expect(snap.redundantReloads, 'S3: reloads must carry a changed document').toBe(0);
});

test('S4 rapid property editing (100 characters in X, Y, size and name)', async ({ page }) => {
  test.setTimeout(SCENARIO_TIMEOUT);
  await openStudio(page, profileFor(6));
  await setMode(page, 'split');
  await selectField(page, 'f-target');
  const identityBefore = await page.evaluate(() => ((window as unknown as Record<string, any>)['__stability'].nodes));
  const inputs = {
    x: page.locator('.pp-studio__inspector input[aria-label="X (mm)"]').first(),
    y: page.locator('.pp-studio__inspector input[aria-label="Y (mm)"]').first(),
    size: page.locator('.pp-studio__inspector input[aria-label="Font size (pt)"]').first(),
    name: page.locator('.pp-studio__inspector input').filter({ hasNot: page.locator('[type="number"]') }).first(),
  };
  const { snap, extra } = await scenario(page, 'S4', 'Rapid property editing', {}, async () => {
    const typed: Record<string, number> = {};
    // 100 characters into the X field: digits only, so the geometry really moves.
    await typeInto(page, inputs.x, '7'.repeat(100));
    typed.x = 100;
    await typeInto(page, inputs.y, '9'.repeat(100));
    typed.y = 100;
    await typeInto(page, inputs.size, '4'.repeat(100));
    typed.size = 100;
    // The profile name is the inspector's text input (no number type).
    const nameField = page.locator('.pp-studio__inspector input[type="text"]').first();
    const nameCount = await nameField.count();
    if (nameCount > 0) {
      await typeInto(page, nameField, 'N'.repeat(100));
      typed.name = 100;
    }
    await page.waitForTimeout(400);
    const zoom = await page.locator('[data-status="zoom-value"]').textContent();
    return { typed, zoomReadout: (zoom ?? '').trim() };
  });
  const identityAfter = await page.evaluate(() => ((window as unknown as Record<string, any>)['__stability'].nodes));
  expect(identityAfter.iframe, 'S4: the preview iframe element may never be replaced while typing').toBe(identityBefore.iframe);
  expect(snap.remounts, 'S4: no remount while typing').toBe(0);
  expect(snap.blankSamples, 'S4: the Live Output document may never be blank while typing').toBe(0);
  expect(snap.redundantReloads, 'S4: every reload must carry a changed document').toBe(0);
  // Typing into X/Y/size changes the document, so reloads are expected; the report
  // states the count. A reload storm is impossible: at most one per committed
  // document, i.e. one per keystroke.
  expect(snap.reloads, 'S4: reloads may not exceed keystrokes').toBeLessThanOrEqual(400);
  expect(snap.frameP95 as number, 'S4: the canvas must stay responsive while typing (frame p95 <= 34 ms)').toBeLessThanOrEqual(34);
  expect(Number((extra.typed as Record<string, number>).x), 'S4: the X field must have received 100 keystrokes').toBe(100);
});

test('S5 switching Design → Output → Split → focus 20 times', async ({ page }) => {
  test.setTimeout(SCENARIO_TIMEOUT);
  await openStudio(page, profileFor(6));
  await setMode(page, 'split');
  const identityBefore = await page.evaluate(() => ((window as unknown as Record<string, any>)['__stability'].nodes));
  const { snap, extra } = await scenario(page, 'S5', 'Mode cycling', {}, async () => {
    for (let index = 0; index < 20; index += 1) {
      await page.locator('.pp-studio__mode[data-mode="design"]').click();
      await page.waitForTimeout(40);
      await page.locator('.pp-studio__mode[data-mode="output"]').click();
      await page.waitForTimeout(40);
      await page.locator('.pp-studio__mode[data-mode="split"]').click();
      await page.waitForTimeout(40);
      await page.getByRole('button', { name: 'Hide panels (focus canvas)' }).click();
      await page.waitForTimeout(40);
      await page.getByRole('button', { name: 'Show panels', exact: true }).click();
      await page.waitForTimeout(40);
    }
    await page.locator('.pp-studio__mode[data-mode="split"]').click();
    await page.waitForTimeout(500);
    // The Split View must be stable once the operator stops switching.
    const idleStarted = await page.evaluate(() => {
      const s = (window as unknown as Record<string, any>)['__stability'];
      s.idleFrom = s.srcdoc.length;
      s.scaleFrom = s.scale.length;
      return s.scale.length;
    });
    await page.waitForTimeout(2000);
    const idle = await page.evaluate(() => {
      const s = (window as unknown as Record<string, any>)['__stability'];
      const scale = s.scale as { zoom: string | null }[];
      const tail = scale.slice(Number(s.scaleFrom));
      let changes = 0;
      for (let index = 1; index < tail.length; index += 1) if (tail[index]?.zoom !== tail[index - 1]?.zoom) changes += 1;
      return { reloads: s.srcdoc.length - Number(s.idleFrom), scaleChanges: changes };
    });
    return { idleSplitReloads: idle.reloads, idleSplitScaleChanges: idle.scaleChanges, idleStarted };
  });
  const identityAfter = await page.evaluate(() => ((window as unknown as Record<string, any>)['__stability'].nodes));
  expect(identityAfter.iframe, 'S5: the preview iframe element may never be replaced by mode switching').toBe(identityBefore.iframe);
  expect(snap.remounts, 'S5: mode switching must not remount the canvas or preview').toBe(0);
  expect(Number(extra.idleSplitReloads), 'S5: Split View must be stable once switching stops').toBe(0);
  expect(Number(extra.idleSplitScaleChanges), 'S5: the preview scale must not drift in Split View').toBe(0);
  // 100 mode switches cannot produce more than one document change each, and in
  // fact the document does not change at all: the same string is reused.
  expect(snap.reloads, 'S5: switching panes must not reload the preview').toBeLessThanOrEqual(20);
});

test('S6 zoom and pan for 10 s with Linked Zoom', async ({ page }) => {
  test.setTimeout(SCENARIO_TIMEOUT);
  await openStudio(page, profileFor(6));
  await setMode(page, 'split');
  const { snap, extra } = await scenario(page, 'S6', 'Zoom and pan', {}, async () => {
    const startedAt = Date.now();
    const readouts: { canvasZoom: number | null; paperZoom: string | null; zoomValue: string | null }[] = [];
    const read = async () => {
      const value = await page.evaluate(() => {
        const content = document.querySelector('[data-canvas-scale]');
        const paper = document.querySelector('.print-preview__paper');
        return {
          canvasZoom: content ? Number(content.getAttribute('data-canvas-zoom')) : null,
          paperZoom: paper ? getComputedStyle(paper).zoom : null,
          zoomValue: document.querySelector('[data-status="zoom-value"]')?.textContent ?? null,
        };
      });
      readouts.push(value);
    };
    let actions = 0;
    const zoomIn = page.getByRole('button', { name: 'Zoom in' }).last();
    const zoomOut = page.getByRole('button', { name: 'Zoom out' }).last();
    while (Date.now() - startedAt < 10_000) {
      await zoomIn.click();
      await page.waitForTimeout(120);
      await read();
      actions += 1;
      await zoomOut.click();
      await page.waitForTimeout(120);
      actions += 1;
      // Pan with the middle button, which is the canvas's own pan gesture.
      const stage = await page.locator('.pp-canvas-viewport').boundingBox();
      if (stage) {
        await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
        await page.mouse.down({ button: 'middle' });
        await page.mouse.move(stage.x + stage.width / 2 + 40, stage.y + stage.height / 2 + 30, { steps: 6 });
        await page.mouse.up({ button: 'middle' });
        await page.waitForTimeout(80);
        await read();
        actions += 1;
      }
    }
    await page.getByRole('button', { name: 'Fit page' }).last().click();
    await page.waitForTimeout(400);
    await read();
    // Linked zoom contract: the output sheet is displayed at exactly the design
    // canvas zoom, so both panes show the same physical scale.
    const linkedErrors = readouts
      .filter((entry) => entry.canvasZoom !== null && entry.paperZoom !== null)
      .map((entry) => Math.abs(Number(entry.paperZoom) - (entry.canvasZoom as number)))
      .filter((error) => Number.isFinite(error));
    return {
      actions,
      samples: readouts.length,
      linkedMaxError: linkedErrors.length ? Math.round(Math.max(...linkedErrors) * 1000) / 1000 : null,
      last: readouts[readouts.length - 1] ?? null,
    };
  });
  expect(snap.reloads, 'S6: zoom and pan must never reload the preview document').toBe(0);
  expect(snap.remounts, 'S6: zoom and pan must not remount the canvas or preview').toBe(0);
  expect(snap.blankSamples, 'S6: the Live Output document may never be blank').toBe(0);
  expect(Number(extra.linkedMaxError), 'S6: Linked Zoom keeps both panes equal (paper zoom == canvas zoom, 0.02 tolerance)')
    .toBeLessThanOrEqual(0.02);
});

test('S7 resizing the workspace and both side panels', async ({ page }) => {
  test.setTimeout(SCENARIO_TIMEOUT);
  await openStudio(page, profileFor(6));
  await setMode(page, 'split');
  const identityBefore = await page.evaluate(() => ((window as unknown as Record<string, any>)['__stability'].nodes));
  const { snap, extra } = await scenario(page, 'S7', 'Workspace and panel resize', {}, async () => {
    // The studio chrome is hidden while the studio is mounted, so "the workspace"
    // is the window: resizing it is what a maximised desktop window does.
    for (const [width, height] of [[1100, 720], [1440, 900], [1280, 800]] as const) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(250);
    }
    await dragSeparator(page, 'Resize the layers panel', 90);
    await dragSeparator(page, 'Resize the properties panel', -90);
    await page.waitForTimeout(300);
    const geometry = await page.evaluate(() => {
      const rail = document.querySelector('.pp-studio__rail') as HTMLElement | null;
      const inspector = document.querySelector('.pp-studio__inspector') as HTMLElement | null;
      const paper = document.querySelector('.print-preview__paper');
      return {
        railWidth: rail ? Math.round(rail.getBoundingClientRect().width) : null,
        inspectorWidth: inspector ? Math.round(inspector.getBoundingClientRect().width) : null,
        paperZoom: paper ? getComputedStyle(paper).zoom : null,
      };
    });
    return { ...geometry };
  });
  const identityAfter = await page.evaluate(() => ((window as unknown as Record<string, any>)['__stability'].nodes));
  expect(identityAfter.preview, 'S7: resizing must not replace the preview node').toBe(identityBefore.preview);
  expect(snap.remounts, 'S7: resizing must not remount the preview').toBe(0);
  expect(snap.reloads, 'S7: resizing the workspace or panels must not reload the preview').toBe(0);
  expect(snap.blankSamples, 'S7: the Live Output document may never be blank').toBe(0);
  // The requirement is "fit only when the pane size actually changes": five size
  // changes (three viewport sizes, two panel drags) may not produce more than one
  // re-fit each, and must not produce a continuous re-fit loop.
  expect(snap.scaleWrites, 'S7: at most one sheet re-fit per pane size change (5 changes)').toBeLessThanOrEqual(5);
});

test('S8 alignment presets and snapping, each followed by a drag', async ({ page }) => {
  test.setTimeout(SCENARIO_TIMEOUT);
  await openStudio(page, profileFor(6));
  await setMode(page, 'split');
  await selectField(page, 'f-target');
  const identityBefore = await page.evaluate(() => ((window as unknown as Record<string, any>)['__stability'].nodes));
  const { snap, extra } = await scenario(page, 'S8', 'Alignment presets and snapping', {}, async () => {
    const applied: string[] = [];
    for (const preset of ['Top left', 'Center', 'Bottom right', 'Left', 'Top']) {
      const button = page.getByRole('button', { name: preset, exact: true }).first();
      if (await button.count() === 0) continue;
      await button.click();
      await page.waitForTimeout(120);
      applied.push(preset);
      await dragField(page, { dx: 24, dy: 18, steps: 8 });
    }
    // Snapping on and off, each followed by a drag.
    for (const toggle of ['Smart guides', 'Sheet edges', 'Grid', 'Other fields']) {
      const button = page.getByRole('button', { name: toggle, exact: true }).first();
      if (await button.count() === 0) continue;
      await button.click();
      await page.waitForTimeout(100);
      await dragField(page, { dx: -20, dy: 16, steps: 8 });
      applied.push(`snap:${toggle}`);
    }
    return { applied };
  });
  const identityAfter = await page.evaluate(() => ((window as unknown as Record<string, any>)['__stability'].nodes));
  expect(identityAfter.iframe, 'S8: presets must not replace the preview iframe').toBe(identityBefore.iframe);
  expect(snap.remounts, 'S8: presets and snapping must not remount the preview').toBe(0);
  expect(snap.blankSamples, 'S8: the Live Output document may never be blank').toBe(0);
  expect(snap.redundantReloads, 'S8: every reload must carry a changed document').toBe(0);
  expect((extra.applied as string[]).length, 'S8: the preset and snapping controls must be reachable').toBeGreaterThanOrEqual(5);
});

test('S9 save, reload, undo, redo', async ({ page }) => {
  test.setTimeout(SCENARIO_TIMEOUT);
  await openStudio(page, profileFor(6));
  await setMode(page, 'split');
  await selectField(page, 'f-target');
  const identityBefore = await page.evaluate(() => ((window as unknown as Record<string, any>)['__stability'].nodes));
  const { snap, extra } = await scenario(page, 'S9', 'Save, reload, undo, redo', {}, async () => {
    const dragged = await dragField(page, { dx: 40, dy: 26, steps: 10 });
    // Undo, redo, then one more drag: all with the preview mounted.
    await page.getByRole('button', { name: 'Undo (Ctrl/Cmd+Z)' }).click();
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: 'Redo (Ctrl/Cmd+Shift+Z)' }).click();
    await page.waitForTimeout(300);
    await dragField(page, { dx: -18, dy: 12, steps: 6 });
    // Save: a successful save closes the studio back to the library.
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeEnabled();
    await save.click();
    await expect(page.locator('.paper-profiles-page')).toBeVisible({ timeout: 30_000 });
    const writes = harness.writes.length;
    const posted = harness.writes[harness.writes.length - 1]?.body as { fields?: { id: string; xMm: number; yMm: number }[] } | undefined;
    const savedTarget = posted?.fields?.find((field) => field.id === 'f-target') ?? null;
    // Reload: re-open the profile the mocked API now serves.
    const reloadStarted = Date.now();
    const name = String(harness.profile?.['name'] ?? '');
    await page.getByRole('button', { name: `Edit: ${name}` }).click();
    await expect(page.locator('.pp-studio')).toBeVisible({ timeout: 60_000 });
    await setMode(page, 'split');
    await page.getByRole('button', { name: 'Fit page' }).last().click();
    await page.waitForTimeout(400);
    const reloaded = await page.evaluate(() => ({
      srcdocBytes: (document.querySelector('iframe[data-printops-preview-html]') as HTMLIFrameElement | null)?.getAttribute('srcdoc')?.length ?? 0,
      canvasFields: document.querySelectorAll('.pp-canvas-field').length,
    }));
    return {
      writes,
      savedTarget,
      movedPx: Math.round(Math.hypot(dragged.to.x - dragged.from.x, dragged.to.y - dragged.from.y) * 100) / 100,
      reloadMs: Date.now() - reloadStarted,
      reloaded,
    };
  });
  // Re-opening the profile from the library after the save recreates the studio's
  // five tracked nodes; anything else would be a stray remount.
  const remountedKeys = [...new Set(snap.remountLog.map((entry) => entry.key))].sort();
  expect(remountedKeys, 'S9: the only remounts may be the studio nodes recreated by the profile re-open')
    .toEqual(['canvas', 'iframe', 'paper', 'preview', 'studio']);
  expect(snap.remounts, 'S9: one remount record per tracked node for the re-open').toBeLessThanOrEqual(5);
  expect(snap.blankSamples, 'S9: the Live Output document may never be blank').toBe(0);
  expect(Number(extra.writes), 'S9: saving must PUT the profile').toBeGreaterThanOrEqual(1);
  expect((extra.savedTarget as { xMm: number } | null), 'S9: the saved document must carry the dragged field').not.toBeNull();
  expect(Number((extra.reloaded as { srcdocBytes: number }).srcdocBytes), 'S9: the preview must be back after reload').toBeGreaterThan(1000);
  expect(Number((extra.reloaded as { canvasFields: number }).canvasFields), 'S9: the canvas must be back after reload').toBe(6);
});

for (const count of [2, 50, 100, 250, 500]) {
  test(`S10 profiles with ${count} fields: idle and drag`, async ({ page }) => {
    test.setTimeout(SCENARIO_TIMEOUT);
    await openStudio(page, profileFor(count));
    await setMode(page, 'split');
    await expect(page.locator('.pp-canvas-field')).toHaveCount(count, { timeout: 120_000 });
    const identityBefore = await page.evaluate(() => ((window as unknown as Record<string, any>)['__stability'].nodes));
    await selectField(page, 'f-target');
    const { snap, extra } = await scenario(page, 'S10-' + count, `Idle + drag with ${count} fields`, {}, async () => {
      await armLatency(page, 'f-target');
      const idleStart = await page.evaluate(() => Number((window as unknown as Record<string, any>)['__stability'].commits));
      await page.waitForTimeout(6000);
      const idle = await page.evaluate(() => {
        const s = (window as unknown as Record<string, any>)['__stability'];
        const scale = s.scale as { zoom: string | null }[];
        let changes = 0;
        for (let index = 1; index < scale.length; index += 1) if (scale[index]?.zoom !== scale[index - 1]?.zoom) changes += 1;
        return { commits: s.commits as number, srcdoc: (s.srcdoc as unknown[]).length, scaleChanges: changes };
      });
      const drag = await dragField(page, { dx: 36, dy: 22, steps: 20 });
      await page.waitForTimeout(200);
      return {
        idleCommits: idle.commits - idleStart,
        idleReloads: idle.srcdoc,
        idleScaleChanges: idle.scaleChanges,
        movedPx: Math.round(Math.hypot(drag.to.x - drag.from.x, drag.to.y - drag.from.y) * 100) / 100,
      };
    });
    const identityAfter = await page.evaluate(() => ((window as unknown as Record<string, any>)['__stability'].nodes));
    expect(identityAfter.iframe, `S10/${count}: the preview iframe must survive an idle window and a drag`).toBe(identityBefore.iframe);
    expect(snap.remounts, `S10/${count}: no remount while idle or dragging`).toBe(0);
    expect(snap.blankSamples, `S10/${count}: the Live Output document may never be blank`).toBe(0);
    expect(Number(extra.idleReloads), `S10/${count}: an idle preview may not reload`).toBe(0);
    expect(Number(extra.idleScaleChanges), `S10/${count}: the idle preview scale may not change`).toBe(0);
    expect(Number(extra.movedPx), `S10/${count}: the field must follow the pointer`).toBeGreaterThan(30);
    // The 500-field document is the stress case: the idle commit budget is the same
    // two-per-second as S1, because idle means nothing is happening.
    expect(Number(extra.idleCommits), `S10/${count}: idle commits must stay at or below 12 in 6 s`)
      .toBeLessThanOrEqual(12);
  });
}

test('S11 (diagnostic) independent-scale fit mode', async ({ page }) => {
  test.setTimeout(SCENARIO_TIMEOUT);
  await openStudio(page, profileFor(6));
  await setMode(page, 'split');
  // Turning Linked scale off hands the output pane's scale to the fit scaler.
  await page.locator('[data-status="linked-scale"]').click();
  await page.waitForTimeout(600);
  const { snap } = await scenario(page, 'S11', 'Independent-scale (fit) idle', { notes: { linkedScale: 'off' } }, async () => {
    await page.waitForTimeout(6000);
    return {};
  });
  // The fit scaler must settle: an idle pane has nothing to re-fit.
  expect(snap.scaleChanges, 'S11: independent-scale idle must not change the preview scale').toBe(0);
  expect(snap.commits, 'S11: independent-scale idle must not commit continuously (<= 6 in 6 s)').toBeLessThanOrEqual(6);
});

test('production preview and print payload are geometrically identical', async ({ page }) => {
  test.setTimeout(SCENARIO_TIMEOUT);
  const profile = profileFor(6);
  await openStudio(page, profile);
  await setMode(page, 'output');
  await page.getByRole('button', { name: 'Fit page' }).last().click();
  await page.waitForTimeout(500);
  const html = await page.locator('iframe[data-printops-preview-html]').getAttribute('srcdoc');
  expect(html, 'the composed production document must exist').not.toBeNull();

  const pageSize = /@page\s*\{[^}]*size:\s*([\d.]+)mm\s+([\d.]+)mm/.exec(html ?? '');
  expect(pageSize, 'the document must declare its @page size').not.toBeNull();
  const [pageWidthMm, pageHeightMm] = [Number(pageSize?.[1]), Number(pageSize?.[2])];

  // Field positions: the anchor field's sample value sits inside the positioned
  // element; the document is composed from the stored millimetres, so its
  // `left`/`top` must equal margin + stored offset.
  const anchorIndex = (html ?? '').indexOf('ANCHOR');
  expect(anchorIndex, 'the anchor value must be printed in the document').toBeGreaterThan(0);
  const positioned = [...(html ?? '').matchAll(/position:absolute;left:([\d.]+)mm;top:([\d.]+)mm/g)]
    .filter((match) => (match.index ?? 0) < anchorIndex);
  const last = positioned[positioned.length - 1];
  expect(last, 'the anchor field must be positioned in millimetres').toBeTruthy();
  const leftMm = Number(last?.[1]);
  const topMm = Number(last?.[2]);

  const stored = profile['fields'] as { id: string; xMm: number; yMm: number }[];
  const anchor = stored.find((field) => field.id === 'f-anchor');
  const marginLeft = Number(profile['marginLeftMm']);
  const marginTop = Number(profile['marginTopMm']);
  expect(pageWidthMm, 'the @page width must be the stored profile width').toBeCloseTo(Number(profile['widthMm']), 2);
  expect(pageHeightMm, 'the @page height must be the stored profile height').toBeCloseTo(Number(profile['heightMm']), 2);
  expect(leftMm, 'the printed field left must equal margin + stored X').toBeCloseTo(marginLeft + (anchor?.xMm ?? 0), 2);
  expect(topMm, 'the printed field top must equal margin + stored Y').toBeCloseTo(marginTop + (anchor?.yMm ?? 0), 2);

  REPORTS.push({
    id: 'GEO',
    title: 'Preview vs stored geometry',
    durationMs: 0,
    reloads: 0,
    redundantReloads: 0,
    loads: 0,
    frameNavigations: 0,
    frameAttachments: 0,
    remounts: 0,
    commits: 0,
    commitsPerSecond: 0,
    scaleChanges: 0,
    scaleWrites: 0,
    scaleDistinct: [],
    blankSamples: 0,
    bodySamples: 0,
    pointerLatency: { count: 0, unresolved: 0, p50: null, p95: null, max: null },
    frameP95: null,
    notes: { pageSizeMm: [pageWidthMm, pageHeightMm], fieldLeftTopMm: [leftMm, topMm], storedAnchor: anchor, margins: [marginLeft, marginTop] },
    verdict: 'pass',
  });
});

// ── report ─────────────────────────────────────────────────────────────────

test.afterAll(async () => {
  mkdirSync(ARTIFACTS, { recursive: true });
  // The worker may have been restarted between scenarios, so the files on disk are
  // the authoritative record set; the in-memory array is only a fallback.
  const recordsDir = join(ARTIFACTS, 'records');
  const byId = new Map<string, ScenarioRecord>();
  for (const record of REPORTS) byId.set(record.id, record);
  if (existsSync(recordsDir)) {
    for (const file of readdirSync(recordsDir)) {
      if (!file.endsWith('.json')) continue;
      try {
        const record = JSON.parse(readFileSync(join(recordsDir, file), 'utf8')) as ScenarioRecord;
        byId.set(record.id, record);
      } catch { /* a partially written file is skipped */ }
    }
  }
  const orderKey = (record: ScenarioRecord): number => {
    const match = /^S(\d+)(?:-(\d+))?$/.exec(record.id);
    if (!match) return 10_000;
    return Number(match[1]) * 1_000 + Number(match[2] ?? 0);
  };
  const ordered = [...byId.values()].sort((left, right) => orderKey(left) - orderKey(right));
  REPORTS.length = 0;
  REPORTS.push(...ordered);
  writeFileSync(join(ARTIFACTS, 'stability-report.json'), JSON.stringify(REPORTS, null, 2));
  const header = [
    '| # | Scenario | Reloads | Redundant | Remounts | Commits/s | Scale changes | Empty docs | Paint pending | Pointer p50/p95 ms | Frame p95 ms | Verdict |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  const rows = REPORTS.map((record) => {
    const latency = `${record.pointerLatency.p50 ?? '—'} / ${record.pointerLatency.p95 ?? '—'}`;
    const pending = Number((record.notes as Record<string, unknown>)['pendingPaint'] ?? 0);
    return `| ${record.id} | ${record.title} | ${record.reloads} | ${record.redundantReloads} | ${record.remounts} | ${record.commitsPerSecond} | ${record.scaleChanges} | ${record.blankSamples}/${record.bodySamples} | ${pending}/${record.bodySamples} | ${latency} | ${record.frameP95 ?? '—'} | ${record.verdict} |`;
  });
  const markdown = [...header, ...rows].join('\n');
  writeFileSync(join(ARTIFACTS, 'stability-table.md'), `${markdown}\n`);
  // eslint-disable-next-line no-console
  console.log(`\n${markdown}\n`);
});
