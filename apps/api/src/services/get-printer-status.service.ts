import type {
  EventBusPort,
  PrinterRepositoryPort,
  PrinterStatus,
} from '@printerops/domain';
import type { AdapterRegistry } from '@printerops/adapters';
import { generateId, NotFoundError } from '@printerops/shared';

export class GetPrinterStatusService {
  constructor(
    private printers: PrinterRepositoryPort,
    private registry: AdapterRegistry,
    private events?: EventBusPort,
  ) {}

  async execute(printerId: string): Promise<PrinterStatus> {
    const printer = await this.printers.findById(printerId);
    if (!printer) throw new NotFoundError('Printer', printerId);

    const adapter = this.registry.getAdapterForPrinter(printer);
    // Metadata gives the adapter what it needs to reach a real status channel
    // (snmpHost/snmpCommunity, declared language, name/model).
    const status = await adapter.getStatus(printer.connectionUri, {
      ...printer.metadata,
      printerName: printer.name,
      printerCode: printer.code,
    });

    await this.printers.update(printerId, { status });
    if (this.events) {
      const eventId = generateId();
      void this.events.publish({
        eventId,
        eventType: 'PrinterStatusObserved',
        traceId: eventId,
        correlationId: printerId,
        occurredAt: new Date(),
        printerId,
        printerCode: printer.code,
        statusCode: status.code,
        detected: status.detected,
        workOffline: status.workOffline,
        rawState: status.rawState,
      });
    }
    return status;
  }
}
