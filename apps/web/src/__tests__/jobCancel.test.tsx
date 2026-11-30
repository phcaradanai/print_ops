/**
 * Operator cancel — visibility rule and outcome mapping.
 *
 * The Cancel control was missing from Job Detail entirely (audit S-02): an
 * operator who had queued the wrong template for a patient had no way to stop
 * it. The two pieces that decide whether that control is safe are pure, so they
 * are pinned here:
 *
 *   - WHEN it may appear: `job:cancel` AND a status the server still accepts a
 *     cancel for. Terminal jobs must not offer an action the server refuses.
 *   - WHAT the notice may claim: only an explicit `cancel_outcome: CANCELLED`
 *     means no page will come out. `CANCEL_REQUESTED` (and anything ambiguous)
 *     is informational — the physical result is still unknown.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ROLE_PERMISSIONS } from '@printerops/domain';
import {
  CANCELLABLE_JOB_STATUSES,
  CancelJobDialog,
  cancelNotice,
  cancelOutcomeFromResponse,
  isJobCancellable,
  offersCancelControl,
} from '../pages/JobDetail.js';
import { translations } from '../i18n/translations.js';

const en = (key: string) => translations.en[key] ?? key;
const th = (key: string) => translations.th[key] ?? key;

/** Statuses `CancelJobService` guarantees (pre-dispatch) or best-efforts. */
const LIVE_STATUSES = ['ACCEPTED', 'VALIDATED', 'QUEUED', 'DISPATCHED', 'PRINTING'];
/** Statuses where the outcome is settled — nothing left to cancel. */
const TERMINAL_STATUSES = [
  'SUCCESS',
  'FAILED',
  'TIMEOUT',
  'UNVERIFIED',
  'CANCELLED',
  'DUPLICATE_RETURNED',
  // A status this build has not heard of must never be assumed cancellable.
  'SOMETHING_NEW',
];

describe('cancel visibility (status × permission)', () => {
  it('matches the server-side cancellable status list', () => {
    expect([...CANCELLABLE_JOB_STATUSES]).toEqual(LIVE_STATUSES);
  });

  it('offers Cancel on exactly the statuses the server will accept', () => {
    for (const status of LIVE_STATUSES) {
      expect(isJobCancellable(status), status).toBe(true);
      expect(offersCancelControl(status, true), status).toBe(true);
    }
  });

  it('withholds Cancel without job:cancel, even on a live job', () => {
    // VIEWER holds job:read but not job:cancel: the server would answer 403.
    for (const status of LIVE_STATUSES) {
      expect(offersCancelControl(status, false), status).toBe(false);
    }
  });

  it('never offers Cancel once the outcome is settled', () => {
    for (const status of TERMINAL_STATUSES) {
      expect(isJobCancellable(status), status).toBe(false);
      expect(offersCancelControl(status, true), status).toBe(false);
      expect(offersCancelControl(status, false), status).toBe(false);
    }
  });

  it('agrees with the permission table the API guards with', () => {
    for (const role of ['OWNER', 'ADMIN', 'OPERATOR'] as const) {
      expect(ROLE_PERMISSIONS[role], role).toContain('job:cancel');
    }
    expect(ROLE_PERMISSIONS.VIEWER).not.toContain('job:cancel');
  });
});

describe('cancel outcome mapping', () => {
  it('reads the guarantee level the server reported', () => {
    expect(cancelOutcomeFromResponse({ cancel_outcome: 'CANCELLED' })).toBe('CANCELLED');
    expect(cancelOutcomeFromResponse({ cancel_outcome: 'CANCEL_REQUESTED' })).toBe('CANCEL_REQUESTED');
  });

  it('degrades an ambiguous response to the best-effort outcome', () => {
    // Claiming "no page will come out" without the server saying so is the one
    // mistake this control must not make.
    expect(cancelOutcomeFromResponse({})).toBe('CANCEL_REQUESTED');
    expect(cancelOutcomeFromResponse({ cancel_outcome: 'SOMETHING_NEW' })).toBe('CANCEL_REQUESTED');
    expect(cancelOutcomeFromResponse(null)).toBe('CANCEL_REQUESTED');
    expect(cancelOutcomeFromResponse(undefined)).toBe('CANCEL_REQUESTED');
  });

  it('maps CANCELLED to success and CANCEL_REQUESTED to an info notice', () => {
    expect(cancelNotice('CANCELLED')).toEqual({
      tone: 'ok',
      key: 'page.jobDetail.cancelOutcomeCancelled',
    });
    expect(cancelNotice('CANCEL_REQUESTED')).toEqual({
      tone: 'info',
      key: 'page.jobDetail.cancelOutcomeRequested',
    });
  });

  it('says different things for the two outcomes in both languages', () => {
    const keys = [
      'page.jobDetail.cancelJob',
      'page.jobDetail.cancelTitle',
      'page.jobDetail.cancelBody',
      'page.jobDetail.cancelConfirm',
      'page.jobDetail.cancelOutcomeCancelled',
      'page.jobDetail.cancelOutcomeRequested',
      'permission.disabledHint',
      'common.cancel',
      'common.close',
    ];
    for (const key of keys) {
      expect(en(key), key).not.toBe(key);
      expect(th(key), key).not.toBe(key);
      expect(th(key), key).not.toBe(en(key));
    }

    // The two notices must not read as the same reassurance.
    expect(en('page.jobDetail.cancelOutcomeCancelled'))
      .not.toBe(en('page.jobDetail.cancelOutcomeRequested'));
    expect(en('page.jobDetail.cancelOutcomeRequested').toLowerCase())
      .toContain('still');
  });
});

describe('CancelJobDialog', () => {
  it('stays unmounted while closed', () => {
    expect(renderToStaticMarkup(
      <CancelJobDialog open={false} busy={false} error={null} onClose={() => {}} onConfirm={() => {}} t={en} />,
    )).toBe('');
  });

  it('asks the question with the pre-added copy and both footer choices', () => {
    const html = renderToStaticMarkup(
      <CancelJobDialog open busy={false} error={null} onClose={() => {}} onConfirm={() => {}} t={en} />,
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain(en('page.jobDetail.cancelTitle'));
    expect(html).toContain(en('page.jobDetail.cancelBody'));
    // Keep (dismiss) is the secondary action; confirm is explicit and dangerous.
    expect(html).toContain(en('common.close'));
    expect(html).toContain(en('page.jobDetail.cancelConfirm'));
    expect(html).toContain('ui-button--danger');
  });

  it('renders the same dialog in Thai', () => {
    const html = renderToStaticMarkup(
      <CancelJobDialog open busy={false} error={null} onClose={() => {}} onConfirm={() => {}} t={th} />,
    );
    expect(html).toContain(th('page.jobDetail.cancelTitle'));
    expect(html).toContain(th('page.jobDetail.cancelBody'));
  });

  it('holds both actions while the request is in flight', () => {
    const html = renderToStaticMarkup(
      <CancelJobDialog open busy error={null} onClose={() => {}} onConfirm={() => {}} t={en} />,
    );
    expect(html).toContain('aria-busy="true"');
    // Both footer buttons are disabled, so the dialog cannot be dismissed
    // before the server has answered.
    expect(html.match(/disabled=""/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it('stays open and shows the server message when the request fails', () => {
    const html = renderToStaticMarkup(
      <CancelJobDialog
        open
        busy={false}
        error="Cannot cancel job in status 'SUCCESS'."
        onClose={() => {}}
        onConfirm={() => {}}
        t={en}
      />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('Cannot cancel job in status &#x27;SUCCESS&#x27;.');
    expect(html).toContain('role="alert"');
  });
});
