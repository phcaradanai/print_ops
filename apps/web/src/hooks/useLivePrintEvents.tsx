import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { hasSessionToken, openEventsStream } from '../api/client.js';

export type LiveConnectionState = 'connecting' | 'live' | 'fallback';

export interface LivePrintEvent {
  eventId: string;
  eventType: string;
  occurredAt: string;
  jobId?: string;
  printerId?: string;
  printerCode?: string;
  runnerId?: string;
  status?: string;
  statusCode?: string;
  detected?: boolean;
  workOffline?: boolean | null;
  rawState?: string;
  adapterName?: string;
  errorCode?: string;
  errorMessage?: string;
  [key: string]: unknown;
}

export interface ActivePrinterJob {
  jobId: string;
  status: string;
  updatedAt: number;
}

export interface PrinterStatusOverride {
  statusCode: string;
  observedAt: string;
  detected?: boolean;
  workOffline?: boolean | null;
  rawState?: string;
}

export interface LiveEventsContextValue {
  connectionState: LiveConnectionState;
  lastEvent: LivePrintEvent | null;
  activeJobsByPrinter: Record<string, ActivePrinterJob>;
  printerStatusOverrides: Record<string, PrinterStatusOverride>;
  subscribe: (listener: (event: LivePrintEvent) => void) => () => void;
}

const CONTROL_APP = import.meta.env.VITE_CONTROL_APP === 'true';
const BACKOFF_STEPS_MS = [1_000, 2_000, 4_000, 8_000, 15_000] as const;

const ACTIVE_JOB_EVENTS = new Set(['JobDispatched', 'JobStarted', 'JobPrinting']);
const TERMINAL_JOB_EVENTS = new Set([
  'PrintJobTerminal',
  'JobSucceeded',
  'JobFailed',
  'JobTimedOut',
  'JobCancelled',
]);

/**
 * Stateful incremental SSE frame parser supporting split chunks and CRLF/LF.
 */
export function createSseParser(onFrame: (frame: { event: string; data: string }) => void) {
  let buffer = '';
  let eventName = 'message';
  let dataLines: string[] = [];

  const flushFrame = () => {
    if (dataLines.length === 0) {
      eventName = 'message';
      return;
    }
    onFrame({ event: eventName, data: dataLines.join('\n') });
    eventName = 'message';
    dataLines = [];
  };

  const processLine = (rawLine: string) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line === '') {
      flushFrame();
      return;
    }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') eventName = value || 'message';
    else if (field === 'data') dataLines.push(value);
  };

  return {
    push(chunk: string) {
      buffer += chunk;
      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        processLine(buffer.slice(0, newlineIdx));
        buffer = buffer.slice(newlineIdx + 1);
        newlineIdx = buffer.indexOf('\n');
      }
    },
    end() {
      if (buffer.length > 0) {
        processLine(buffer);
        buffer = '';
      }
      flushFrame();
    },
  };
}

/**
 * Pure reducer updating active print-in-progress state per physical printer.
 */
export function reduceActiveJobsByPrinter(
  current: Record<string, ActivePrinterJob>,
  event: LivePrintEvent,
  now = Date.now(),
): Record<string, ActivePrinterJob> {
  if (ACTIVE_JOB_EVENTS.has(event.eventType) && event.jobId) {
    if (event.printerId) {
      return {
        ...current,
        [event.printerId]: {
          jobId: event.jobId,
          status: event.eventType === 'JobPrinting' ? 'PRINTING' : 'DISPATCHED',
          updatedAt: now,
        },
      };
    }
    // `JobPrinting` carries `jobId` without `printerId` — upgrade any matching entry.
    let changed = false;
    const next: Record<string, ActivePrinterJob> = {};
    for (const [printerId, active] of Object.entries(current)) {
      if (active.jobId === event.jobId) {
        changed = true;
        next[printerId] = { ...active, status: 'PRINTING', updatedAt: now };
      } else {
        next[printerId] = active;
      }
    }
    return changed ? next : current;
  }

  if (TERMINAL_JOB_EVENTS.has(event.eventType) && event.jobId) {
    let changed = false;
    const next: Record<string, ActivePrinterJob> = {};
    for (const [printerId, active] of Object.entries(current)) {
      if (active.jobId === event.jobId || (event.printerId && printerId === event.printerId)) {
        changed = true;
        continue;
      }
      next[printerId] = active;
    }
    return changed ? next : current;
  }

  return current;
}

/**
 * Pure reducer tracking live observed printer status overrides from SSE.
 */
