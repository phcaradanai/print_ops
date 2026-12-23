/**
 * Geometry inspector: one field's design, paper and printer-dot numbers.
 *
 * The panel exists so an operator can explain a print without guessing. It
 * renders the pure `resolveFieldOutputGeometry` result - the same shared matrix
 * and the same once-rounded dots every transport uses - and says which parts of
 * the transformation produced those numbers, so a label that lands somewhere
 * unexpected can be traced to a margin, a turn, a fit scale or the printer's
 * calibration instead of being re-designed blindly.
 *
 * It is presentational only: no fetching, no state, no new stylesheet. Every
 * number is millimetres to 0.01 mm or whole printer dots, and every label is
 * translated.
 */

import { useMemo, type ReactNode } from 'react';
import {
  Alert,
  Badge,
  Divider,
  Grid,
  Inline,
  Panel,
  Stack,
  Text,
  type BadgeTone,
} from '../../../components/ui/index.js';
import { useLocale } from '../../../i18n/index.js';
import type { DynamicField, PaperForm } from '../model/types.js';
import {
  resolveFieldOutputGeometry,
  type ClipSide,
  type FieldGeometryNote,
  type FieldPrintableStatus,
} from '../model/outputGeometry.js';
import { perfBegin, perfEnd } from '../model/perfTrace.js';

export interface GeometryInspectorProps {
  form: PaperForm;
  field: DynamicField | null;
  calibration?: { xOffsetDots: number; yOffsetDots: number };
  policy?: 'actual' | 'rotate-media' | 'fit' | 'crop';
  className?: string;
}

const LABELS = {
  title: 'page.paperProfiles.geometryInspector.title',
  description: 'page.paperProfiles.geometryInspector.description',
  empty: 'page.paperProfiles.geometryInspector.empty',
  field: 'page.paperProfiles.geometryInspector.field',
  design: 'page.paperProfiles.geometryInspector.design',
  output: 'page.paperProfiles.geometryInspector.output',
  dots: 'page.paperProfiles.geometryInspector.dots',
  transform: 'page.paperProfiles.geometryInspector.transform',
  status: 'page.paperProfiles.geometryInspector.status',
  x: 'page.paperProfiles.geometryInspector.x',
  y: 'page.paperProfiles.geometryInspector.y',
  width: 'page.paperProfiles.geometryInspector.width',
  height: 'page.paperProfiles.geometryInspector.height',
  effectiveScale: 'page.paperProfiles.geometryInspector.effectiveScale',
  rotation: 'page.paperProfiles.geometryInspector.rotation',
  fieldRotation: 'page.paperProfiles.geometryInspector.fieldRotation',
  flipHorizontal: 'page.paperProfiles.geometryInspector.flipHorizontal',
  flipVertical: 'page.paperProfiles.geometryInspector.flipVertical',
  flipOn: 'page.paperProfiles.geometryInspector.flipOn',
  flipOff: 'page.paperProfiles.geometryInspector.flipOff',
  inside: 'page.paperProfiles.geometryInspector.inside',
  outsidePrintable: 'page.paperProfiles.geometryInspector.outsidePrintable',
  outsidePage: 'page.paperProfiles.geometryInspector.outsidePage',
  clipped: 'page.paperProfiles.geometryInspector.clipped',
  notClipped: 'page.paperProfiles.geometryInspector.notClipped',
  clippedSides: 'page.paperProfiles.geometryInspector.clippedSides',
  overflow: 'page.paperProfiles.geometryInspector.overflow',
  notes: 'page.paperProfiles.geometryInspector.notes',
  unitMm: 'page.paperProfiles.geometryInspector.unitMm',
  sideLeft: 'page.paperProfiles.geometryInspector.sideLeft',
  sideRight: 'page.paperProfiles.geometryInspector.sideRight',
  sideTop: 'page.paperProfiles.geometryInspector.sideTop',
  sideBottom: 'page.paperProfiles.geometryInspector.sideBottom',
  warningTitle: 'page.paperProfiles.geometryInspector.warningTitle',
  warningOutsidePage: 'page.paperProfiles.geometryInspector.warningOutsidePage',
  warningOutsidePrintable: 'page.paperProfiles.geometryInspector.warningOutsidePrintable',
  warningClipped: 'page.paperProfiles.geometryInspector.warningClipped',
} as const;

const STATUS_LABEL: Record<FieldPrintableStatus, string> = {
  inside: LABELS.inside,
  'outside-printable': LABELS.outsidePrintable,
  'outside-page': LABELS.outsidePage,
};

const STATUS_TONE: Record<FieldPrintableStatus, BadgeTone> = {
  inside: 'success',
  'outside-printable': 'warning',
  'outside-page': 'danger',
};

