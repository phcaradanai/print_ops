import { describe, expect, it } from 'vitest';
import type { PrintCommand } from '@printerops/domain';
import { MAX_LABEL_PAGES as SHARED_MAX_LABEL_PAGES } from '@printerops/shared';
import { applyHtmlCalibration } from './windows-spooler.adapter.js';
import { createNativeFallbackRenderer, MAX_LABEL_PAGES as ADAPTER_MAX_LABEL_PAGES } from '../raw-tcp-9100/native-fallback.js';
import { CupsPrinterAdapter } from '../cups/cups-printer.adapter.js';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function calibratedCommand(overrides: Partial<PrintCommand> = {}): PrintCommand {
  return {
    jobId: 'job-mp-1',
    printerId: 'printer-1',
    traceId: 'trace-mp-1',
    paperProfileId: 'paper-1',
    connectionUri: 'cups://label-q',
    mimeType: 'text/html',
    copies: 1,
    duplex: false,
    colorMode: 'auto',
    metadata: {
      paperProfile: {
        paperProfileId: 'paper-1',
        widthMm: 75,
        heightMm: 100,
        dpi: 203,
        orientation: 'portrait',
      },
      printerCalibration: {
        printerId: 'printer-1',
        paperProfileId: 'paper-1',
        dpi: 203,
        xOffsetDots: 8,
        yOffsetDots: -4,
      },
    },
    ...overrides,
  };
}

