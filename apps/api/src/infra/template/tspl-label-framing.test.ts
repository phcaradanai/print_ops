import { describe, expect, it } from 'vitest';
import type { PaperProfile, PrintTemplate } from '@printerops/domain';
import { SimpleTemplateRenderer } from './simple-template-renderer.js';
import { frameTsplLabel } from './tspl-label-framing.js';

/**
 * TSPL framing is what makes an authored label actually print.
 *
 * A real TSC (TE210 and friends) buffers the objects it is given and feeds a
 * label only when it meets `PRINT`. A template body without SIZE/CLS/PRINT is
 * therefore accepted by the socket, reported SUCCESS, and never printed — the
 * exact "success but no paper" case these tests pin down.
 */

const NOW = new Date('2026-12-25T00:00:00Z');
const BODY = 'TEXT 10,10,"3",0,1,1,"Hello"';

function profile(overrides: Partial<PaperProfile> = {}): PaperProfile {
  return {
    id: 'paper-tspl',
    code: 'LAB_TSPL_100X50',
    name: 'TSPL label 100 x 50',
    widthMm: 100,
    heightMm: 50,
    marginTopMm: 2,
    marginRightMm: 2,
    marginBottomMm: 2,
    marginLeftMm: 2,
    dpi: 203,
    orientation: 'landscape',
    unit: 'mm',
    fields: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function template(content: string): PrintTemplate {
  return {
    id: 'tpl-tspl',
    templateCode: 'TPL_TSPL',
    name: 'TSPL label',
    engine: 'TSPL',
    content,
    version: 1,
    status: 'PUBLISHED',
    createdBy: 'tester',
    updatedBy: 'tester',
    createdAt: NOW,
    updatedAt: NOW,
  };
}

describe('frameTsplLabel', () => {
  it('frames a body-only template with the profile size, a clear and a print', () => {
    const framed = frameTsplLabel(BODY, profile());

    expect(framed.added).toEqual(['SIZE', 'CLS', 'PRINT']);
    expect(framed.payload).toBe(
      `SIZE 100 mm, 50 mm\r\nCLS\r\n${BODY}\r\nPRINT 1,1\r\n`,
    );
  });

  it('leaves a template that already frames itself byte-identical apart from line endings', () => {
    const authored = `SIZE 100 mm, 50 mm\nCLS\n${BODY}\nPRINT 2,1`;

    const framed = frameTsplLabel(authored, profile());

    expect(framed.added).toEqual([]);
    expect(framed.payload).toBe(
      `SIZE 100 mm, 50 mm\r\nCLS\r\n${BODY}\r\nPRINT 2,1\r\n`,
    );
  });

  it('adds the media gap only when the profile states one', () => {
    expect(frameTsplLabel(BODY, profile()).added).not.toContain('GAP');
    expect(frameTsplLabel(BODY, profile({ gapMm: 3 })).payload).toContain('GAP 3 mm, 0 mm');
  });

  it('does not add a fixed gap over the operator GAPDETECT', () => {
    const framed = frameTsplLabel(`GAPDETECT\r\n${BODY}`, profile({ gapMm: 3 }));

    expect(framed.added).not.toContain('GAP');
    expect(framed.payload).not.toContain('GAP 3 mm');
  });

  it('frames the cell, not the sheet, of a multi-column profile', () => {
    const framed = frameTsplLabel(BODY, profile({
      layout: {
        columns: 3,
        cellWidthMm: 30,
        cellHeightMm: 46,
        columnGapMm: 2,
        rowPitchMm: 46,
        enabled: true,
      },
    }));

    expect(framed.payload.startsWith('SIZE 30 mm, 46 mm\r\n')).toBe(true);
  });

  it('never frames an empty template into a blank label', () => {
    expect(frameTsplLabel('  \r\n\r\n ', profile())).toEqual({ payload: '', added: [] });
  });

  it('does not mistake a longer command for the framing command', () => {
    const framed = frameTsplLabel(`PRINTMODE 0\r\n${BODY}`, profile());

    expect(framed.added).toContain('PRINT');
  });
});

describe('authored SIZE versus the bound paper profile', () => {
  it('keeps an authored SIZE that already matches the profile', () => {
    const framed = frameTsplLabel(
      'SIZE 100 mm, 50 mm\r\nCLS\r\nTEXT 10,10,"3",0,1,1,"x"\r\nPRINT 1,1',
      profile(),
    );

    expect(framed.sizeOverride).toBeUndefined();
    expect(framed.payload).toContain('SIZE 100 mm, 50 mm');
  });

  it('replaces a stale authored SIZE with the profile size and names both', () => {
    const framed = frameTsplLabel(
      'SIZE 100 mm, 150 mm\r\nCLS\r\nTEXT 10,10,"3",0,1,1,"x"\r\nPRINT 1,1',
      profile(),
    );

    expect(framed.sizeOverride).toEqual({
      authoredWidthMm: 100,
      authoredHeightMm: 150,
      widthMm: 100,
      heightMm: 50,
    });
    expect(framed.payload).toContain('SIZE 100 mm, 50 mm');
    expect(framed.payload).not.toContain('150 mm');
  });

  it('reads a bare SIZE as TSPL inches, not millimetres', () => {
    const framed = frameTsplLabel(
      'SIZE 4,6\r\nCLS\r\nTEXT 10,10,"3",0,1,1,"x"\r\nPRINT 1,1',
      profile({ widthMm: 101.6, heightMm: 152.4 }),
    );

    expect(framed.sizeOverride).toBeUndefined();
    // An authored SIZE that describes the same sticker is left as the author
    // wrote it: only a contradiction is rewritten.
    expect(framed.payload).toContain('SIZE 4,6');
  });

  it('prints the sticker size when a 4 x 6 inch template runs on a 100 x 50 mm roll', () => {
    const framed = frameTsplLabel('SIZE 4,6\r\nCLS\r\nPRINT 1,1', profile());

    expect(framed.sizeOverride).toEqual({
      authoredWidthMm: 101.6,
      authoredHeightMm: 152.4,
      widthMm: 100,
      heightMm: 50,
    });
    expect(framed.payload).toContain('SIZE 100 mm, 50 mm');
  });
});

describe('TSPL content extent versus the label dot grid', () => {
  it('measures the far edge of positioned objects in printer dots', () => {
    const framed = frameTsplLabel('BAR 0,0,800,400\r\nTEXT 10,20,"3",0,1,1,"x"', profile());

    expect(framed.extent).toEqual({
      maxXDots: 800,
      maxYDots: 400,
      // 100 mm and 50 mm at 203 dpi.
      labelWidthDots: 799,
      labelHeightDots: 400,
    });
  });

  it('reports no extent when the template draws nothing positioned', () => {
    expect(frameTsplLabel('CLS', profile()).extent).toBeUndefined();
  });
});

describe('SimpleTemplateRenderer TSPL framing', () => {
  const renderer = new SimpleTemplateRenderer();

  it('renders an authored TSPL body as a complete label', async () => {
    const result = await renderer.renderPrintPayload(
      template('TEXT 10,10,"3",0,1,1,"{{patient_name}}"'),
      { patient_name: 'สมศรี' },
      profile(),
    );

    expect(result.renderedPrintPayload).toContain('SIZE 100 mm, 50 mm');
    expect(result.renderedPrintPayload).toContain('CLS');
    expect(result.renderedPrintPayload.trimEnd().endsWith('PRINT 1,1')).toBe(true);
    expect(result.warnings.join(' ')).toContain('TSPL label framing added');
  });

  it('adds nothing to a template that already prints', async () => {
    const result = await renderer.renderPrintPayload(
      template(`SIZE 100 mm, 50 mm\r\nCLS\r\n${BODY}\r\nPRINT 1,1`),
      {},
      profile(),
    );

    expect(result.warnings.join(' ')).not.toContain('TSPL label framing added');
    expect(result.renderedPrintPayload.match(/SIZE /g)).toHaveLength(1);
    expect(result.renderedPrintPayload.match(/PRINT /g)).toHaveLength(1);
  });

  it('prints the profile size and reports a stale template SIZE', async () => {
    const result = await renderer.renderPrintPayload(
      template('SIZE 100 mm, 150 mm\r\nCLS\r\nTEXT 10,10,"3",0,1,1,"x"\r\nPRINT 1,1'),
      {},
      profile(),
    );

    expect(result.renderedPrintPayload).toContain('SIZE 100 mm, 50 mm');
    expect(result.warnings.join(' ')).toContain('TSPL SIZE overridden');
  });

  it('names a template whose coordinates cover only part of the sticker', async () => {
    const result = await renderer.renderPrintPayload(
      template('TEXT 10,10,"3",0,1,1,"{{patient_name}}"'),
      { patient_name: 'สมศรี' },
      profile(),
    );

    expect(result.warnings.join(' ')).toContain('half-empty');
  });

  it('names a template whose coordinates run past the sticker', async () => {
    const result = await renderer.renderPrintPayload(
      template('TEXT 900,10,"3",0,1,1,"x"'),
      {},
      profile(),
    );

    expect(result.warnings.join(' ')).toContain('exceeds the label');
  });

  it('stays quiet when the content is sized for the sticker', async () => {
    const result = await renderer.renderPrintPayload(
      template('SIZE 100 mm, 50 mm\r\nCLS\r\nTEXT 700,350,"3",0,1,1,"x"\r\nPRINT 1,1'),
      {},
      profile(),
    );

    const warnings = result.warnings.join(' ');
    expect(warnings).not.toContain('half-empty');
    expect(warnings).not.toContain('exceeds the label');
  });
});