const SIDE_LABEL: Record<ClipSide, string> = {
  left: LABELS.sideLeft,
  right: LABELS.sideRight,
  top: LABELS.sideTop,
  bottom: LABELS.sideBottom,
};

const NOTE_LABEL: Record<FieldGeometryNote, string> = {
  'media-invalid': 'page.paperProfiles.geometryInspector.note.mediaInvalid',
  'printable-empty': 'page.paperProfiles.geometryInspector.note.printableEmpty',
  'orientation-swapped': 'page.paperProfiles.geometryInspector.note.orientationSwapped',
  'multi-column-cell': 'page.paperProfiles.geometryInspector.note.multiColumnCell',
  'identity-transform': 'page.paperProfiles.geometryInspector.note.identityTransform',
  'quarter-turn': 'page.paperProfiles.geometryInspector.note.quarterTurn',
  'half-turn': 'page.paperProfiles.geometryInspector.note.halfTurn',
  'flip-horizontal': 'page.paperProfiles.geometryInspector.note.flipHorizontal',
  'flip-vertical': 'page.paperProfiles.geometryInspector.note.flipVertical',
  'scale-applied': 'page.paperProfiles.geometryInspector.note.scaleApplied',
  'calibration-applied': 'page.paperProfiles.geometryInspector.note.calibrationApplied',
  'field-turn': 'page.paperProfiles.geometryInspector.note.fieldTurn',
  'size-from-display-width': 'page.paperProfiles.geometryInspector.note.sizeFromDisplayWidth',
  'size-from-measured-text': 'page.paperProfiles.geometryInspector.note.sizeFromMeasuredText',
  'size-from-default-box': 'page.paperProfiles.geometryInspector.note.sizeFromDefaultBox',
  'outside-page': 'page.paperProfiles.geometryInspector.note.outsidePage',
  'outside-printable': 'page.paperProfiles.geometryInspector.note.outsidePrintable',
  'overflows-left': 'page.paperProfiles.geometryInspector.note.overflowsLeft',
  'overflows-right': 'page.paperProfiles.geometryInspector.note.overflowsRight',
  'overflows-top': 'page.paperProfiles.geometryInspector.note.overflowsTop',
  'overflows-bottom': 'page.paperProfiles.geometryInspector.note.overflowsBottom',
};

/** A geometry problem the operator can act on, not a silent number. */
function noteTone(note: FieldGeometryNote): BadgeTone {
  if (
    note === 'outside-page'
    || note === 'outside-printable'
    || note === 'media-invalid'
    || note === 'printable-empty'
    || note === 'scale-applied'
    || note.startsWith('overflows-')
  ) {
    return 'warning';
  }
  return 'neutral';
}

/** Millimetres read to 0.01 mm - the precision a printed measurement can show. */
function formatMm(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return (Math.abs(safe) < 0.005 ? 0 : safe).toFixed(2);
}

