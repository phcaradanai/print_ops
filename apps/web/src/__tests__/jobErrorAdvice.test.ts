import { describe, expect, it } from 'vitest';
import { getErrorAdvice } from '../lib/jobErrorAdvice.js';

/**
 * The native (`NATIVE_*`) codes used to fall through to the spooler group, whose
 * advice tells the operator to look at the runner daemon and the spooler queue.
 * A document that renders to two pages, an unset command language or a missing
 * paper profile never reach the printer, so that advice sent people to the wrong
 * machine.
 */
describe('Job error advice for native rendering failures', () => {
  it('sends a multi-page render failure to the document guidance, not the spooler', () => {
    expect(getErrorAdvice('NATIVE_RENDER_FAILED')).toEqual({
      titleKey: 'errorAdvice.nativeRender.title',
      adviceKey: 'errorAdvice.nativeRender.advice',
      actionStepKey: 'errorAdvice.nativeRender.action',
    });
    expect(getErrorAdvice('NATIVE_RENDER_UNAVAILABLE')?.titleKey).toBe('errorAdvice.nativeRender.title');
  });

  it('sends an unknown language to the command-language guidance', () => {
    expect(getErrorAdvice('NATIVE_LANGUAGE_UNKNOWN')?.titleKey).toBe('errorAdvice.nativeLanguage.title');
    expect(getErrorAdvice('NATIVE_LANGUAGE_UNSUPPORTED')?.titleKey).toBe('errorAdvice.nativeLanguage.title');
  });

  it('sends a missing profile to the paper-profile guidance', () => {
    expect(getErrorAdvice('NATIVE_PROFILE_MISSING')?.titleKey).toBe('errorAdvice.nativeProfile.title');
  });

  it('keeps the spooler group for real spooler failures', () => {
    expect(getErrorAdvice('SPOOLER_UNAVAILABLE')?.titleKey).toBe('errorAdvice.spooler.title');
  });

  it('keeps unrelated codes on their own groups', () => {
    expect(getErrorAdvice('PRINTER_ACK_TIMEOUT')?.titleKey).toBe('errorAdvice.timeout.title');
    expect(getErrorAdvice('MEDIA_JAM')?.titleKey).toBe('errorAdvice.jam.title');
    expect(getErrorAdvice(undefined)).toBeNull();
  });
});
