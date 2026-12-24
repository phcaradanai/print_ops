import { normalizeRotation, normaliseFieldRotation, renderTransformCss, resolveRenderTransform, type QuarterTurn } from '@printerops/shared';
import { Button } from '../../../components/ui/index.js';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import type { DynamicField } from '../model/types.js';
import type { SnapOptions } from '../model/snapping.js';
import { IconButton } from './editorPrimitives.js';
import type { Translate } from './types.js';
import { PaperProfileIcon } from './PaperProfileIcon.js';

/**
 * The canvas switches, persisted as one object.
 *
 * The six snapping toggles live here too, so every pointer gesture reads them
 * from the same place the operator set them and a saved preference travels with
 * the rest of the canvas options. They are optional in the type: an options
 * object stored before they existed is still valid, and `snapOptionsOf` supplies
 * the defaults for whatever is missing.
 */
export interface CanvasOptions extends Partial<SnapOptions> {
  verticalGrid: boolean;
  horizontalGrid: boolean;
  rulers: boolean;
  alignmentGuides: boolean;
  dimensions: boolean;
  gridSpacingMm: number;
  /** Display-only canvas viewport turn (0/90/180/270). Never persisted to the profile. */
  viewRotation?: QuarterTurn;
}

/** The one viewport-rotation control, shared by the Studio canvas and expanded preview. */
export function CanvasViewControls({
  options,
  setOptions,
  t,
}: {
  options: Pick<CanvasOptions, 'viewRotation'>;
  setOptions: (patch: Partial<CanvasOptions>) => void;
  t: Translate;
}) {
  const viewRotation = normaliseFieldRotation(options.viewRotation);
  const turn = (direction: 1 | -1) => setOptions({
    viewRotation: normaliseFieldRotation(viewRotation + direction * 90),
  });
  return (
    <div className="pp-canvas-view-rotate" role="group" aria-label={t('page.paperProfiles.canvasViewControls')}>
      <IconButton icon={<PaperProfileIcon name="rotate-ccw" />}
        label={t('page.paperProfiles.rotateViewCcw')}
        onClick={() => turn(-1)} />
      <button type="button"
        className={`pp-canvas-view-rotate__value${viewRotation !== 0 ? ' is-rotated' : ''}`}
        title={t('page.paperProfiles.resetViewRotation')}
        aria-label={`${t('page.paperProfiles.canvasViewControls')}: ${viewRotation}°`}
        onClick={() => setOptions({ viewRotation: 0 })}>{viewRotation}°</button>
      <IconButton icon={<PaperProfileIcon name="rotate-cw" />}
        label={t('page.paperProfiles.rotateViewCw')}
        onClick={() => turn(1)} />
    </div>
  );
}

export function CanvasToolbar({ editor, options, setOptions, onExpand, selectedField, onRotateField, t }: {
  editor: Pick<PaperProfileEditor, 'form' | 'patchForm'>;
  options: CanvasOptions;
  setOptions: (patch: Partial<CanvasOptions>) => void;
  onExpand: () => void;
  selectedField?: DynamicField | null;
  onRotateField?: () => void;
  t: Translate;
}) {
  const grid = options.verticalGrid || options.horizontalGrid;
  const { form, patchForm } = editor;
  const rotation = form.rotation ?? 0;
  const rotateBy = (degrees: number) => patchForm('rotation', normalizeRotation(rotation + degrees));
  const ratio = form.widthMm / Math.max(1, form.heightMm);
  return (
    <div className="pp-canvas-toolbar" role="toolbar" aria-label={t('page.paperProfiles.canvasControls')}>
      <IconButton icon={<PaperProfileIcon name="grid" />} label={t('page.paperProfiles.toggleGrid')} active={grid}
        onClick={() => setOptions({ verticalGrid: !grid, horizontalGrid: !grid })} />
      <IconButton icon={<PaperProfileIcon name="ruler" />} label={t('page.paperProfiles.toggleRulers')} active={options.rulers}
        onClick={() => setOptions({ rulers: !options.rulers })} />
      <IconButton icon={<PaperProfileIcon name="dimensions" />} label={t('page.paperProfiles.showFieldDimensions')} active={options.dimensions}
        onClick={() => setOptions({ dimensions: !options.dimensions })} />
      {onRotateField && (
        <>
          <span className="pp-canvas-toolbar__divider" aria-hidden="true" />
          <IconButton
            icon={<PaperProfileIcon name="rotate-cw" />}
            label={t('page.paperProfiles.rotateFieldCw')}
            active={Boolean(selectedField?.rotation)}
            disabled={!selectedField || Boolean(selectedField.locked)}
            disabledReason={
              !selectedField
                ? t('page.paperProfiles.rotateFieldDisabledNoSelection')
                : selectedField.locked
                  ? t('page.paperProfiles.rotateFieldDisabledLocked')
                  : undefined
            }
            onClick={onRotateField}
          />
        </>
      )}
      {/* Rotate/flip the paper as it sits in the printer; the design above stays upright. */}
      <span className="pp-canvas-toolbar__divider" aria-hidden="true" />
      <IconButton icon={<PaperProfileIcon name="rotate-ccw" />} label={t('page.paperProfiles.rotatePaperLeft')} onClick={() => rotateBy(-90)} />
      <IconButton icon={<PaperProfileIcon name="rotate-cw" />} label={t('page.paperProfiles.rotatePaperRight')} onClick={() => rotateBy(90)} />
      <IconButton icon={<PaperProfileIcon name="flip-horizontal" />} label={t('page.paperProfiles.flipHorizontal')} active={Boolean(form.flipHorizontal)}
        onClick={() => patchForm('flipHorizontal', !form.flipHorizontal)} />
      <IconButton icon={<PaperProfileIcon name="flip-vertical" />} label={t('page.paperProfiles.flipVertical')} active={Boolean(form.flipVertical)}
        onClick={() => patchForm('flipVertical', !form.flipVertical)} />
      <span className="pp-feed-preview" role="img"
        aria-label={`${t('page.paperProfiles.printerFeedPreview')}: ${rotation}°`}
        title={`${t('page.paperProfiles.printerFeedPreview')}: ${rotation}°`}>
        <span className="pp-feed-preview__paper"
          style={{
            width: ratio >= 1 ? 22 : 22 * ratio,
            height: ratio >= 1 ? 22 / ratio : 22,
            transform: renderTransformCss(resolveRenderTransform(form)),
          }}>A</span>
        <span className="pp-feed-preview__angle">{rotation}°</span>
      </span>
      <Button variant="secondary" size="sm" className="pp-canvas-fit" onClick={onExpand}>
        {t('page.paperProfiles.expandCanvas')}
      </Button>
    </div>
  );
}
