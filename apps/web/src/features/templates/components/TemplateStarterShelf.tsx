import { useMemo } from 'react';
import { useLocale } from '../../../i18n/index.js';
import { SpatialStatStrip } from '../../../components/spatial/index.js';
import { Badge, Button, Stack } from '../../../components/ui/index.js';
import { useTemplateWorkspace } from '../hooks/useTemplateWorkspace.js';
import './TemplateStarterShelf.css';

interface StarterBlueprint {
  id: 'pharm' | 'barcode' | 'receipt';
  templateCode: string;
  engine: 'HTML' | 'ZPL';
  titleKey: string;
  descKey: string;
  content: string;
}

const STARTER_BLUEPRINTS: readonly StarterBlueprint[] = [
  {
    id: 'pharm',
    templateCode: 'PHARM_LABEL_STARTER',
    engine: 'HTML',
    titleKey: 'page.templates.starter.pharmLabelTitle',
    descKey: 'page.templates.starter.pharmLabelDesc',
    content: [
      '<div style="font-family:sans-serif;padding:4px;">',
      '  <strong>{{patient_name}}</strong> <span>({{hn}})</span>',
      '  <div style="margin-top:4px;">{{drug_name}}</div>',
      '  <div style="margin-top:6px;">{{barcode:rx_code}}</div>',
      '</div>',
    ].join('\n'),
  },
  {
    id: 'barcode',
    templateCode: 'ZPL_BARCODE_STARTER',
    engine: 'ZPL',
    titleKey: 'page.templates.starter.barcodeStickerTitle',
    descKey: 'page.templates.starter.barcodeStickerDesc',
    content: [
      '^XA',
      '^FO24,20^A0N,26,26^FD{{label}}^FS',
      '^FO24,64^BY2^BCN,64,Y,N,N^FD{{barcode}}^FS',
      '^XZ',
    ].join('\n'),
  },
  {
    id: 'receipt',
    templateCode: 'RECEIPT_SLIP_STARTER',
    engine: 'HTML',
    titleKey: 'page.templates.starter.receiptSlipTitle',
    descKey: 'page.templates.starter.receiptSlipDesc',
    content: [
      '<div style="font-family:sans-serif;padding:6px;">',
      '  <strong>PrintOps Clinic</strong>',
      '  <hr />',
      '  <div>Queue: {{seq}}</div>',
      '  <div>Name: {{label}}</div>',
      '  <div>Time: {{date}} {{time}}</div>',
      '</div>',
    ].join('\n'),
  },
];

function StarterGraphic({ kind }: { kind: StarterBlueprint['id'] }) {
  if (kind === 'barcode') {
    return (
      <svg className="tpl-starter-card__svg" viewBox="0 0 130 78" aria-hidden="true">
        <rect x="12" y="10" width="106" height="58" rx="6" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
        <rect x="22" y="18" width="54" height="6" rx="3" fill="#0f172a" />
        <rect x="22" y="32" width="4" height="22" fill="#1e293b" />
        <rect x="29" y="32" width="2" height="22" fill="#1e293b" />
        <rect x="34" y="32" width="6" height="22" fill="#1e293b" />
        <rect x="44" y="32" width="3" height="22" fill="#1e293b" />
        <rect x="50" y="32" width="5" height="22" fill="#1e293b" />
        <rect x="58" y="32" width="2" height="22" fill="#1e293b" />
        <rect x="64" y="32" width="6" height="22" fill="#1e293b" />
        <rect x="74" y="32" width="3" height="22" fill="#1e293b" />
        <rect x="81" y="32" width="5" height="22" fill="#1e293b" />
        <rect x="90" y="32" width="3" height="22" fill="#1e293b" />
        <rect x="97" y="32" width="6" height="22" fill="#1e293b" />
      </svg>
    );
  }
  if (kind === 'receipt') {
    return (
      <svg className="tpl-starter-card__svg" viewBox="0 0 130 78" aria-hidden="true">
        <path d="M28 6h74v64l-6-4-7 4-6-4-7 4-6-4-7 4-6-4-7 4-6-4-6 4V6z" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
        <rect x="42" y="14" width="46" height="6" rx="3" fill="#0f172a" />
        <line x1="38" y1="26" x2="92" y2="26" stroke="#cbd5e1" strokeDasharray="3 2" strokeWidth="1.5" />
        <rect x="38" y="33" width="38" height="5" rx="2" fill="#475569" />
        <rect x="80" y="33" width="12" height="5" rx="2" fill="#0e7490" />
        <rect x="38" y="44" width="32" height="5" rx="2" fill="#94a3b8" />
        <rect x="78" y="44" width="14" height="5" rx="2" fill="#0f172a" />
      </svg>
    );
  }
  return (
    <svg className="tpl-starter-card__svg" viewBox="0 0 130 78" aria-hidden="true">
      <rect x="8" y="8" width="114" height="62" rx="8" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
      <rect x="18" y="16" width="52" height="6" rx="3" fill="#0f172a" />
      <rect x="76" y="16" width="36" height="6" rx="3" fill="#0e7490" opacity="0.25" />
      <rect x="18" y="28" width="84" height="5" rx="2" fill="#475569" />
      <rect x="18" y="38" width="66" height="5" rx="2" fill="#94a3b8" />
      <rect x="18" y="50" width="94" height="12" rx="3" fill="#e2e8f0" />
      <rect x="22" y="53" width="4" height="6" fill="#1e293b" />
      <rect x="29" y="53" width="6" height="6" fill="#1e293b" />
      <rect x="38" y="53" width="3" height="6" fill="#1e293b" />
      <rect x="44" y="53" width="5" height="6" fill="#1e293b" />
    </svg>
  );
}