describe('multi-page calibration and transport parity', () => {
  it('wraps calibration inside each data-printops-page section so page 2+ is never clipped', () => {
    const html = '<style data-printops-font>@font-face{}</style>'
      + '<section data-printops-page="1" style="width:75mm;height:100mm"><div data-printops-label-page="true">P1</div></section>'
      + '<section data-printops-page="2" style="width:75mm;height:100mm"><div data-printops-label-page="true">P2</div></section>';

    const out = applyHtmlCalibration(html, {
      widthMm: 75,
      heightMm: 100,
      marginTopMm: 0,
      marginRightMm: 0,
      marginBottomMm: 0,
      marginLeftMm: 0,
      orientation: 'portrait',
    }, calibratedCommand());

    expect(out.startsWith('<style data-printops-font>@font-face{}</style><section data-printops-page="1"')).toBe(true);
    expect(out.match(/data-printops-calibration-frame="true"/g)).toHaveLength(2);
    expect(out.match(/data-printops-calibration-layer="true"/g)).toHaveLength(2);
    expect(out).toMatch(/<section data-printops-page="1"[^>]*><div data-printops-calibration-frame="true"/);
    expect(out).toMatch(/<section data-printops-page="2"[^>]*><div data-printops-calibration-frame="true"/);
    expect(out).toContain('P1');
    expect(out).toContain('P2');
  });

  it('keeps single-page calibration wrapping unchanged', () => {
    const html = '<div data-printops-label-page="true" style="width:75mm;height:100mm">P1</div>';
    const out = applyHtmlCalibration(html, {
      widthMm: 75,
      heightMm: 100,
      marginTopMm: 0,
      marginRightMm: 0,
      marginBottomMm: 0,
      marginLeftMm: 0,
      orientation: 'portrait',
    }, calibratedCommand());
    expect(out.startsWith('<div data-printops-calibration-frame="true"')).toBe(true);
    expect(out.match(/data-printops-calibration-frame="true"/g)).toHaveLength(1);
  });

  it('shares MAX_LABEL_PAGES constant with @printerops/shared and enforces it for raw-tcp-9100', async () => {
    expect(ADAPTER_MAX_LABEL_PAGES).toBe(SHARED_MAX_LABEL_PAGES);
    expect(ADAPTER_MAX_LABEL_PAGES).toBe(8);

    const workDir = await mkdtemp(join(tmpdir(), 'printops-mp-raw-'));
    try {
      const tinyPbm = Buffer.concat([Buffer.from('P4\n8 1\n'), Buffer.from([0x80])]);
      const renderer = createNativeFallbackRenderer({
        createWorkDir: async () => workDir,
        removeWorkDir: async () => {},
        run: async (bin, args) => {
          if (bin === 'chromium') {
            const pdfArg = args.find((arg) => arg.startsWith('--print-to-pdf='))!;
            await writeFile(pdfArg.slice('--print-to-pdf='.length), '%PDF-1.4\n%%EOF\n');
            return { exitCode: 0, stdout: '', stderr: '', timedOut: false };
          }
          if (bin === 'pdfinfo') {
            return { exitCode: 0, stdout: 'Pages: 2\n', stderr: '', timedOut: false };
          }
          if (bin === 'pdftoppm') {
            const prefix = args[args.length - 1]!;
            await writeFile(`${prefix}.pbm`, tinyPbm);
            return { exitCode: 0, stdout: '', stderr: '', timedOut: false };
          }
          return { exitCode: 1, stdout: '', stderr: 'unexpected', timedOut: false };
        },
      });
      const result = await renderer.render({
        sourceMime: 'text/html',
        bytes: Buffer.from(
          '<section data-printops-page="1"><div data-printops-label-page="true" style="width:75mm;height:100mm">P1</div></section>'
          + '<section data-printops-page="2"><div data-printops-label-page="true" style="width:75mm;height:100mm">P2</div></section>',
        ),
        page: {
          widthMm: 75,
          heightMm: 100,
          printableWidthMm: 75,
          printableHeightMm: 100,
          widthDots: 600,
          heightDots: 800,
          marginTopMm: 0,
          marginRightMm: 0,
          marginBottomMm: 0,
          marginLeftMm: 0,
          gapMm: 0,
          dpi: 203,
          orientation: 'portrait',
          rotated: false,
          flipHorizontal: false,
          flipVertical: false,
          outputPolicy: 'actual',
        },
      });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.pages).toHaveLength(2);
        expect(result.combinedPages).toBeUndefined();
        const writtenHtml = await readFile(join(workDir, 'page.html'), 'utf8');
        expect(writtenHtml).toContain('[data-printops-page]:not(:last-child){break-after:page;page-break-after:always}');
      }
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it('omits html{contain:paint} and adds page-break CSS in CUPS for multi-page documents', async () => {
    let capturedHtml = '';
    const adapter = new CupsPrinterAdapter({
      run: async (bin, args) => {
        if (bin === 'lpstat') return 'printer label-q is idle.';
        if (bin === 'chromium') {
          const inputUrl = args[args.length - 1]!;
          const inputPath = new URL(inputUrl);
          capturedHtml = await readFile(inputPath, 'utf8');
          const pdfArg = args.find((arg) => arg.startsWith('--print-to-pdf='))!;
          await writeFile(pdfArg.slice('--print-to-pdf='.length), '%PDF-1.4\n%%EOF\n');
          return '';
        }
        if (bin === 'lp') return 'request id is label-q-42 (1 file(s))';
        return '';
      },
    });
    const result = await adapter.executeCommand(calibratedCommand({
      renderedPrintPayload:
        '<section data-printops-page="1" style="width:75mm;height:100mm"><div data-printops-label-page="true">P1</div></section>'
        + '<section data-printops-page="2" style="width:75mm;height:100mm"><div data-printops-label-page="true">P2</div></section>',
    }));
    expect(result).toMatchObject({
      success: false,
      errorCode: 'PRINT_NOT_VERIFIABLE',
      jobId: 'label-q-42',
      raw: { spoolerAccepted: true },
    });
    expect(capturedHtml).not.toContain('html{contain:paint}');
    expect(capturedHtml).toContain('[data-printops-page]:not(:last-child){break-after:page;page-break-after:always}');
    expect(capturedHtml.match(/data-printops-calibration-frame="true"/g)).toHaveLength(2);
  });
});
