import { useLocale } from '../../i18n/index.js';
import './JobFlowTrack.css';

export interface JobFlowTrackProps {
  status: string;
  surface?: 'light' | 'obsidian';
  className?: string;
}

type StepVisual = 'pending' | 'active' | 'done' | 'success' | 'unverified' | 'failed' | 'timeout' | 'neutral';

export function resolveJobFlowSteps(status: string): {
  step1: StepVisual;
  line1: 'pending' | 'done';
  step2: StepVisual;
  line2: 'pending' | 'done' | 'unverified' | 'failed';
  step3: StepVisual;
  outcomeKey: string;
} {
  const s = status.toUpperCase();
  if (s === 'ACCEPTED' || s === 'VALIDATED' || s === 'QUEUED') {
    return {
      step1: 'active',
      line1: 'pending',
      step2: 'pending',
      line2: 'pending',
      step3: 'pending',
      outcomeKey: 'jobFlow.stepOutcome.pending',
    };
  }
  if (s === 'DISPATCHED' || s === 'PRINTING') {
    return {
      step1: 'done',
      line1: 'done',
      step2: 'active',
      line2: 'pending',
      step3: 'pending',
      outcomeKey: 'jobFlow.stepOutcome.pending',
    };
  }
  if (s === 'SUCCESS') {
    return {
      step1: 'done',
      line1: 'done',
      step2: 'done',
      line2: 'done',
      step3: 'success',
      outcomeKey: 'jobFlow.stepOutcome.SUCCESS',
    };
  }
  if (s === 'UNVERIFIED') {
    return {
      step1: 'done',
      line1: 'done',
      step2: 'done',
      line2: 'unverified',
      step3: 'unverified',
      outcomeKey: 'jobFlow.stepOutcome.UNVERIFIED',
    };
  }
  if (s === 'FAILED') {
    return {
      step1: 'done',
      line1: 'done',
      step2: 'done',
      line2: 'failed',
      step3: 'failed',
      outcomeKey: 'jobFlow.stepOutcome.FAILED',
    };
  }
  if (s === 'TIMEOUT') {
    return {
      step1: 'done',
      line1: 'done',
      step2: 'done',
      line2: 'failed',
      step3: 'timeout',
      outcomeKey: 'jobFlow.stepOutcome.TIMEOUT',
    };
  }
  if (s === 'CANCELLED' || s === 'DUPLICATE_RETURNED') {
    return {
      step1: 'done',
      line1: 'done',
      step2: 'done',
      line2: 'pending',
      step3: 'neutral',
      outcomeKey: `jobFlow.stepOutcome.${s}`,
    };
  }
  return {
    step1: 'pending',
    line1: 'pending',
    step2: 'pending',
    line2: 'pending',
    step3: 'pending',
    outcomeKey: 'jobFlow.stepOutcome.pending',
  };
}

export function JobFlowTrack({ status, surface = 'light', className = '' }: JobFlowTrackProps) {
  const { t } = useLocale();
  const plan = resolveJobFlowSteps(status);

  return (
    <div
      className={`job-flow job-flow--${surface}${className ? ` ${className}` : ''}`}
      role="group"
      aria-label={t('jobFlow.ariaLabel')}
      data-job-status={status}
    >
      <span className={`job-flow__step job-flow__step--${plan.step1}`}>
        <span className="job-flow__dot" aria-hidden="true" />
        <span>{t('jobFlow.stepAccepted')}</span>
      </span>

      <span className={`job-flow__line${plan.line1 === 'done' ? ' job-flow__line--done' : ''}`} aria-hidden="true" />

      <span className={`job-flow__step job-flow__step--${plan.step2}`}>
        <span className="job-flow__dot" aria-hidden="true" />
        <span>{t('jobFlow.stepSent')}</span>
      </span>

      <span
        className={`job-flow__line${plan.line2 !== 'pending' ? ` job-flow__line--${plan.line2}` : ''}`}
        aria-hidden="true"
      />

      <span className={`job-flow__step job-flow__step--${plan.step3}`}>
        <span className="job-flow__dot" aria-hidden="true" />
        <span>{t(plan.outcomeKey)}</span>
      </span>
    </div>
  );
}
