/**
 * Guided physical acceptance for a label profile.
 *
 * The panel is the operator half of the workflow: it prints the fidelity sheet,
 * then turns the printed marks into a checklist. Every row says what the service
 * expects (millimetres and printer dots), takes the operator's measurement, and
 * shows the deviation the service computed — never a deviation the browser
 * inferred, because a panel that re-derives geometry would be a second source of
 * truth for the very thing the sheet exists to verify.
 *
 * All copy arrives through the injected `t`; the component owns no English or
 * Thai string, so the translation owner can land the keys independently.
 */

import { useMemo, useState } from 'react';
import type { LabelOutputPolicy } from '@printerops/shared';
import { errorMessage } from '../../../api/errors.js';
import { useHasPermission } from '../../../api/session.js';
import {
  Alert,
  Badge,
  Button,
  DataCell,
  DataHead,
  DataTable,
  Fieldset,
  Inline,
  Input,
  Stack,
  Text,
} from '../../../components/ui/index.js';
import {
  createAcceptanceSession,
  fetchAcceptanceSession,
  measureAcceptanceSession,
  type AcceptanceMeasurementInput,
  type AcceptanceResult,
  type AcceptanceTarget,
  type PrintAcceptanceSession,
} from '../api/printAcceptanceApi.js';
import type { Translate } from './types.js';
import { printHtmlDocument } from './printHtmlDocument.js';

interface DraftValues {
  x: string;
  y: string;
  width: string;
  height: string;
}

const EMPTY_DRAFT: DraftValues = { x: '', y: '', width: '', height: '' };

function parsed(value: string): number | undefined {
  const number = Number.parseFloat(value);
  return Number.isFinite(number) ? number : undefined;
}

/** Millimetres read to 0.01 mm — the precision a printed measurement can show. */
export function formatAcceptanceMm(value: number): string {
  return String(Number(value.toFixed(2)));
}

/**
 * A deviation in both units the operator and the printer reason in:
 * `0.75 mm · 6 dots`. The units are translated, the numbers are not.
 */
export function formatAcceptanceDeviation(
  deviationMm: number,
  deviationDots: number,
  t: Translate,
): string {
  return `${formatAcceptanceMm(deviationMm)} ${t('page.paperProfiles.acceptanceUnitMm')}`
    + ` · ${Math.round(deviationDots)} ${t('page.paperProfiles.acceptanceUnitDots')}`;
}

/** Expected position, plus the expected physical size when the mark has one. */
function expectedText(target: AcceptanceTarget, t: Translate): string {
  const unit = t('page.paperProfiles.acceptanceUnitMm');
  const position = `${formatAcceptanceMm(target.expectedXMm)} / ${formatAcceptanceMm(target.expectedYMm)} ${unit}`;
  if (target.expectedWidthMm === undefined || target.expectedHeightMm === undefined) return position;
  return `${position} (${formatAcceptanceMm(target.expectedWidthMm)} × ${formatAcceptanceMm(target.expectedHeightMm)} ${unit})`;
}

function draftKey(sessionId: string, targetId: string, field: keyof DraftValues): string {
  return `acceptance-${sessionId}-${targetId}-${field}`;
}

export interface PhysicalAcceptancePanelProps {
  t: Translate;
  printerId: string;
  paperProfileId: string;
  dpi: number;
  policy?: LabelOutputPolicy;
  /** Injectable so a test can observe the document without a print dialog. */
  printDocument?: (html: string) => void;
}

