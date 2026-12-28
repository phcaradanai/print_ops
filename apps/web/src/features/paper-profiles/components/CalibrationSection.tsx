import { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../../../api/client.js';
import { errorMessage } from '../../../api/errors.js';
import { useHasPermission } from '../../../api/session.js';
import {
  Alert,
  Button,
  CardDetail,
  CardDetailItem,
  Fieldset,
  FormField,
  Grid,
  Inline,
  Input,
  Select,
  Stack,
  Text,
} from '../../../components/ui/index.js';
import {
  createPrinterCalibration,
  fetchCalibrationDiagnostics,
  listPrinterCalibrations,
  previewCalibrationSheet,
  updatePrinterCalibration,
  type CalibrationSheetDiagnostics,
  type PrinterCalibration,
} from '../api/printerCalibrationApi.js';
import type { PaperProfile } from '../model/types.js';
import { PhysicalAcceptancePanel } from './PhysicalAcceptancePanel.js';
import type { Translate } from './types.js';
import { PaperProfileIcon } from './PaperProfileIcon.js';
import { Section } from './editorPrimitives.js';
import { printHtmlDocument } from './printHtmlDocument.js';
import { VisualOffsetCalibrator } from './VisualOffsetCalibrator.js';

interface PrinterOption {
  id: string;
  code: string;
  name: string;
}

/** A draft offset may be typed with a decimal point; printer dots are whole. */
const OFFSET_DRAFT_ALLOWED = /[^-0-9.]/g;

function dotValue(draft: string): number {
  const parsed = Number.parseFloat(draft);
  return Number.isFinite(parsed) ? Math.round(parsed) : 0;
}

/** Millimetres read to 0.01 mm — the precision a printed measurement can show. */
function formatMm(value: number): string {
  return String(Number(value.toFixed(2)));
}

function formatCount(value: number): string {
  return String(Math.round(value));
}

/** A fit-scaled page prints at a fractional DPI, so one decimal is kept. */
function formatDpi(value: number): string {
  return String(Number(value.toFixed(1)));
}

/** Translation with the API's English sentence as the fallback. */
function translated(t: Translate, key: string | undefined, fallback?: string): string {
  if (!key) return fallback ?? '';
  const value = t(key);
  return value === key ? (fallback ?? '') : value;
}

function flipLabel(diagnostics: CalibrationSheetDiagnostics, t: Translate): string {
  const { flipHorizontal, flipVertical } = diagnostics;
  if (flipHorizontal && flipVertical) return t('page.paperProfiles.calibrationFlipBoth');
  if (flipHorizontal) return t('page.paperProfiles.calibrationFlipHorizontal');
  if (flipVertical) return t('page.paperProfiles.calibrationFlipVertical');
  return t('page.paperProfiles.calibrationFlipNone');
}

/**
 * Printer calibration for label stock.
 *
 * The operator picks the physical printer and the paper profile, nudges the
 * offset in whole printer dots and prints the calibration sheet: the same
 * document a real job prints, on the same media, through the same transform.
 * The diagnostics block is what the sheet physically is — media, effective
 * DPI, rotation/mirror, fit scale — plus any geometry warning, so a shifted or
 * shrunken print can be explained instead of guessed at.
 */
export function CalibrationSection({
  profiles,
  defaultProfileId,
  anchorRef,
  t,
}: {
  profiles: PaperProfile[];
  defaultProfileId: string | null;
  anchorRef: React.RefObject<HTMLDivElement>;
  t: Translate;
}) {
  // Saving and previewing the sheet are both a printer update on the API
  // (`POST /printer-calibrations`, `POST /printer-calibrations/preview-sheet`).
  const canCalibrate = useHasPermission('printer:update');
  const [printers, setPrinters] = useState<PrinterOption[]>([]);
  const [printerId, setPrinterId] = useState('');
  const [profileId, setProfileId] = useState(defaultProfileId ?? '');
  const [calibration, setCalibration] = useState<PrinterCalibration | null>(null);
  const [xOffsetDots, setXOffsetDots] = useState('0');
  const [yOffsetDots, setYOffsetDots] = useState('0');
  const [diagnostics, setDiagnostics] = useState<CalibrationSheetDiagnostics | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const selectedProfile = useMemo(() => profiles.find((profile) => profile.id === profileId), [profiles, profileId]);

  useEffect(() => {
    let cancelled = false;
    apiFetch<PrinterOption[]>('/printers')
      .then((result) => {
        if (cancelled) return;
        setPrinters(result ?? []);
        if (!printerId && result?.[0]) setPrinterId(result[0].id);
      })
      .catch((error: unknown) => {
        if (!cancelled) setFeedback({ tone: 'error', text: errorMessage(error, t('page.paperProfiles.calibrationLoadFailed')) });
      });
    return () => { cancelled = true; };
  }, [t]);

  useEffect(() => {
    setProfileId(defaultProfileId ?? (profiles[0]?.id ?? ''));
  }, [defaultProfileId, profiles]);

  useEffect(() => {
    if (!printerId || !selectedProfile) {
      setCalibration(null);
      setXOffsetDots('0');
      setYOffsetDots('0');
      setDiagnostics(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    // Both answers describe the same printer/profile tuple: the stored offsets
    // to edit, and the page those offsets produce.
    Promise.all([
      listPrinterCalibrations({ printerId, paperProfileId: selectedProfile.id, dpi: selectedProfile.dpi }),
      fetchCalibrationDiagnostics({ printerId, paperProfileId: selectedProfile.id }),
    ])
      .then(([items, currentDiagnostics]) => {
        if (cancelled) return;
        const current = items[0] ?? null;
        setCalibration(current);
        setXOffsetDots(String(current?.xOffsetDots ?? 0));
        setYOffsetDots(String(current?.yOffsetDots ?? 0));
        setDiagnostics(currentDiagnostics);
      })
      .catch((error: unknown) => {
        if (!cancelled) setFeedback({ tone: 'error', text: errorMessage(error, t('page.paperProfiles.calibrationLoadFailed')) });
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [printerId, selectedProfile, t]);

  const payload = selectedProfile && printerId ? {
    printerId,
    paperProfileId: selectedProfile.id,
    dpi: selectedProfile.dpi,
    xOffsetDots: dotValue(xOffsetDots),
    yOffsetDots: dotValue(yOffsetDots),
  } : null;

  const refreshDiagnostics = async (paperProfileId: string) => {
    try {
      setDiagnostics(await fetchCalibrationDiagnostics({ printerId, paperProfileId }));
    } catch {
      // The offsets were saved; a stale readout must not claim the save failed.
    }
  };

  const save = async () => {
    if (!payload || !canCalibrate || saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      const result = calibration
        ? await updatePrinterCalibration(calibration.id, {
            xOffsetDots: payload.xOffsetDots,
            yOffsetDots: payload.yOffsetDots,
          })
        : await createPrinterCalibration(payload);
      setCalibration(result);
      setXOffsetDots(String(result.xOffsetDots));
      setYOffsetDots(String(result.yOffsetDots));
      setFeedback({ tone: 'success', text: t('page.paperProfiles.calibrationSaved') });
      await refreshDiagnostics(payload.paperProfileId);
    } catch (error: unknown) {
      setFeedback({ tone: 'error', text: errorMessage(error, t('page.paperProfiles.calibrationSaveFailed')) });
    } finally {
      setSaving(false);
    }
  };

  const printSheet = async () => {
    if (!payload || !canCalibrate || printing) return;
    setPrinting(true);
    setFeedback(null);
    try {
      // Preview the draft offsets, so printing before saving shows exactly what
      // the current inputs would do.
      const sheet = await previewCalibrationSheet({
        printerId: payload.printerId,
        paperProfileId: payload.paperProfileId,
        xOffsetDots: payload.xOffsetDots,
        yOffsetDots: payload.yOffsetDots,
      });
      printHtmlDocument(sheet.html);
      setDiagnostics(sheet.diagnostics);
      setFeedback({ tone: 'success', text: t('page.paperProfiles.calibrationSheetOpened') });
    } catch (error: unknown) {
      setFeedback({ tone: 'error', text: errorMessage(error, t('page.paperProfiles.calibrationSheetFailed')) });
    } finally {
      setPrinting(false);
    }
  };

  const issues = diagnostics?.issues ?? [];

  return (
    <div ref={anchorRef} className="pp-section-anchor">
      <Section title={t('page.paperProfiles.calibrationTitle')} icon={<PaperProfileIcon name="dimensions" />} open>
        <Stack gap="md">
          <Text tone="muted" size="label">{t('page.paperProfiles.calibrationHint')}</Text>
          <Grid columns={2} gap="md">
            <FormField label={t('page.paperProfiles.calibrationPrinter')}>
              {(control) => (
                <Select {...control} value={printerId} onChange={(event) => setPrinterId(event.target.value)}>
                  <option value="">{t('page.paperProfiles.calibrationSelectPrinter')}</option>
                  {printers.map((printer) => (
                    <option key={printer.id} value={printer.id}>{printer.name || printer.code}</option>
                  ))}
                </Select>
              )}
            </FormField>
            <FormField label={t('page.paperProfiles.calibrationProfile')}>
              {(control) => (
                <Select {...control} value={profileId} onChange={(event) => setProfileId(event.target.value)}>
                  <option value="">{t('page.paperProfiles.calibrationSelectProfile')}</option>
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name} ({profile.dpi} {t('page.paperProfiles.dpi')})
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
            <FormField label={t('page.paperProfiles.xOffsetDots')} hint={t('page.paperProfiles.calibrationOffsetHint')}>
              {(control) => (
                <Input {...control} type="number" step="1" inputMode="numeric" value={xOffsetDots}
                  onChange={(event) => setXOffsetDots(event.target.value.replace(OFFSET_DRAFT_ALLOWED, ''))}
                  disabled={!canCalibrate || !payload} />
              )}
            </FormField>
            <FormField label={t('page.paperProfiles.yOffsetDots')} hint={t('page.paperProfiles.calibrationOffsetHint')}>
              {(control) => (
                <Input {...control} type="number" step="1" inputMode="numeric" value={yOffsetDots}
                  onChange={(event) => setYOffsetDots(event.target.value.replace(OFFSET_DRAFT_ALLOWED, ''))}
                  disabled={!canCalibrate || !payload} />
              )}
            </FormField>
          </Grid>

          <VisualOffsetCalibrator
            widthMm={selectedProfile?.widthMm ?? 100}
            heightMm={selectedProfile?.heightMm ?? 50}
            marginTopMm={selectedProfile?.marginTopMm ?? 2}
            marginRightMm={selectedProfile?.marginRightMm ?? 2}
            marginBottomMm={selectedProfile?.marginBottomMm ?? 2}
            marginLeftMm={selectedProfile?.marginLeftMm ?? 2}
            dpi={selectedProfile?.dpi ?? 203}
            xOffsetDots={dotValue(xOffsetDots)}
            yOffsetDots={dotValue(yOffsetDots)}
            disabled={!canCalibrate || !payload}
            onChangeOffsets={({ xOffsetDots: nextX, yOffsetDots: nextY }) => {
              setXOffsetDots(String(nextX));
              setYOffsetDots(String(nextY));
            }}
            t={t}
          />

          <Inline gap="sm">
            <Button variant="secondary" onClick={save} busy={saving} disabled={!payload || !canCalibrate}>
              {t('page.paperProfiles.calibrationSave')}
            </Button>
            <Button variant="primary" onClick={printSheet} busy={printing} disabled={!payload || !canCalibrate}>
              {t('page.paperProfiles.calibrationSheet')}
            </Button>
          </Inline>

          {loading && <Text tone="muted" size="label" role="status">{t('page.paperProfiles.calibrationLoading')}</Text>}
          {!canCalibrate && <Text tone="muted" size="label">{t('page.paperProfiles.calibrationPermission')}</Text>}
          {feedback && <Alert tone={feedback.tone}>{feedback.text}</Alert>}

          <Fieldset
            legend={t('page.paperProfiles.calibrationDiagnostics')}
            description={t('page.paperProfiles.calibrationDiagnosticsHint')}
          >
            {diagnostics ? (
              <CardDetail columns={2}>
                <CardDetailItem label={t('page.paperProfiles.calibrationMediaMm')}>
                  {formatMm(diagnostics.media.widthMm)} × {formatMm(diagnostics.media.heightMm)} {t('page.paperProfiles.calibrationMmUnit')}
                </CardDetailItem>
                <CardDetailItem label={t('page.paperProfiles.calibrationMediaDots')}>
                  {formatCount(diagnostics.media.widthDots)} × {formatCount(diagnostics.media.heightDots)} {t('page.paperProfiles.calibrationDotsUnit')}
                </CardDetailItem>
                <CardDetailItem label={t('page.paperProfiles.calibrationEffectiveDpi')}>
                  {formatDpi(diagnostics.effectiveDpi.x)} × {formatDpi(diagnostics.effectiveDpi.y)}
                </CardDetailItem>
                <CardDetailItem label={t('page.paperProfiles.calibrationRotation')}>
                  {diagnostics.rotation}°
                </CardDetailItem>
                <CardDetailItem label={t('page.paperProfiles.calibrationFlip')}>
                  {flipLabel(diagnostics, t)}
                </CardDetailItem>
                <CardDetailItem label={t('page.paperProfiles.calibrationFitScale')}>
                  {formatCount(diagnostics.fitScale * 100)}%
                </CardDetailItem>
                <CardDetailItem label={t('page.paperProfiles.calibrationOffsets')}>
                  X {diagnostics.calibration.xOffsetDots} · Y {diagnostics.calibration.yOffsetDots} {t('page.paperProfiles.calibrationDotsUnit')}
                </CardDetailItem>
              </CardDetail>
            ) : (
              <Text tone="muted" size="label" role="status">{t('page.paperProfiles.calibrationDiagnosticsEmpty')}</Text>
            )}
            {issues.map((issue) => (
              <Alert key={issue.code} tone="warning" title={translated(t, issue.messageKey, issue.message)}>
                {translated(t, issue.hintKey)}
              </Alert>
            ))}
          </Fieldset>
        </Stack>
      </Section>
      {/* Guided physical verification for the printer, profile and DPI chosen
          above: the service compares the operator's measurements with the
          expected marks, so nothing here re-derives geometry. */}
      {printerId && selectedProfile && (
        <PhysicalAcceptancePanel
          t={t}
          printerId={printerId}
          paperProfileId={selectedProfile.id}
          dpi={selectedProfile.dpi}
        />
      )}
    </div>
  );
}
