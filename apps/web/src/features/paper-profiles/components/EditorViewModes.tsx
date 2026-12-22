/**
 * The three ways to look at a paper profile.
 *
 * Design is the editable canvas; Live Output is the production document a
 * printer receives; Split shows both, so a setting can be checked against the
 * sheet in the same glance. The pane arrangement lives in `studio.css`
 * (`.studio-view-split`) and stacks vertically below the product's 1024px
 * breakpoint.
 *
 * This module also owns the output-policy control: a compact selector next to
 * the view switch that states, whenever the policy is not "actual", the scale
 * the output resolves to and how many elements the policy changes or clips.
 */

import type { ReactNode } from 'react';
import type { PaperOutputPolicy } from '@printerops/domain';
import { Badge, Inline, Select, Text } from '../../../components/ui/index.js';
import { useLocale } from '../../../i18n/index.js';
import {
  OUTPUT_POLICIES,
  isOutputPolicy,
  outputPolicyLabel,
} from '../model/outputPolicy.js';
import type { StudioMode } from './StudioToolbar.js';

export interface OutputPolicyControlProps {
  value: PaperOutputPolicy;
  onChange: (policy: PaperOutputPolicy) => void;
  /** The scale the output resolves to; 100 when nothing is scaled. */
  scalePercent: number;
  /** How many design elements the policy scales or clips. */
  affectedCount: number;
}

/**
 * The output policy selector, with its consequences next to it.
 *
 * "Actual size" is the default and needs no readout: 100% at the media size is
 * what the status bar already states. Any other policy changes what the paper
 * does, so the effective scale and the number of affected elements are shown
 * until it is switched back.
 */
export function OutputPolicyControl({
  value,
  onChange,
  scalePercent,
  affectedCount,
}: OutputPolicyControlProps): JSX.Element {
  const { t } = useLocale();
  return (
    <div className="studio-output-policy" data-output-policy={value}>
      <Inline gap="xs" align="center" className="studio-output-policy__field">
        <Text as="span" size="label" tone="muted" className="studio-output-policy__label">
          {t('studio.outputPolicy.label')}
        </Text>
        <Select
          controlSize="sm"
          className="studio-output-policy__select"
          aria-label={t('studio.outputPolicy.label')}
          value={value}
          onChange={(event) => {
            if (isOutputPolicy(event.target.value)) onChange(event.target.value);
          }}
        >
          {OUTPUT_POLICIES.map((policy) => (
            <option key={policy} value={policy}>{outputPolicyLabel(t, policy)}</option>
          ))}
        </Select>
      </Inline>
      {value !== 'actual' && (
        <Inline gap="xs" align="center" className="studio-output-policy__readout">
          <Badge
            tone={scalePercent < 100 ? 'warning' : 'neutral'}
            className="studio-output-policy__scale"
          >
            {t('studio.outputPolicy.scale').replace('{percent}', String(scalePercent))}
          </Badge>
          <Text as="span" size="label" tone="muted" className="studio-output-policy__affected">
            {t('studio.outputPolicy.affected').replace('{count}', String(affectedCount))}
          </Text>
        </Inline>
      )}
    </div>
  );
}

export interface EditorViewModesProps {
  mode: StudioMode;
  /** The editable design canvas. */
  design: ReactNode;
  /** The production preview, with its output diagnostics. */
  output: ReactNode;
}

/**
 * Renders the mode's panels inside the studio's canvas column.
 *
 * Split is the only mode with its own box: it gives each pane an independent
 * scroll port and a labelled group, so the preview never resizes the canvas
 * under the operator's pointer. Design and Live Output render one pane each.
 */
export function EditorViewModes({ mode, design, output }: EditorViewModesProps): JSX.Element {
  const { t } = useLocale();
  if (mode !== 'split') {
    return <>{mode === 'preview' ? output : design}</>;
  }
  return (
    <div className="studio-view-split" data-view="split">
      <div
        className="studio-view-split__pane"
        data-pane="design"
        role="group"
        aria-label={t('studio.view.designPane')}
      >
        {design}
      </div>
      <div
        className="studio-view-split__pane"
        data-pane="output"
        role="group"
        aria-label={t('studio.view.outputPane')}
      >
        {output}
      </div>
    </div>
  );
}
