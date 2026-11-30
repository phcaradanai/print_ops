import type { PrinterAdapterPort, Printer } from '@printerops/domain';

/**
 * Protocol aliases that must resolve to the same adapter.
 *
 * Discovery, the dashboard and older integrations do not agree on how to spell
 * the same transport (`raw-tcp-9100`, `raw_tcp_9100`, `rawtcp`, `socket://…`),
 * and a mismatch surfaces as a 500 "No adapter registered for protocol" on a
 * printer that is perfectly reachable. Normalisation plus this table makes the
 * spelling irrelevant.
 */
const PROTOCOL_ALIASES: Record<string, string> = {
  rawtcp9100: 'raw_tcp_9100',
  rawtcp: 'raw_tcp_9100',
  rawtcp9100port: 'raw_tcp_9100',
  tcp: 'raw_tcp_9100',
  tcp9100: 'raw_tcp_9100',
  socket: 'raw_tcp_9100',
  raw_tcp: 'raw_tcp_9100',
  raw: 'raw_tcp_9100',
  winspool: 'windows_spooler',
  windowsspooler: 'windows_spooler',
};

/**
 * `RAW-TCP-9100`, `raw tcp 9100`, `raw_tcp_9100` and a `socket://…` URI all
 * become `raw_tcp_9100`.
 */
export function canonicalProtocol(protocol: string): string {
  let value = (protocol ?? '').trim().toLowerCase();
  const schemeEnd = value.indexOf('://');
  if (schemeEnd > 0) value = value.slice(0, schemeEnd);
  const normalized = value.replace(/[\s-]+/g, '_').replace(/_+/g, '_');
  if (!normalized) return normalized;
  return PROTOCOL_ALIASES[normalized.replace(/_/g, '')] ?? PROTOCOL_ALIASES[normalized] ?? normalized;
}

export class AdapterRegistry {
  private adapters = new Map<string, PrinterAdapterPort>();

  registerAdapter(adapter: PrinterAdapterPort): void {
    this.adapters.set(canonicalProtocol(adapter.protocol), adapter);
  }

  getAdapterByProtocol(protocol: string): PrinterAdapterPort {
    const canonical = canonicalProtocol(protocol);
    const adapter = this.adapters.get(canonical);
    if (!adapter) {
      // Name what is registered: the previous message ("No adapter registered for
      // protocol: x") gave an operator nothing to act on.
      const registered = this.listAdapters().map((entry) => entry.protocol).join(', ') || '(none)';
      throw new Error(
        `No adapter registered for protocol: ${protocol} (canonical: ${canonical}). Registered: ${registered}`,
      );
    }
    return adapter;
  }

  getAdapterForPrinter(printer: Printer): PrinterAdapterPort {
    return this.getAdapterByProtocol(printer.protocol);
  }

  listAdapters(): Array<{ protocol: string; adapterName: string }> {
    return Array.from(this.adapters.values()).map((a) => ({
      protocol: canonicalProtocol(a.protocol),
      adapterName: a.adapterName,
    }));
  }

  hasAdapter(protocol: string): boolean {
    return this.adapters.has(canonicalProtocol(protocol));
  }
}
