import { useLocale } from '../../i18n/index.js';
import type { DeviceListItem } from '../../pages/WebControlDevices.js';
import { Badge } from '../ui/index.js';
import './StationFleetSummary.css';

export function computeFleetStats(devices: readonly DeviceListItem[]) {
  let onlineReady = 0;
  let printingNow = 0;
  let needsAttention = 0;

  for (const dev of devices) {
    if (dev.connectionState === 'ONLINE') onlineReady += 1;
    if (dev.printState === 'PRINTING') printingNow += 1;
    if (
      dev.hasUpdateAvailable
      || dev.connectionState !== 'ONLINE'
      || dev.printState === 'ERROR'
      || ['ROLLBACK_FAILED', 'RECOVERY_REQUIRED'].includes(dev.otaState)
    ) {
      needsAttention += 1;
    }
  }

  return {
    total: devices.length,
    onlineReady,
    printingNow,
    needsAttention,
  };
}

export function ledToneClass(connectionState: DeviceListItem['connectionState']): string {
  if (connectionState === 'ONLINE') return 'ok';
  if (connectionState === 'STALE') return 'busy';
  return 'down';
}

export function StationFleetSummary({
  devices,
  filteredDevices,
  onSelectDevice,
}: {
  devices: readonly DeviceListItem[];
  filteredDevices: readonly DeviceListItem[];
  onSelectDevice: (deviceId: string) => void;
}) {
  const { t } = useLocale();
  if (devices.length === 0) return null;

  const stats = computeFleetStats(devices);
  const cards = filteredDevices.slice(0, 6);

  return (
    <>
      <section className="wc-fleet-summary" aria-label={t('control.devices.fleet.title')}>
        <div className="wc-fleet-stat wc-fleet-stat--obsidian">
          <span className="wc-fleet-stat__label">{t('control.devices.fleet.totalStations')}</span>
          <strong className="wc-fleet-stat__value">{stats.total}</strong>
        </div>
        <div className="wc-fleet-stat wc-fleet-stat--ok">
          <span className="wc-fleet-stat__label">{t('control.devices.fleet.onlineReady')}</span>
          <strong className="wc-fleet-stat__value">{stats.onlineReady}</strong>
        </div>
        <div className="wc-fleet-stat">
          <span className="wc-fleet-stat__label">{t('control.devices.fleet.printingNow')}</span>
          <strong className="wc-fleet-stat__value">{stats.printingNow}</strong>
        </div>
        <div className={`wc-fleet-stat${stats.needsAttention > 0 ? ' wc-fleet-stat--warn' : ''}`}>
          <span className="wc-fleet-stat__label">{t('control.devices.fleet.needsAttention')}</span>
          <strong className="wc-fleet-stat__value">{stats.needsAttention}</strong>
        </div>
      </section>

      {cards.length > 0 && (
        <section className="wc-fleet-cards" aria-label={t('control.devices.fleet.title')}>
          <h2 className="wc-fleet-cards__title">{t('control.devices.fleet.title')}</h2>
          <div className="wc-fleet-cards__grid">
            {cards.map((dev) => {
              const led = ledToneClass(dev.connectionState);
              return (
                <button
                  key={dev.deviceId}
                  type="button"
                  className="wc-fleet-card"
                  onClick={() => onSelectDevice(dev.deviceId)}
                >
                  <div className="wc-fleet-card__head">
                    <span className="wc-fleet-card__identity">
                      <span className={`wc-fleet-card__led wc-fleet-card__led--${led}`} aria-hidden="true" />
                      <span className="wc-fleet-card__name">{dev.displayName || dev.hostname}</span>
                    </span>
                    <Badge tone="neutral">{dev.siteId}</Badge>
                  </div>
                  <div className="wc-fleet-card__meta">
                    {`v${dev.appVersion} · ${dev.printState} · ${dev.otaState}`}
                  </div>
                  <div className="wc-fleet-card__foot">
                    {dev.hasUpdateAvailable ? (
                      <Badge tone="warning">{t('control.devices.fleet.updateReady')}</Badge>
                    ) : (
                      <Badge tone={led === 'ok' ? 'success' : led === 'busy' ? 'warning' : 'danger'}>
                        {dev.connectionState}
                      </Badge>
                    )}
                    <span className="wc-fleet-card__cta">{t('control.devices.fleet.openStation')}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}
