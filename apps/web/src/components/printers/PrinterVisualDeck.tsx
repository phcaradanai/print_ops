import { Link } from 'react-router-dom';
import { useLocale } from '../../i18n/index.js';
import { useLivePrintEvents } from '../../hooks/useLivePrintEvents.js';
import { PrinterHardwareVisual } from '../hardware/index.js';
import { Badge, StatusIndicator } from '../ui/index.js';
import './PrinterVisualDeck.css';

export interface PrinterDeckItem {
  id: string;
  code: string;
  name: string;
  location?: string;
  protocol: string;
  isActive: boolean;
  status?: { code?: string | null; checkedAt?: string | null };
  metadata?: Record<string, unknown>;
}

export function PrinterVisualDeck({ printers }: { printers: PrinterDeckItem[] }) {
  const { t } = useLocale();
  const { activeJobsByPrinter, printerStatusOverrides } = useLivePrintEvents();

  if (printers.length === 0) return null;

  return (
    <section className="printer-deck" aria-label={t('page.printers.deck.title')}>
      <div className="printer-deck__head">
        <div>
          <h2 className="printer-deck__title">{t('page.printers.deck.title')}</h2>
          <p className="printer-deck__subtitle">{t('page.printers.deck.subtitle')}</p>
        </div>
      </div>

      <div className="printer-deck__grid">
        {printers.map((p) => {
          const override = printerStatusOverrides[p.id];
          const condition = override?.statusCode ?? p.status?.code ?? (p.isActive ? 'ONLINE' : 'OFFLINE');
          const activeJob = activeJobsByPrinter[p.id] ?? null;
          const language = String(p.metadata?.['language'] ?? p.metadata?.['commandLanguage'] ?? '');
          const model = String(p.metadata?.['model'] ?? '');

          return (
            <Link key={p.id} to={`/printers/${p.id}`} className="printer-deck__card">
              <PrinterHardwareVisual
                compact
                inference={{
                  protocol: p.protocol,
                  language,
                  model,
                  name: p.name || p.code,
                }}
                condition={condition}
                activeJob={activeJob}
              />

              <div>
                <h3 className="printer-deck__name" title={p.name}>{p.name}</h3>
                <div className="printer-deck__meta" title={p.location || p.code}>
                  {p.location ? `${p.location} · ${p.code}` : p.code}
                </div>
              </div>

              <div className="printer-deck__foot">
                <Badge tone="neutral">{p.protocol}</Badge>
                <StatusIndicator condition={condition} />
              </div>
              <span className="printer-deck__cta">{t('page.printers.deck.openDetail')} →</span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
