import { describe, expect, it } from 'vitest';
import {
  MAX_REPRINT_COPIES,
  clampReprintCopies,
  countReprintCopyDeviations,
  defaultBatchCopies,
  originalCopies,
  retainFailedReprintTargets,
  shortJobId,
  summarizeReprintResults,
  validateReprintReason,
  type ControlReprintOutcome,
} from '../pages/WebControlJobs.js';

function outcome(
  jobId: string,
  ok: boolean,
  error?: string,
): ControlReprintOutcome {
  return { jobId, copies: 1, reason: 'Torn label at the ward', ok, ...(error ? { error } : {}) };
}

describe('clampReprintCopies', () => {
  it('keeps a whole number inside the dashboard ceiling', () => {
    expect(clampReprintCopies(1)).toBe(1);
    expect(clampReprintCopies(5)).toBe(5);
    expect(clampReprintCopies(MAX_REPRINT_COPIES)).toBe(MAX_REPRINT_COPIES);
  });

  it('clamps an out-of-range or fractional value instead of accepting it', () => {
    expect(clampReprintCopies(0)).toBe(1);
    expect(clampReprintCopies(-4)).toBe(1);
    expect(clampReprintCopies(MAX_REPRINT_COPIES + 5)).toBe(MAX_REPRINT_COPIES);
    expect(clampReprintCopies(2.6)).toBe(3);
  });

  it('turns missing or nonsensical input into one copy', () => {
    expect(clampReprintCopies(null)).toBe(1);
    expect(clampReprintCopies(undefined)).toBe(1);
    expect(clampReprintCopies('')).toBe(1);
    expect(clampReprintCopies('abc')).toBe(1);
    expect(clampReprintCopies(Number.NaN)).toBe(1);
  });
});

describe('originalCopies', () => {
  it('reads the job copy count', () => {
    expect(originalCopies({ copies: 3 })).toBe(3);
  });

  it('keeps an original above the input ceiling truthful instead of shrinking it', () => {
    // The 20 cap belongs to the batch input, not to what the job asked for:
    // dynamic intake allows more copies, so the dialog must show the real number.
    expect(originalCopies({ copies: 25 })).toBe(25);
    expect(originalCopies({ copies: 100 })).toBe(100);
  });

  it('treats a missing count as the single copy older snapshots imply', () => {
    expect(originalCopies({})).toBe(1);
    expect(originalCopies({ copies: null })).toBe(1);
  });
});

describe('defaultBatchCopies', () => {
  it('never collapses a multi-job batch to one copy', () => {
    expect(defaultBatchCopies([{ copies: 1 }, { copies: 5 }])).toBe(5);
  });

  it('uses the highest original so no job prints fewer than it asked for', () => {
    expect(defaultBatchCopies([{ copies: 2 }, { copies: 1 }, { copies: 4 }])).toBe(4);
  });

  it('uses the original for a single job', () => {
    expect(defaultBatchCopies([{ copies: 3 }])).toBe(3);
  });

  it('falls back to one when every original is missing or empty', () => {
    expect(defaultBatchCopies([])).toBe(1);
    expect(defaultBatchCopies([{}, { copies: null }])).toBe(1);
  });

  it('caps the plan at the dashboard maximum', () => {
    expect(defaultBatchCopies([{ copies: 25 }, { copies: 3 }])).toBe(MAX_REPRINT_COPIES);
  });
});

describe('countReprintCopyDeviations', () => {
  it('is zero when the batch number matches every original', () => {
    expect(countReprintCopyDeviations([{ copies: 2 }, { copies: 2 }], 2)).toBe(0);
  });

  it('counts jobs that would print fewer copies than their original', () => {
    expect(countReprintCopyDeviations([{ copies: 1 }, { copies: 3 }], 1)).toBe(1);
  });

  it('counts jobs that would print more copies than their original', () => {
    expect(countReprintCopyDeviations([{ copies: 1 }, { copies: 2 }], 2)).toBe(1);
  });

  it('flags a 25-copy original against the capped plan, not silently accepts it', () => {
    // The plan cannot exceed 20, so the deviation must stay visible and require
    // the operator's explicit confirmation rather than being rounded away.
    expect(countReprintCopyDeviations([{ copies: 25 }], MAX_REPRINT_COPIES)).toBe(1);
    expect(countReprintCopyDeviations([{ copies: 25 }, { copies: 20 }], MAX_REPRINT_COPIES)).toBe(1);
  });

  it('is zero for an empty batch (nothing to deviate from)', () => {
    expect(countReprintCopyDeviations([], 5)).toBe(0);
  });
});

describe('validateReprintReason', () => {
  it('rejects an empty reason', () => {
    expect(validateReprintReason('')).toBe('required');
  });

  it('rejects whitespace, which is not an operator-supplied cause', () => {
    expect(validateReprintReason('   ')).toBe('required');
    expect(validateReprintReason('\n\t ')).toBe('required');
  });

  it('accepts a reason the operator typed', () => {
    expect(validateReprintReason('Label tore at the nursing station')).toBeNull();
    expect(validateReprintReason('  ลูกค้าขอเพิ่มอีกชุด  ')).toBeNull();
  });
});

describe('summarizeReprintResults', () => {
  it('reports per-job printed and not-printed counts, not a single verdict', () => {
    const summary = summarizeReprintResults([
      outcome('job-a', true),
      outcome('job-b', false, 'printer offline'),
      outcome('job-c', true),
    ]);
    expect(summary.total).toBe(3);
    expect(summary.succeeded).toBe(2);
    expect(summary.failed).toBe(1);
    expect(summary.allSucceeded).toBe(false);
    expect(summary.failedJobIds).toEqual(['job-b']);
  });

  it('marks all succeeded only when every job went through', () => {
    expect(
      summarizeReprintResults([outcome('job-a', true), outcome('job-b', true)]).allSucceeded,
    ).toBe(true);
    expect(summarizeReprintResults([outcome('job-a', false, 'timeout')]).allSucceeded).toBe(false);
  });

  it('does not claim success for an empty result list', () => {
    const summary = summarizeReprintResults([]);
    expect(summary.total).toBe(0);
    expect(summary.allSucceeded).toBe(false);
  });
});

describe('retainFailedReprintTargets', () => {
  const targets = [{ id: 'job-a' }, { id: 'job-b' }, { id: 'job-c' }];

  it('keeps only the targets that did not print on a partial failure', () => {
    const kept = retainFailedReprintTargets(targets, [
      outcome('job-a', true),
      outcome('job-b', false, 'printer offline'),
    ]);
    expect(kept.map((target) => target.id)).toEqual(['job-b', 'job-c']);
  });

  it('returns every target when nothing printed', () => {
    const kept = retainFailedReprintTargets(targets, targets.map((target) => outcome(target.id, false)));
    expect(kept.map((target) => target.id)).toEqual(['job-a', 'job-b', 'job-c']);
  });

  it('clears the targets only when every job succeeded', () => {
    const kept = retainFailedReprintTargets(
      targets,
      targets.map((target) => outcome(target.id, true)),
    );
    expect(kept).toEqual([]);
  });
});

describe('shortJobId', () => {
  it('names a job by its short id in the confirmation list', () => {
    expect(shortJobId('3f7a1c2e-91b4-4d6f-8a01-000000000001')).toBe('3f7a1c2e');
    expect(shortJobId('short')).toBe('short');
  });
});