/** Printer dots are whole; a fraction of an addressable dot is never printed. */
function formatDots(value: number): string {
  const rounded = Math.round(Number.isFinite(value) ? value : 0);
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

/** A fit-scaled page prints at a whole-number percentage of the design. */
function formatPercent(scale: number): string {
  const safe = Number.isFinite(scale) ? scale : 1;
  return String(Math.round(safe * 100)) + '%';
}

function warningMessageKey(status: FieldPrintableStatus): string {
  if (status === 'outside-page') return LABELS.warningOutsidePage;
  if (status === 'outside-printable') return LABELS.warningOutsidePrintable;
  return LABELS.warningClipped;
}

function Metric({ label, value, mono = true }: { label: string; value: string; mono?: boolean }) {
  return (
    <Stack gap="xs">
      <Text size="label" tone="muted">{label}</Text>
      <Text mono={mono} nowrap>{value}</Text>
    </Stack>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Stack gap="sm">
      <Text as="h3" size="body" weight="semibold" tone="strong">{title}</Text>
      {children}
    </Stack>
  );
}

export function GeometryInspector({
  form,
  field,
  calibration,
  policy,
  className,
}: GeometryInspectorProps): JSX.Element {
  const __ppRenderStart = perfBegin('GeometryInspector');
  const { t } = useLocale();
  const geometry = useMemo(
    () => (field ? resolveFieldOutputGeometry(form, field, { calibration, policy }) : null),
    [form, field, calibration, policy],
  );

  if (!field || !geometry) {
    const __ppEmptyTree = (
      <Panel className={className} title={t(LABELS.title)} description={t(LABELS.description)}>
        <Text tone="muted">{t(LABELS.empty)}</Text>
      </Panel>
    );
    perfEnd('GeometryInspector', __ppRenderStart);
    return __ppEmptyTree;
  }

  const status = geometry.printableStatus;
  const clipped = geometry.clipping.clipped;
  const warning = status !== 'inside' || clipped;
  const clippedSides = geometry.clipping.sides.map((side) => t(SIDE_LABEL[side])).join(' · ');

  const __ppTree = (
    <Panel className={className} title={t(LABELS.title)} description={t(LABELS.description)}>
      <Stack gap="lg">
        <Inline gap="sm">
          <Text size="label" tone="muted">{t(LABELS.field)}</Text>
          <Text weight="medium">{field.label || field.key || t('page.paperProfiles.untitledField')}</Text>
        </Inline>

        <Divider />

        <Section title={t(LABELS.design)}>
          <Grid columns={2} gap="sm">
            <Metric label={t(LABELS.x)} value={formatMm(geometry.design.xMm)} />
            <Metric label={t(LABELS.y)} value={formatMm(geometry.design.yMm)} />
            <Metric label={t(LABELS.width)} value={formatMm(geometry.design.widthMm)} />
            <Metric label={t(LABELS.height)} value={formatMm(geometry.design.heightMm)} />
          </Grid>
        </Section>

        <Divider />

        <Section title={t(LABELS.output)}>
          <Grid columns={2} gap="sm">
            <Metric label={t(LABELS.x)} value={formatMm(geometry.output.xMm)} />
            <Metric label={t(LABELS.y)} value={formatMm(geometry.output.yMm)} />
            <Metric label={t(LABELS.width)} value={formatMm(geometry.output.widthMm)} />
            <Metric label={t(LABELS.height)} value={formatMm(geometry.output.heightMm)} />
            <Metric label={t(LABELS.effectiveScale)} value={formatPercent(geometry.effectiveScale)} mono={false} />
          </Grid>
        </Section>

        <Divider />

        <Section title={t(LABELS.dots)}>
          <Grid columns={2} gap="sm">
            <Metric label={t(LABELS.x)} value={formatDots(geometry.dots.xDots)} />
            <Metric label={t(LABELS.y)} value={formatDots(geometry.dots.yDots)} />
            <Metric label={t(LABELS.width)} value={formatDots(geometry.dots.widthDots)} />
            <Metric label={t(LABELS.height)} value={formatDots(geometry.dots.heightDots)} />
          </Grid>
        </Section>

        <Divider />

        <Section title={t(LABELS.transform)}>
          <Grid columns={2} gap="sm">
            <Metric label={t(LABELS.rotation)} value={String(geometry.transform.rotation) + '°'} />
            {/* The field's own turn, next to the paper's: together they explain the
                output numbers above, which already include both. */}
            <Metric label={t(LABELS.fieldRotation)} value={String(geometry.fieldRotation) + '°'} />
            <Metric
              label={t(LABELS.flipHorizontal)}
              value={t(geometry.transform.flipHorizontal ? LABELS.flipOn : LABELS.flipOff)}
              mono={false}
            />
            <Metric
              label={t(LABELS.flipVertical)}
              value={t(geometry.transform.flipVertical ? LABELS.flipOn : LABELS.flipOff)}
              mono={false}
            />
          </Grid>
        </Section>

        <Divider />

        <Section title={t(LABELS.status)}>
          <Inline gap="sm">
            <Badge tone={STATUS_TONE[status]}>{t(STATUS_LABEL[status])}</Badge>
            <Badge tone={clipped ? 'danger' : 'success'}>
              {t(clipped ? LABELS.clipped : LABELS.notClipped)}
            </Badge>
          </Inline>

          {clipped && (
            <Grid columns={2} gap="sm">
              <Metric label={t(LABELS.clippedSides)} value={clippedSides} mono={false} />
              <Metric
                label={t(LABELS.overflow)}
                value={formatMm(geometry.clipping.overflowMm) + ' ' + t(LABELS.unitMm)}
                mono={false}
              />
            </Grid>
          )}

          {geometry.notes.length > 0 && (
            <Stack gap="xs">
              <Text size="label" tone="muted">{t(LABELS.notes)}</Text>
              <Inline gap="xs">
                {geometry.notes.map((note) => (
                  <Badge key={note} tone={noteTone(note)} title={note}>
                    {t(NOTE_LABEL[note])}
                  </Badge>
                ))}
              </Inline>
            </Stack>
          )}

          {warning && (
            <Alert tone="warning" title={t(LABELS.warningTitle)}>
              {t(warningMessageKey(status))}
            </Alert>
          )}
        </Section>
      </Stack>
    </Panel>
  );
  perfEnd('GeometryInspector', __ppRenderStart);
  return __ppTree;
}
