import { describe, expect, it } from 'vitest';
import type { PaperProfile, PrintTemplate } from '@printerops/domain';
import { SimpleTemplateRenderer } from '../infra/template/simple-template-renderer.js';

function makePaper(overrides: Partial<PaperProfile> = {}): PaperProfile {
  const now = new Date();
  return {
    id: 'paper-transform',
    code: 'LABEL_100X50',
    name: 'Label 100x50',
    widthMm: 100,
    heightMm: 50,
    marginTopMm: 2,
    marginRightMm: 3,
    marginBottomMm: 4,
    marginLeftMm: 5,
    dpi: 203,
    orientation: 'landscape',
    unit: 'mm',
    fields: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeTemplate(): PrintTemplate {
  const now = new Date();
  return {
    id: 'template-transform',
    templateCode: 'TRANSFORM',
    name: 'Transform test',
    engine: 'HTML',
    content: '<div>{{label}}</div><div>{{barcode:code}}</div><div>{{qrcode:code}}</div>',
    version: 1,
    status: 'PUBLISHED',
    createdBy: 'test',
    updatedBy: 'test',
    createdAt: now,
    updatedAt: now,
  };
}

describe('HTML rendering transforms', () => {
  it('uses the Paper Profile transform for print and preview, including barcode/QR output', async () => {
    const renderer = new SimpleTemplateRenderer();
    const paper = makePaper({ rotation: 90, flipHorizontal: true, flipVertical: false });
    const payload = { label: 'Sample label', code: 'ABC123' };

    const print = await renderer.renderPrintPayload(makeTemplate(), payload, paper);
    const preview = await renderer.renderPreview(makeTemplate(), payload, paper);

    for (const output of [print.renderedPrintPayload, preview.renderedPreview]) {
      // The page is the media (100 x 50 mm) and the quarter turn lives on its
      // single content layer. It used to be framed at the rotated bounding box
      // (50 x 100 mm), which is what shifted and clipped the printed label.
      expect(output).toContain('data-printops-label-page="true"');
      expect(output).toContain('width:100mm;height:50mm;');
      expect(output).toContain('data-printops-label-layer="true"');
      // `actual` — the default — prints at 100%: the quarter turn is a pure
      // rotation and the mirror keeps its sign, with no page-wide shrink. The
      // over-sized page is reported through the geometry issues instead.
      expect(output).toContain('transform:rotate(90deg) scaleX(-1)');
      expect(output).not.toContain('scaleY(');
      expect(output).toContain('Sample label');
      expect(output).toContain('data:image/svg+xml;base64,');
    }
  });

  it('applies per-job overrides without changing the physical paper frame', async () => {
    const renderer = new SimpleTemplateRenderer();
    const paper = makePaper({ rotation: 15, flipHorizontal: true, flipVertical: true });
    const options = { rotate: 270, flipHorizontal: false, flipVertical: true };
    const result = await renderer.renderPreview(makeTemplate(), { label: 'Override', code: 'JOB-1' }, paper, options);

    // A 270 deg turn about the page centre, mirrored vertically, at 100%.
    expect(result.renderedPrintPayload).toContain('transform:rotate(270deg) scaleY(-1)');
    expect(result.renderedPreview).toContain('transform:rotate(270deg) scaleY(-1)');
    expect(result.renderedPrintPayload).not.toContain('rotate(15deg)');
    expect(result.renderedPreview).not.toContain('rotate(15deg)');
    // The physical page never changes because a job overrides the transform.
    expect(result.renderedPrintPayload).toContain('width:100mm;height:50mm;');
    expect(result.renderedPreview).toContain('width:100mm;height:50mm;');
  });

  it('only shrinks the page when the profile explicitly asks to fit', async () => {
    const renderer = new SimpleTemplateRenderer();
    const turned = makePaper({ rotation: 90, flipHorizontal: true, flipVertical: false, outputPolicy: 'fit' });
    const payload = { label: 'Fitted', code: 'ABC123' };

    const print = await renderer.renderPrintPayload(makeTemplate(), payload, turned);
    // The same quarter turn, now explicitly fitted: a uniform 50% scale inside
    // the unchanged 100 x 50 mm page, with the mirror keeping its sign.
    expect(print.renderedPrintPayload).toContain('width:100mm;height:50mm;');
    expect(print.renderedPrintPayload).toContain('transform:rotate(90deg) scaleX(-0.5) scaleY(0.5)');
  });

  it('previews one cell of a multi-column profile, the size each job prints', async () => {
    const paper = makePaper({ widthMm: 104, heightMm: 30, orientation: 'landscape', rotation: 0, flipHorizontal: false, flipVertical: false,
      layout: { columns: 2, cellWidthMm: 46, cellHeightMm: 20, columnGapMm: 4, rowPitchMm: 28 } });
    const result = await new SimpleTemplateRenderer().renderPreview(makeTemplate(), { label: 'Cell', code: 'C1' }, paper);
    expect(result.renderedPreview).toContain('width:46mm;height:20mm;');
  });

  it('prints each field with its profile format, leaving barcode data alone', async () => {
    const base = { label: '', defaultValue: '', xMm: 0, yMm: 0, fontSize: 10, bold: false, color: '#000000', align: 'left' as const };
    const paper = makePaper({ rotation: 0, fields: [
      { ...base, id: 'd', key: 'visit.date', type: 'date', dateFormat: 'DD/MM/BBBB' },
      { ...base, id: 'n', key: 'total', type: 'number', decimals: 2, thousands: true, suffix: ' ฿' },
      { ...base, id: 'b', key: 'code', type: 'barcode', prefix: 'X' },
    ] });
    const template = { ...makeTemplate(), content: '<p>{{visit.date}}|{{total}}|{{code}}</p>' };
    const payload = { visit: { date: '2026-11-12' }, total: 1234.5, code: 'ABC' };
    const { renderedPrintPayload } = await new SimpleTemplateRenderer().renderPrintPayload(template, payload, paper);
    expect(renderedPrintPayload).toContain('12/11/2569|1,234.50 ฿|');
    expect(payload.visit.date).toBe('2026-11-12');
  });

  it('escapes payload values in HTML but not in native command engines', async () => {
    const renderer = new SimpleTemplateRenderer();
    const paper = makePaper({ rotation: 0 });
    const payload = { name: 'A&B <img src=x onerror=alert(1)>' };
    const html = await renderer.renderPrintPayload({ ...makeTemplate(), content: '<p>{{name}}</p>' }, payload, paper);
    expect(html.renderedPrintPayload).toContain('<p>A&amp;B &lt;img src=x onerror=alert(1)&gt;</p>');
    const zpl = await renderer.renderPrintPayload({ ...makeTemplate(), engine: 'ZPL', content: '^FD{{name}}^FS' }, payload, paper);
    expect(zpl.renderedPrintPayload).toBe('^FDA&B <img src=x onerror=alert(1)>^FS');
  });

  it('fills defaults for nested keys without clobbering scalars', async () => {
    const base = { label: '', xMm: 0, yMm: 0, fontSize: 10, bold: false, color: '#000000', align: 'left' as const, type: 'text' as const };
    const paper = makePaper({ rotation: 0, fields: [
      { ...base, id: 'a', key: 'patient.hn', defaultValue: 'HN-DEFAULT' },
      { ...base, id: 'b', key: 'ward.name', defaultValue: 'W-DEFAULT' },
    ] });
    const template = { ...makeTemplate(), content: '<p>{{patient.hn}}|{{ward}}</p>' };
    const out = await new SimpleTemplateRenderer().renderPrintPayload(template, { patient: {}, ward: '7A' }, paper);
    expect(out.renderedPrintPayload).toContain('<p>HN-DEFAULT|7A</p>');
  });

  it('renders object-array-object payload fields with bracket and dotted indexes', async () => {
    const renderer = new SimpleTemplateRenderer();
    const payload = {
      patient: { name: 'Somchai' },
      prescriptions: [
        { drug_name: 'Paracetamol', code: '1234567890' },
        { drug_name: 'Amoxicillin', code: '9876543210' },
      ],
    };
    const template = {
      ...makeTemplate(),
      content: '<p>{{patient.name}}|{{prescriptions[0].drug_name}}|{{prescriptions.1.drug_name}}|{{qrcode:prescriptions[0].code}}</p>',
    };
    const print = await renderer.renderPrintPayload(template, payload, makePaper({ rotation: 0 }));
    expect(print.renderedPrintPayload).toContain('<p>Somchai|Paracetamol|Amoxicillin|');
    expect(print.renderedPrintPayload).toContain('data:image/svg+xml;base64,');
    expect(print.warnings).toEqual([]);

    const preview = await renderer.renderPreview(template, payload, makePaper({ rotation: 0 }));
    expect(preview.renderedPreview).toContain('Somchai');
    expect(preview.renderedPreview).toContain('Paracetamol');
  });

  it('applies field formats and defaults inside arrays without mutating the payload', async () => {
    const base = { label: '', defaultValue: '', xMm: 0, yMm: 0, fontSize: 10, bold: false, color: '#000000', align: 'left' as const };
    const paper = makePaper({ rotation: 0, fields: [
      { ...base, id: 'd', key: 'prescriptions[0].date', type: 'date', dateFormat: 'DD/MM/BBBB' },
      { ...base, id: 'n', key: 'prescriptions[0].total', type: 'number', decimals: 2, thousands: true, suffix: ' ฿' },
      { ...base, id: 't', key: 'prescriptions[0].note', type: 'text', defaultValue: 'TAKE AFTER MEAL' },
    ] });
    const payload = { prescriptions: [{ date: '2026-11-12', total: 1234.5, note: '' }] };
    const template = {
      ...makeTemplate(),
      content: '<p>{{prescriptions[0].date}}|{{prescriptions[0].total}}|{{prescriptions[0].note}}</p>',
    };
    const { renderedPrintPayload } = await new SimpleTemplateRenderer().renderPrintPayload(template, payload, paper);
    expect(renderedPrintPayload).toContain('<p>12/11/2569|1,234.50 ฿|TAKE AFTER MEAL</p>');
    expect(payload.prescriptions[0]!.date).toBe('2026-11-12');
    expect(payload.prescriptions[0]!.total).toBe(1234.5);
    expect(payload.prescriptions[0]!.note).toBe('');
  });

  it('projects dynamically sized arrays into printable lines and formats every item', async () => {
    const base = { label: '', defaultValue: '', xMm: 0, yMm: 0, fontSize: 10, bold: false, color: '#000000', align: 'left' as const };
    const paper = makePaper({ rotation: 0, fields: [
      { ...base, id: 'drugs', key: 'prescriptions[].drug_name', type: 'text', defaultValue: 'NO DRUGS', displayWidthMm: 40, maxLines: 4 },
      { ...base, id: 'totals', key: 'prescriptions[].total', type: 'number', defaultValue: 'NO TOTAL', decimals: 2, thousands: true, suffix: ' ฿' },
    ] });
    const template = {
      ...makeTemplate(),
      content: '<p>{{prescriptions[].drug_name}}</p><div>{{prescriptions[].total}}</div>',
    };
    const renderer = new SimpleTemplateRenderer();
    const payload = {
      prescriptions: [
        { drug_name: 'Paracetamol', total: 1000 },
        { drug_name: 'Amoxicillin', total: 2500 },
        { drug_name: 'ORS', total: 45 },
      ],
    };
    const rendered = await renderer.renderPrintPayload(template, payload, paper);
    expect(rendered.renderedPrintPayload).toContain('<p>Paracetamol<br>Amoxicillin<br>ORS</p>');
    expect(rendered.renderedPrintPayload).toContain('<div>1,000.00 ฿<br>2,500.00 ฿<br>45.00 ฿</div>');
    expect(payload.prescriptions[0]!.total).toBe(1000);

    const empty = await renderer.renderPrintPayload(template, { prescriptions: [] }, paper);
    expect(empty.renderedPrintPayload).toContain('<p>NO DRUGS</p>');
    expect(empty.renderedPrintPayload).toContain('<div>NO TOTAL</div>');
    expect(empty.warnings).toEqual([]);
  });
});