export function PhysicalAcceptancePanel({
  t,
  printerId,
  paperProfileId,
  dpi,
  policy,
  printDocument,
}: PhysicalAcceptancePanelProps) {
  // Opening a session and recording measurements both require `printer:update`
  // on the API, so the panel never offers an action that would come back 403.
  const canVerify = useHasPermission('printer:update');
  const [session, setSession] = useState<PrintAcceptanceSession | null>(null);
  const [sheetHtml, setSheetHtml] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, DraftValues>>({});
  const [busy, setBusy] = useState<'create' | 'verify' | 'reprint' | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null);

  const print = printDocument ?? printHtmlDocument;
  const targets = useMemo(() => session?.targets ?? [], [session]);
  const result: AcceptanceResult | null = session?.result ?? null;

  const measurementFor = (target: AcceptanceTarget): AcceptanceMeasurementInput | undefined => {
    const draft = drafts[target.id] ?? EMPTY_DRAFT;
    const x = parsed(draft.x);
    const y = parsed(draft.y);
    if (x === undefined || y === undefined) return undefined;
    const width = parsed(draft.width);
    const height = parsed(draft.height);
    return {
      id: target.id,
      measuredXMm: x,
      measuredYMm: y,
      ...(width !== undefined ? { measuredWidthMm: width } : {}),
      ...(height !== undefined ? { measuredHeightMm: height } : {}),
    };
  };

  const ready = session !== null && targets.every((target) => measurementFor(target) !== undefined);

  const updateDraft = (targetId: string, field: keyof DraftValues, value: string) => {
    setDrafts((current) => ({
      ...current,
      [targetId]: { ...(current[targetId] ?? EMPTY_DRAFT), [field]: value },
    }));
  };

  const openSheet = async () => {
    if (!canVerify || busy) return;
    setBusy('create');
    setFeedback(null);
    try {
      const response = await createAcceptanceSession({
        printerId,
        paperProfileId,
        dpi,
        ...(policy !== undefined ? { policy } : {}),
      });
      setSession(response.session);
      setSheetHtml(response.html);
      setDrafts({});
      print(response.html);
      setFeedback({ tone: 'success', text: t('page.paperProfiles.acceptanceCreated') });
    } catch (error: unknown) {
      setFeedback({ tone: 'error', text: errorMessage(error, t('page.paperProfiles.acceptanceCreateFailed')) });
    } finally {
      setBusy(null);
    }
  };

  const verify = async () => {
    if (!session || !canVerify || busy || !ready) return;
    const measurements: AcceptanceMeasurementInput[] = [];
    for (const target of targets) {
      const measurement = measurementFor(target);
      if (!measurement) return;
      measurements.push(measurement);
    }
    setBusy('verify');
    setFeedback(null);
    try {
      const response = await measureAcceptanceSession(session.id, measurements);
      setSession(response.session);
      setFeedback({
        tone: response.result.passed ? 'success' : 'warning',
        text: response.result.passed
          ? t('page.paperProfiles.acceptanceMeasured')
          : t('page.paperProfiles.acceptanceMeasuredFailed'),
      });
    } catch (error: unknown) {
      setFeedback({ tone: 'error', text: errorMessage(error, t('page.paperProfiles.acceptanceMeasureFailed')) });
    } finally {
      setBusy(null);
    }
  };

  const reprint = async () => {
    if (!session || !canVerify || busy) return;
    setBusy('reprint');
    setFeedback(null);
    try {
      // A reloaded panel has the session but not the document: ask the API for
      // the sheet it stored with the session rather than rebuilding a lookalike.
      const html = sheetHtml ?? (await fetchAcceptanceSession(session.id)).html;
      setSheetHtml(html);
      print(html);
      setFeedback({ tone: 'success', text: t('page.paperProfiles.acceptanceReprinted') });
    } catch (error: unknown) {
      setFeedback({ tone: 'error', text: errorMessage(error, t('page.paperProfiles.acceptanceReprintFailed')) });
    } finally {
      setBusy(null);
    }
  };

  const overallTone = result === null ? 'neutral' : result.passed ? 'success' : 'danger';
  const overallLabel = result === null
    ? t('page.paperProfiles.acceptanceStatusPending')
    : t(result.passed
      ? 'page.paperProfiles.acceptanceOverallPassed'
      : 'page.paperProfiles.acceptanceOverallFailed');

  return (
    <Stack gap="md">
      <Text tone="muted" size="label">{t('page.paperProfiles.acceptanceHint')}</Text>
      <Inline gap="sm">
        <Button variant="primary" onClick={openSheet} busy={busy === 'create'} disabled={!canVerify}>
          {t('page.paperProfiles.acceptancePrintSheet')}
        </Button>
        <Button variant="secondary" onClick={reprint} busy={busy === 'reprint'} disabled={!canVerify || !session}>
          {t('page.paperProfiles.acceptanceReprint')}
        </Button>
      </Inline>
      {!canVerify && <Text tone="muted" size="label">{t('page.paperProfiles.acceptancePermission')}</Text>}
      {feedback && <Alert tone={feedback.tone}>{feedback.text}</Alert>}
      {!session && <Text tone="muted" size="label" role="status">{t('page.paperProfiles.acceptanceEmpty')}</Text>}

      {session && (
        <Fieldset
          legend={t('page.paperProfiles.acceptanceTableCaption')}
          description={t('page.paperProfiles.acceptanceTableHint')}
        >
          <Stack gap="md">
            <Inline gap="sm" align="center">
              <Badge tone={overallTone}>{overallLabel}</Badge>
              {result && (
                <Text tone="muted" size="label">
                  {t('page.paperProfiles.acceptanceTolerance')} ±{formatAcceptanceMm(result.toleranceMm)} {t('page.paperProfiles.acceptanceUnitMm')}
                  {' · '}
                  {t('page.paperProfiles.acceptanceMaxDeviation')} {formatAcceptanceDeviation(result.maxDeviationMm, result.maxDeviationDots, t)}
                </Text>
              )}
            </Inline>
            {result && result.missingTargetIds.length > 0 && (
              <Text tone="muted" size="label" role="status">
                {t('page.paperProfiles.acceptanceMissingMeasurements')} {result.missingTargetIds.length}
              </Text>
            )}
            <DataTable label={t('page.paperProfiles.acceptanceTableCaption')} responsive>
              <thead>
                <tr>
                  <DataHead>{t('page.paperProfiles.acceptanceColumnMark')}</DataHead>
                  <DataHead>{t('page.paperProfiles.acceptanceColumnExpected')}</DataHead>
                  <DataHead>{t('page.paperProfiles.acceptanceColumnMeasured')}</DataHead>
                  <DataHead align="end">{t('page.paperProfiles.acceptanceColumnDeviation')}</DataHead>
                  <DataHead>{t('page.paperProfiles.acceptanceColumnResult')}</DataHead>
                </tr>
              </thead>
              <tbody>
                {targets.map((target) => {
                  const measurement = result?.measurements.find((entry) => entry.id === target.id);
                  const draft = drafts[target.id] ?? EMPTY_DRAFT;
                  const rowId = `${session.id}-${target.id}`;
                  const hasSize = target.expectedWidthMm !== undefined && target.expectedHeightMm !== undefined;
                  return (
                    <tr key={target.id} data-acceptance-target={target.id}>
                      <DataCell label={t('page.paperProfiles.acceptanceColumnMark')}>{t(target.labelKey)}</DataCell>
                      <DataCell label={t('page.paperProfiles.acceptanceColumnExpected')}>{expectedText(target, t)}</DataCell>
                      <DataCell label={t('page.paperProfiles.acceptanceColumnMeasured')}>
                        <Inline gap="xs" align="center">
                          <Input
                            id={draftKey(session.id, target.id, 'x')}
                            controlSize="sm"
                            type="number"
                            step="0.01"
                            inputMode="decimal"
                            aria-label={t('page.paperProfiles.acceptanceMeasuredX')}
                            placeholder={t('page.paperProfiles.acceptanceMeasuredX')}
                            value={draft.x}
                            disabled={!canVerify}
                            onChange={(event) => updateDraft(target.id, 'x', event.target.value)}
                          />
                          <Input
                            id={draftKey(session.id, target.id, 'y')}
                            controlSize="sm"
                            type="number"
                            step="0.01"
                            inputMode="decimal"
                            aria-label={t('page.paperProfiles.acceptanceMeasuredY')}
                            placeholder={t('page.paperProfiles.acceptanceMeasuredY')}
                            value={draft.y}
                            disabled={!canVerify}
                            onChange={(event) => updateDraft(target.id, 'y', event.target.value)}
                          />
                          {hasSize && (
                            <>
                              <Input
                                id={draftKey(session.id, target.id, 'width')}
                                controlSize="sm"
                                type="number"
                                step="0.01"
                                inputMode="decimal"
                                aria-label={t('page.paperProfiles.acceptanceMeasuredWidth')}
                                placeholder={t('page.paperProfiles.acceptanceMeasuredWidth')}
                                value={draft.width}
                                disabled={!canVerify}
                                onChange={(event) => updateDraft(target.id, 'width', event.target.value)}
                              />
                              <Input
                                id={draftKey(session.id, target.id, 'height')}
                                controlSize="sm"
                                type="number"
                                step="0.01"
                                inputMode="decimal"
                                aria-label={t('page.paperProfiles.acceptanceMeasuredHeight')}
                                placeholder={t('page.paperProfiles.acceptanceMeasuredHeight')}
                                value={draft.height}
                                disabled={!canVerify}
                                onChange={(event) => updateDraft(target.id, 'height', event.target.value)}
                              />
                            </>
                          )}
                        </Inline>
                      </DataCell>
                      <DataCell label={t('page.paperProfiles.acceptanceColumnDeviation')} align="end">
                        {measurement
                          ? formatAcceptanceDeviation(measurement.deviationMm, measurement.deviationDots, t)
                          : t('page.paperProfiles.acceptanceNoMeasurement')}
                      </DataCell>
                      <DataCell label={t('page.paperProfiles.acceptanceColumnResult')}>
                        <Badge tone={measurement ? (measurement.passed ? 'success' : 'danger') : 'neutral'}>
                          {measurement
                            ? t(measurement.passed
                              ? 'page.paperProfiles.acceptanceStatusPassed'
                              : 'page.paperProfiles.acceptanceStatusFailed')
                            : t('page.paperProfiles.acceptanceStatusPending')}
                        </Badge>
                      </DataCell>
                    </tr>
                  );
                })}
              </tbody>
            </DataTable>
            <Inline gap="sm">
              <Button variant="primary" onClick={verify} busy={busy === 'verify'} disabled={!canVerify || !ready}>
                {t('page.paperProfiles.acceptanceVerify')}
              </Button>
            </Inline>
          </Stack>
        </Fieldset>
      )}
    </Stack>
  );
}
