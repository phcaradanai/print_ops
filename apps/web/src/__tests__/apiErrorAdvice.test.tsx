import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ApiError, networkApiError } from '../api/errors.js';
import { explainApiError } from '../lib/apiErrorAdvice.js';
import { ErrorState } from '../components/PageState.js';
import { LocaleProvider } from '../i18n/index.js';
import { t } from '../i18n/translations.js';

function expectTranslated(key: string) {
  expect(t('en', key)).not.toBe(key);
  expect(t('th', key)).not.toBe(key);
}

function expectExplanation(
  error: unknown,
  causeKey: string,
  actionKey: string,
) {
  const explanation = explainApiError(error);
  expect(explanation.causeKey).toBe(causeKey);
  expect(explanation.actionKey).toBe(actionKey);
  expectTranslated(explanation.causeKey);
  expectTranslated(explanation.actionKey);
}

describe('explainApiError', () => {
  it('explains an unreachable service', () => {
    expectExplanation(
      networkApiError('/printers', new Error('Failed to fetch')),
      'apiErrorAdvice.network.cause',
      'apiErrorAdvice.network.action',
    );
  });

  it('separates an expired session from a missing permission', () => {
    expectExplanation(
      new ApiError({ status: 401, path: '/jobs', message: 'Unauthorized' }),
      'apiErrorAdvice.session.cause',
      'apiErrorAdvice.session.action',
    );
    expectExplanation(
      new ApiError({ status: 403, path: '/jobs', message: 'Missing permission: job:create' }),
      'apiErrorAdvice.permission.cause',
      'apiErrorAdvice.permission.action',
    );
  });

  it('explains not-found and concurrent edits honestly', () => {
    expectExplanation(
      new ApiError({ status: 404, path: '/printers/x', message: 'Printer not found' }),
      'apiErrorAdvice.notFound.cause',
      'apiErrorAdvice.notFound.action',
    );
    expectExplanation(
      new ApiError({ status: 409, path: '/templates', message: 'Already changed' }),
      'apiErrorAdvice.conflict.cause',
      'apiErrorAdvice.conflict.action',
    );
  });

  it('turns validation and server failures into a next step', () => {
    expectExplanation(
      new ApiError({ status: 400, path: '/paper-profiles', message: 'Width must be > 0' }),
      'apiErrorAdvice.validation.cause',
      'apiErrorAdvice.validation.action',
    );
    expectExplanation(
      new ApiError({ status: 503, path: '/jobs', message: 'Service unavailable' }),
      'apiErrorAdvice.server.cause',
      'apiErrorAdvice.server.action',
    );
  });

  it('prefers a physical error code over the HTTP status', () => {
    const jam = explainApiError(
      new ApiError({ status: 500, path: '/jobs/x', message: 'Print failed', code: 'MEDIA_JAM' }),
    );
    expect(jam.causeKey).toBe('errorAdvice.jam.advice');
    expect(jam.actionKey).toBe('errorAdvice.jam.action');
    expectTranslated(jam.causeKey);
    expectTranslated(jam.actionKey);
  });

  it('explains an unconfirmed print as something to check at the device', () => {
    const unverified = explainApiError(
      new ApiError({
        status: 500,
        path: '/jobs/x',
        message: 'Print result not verifiable',
        code: 'PRINT_NOT_VERIFIABLE',
      }),
    );
    expect(unverified.causeKey).toBe('errorAdvice.unverified.advice');
    expect(unverified.actionKey).toBe('errorAdvice.unverified.action');
  });

  it('names database lock, template and render failures', () => {
    expectExplanation(
      new ApiError({ status: 503, path: '/jobs', message: 'DB locked', code: 'PRINTOPS_DB_LOCKED' }),
      'apiErrorAdvice.dbLocked.cause',
      'apiErrorAdvice.dbLocked.action',
    );
    expectExplanation(
      new ApiError({
        status: 422,
        path: '/jobs',
        message: 'Template profile missing',
        code: 'TEMPLATE_PROFILE_MISSING',
      }),
      'apiErrorAdvice.template.cause',
      'apiErrorAdvice.template.action',
    );
    expectExplanation(
      new ApiError({ status: 500, path: '/jobs', message: 'Render failed', code: 'RENDER_FAILED' }),
      'apiErrorAdvice.render.cause',
      'apiErrorAdvice.render.action',
    );
  });

  it('explains a native-payload refusal as a job-delivery problem, not a device fault', () => {
    // A raw-TCP job whose document could not be turned into native printer
    // commands never reached the printer: the advice must not send the
    // operator to the printer hardware.
    const refused = explainApiError(
      new ApiError({
        status: 500,
        path: '/jobs/x',
        message: 'Direct printing requires a native printer language',
        code: 'NATIVE_PAYLOAD_REQUIRED',
      }),
    );
    // The spooler group used to cover every NATIVE_* code, which told operators
    // to check the runner daemon and spooler queue. A payload that never left
    // the app is a document/conversion problem, so it has its own group.
    expect(refused.causeKey).toBe('errorAdvice.nativeRender.advice');
    expect(refused.actionKey).toBe('errorAdvice.nativeRender.action');
    expectTranslated(refused.causeKey);
    expectTranslated(refused.actionKey);

    // Document-render failures keep the rendering explanation (the RENDER
    // preference wins over the job-advice mapping).
    const renderFailed = explainApiError(
      new ApiError({
        status: 500,
        path: '/jobs/x',
        message: 'HTML rasterisation failed',
        code: 'NATIVE_RENDER_FAILED',
      }),
    );
    expect(renderFailed.causeKey).toBe('apiErrorAdvice.render.cause');
    expect(renderFailed.actionKey).toBe('apiErrorAdvice.render.action');
  });

  it('falls back to an honest unknown explanation', () => {
    expectExplanation(new Error('render crash'), 'apiErrorAdvice.unknown.cause', 'apiErrorAdvice.unknown.action');
  });

  it('understands plain errors thrown by older routes', () => {
    expectExplanation(
      new Error('Job not found for given request_id'),
      'apiErrorAdvice.notFound.cause',
      'apiErrorAdvice.notFound.action',
    );
  });

  it('renders the cause and next step on the shared error surface', () => {
    const err = new ApiError({ status: 403, path: '/templates', message: 'Missing permission: template:write' });
    const html = renderToStaticMarkup(
      <LocaleProvider>
        <ErrorState error={err} />
      </LocaleProvider>,
    );
    expect(html).toContain(t('th', 'apiErrorAdvice.causeLabel'));
    expect(html).toContain(t('th', 'apiErrorAdvice.permission.action'));
    expect(html).toContain('state-panel-explain');
    // The internal permission token must not reach the operator's screen.
    expect(html).not.toContain('Missing permission');
    expect(html).not.toContain('template:write');
  });
});
