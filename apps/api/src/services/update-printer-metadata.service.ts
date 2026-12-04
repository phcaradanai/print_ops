import type {
  AuditRepositoryPort,
  Printer,
  PrinterRepositoryPort,
} from '@printerops/domain';
import { generateTraceId, NotFoundError } from '@printerops/shared';

/** Native printer languages the direct TCP path can encode, or `null` to clear the declaration. */
export type PrinterLanguage = 'zpl' | 'tspl' | 'escpos';

export interface UpdatePrinterMetadataInput {
  language?: PrinterLanguage | null;
  languageProbe?: boolean;
}

/**
 * Edit printer metadata the print path depends on, without touching
 * discovery-owned keys (runnerId, localPrinterName, discoveryAttributes, ...).
 *
 * The repositories replace `metadata` wholesale, so the patch is merged onto
 * the stored record here and the full object is written back.
 */
export class UpdatePrinterMetadataService {
  constructor(
    private printers: PrinterRepositoryPort,
    private audit: AuditRepositoryPort
  ) {}

  async execute(printerId: string, patch: UpdatePrinterMetadataInput, actorId: string): Promise<Printer> {
    const printer = await this.printers.findById(printerId);
    if (!printer) throw new NotFoundError('Printer', printerId);

    const metadata: Record<string, unknown> = { ...printer.metadata };

    if ('language' in patch) {
      if (patch.language === null) delete metadata['language'];
      else metadata['language'] = patch.language;
    }
    if ('languageProbe' in patch) {
      if (patch.languageProbe) metadata['languageProbe'] = true;
      else delete metadata['languageProbe'];
    }

    // `changedKeys` walks the union of both key sets, so a deletion counts as a
    // change too; without it a clear would be mistaken for a no-op write.
    if (changedKeys(printer.metadata, metadata).length === 0) {
      return printer;
    }

    const updated = await this.printers.update(printer.id, { metadata });

    const traceId = generateTraceId();
    await this.audit.create({
      traceId,
      action: 'printer.updated',
      actorId,
      resourceType: 'printer',
      resourceId: printer.id,
      before: printer as unknown as Record<string, unknown>,
      after: updated as unknown as Record<string, unknown>,
      metadata: {
        changedKeys: changedKeys(printer.metadata, updated.metadata),
        language: updated.metadata['language'] ?? null,
        languageProbe: updated.metadata['languageProbe'] === true,
      },
    });

    return updated;
  }
}

/** Metadata keys whose value appeared, disappeared, or changed between records. */
function changedKeys(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...names].filter((key) => before[key] !== after[key]);
}
