import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LocaleProvider } from '../i18n/index.js';
import {
  JobFlowTrack,
  PrinterHardwareVisual,
  inferPrinterHardwareKind,
} from '../components/hardware/index.js';

function renderWithLocale(node: JSX.Element): string {
  return renderToStaticMarkup(<LocaleProvider>{node}</LocaleProvider>);
}

describe('PrinterHardwareVisual & inferPrinterHardwareKind', () => {
  it('infers thermal-label for ZPL/Honeywell/Zebra printers', () => {
    expect(inferPrinterHardwareKind({ protocol: 'raw-tcp-9100', language: 'zpl', model: 'Honeywell PC42E-T' })).toBe('thermal-label');
    expect(inferPrinterHardwareKind({ protocol: 'cups', name: 'Pharmacy Sticker Zebra ZD421' })).toBe('thermal-label');
  });

  it('infers thermal-receipt for ESC/POS and Epson TM series', () => {
    expect(inferPrinterHardwareKind({ protocol: 'raw-tcp-9100', language: 'escpos', model: 'Epson TM-T88VI' })).toBe('thermal-receipt');
  });

  it('infers office-document for IPP/WinSpool A4 printers', () => {
    expect(inferPrinterHardwareKind({ protocol: 'ipp', model: 'Brother HL-L2375DW' })).toBe('office-document');
  });

  it('maps unknown condition truthfully to unknown LED tone and attaches printing motion only with activeJob', () => {
    const idleHtml = renderWithLocale(
      <PrinterHardwareVisual
        inference={{ protocol: 'raw-tcp-9100', language: 'zpl' }}
        condition={null}
      />,
    );
    expect(idleHtml).toContain('data-hardware-tone="unknown"');
    expect(idleHtml).toContain('data-printing="false"');
    expect(idleHtml).not.toContain('hw-visual--printing');

    const printingHtml = renderWithLocale(
      <PrinterHardwareVisual
        inference={{ protocol: 'raw-tcp-9100', language: 'zpl' }}
        condition="ONLINE"
        activeJob={{ jobId: 'JOB-42', status: 'PRINTING', updatedAt: Date.now() }}
      />,
    );
    expect(printingHtml).toContain('data-hardware-tone="busy"');
    expect(printingHtml).toContain('data-printing="true"');
    expect(printingHtml).toContain('hw-visual--printing');
    expect(printingHtml).toContain('JOB-42');
  });
});

describe('JobFlowTrack', () => {
  it('distinguishes UNVERIFIED from FAILED and SUCCESS', () => {
    const unverified = renderWithLocale(<JobFlowTrack status="UNVERIFIED" surface="obsidian" />);
    const failed = renderWithLocale(<JobFlowTrack status="FAILED" surface="light" />);
    const success = renderWithLocale(<JobFlowTrack status="SUCCESS" surface="light" />);

    expect(unverified).toContain('job-flow--obsidian');
    expect(unverified).toContain('job-flow__step--unverified');
    expect(unverified).not.toContain('job-flow__step--failed');

    expect(failed).toContain('job-flow__step--failed');
    expect(success).toContain('job-flow__step--success');
  });
});
