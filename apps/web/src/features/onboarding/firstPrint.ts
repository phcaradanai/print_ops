/**
 * The four facts that stand between a fresh PrintOps station and its first
 * physical label. Kept as a pure function so the dashboard guide can be tested
 * without rendering a page, and so the copy keys stay in one list.
 */

export interface FirstPrintFacts {
  printers: number;
  paperProfiles: number;
  templates: number;
  bindings: number;
}

export type FirstPrintStepId = 'printer' | 'paperProfile' | 'template' | 'binding';

export interface FirstPrintStep {
  id: FirstPrintStepId;
  done: boolean;
  /** Where the operator finishes this step. */
  to: string;
  titleKey: string;
  hintKey: string;
  actionKey: string;
}

const STEP_DEFINITIONS: ReadonlyArray<{
  id: FirstPrintStepId;
  done: (facts: FirstPrintFacts) => boolean;
  to: string;
  titleKey: string;
  hintKey: string;
  actionKey: string;
}> = [
  {
    id: 'printer',
    done: (facts) => facts.printers > 0,
    to: '/printers',
    titleKey: 'firstPrint.printer.title',
    hintKey: 'firstPrint.printer.hint',
    actionKey: 'firstPrint.printer.action',
  },
  {
    id: 'paperProfile',
    done: (facts) => facts.paperProfiles > 0,
    to: '/paper-profiles',
    titleKey: 'firstPrint.paperProfile.title',
    hintKey: 'firstPrint.paperProfile.hint',
    actionKey: 'firstPrint.paperProfile.action',
  },
  {
    id: 'template',
    done: (facts) => facts.templates > 0,
    to: '/templates',
    titleKey: 'firstPrint.template.title',
    hintKey: 'firstPrint.template.hint',
    actionKey: 'firstPrint.template.action',
  },
  {
    id: 'binding',
    done: (facts) => facts.bindings > 0,
    to: '/printer-bindings',
    titleKey: 'firstPrint.binding.title',
    hintKey: 'firstPrint.binding.hint',
    actionKey: 'firstPrint.binding.action',
  },
];

export function buildFirstPrintSteps(facts: FirstPrintFacts): FirstPrintStep[] {
  return STEP_DEFINITIONS.map((definition) => ({
    id: definition.id,
    done: definition.done(facts),
    to: definition.to,
    titleKey: definition.titleKey,
    hintKey: definition.hintKey,
    actionKey: definition.actionKey,
  }));
}

export function firstPrintProgress(steps: FirstPrintStep[]): {
  done: number;
  total: number;
  complete: boolean;
} {
  const done = steps.filter((step) => step.done).length;
  return { done, total: steps.length, complete: done === steps.length };
}
