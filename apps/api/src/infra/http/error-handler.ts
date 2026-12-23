/**
 * The API's structured error surface.
 *
 * Routes format the errors they expect themselves; this handler is the fallback
 * for everything that reaches the framework — most importantly a *thrown*
 * geometry error. The paper-profile resolver validates physical dimensions
 * when it resolves them, and job intake resolves geometry outside the render
 * `try`. Without this handler such a profile turned every intake, calibration
 * and sandbox request into Fastify's opaque 500, which tells an integrator
 * nothing and looks like a gateway bug instead of a data problem.
 *
 * The body is RFC 7807-shaped (`type`/`title`/`status`/`detail`/`instance`) with
 * the machine-readable `code` the rest of the API already uses.
 */

import type { FastifyError, FastifyInstance } from 'fastify';
import { AppError } from '@printerops/shared';

export interface ApiProblem {
  type: string;
  title: string;
  status: number;
  code: string;
  detail: string;
  instance?: string;
  issues?: unknown;
}

/**
 * Domain geometry errors are `RangeError`s raised by the paper-profile
 * resolver. Only those messages are re-labelled: a `RangeError` from somewhere
 * else (a Node built-in, an array length) stays an internal error.
 */
const PAPER_GEOMETRY_MESSAGE = /^(widthMm|heightMm|dpi|margin[A-Z]|printable[A-Z]|layout|millimeters)\b/;

export function isPaperGeometryError(error: unknown): error is RangeError {
  return error instanceof RangeError && PAPER_GEOMETRY_MESSAGE.test(error.message);
}

function problem(status: number, code: string, detail: string, instance?: string): ApiProblem {
  return {
    type: `https://printops.local/errors/${code}`,
    title: status >= 500 ? 'Internal server error' : detail.split('.')[0] || detail,
    status,
    code,
    detail,
    ...(instance ? { instance } : {}),
  };
}

export function registerApiErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    // `unknown`, because Fastify's handler type is `FastifyError` and the domain
    // throws RangeErrors that are not in that type: narrowing on `instanceof`
    // over the declared annotation would collapse to `never`.
    const failure: unknown = error;
    if (isPaperGeometryError(failure)) {
      request.log.warn({ err: failure }, 'paper profile geometry rejected');
      // 422: the request is well-formed; the stored geometry cannot print. The
      // message names the setting and both sizes in millimetres and dots.
      return reply.status(422).send({
        ...problem(422, 'PAPER_PROFILE_GEOMETRY', failure.message, request.url),
        title: 'Paper profile geometry is invalid',
        hint: 'Change the named paper-profile setting (layout cell, margins or media size); '
          + 'the message quotes both the stored value and the limit.',
      });
    }
    if (failure instanceof AppError) {
      const status = failure.statusCode >= 400 ? failure.statusCode : 500;
      if (status >= 500) request.log.error({ err: failure }, 'request failed');
      return reply.status(status).send({
        ...problem(status, failure.code, failure.message, request.url),
        ...(failure.details !== undefined ? { issues: failure.details } : {}),
      });
    }
    const fastifyError = (failure ?? {}) as FastifyError;
    const status = typeof fastifyError.statusCode === 'number' && fastifyError.statusCode >= 400
      ? fastifyError.statusCode
      : 500;
    if (status >= 500) request.log.error({ err: fastifyError }, 'request failed');
    return reply.status(status).send({
      ...problem(status, fastifyError.code ?? 'INTERNAL_ERROR', fastifyError.message || 'Request failed', request.url),
      ...(fastifyError.validation ? { issues: fastifyError.validation } : {}),
    });
  });
}
