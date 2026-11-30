/**
 * Operator-facing explanation for a failed API call.
 *
 * Every page already shows the server's message. That answers "what failed"
 * only when the message happens to be prose a nurse can read. This module
 * answers the two questions an operator actually asks:
 *
 *   why did it probably happen?   → `causeKey`
 *   what can I do about it now?   → `actionKey`
 *
 * Keys stay here, copy stays in `translations.ts` (EN + TH). A specific
 * server/job error code wins over the HTTP status so "paper jam" is never
 * explained as "the server reported an error"; otherwise the status family
 * decides. Unknown input degrades to an honest neutral explanation, never to
 * a claim that the action succeeded.
 */

import { ApiError } from '../api/errors.js';
import { getErrorAdvice } from './jobErrorAdvice.js';

export interface OperatorExplanation {
  /** i18n key: the most likely cause, in operator language. */
  causeKey: string;
  /** i18n key: the next physical or organisational step. */
  actionKey: string;
}

const NETWORK: OperatorExplanation = {
  causeKey: 'apiErrorAdvice.network.cause',
  actionKey: 'apiErrorAdvice.network.action',
};
const SESSION: OperatorExplanation = {
  causeKey: 'apiErrorAdvice.session.cause',
  actionKey: 'apiErrorAdvice.session.action',
};
const PERMISSION: OperatorExplanation = {
  causeKey: 'apiErrorAdvice.permission.cause',
  actionKey: 'apiErrorAdvice.permission.action',
};
const NOT_FOUND: OperatorExplanation = {
  causeKey: 'apiErrorAdvice.notFound.cause',
  actionKey: 'apiErrorAdvice.notFound.action',
};
const CONFLICT: OperatorExplanation = {
  causeKey: 'apiErrorAdvice.conflict.cause',
  actionKey: 'apiErrorAdvice.conflict.action',
};
const VALIDATION: OperatorExplanation = {
  causeKey: 'apiErrorAdvice.validation.cause',
  actionKey: 'apiErrorAdvice.validation.action',
};
const RATE_LIMIT: OperatorExplanation = {
  causeKey: 'apiErrorAdvice.rateLimit.cause',
  actionKey: 'apiErrorAdvice.rateLimit.action',
};
const SERVER: OperatorExplanation = {
  causeKey: 'apiErrorAdvice.server.cause',
  actionKey: 'apiErrorAdvice.server.action',
};
const UNKNOWN: OperatorExplanation = {
  causeKey: 'apiErrorAdvice.unknown.cause',
  actionKey: 'apiErrorAdvice.unknown.action',
};
const DB_LOCKED: OperatorExplanation = {
  causeKey: 'apiErrorAdvice.dbLocked.cause',
  actionKey: 'apiErrorAdvice.dbLocked.action',
};
const TEMPLATE: OperatorExplanation = {
  causeKey: 'apiErrorAdvice.template.cause',
  actionKey: 'apiErrorAdvice.template.action',
};
const RENDER: OperatorExplanation = {
  causeKey: 'apiErrorAdvice.render.cause',
  actionKey: 'apiErrorAdvice.render.action',
};

/** Codes whose physical advice is already written in `jobErrorAdvice`. */
function physicalAdvice(code: string): OperatorExplanation | null {
  const advice = getErrorAdvice(code);
  if (!advice || advice.titleKey === 'errorAdvice.general.title') return null;
  return { causeKey: advice.adviceKey, actionKey: advice.actionStepKey };
}

export function explainApiError(error: unknown): OperatorExplanation {
  if (error instanceof ApiError) {
    const code = error.code?.toUpperCase() ?? '';

    if (code) {
      if (code.includes('DB_LOCK')) return DB_LOCKED;
      if (code.includes('RENDER')) return RENDER;
      if (code.includes('TEMPLATE') || code.includes('PAPER_PROFILE')) return TEMPLATE;
      const physical = physicalAdvice(code);
      if (physical) return physical;
    }

    if (error.isNetwork) return NETWORK;
    if (error.status === 401) return SESSION;
    if (error.status === 403) return PERMISSION;
    if (error.status === 404) return NOT_FOUND;
    if (error.status === 409) return CONFLICT;
    if (error.status === 429) return RATE_LIMIT;
    if (error.status === 400 || error.status === 422) return VALIDATION;
    if (error.isServer) return SERVER;
    return UNKNOWN;
  }

  // Fetch failures that never became an ApiError (older call sites).
  if (error instanceof Error) {
    if (/failed to fetch|networkerror|load failed|network request failed/i.test(error.message)) {
      return NETWORK;
    }
    if (/not found|ไม่พบ/i.test(error.message)) return NOT_FOUND;
    if (/missing permission|forbidden|ไม่มีสิทธิ์/i.test(error.message)) return PERMISSION;
  }

  return UNKNOWN;
}