export function reducePrinterStatusOverrides(
  current: Record<string, PrinterStatusOverride>,
  event: LivePrintEvent,
): Record<string, PrinterStatusOverride> {
  if (event.eventType !== 'PrinterStatusObserved' || !event.printerId || !event.statusCode) {
    return current;
  }
  return {
    ...current,
    [event.printerId]: {
      statusCode: event.statusCode,
      observedAt: event.occurredAt,
      detected: event.detected,
      workOffline: event.workOffline,
      rawState: event.rawState,
    },
  };
}

const DEFAULT_CONTEXT: LiveEventsContextValue = {
  connectionState: 'fallback',
  lastEvent: null,
  activeJobsByPrinter: {},
  printerStatusOverrides: {},
  subscribe: () => () => {},
};

const LiveEventsContext = createContext<LiveEventsContextValue>(DEFAULT_CONTEXT);

export function LiveEventsProvider({
  children,
  enabled = !CONTROL_APP,
}: {
  children: ReactNode;
  enabled?: boolean;
}) {
  const [connectionState, setConnectionState] = useState<LiveConnectionState>(
    enabled ? 'connecting' : 'fallback',
  );
  const [lastEvent, setLastEvent] = useState<LivePrintEvent | null>(null);
  const [activeJobsByPrinter, setActiveJobsByPrinter] = useState<Record<string, ActivePrinterJob>>({});
  const [printerStatusOverrides, setPrinterStatusOverrides] = useState<Record<string, PrinterStatusOverride>>({});
  const listenersRef = useRef(new Set<(event: LivePrintEvent) => void>());

  const subscribe = useCallback((listener: (event: LivePrintEvent) => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof fetch !== 'function' || !hasSessionToken()) {
      setConnectionState('fallback');
      return;
    }

    let disposed = false;
    let attempt = 0;
    let retryTimer: number | null = null;
    let activeController: AbortController | null = null;

    const clearRetry = () => {
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const scheduleReconnect = () => {
      if (disposed) return;
      clearRetry();
      const delay = BACKOFF_STEPS_MS[Math.min(attempt, BACKOFF_STEPS_MS.length - 1)]!;
      attempt += 1;
      retryTimer = window.setTimeout(() => {
        if (!disposed && !document.hidden) void connect();
      }, delay);
    };

    const handleFrame = (frame: { event: string; data: string }) => {
      if (frame.event === 'connected') {
        attempt = 0;
        setConnectionState('live');
        return;
      }
      try {
        const parsed = JSON.parse(frame.data) as LivePrintEvent;
        if (!parsed || typeof parsed.eventType !== 'string') return;
        setLastEvent(parsed);
        setActiveJobsByPrinter((prev) => reduceActiveJobsByPrinter(prev, parsed));
        setPrinterStatusOverrides((prev) => reducePrinterStatusOverrides(prev, parsed));
        for (const listener of [...listenersRef.current]) {
          try {
            listener(parsed);
          } catch {
            // keep individual UI subscribers isolated
          }
        }
      } catch {
        // ignore malformed JSON frame
      }
    };

    const connect = async () => {
      if (disposed || document.hidden || !hasSessionToken()) return;
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      setConnectionState((prev) => (prev === 'live' ? 'live' : 'connecting'));

      try {
        const res = await openEventsStream(controller.signal);
        if (!res.ok || !res.body) {
          if (!disposed) {
            setConnectionState('fallback');
            if (res.status !== 401 && res.status !== 403) scheduleReconnect();
          }
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        const parser = createSseParser(handleFrame);

        while (!disposed) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) parser.push(decoder.decode(value, { stream: true }));
        }
        parser.end();

        if (!disposed) {
          setConnectionState('fallback');
          scheduleReconnect();
        }
      } catch {
        if (!disposed) {
          setConnectionState('fallback');
          scheduleReconnect();
        }
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        clearRetry();
        activeController?.abort();
        activeController = null;
        return;
      }
      attempt = 0;
      void connect();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    void connect();

    return () => {
      disposed = true;
      clearRetry();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      activeController?.abort();
    };
  }, [enabled]);

  const value = useMemo<LiveEventsContextValue>(
    () => ({
      connectionState,
      lastEvent,
      activeJobsByPrinter,
      printerStatusOverrides,
      subscribe,
    }),
    [connectionState, lastEvent, activeJobsByPrinter, printerStatusOverrides, subscribe],
  );

  return <LiveEventsContext.Provider value={value}>{children}</LiveEventsContext.Provider>;
}

export function useLivePrintEvents(): LiveEventsContextValue {
  return useContext(LiveEventsContext);
}
