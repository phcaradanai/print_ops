import { describe, expect, it } from 'vitest';
import {
  createSseParser,
  reduceActiveJobsByPrinter,
  reducePrinterStatusOverrides,
  type ActivePrinterJob,
} from '../hooks/useLivePrintEvents.js';

describe('useLivePrintEvents parser & reducers', () => {
  it('parses SSE frames across split chunks and ignores keepalive comments', () => {
    const frames: Array<{ event: string; data: string }> = [];
    const parser = createSseParser((frame) => frames.push(frame));

    parser.push(': ping\n\nevent: connected\nda');
    parser.push('ta: {"mode":"sse"}\n\n');
    parser.push('id: evt-1\nevent: JobPrinting\r\ndata: {"eventType":"JobPrinting","jobId":"j1"}\r\n\r\n');
    parser.end();

    expect(frames).toEqual([
      { event: 'connected', data: '{"mode":"sse"}' },
      { event: 'JobPrinting', data: '{"eventType":"JobPrinting","jobId":"j1"}' },
    ]);
  });

  it('tracks active job per printer from dispatch through printing and clears on terminal event', () => {
    let state: Record<string, ActivePrinterJob> = {};

    state = reduceActiveJobsByPrinter(
      state,
      { eventId: '1', eventType: 'JobDispatched', occurredAt: '2026-12-25T09:00:00Z', jobId: 'job-1', printerId: 'p-1' },
      100,
    );
    expect(state['p-1']).toEqual({ jobId: 'job-1', status: 'DISPATCHED', updatedAt: 100 });

    state = reduceActiveJobsByPrinter(
      state,
      { eventId: '2', eventType: 'JobPrinting', occurredAt: '2026-12-25T09:00:01Z', jobId: 'job-1' },
      200,
    );
    expect(state['p-1']).toEqual({ jobId: 'job-1', status: 'PRINTING', updatedAt: 200 });

    // Even a terminal event without printerId clears the matching jobId cleanly.
    state = reduceActiveJobsByPrinter(
      state,
      { eventId: '3', eventType: 'JobSucceeded', occurredAt: '2026-12-25T09:00:02Z', jobId: 'job-1' },
      300,
    );
    expect(state).toEqual({});
  });

  it('clears active job on PrintJobTerminal with UNVERIFIED status', () => {
    let state: Record<string, ActivePrinterJob> = {
      'p-1': { jobId: 'job-2', status: 'PRINTING', updatedAt: 100 },
    };

    state = reduceActiveJobsByPrinter(state, {
      eventId: '4',
      eventType: 'PrintJobTerminal',
      occurredAt: '2026-12-25T09:00:03Z',
      jobId: 'job-2',
      printerId: 'p-1',
      status: 'UNVERIFIED',
    });

    expect(state).toEqual({});
  });

  it('records PrinterStatusObserved overrides by printerId', () => {
    const next = reducePrinterStatusOverrides(
      {},
      {
        eventId: '5',
        eventType: 'PrinterStatusObserved',
        occurredAt: '2026-12-25T09:00:05Z',
        printerId: 'p-1',
        statusCode: 'ONLINE',
        detected: true,
        workOffline: false,
      },
    );

    expect(next['p-1']).toEqual({
      statusCode: 'ONLINE',
      observedAt: '2026-12-25T09:00:05Z',
      detected: true,
      workOffline: false,
      rawState: undefined,
    });
  });
});