export function TemplateStarterShelf() {
  const { t } = useLocale();
  const { templates, permissions, newTemplateFromPreset } = useTemplateWorkspace();

  const stats = useMemo(() => {
    const published = templates.filter((tpl) => tpl.status === 'PUBLISHED').length;
    const drafts = templates.filter((tpl) => tpl.status === 'DRAFT').length;
    const engines = new Set(templates.map((tpl) => tpl.engine)).size;
    return [
      { label: t('page.templates.starter.total'), value: templates.length, tone: 'obsidian' as const },
      { label: t('page.templates.starter.published'), value: published, tone: 'ok' as const },
      { label: t('page.templates.starter.draft'), value: drafts, tone: drafts > 0 ? ('warn' as const) : ('neutral' as const) },
      { label: t('page.templates.starter.engines'), value: engines, tone: 'info' as const },
    ];
  }, [templates, t]);

  const permissionHint = t('permission.disabledHint');

  return (
    <Stack gap="lg">
      <SpatialStatStrip label={t('page.templates.starter.title')} items={stats} />

      <div className="tpl-starter-shelf" role="region" aria-label={t('page.templates.starter.title')}>
        <div className="tpl-starter-shelf__head">
          <div>
            <h2 className="tpl-starter-shelf__title">{t('page.templates.starter.title')}</h2>
            <p className="tpl-starter-shelf__subtitle">{t('page.templates.starter.subtitle')}</p>
          </div>
        </div>

        <div className="tpl-starter-grid">
          {STARTER_BLUEPRINTS.map((bp) => {
            const title = t(bp.titleKey);
            return (
              <div key={bp.id} className="tpl-starter-card">
                <div className="tpl-starter-card__preview">
                  <StarterGraphic kind={bp.id} />
                </div>
                <div className="tpl-starter-card__meta">
                  <Badge tone={bp.engine === 'ZPL' ? 'info' : 'neutral'}>{bp.engine}</Badge>
                </div>
                <h3 className="tpl-starter-card__title">{title}</h3>
                <p className="tpl-starter-card__desc">{t(bp.descKey)}</p>
                <div className="tpl-starter-card__action">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!permissions.canCreate}
                    title={permissions.canCreate ? undefined : permissionHint}
                    onClick={() =>
                      newTemplateFromPreset({
                        templateCode: bp.templateCode,
                        name: title,
                        engine: bp.engine,
                        content: bp.content,
                      })
                    }
                  >
                    {t('page.templates.starter.useStarter')}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Stack>
  );
}
