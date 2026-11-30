import type { PrintCommand, PrinterCapability, PrinterStatus } from '../models/printer.js';

export interface PrinterAdapterResult {
  success: boolean;
  jobId?: string;
  message?: string;
  errorCode?: string;
  raw?: unknown;
}

export interface QueueEntry {
  jobId: string;
  status: string;
  position: number;
  submittedAt: Date;
}

/**
 * Extra context for a test print.
 *
 * A raw transport (TCP 9100, IPP without a PPD) has to choose a native command
 * language for the test page, and the only hints available are the printer's
 * name/code/model. Real jobs do not need this: they arrive already rendered.
 */
export interface PrintTestPageContext {
  printerName?: string;
  printerCode?: string;
  metadata?: Record<string, unknown>;
}

export interface PrinterAdapterPort {
  readonly protocol: string;
  readonly adapterName: string;

  detect(connectionUri: string): Promise<boolean>;
  /**
   * `metadata` carries the printer's own metadata (SNMP hints, declared
   * language, name/model) when the caller has it. Adapters that can use it to
   * read a real device status channel should; it stays optional so status can
   * still be queried from a bare URI.
   */
  getStatus(connectionUri: string, metadata?: Record<string, unknown>): Promise<PrinterStatus>;
  getCapabilities(connectionUri: string): Promise<PrinterCapability>;
  executeCommand(command: PrintCommand): Promise<PrinterAdapterResult>;
  printTestPage(
    connectionUri: string,
    printerId: string,
    context?: PrintTestPageContext,
  ): Promise<PrinterAdapterResult>;
  listQueue(connectionUri: string): Promise<QueueEntry[]>;
  cancelJob(connectionUri: string, jobId: string): Promise<PrinterAdapterResult>;
}
