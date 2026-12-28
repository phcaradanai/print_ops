import { describe, expect, it, vi } from 'vitest';
import {
  renderLabelFieldsHtml,
  renderLabelPageHtml,
  renderLabelPagesDocumentHtml,
  renderLabelPagesHtml,
  type LabelDesignProfile,
} from './label-design.js';
import {
  MAX_LABEL_PAGES,
  offsetFieldForRow,
  RenderPageLimitExceededError,
  resolveRepeatStepMm,
} from './label-repeat-group.js';
import { fitFontSizePt } from './text-fit.js';

function summaryProfile(): LabelDesignProfile {
  return {
    code: 'summary',
    name: 'Summary Label',
    widthMm: 75,
    heightMm: 100,
    dpi: 203,
    orientation: 'portrait',
    marginTopMm: 0,
    marginRightMm: 0,
    marginBottomMm: 0,
    marginLeftMm: 0,
    repeatGroups: [{
      id: 'rg_items',
      name: 'รายการยา',
      arrayKey: 'items',
      rowPitchMm: 4.5,
      rowsPerPage: 12,
      direction: 'auto',
    }],
    fields: [
      { id: 'hdr', key: 'patient_name', label: 'ผู้ป่วย', type: 'text', xMm: 8, yMm: 96, fontSize: 10, bold: true, color: '#000000', align: 'left', rotation: 270 },
      { id: 'pg', key: '$page', label: 'Page', prefix: 'หน้า ', type: 'text', xMm: 8, yMm: 20, fontSize: 8, bold: false, color: '#000000', align: 'left', rotation: 270 },
      { id: 'tp', key: '$total_pages', label: 'Total', prefix: '/ ', type: 'text', xMm: 8, yMm: 10, fontSize: 8, bold: false, color: '#000000', align: 'left', rotation: 270 },
      { id: 'seq', repeatGroupId: 'rg_items', key: '$row_index', label: 'ลำดับ', defaultValue: '', type: 'text', xMm: 21.1, yMm: 96.2, fontSize: 8, bold: false, color: '#000000', align: 'left', rotation: 270 },
      { id: 'src', repeatGroupId: 'rg_items', key: 'dispense_source', label: 'H/M', defaultValue: '', type: 'text', xMm: 21.1, yMm: 87.8, fontSize: 8, bold: true, color: '#000000', align: 'left', rotation: 270 },
      { id: 'drug', repeatGroupId: 'rg_items', key: 'drug_name', label: 'ชื่อยา', defaultValue: '', type: 'text', xMm: 21.1, yMm: 77.9, fontSize: 8, bold: false, color: '#000000', align: 'left', rotation: 270, displayWidthMm: 66, shrinkToFit: true },
      { id: 'qty', repeatGroupId: 'rg_items', key: 'qty', label: 'จำนวน', defaultValue: '', type: 'text', xMm: 21.1, yMm: 9.5, fontSize: 8, bold: false, color: '#000000', align: 'left', rotation: 270 },
    ],
  };
}

function makeItems(count: number) {
  return Array.from({ length: count }, (_, idx) => ({
    dispense_source: idx % 2 === 0 ? 'H' : 'M',
    drug_name: `Drug ${idx + 1}`,
    qty: String(idx + 1),
  }));
}

describe('repeat group geometry helpers', () => {
  it('resolves auto direction from first member field rotation', () => {
    expect(resolveRepeatStepMm({ rowPitchMm: 4.5, direction: 'auto' }, [{ rotation: 0 }])).toEqual({ dxMm: 0, dyMm: 4.5, direction: 'down' });
    expect(resolveRepeatStepMm({ rowPitchMm: 4.5, direction: 'auto' }, [{ rotation: 270 }])).toEqual({ dxMm: 4.5, dyMm: 0, direction: 'right' });
    expect(resolveRepeatStepMm({ rowPitchMm: 4.5, direction: 'auto' }, [{ rotation: 90 }])).toEqual({ dxMm: -4.5, dyMm: 0, direction: 'left' });
    expect(resolveRepeatStepMm({ rowPitchMm: 4.5, direction: 'auto' }, [{ rotation: 180 }])).toEqual({ dxMm: 0, dyMm: -4.5, direction: 'up' });
  });

  it('honours explicit direction override and offsets fields accurately', () => {
    const step = resolveRepeatStepMm({ rowPitchMm: 4.5, direction: 'down' }, [{ rotation: 270 }]);
    expect(step).toEqual({ dxMm: 0, dyMm: 4.5, direction: 'down' });
    expect(offsetFieldForRow({ xMm: 21.1, yMm: 9.5 }, { dxMm: 4.5, dyMm: 0 }, 11)).toEqual({ xMm: 70.6, yMm: 9.5 });
  });
});

describe('renderLabelPagesHtml with repeating rows', () => {
  it('keeps single-page output byte-for-byte identical when repeatGroups is omitted', () => {
    const profile: LabelDesignProfile = {
      code: 'PLAIN',
      name: 'Plain Label',
      widthMm: 100,
      heightMm: 50,
      dpi: 203,
      orientation: 'landscape',
      marginTopMm: 2,
      marginRightMm: 2,
      marginBottomMm: 2,
      marginLeftMm: 2,
      fields: [
        { id: 'a', key: 'name', type: 'text', xMm: 5, yMm: 5, fontSize: 10, bold: false, color: '#000000', align: 'left' },
      ],
    };
    const expected = renderLabelPageHtml(profile, { values: { name: 'Alice' } });
    const actual = renderLabelPagesHtml(profile, { values: { name: 'Alice' } });
    expect(actual.pageCount).toBe(1);
    expect(actual.warnings).toEqual([]);
    expect(actual.html).toBe(expected);
    expect(actual.html).not.toContain('data-printops-page');
  });

  it('renders 0 items as 1 page with headers intact and warns when arrayKey is missing', () => {
    const missing = renderLabelPagesHtml(summaryProfile(), { values: { patient_name: 'สมชาย' } });
    expect(missing.pageCount).toBe(1);
    expect(missing.html).not.toContain('data-printops-page=');
    expect(missing.html).toContain('สมชาย');
    expect(missing.html).toContain('หน้า 1');
    expect(missing.html).toContain('/ 1');
    expect(missing.html).not.toContain('data-printops-field="drug_name"');
    expect(missing.warnings).toContain('Missing field: items');

    const empty = renderLabelPagesHtml(summaryProfile(), { values: { patient_name: 'สมชาย', items: [] } });
    expect(empty.pageCount).toBe(1);
    expect(empty.warnings).toEqual([]);
    expect(empty.html).not.toContain('data-printops-field="drug_name"');
  });

  it('renders 3 items on 1 page with rotated +xMm pitch and continuous tokens', () => {
    const result = renderLabelPagesHtml(summaryProfile(), {
      values: { patient_name: 'ผู้ป่วย A', items: makeItems(3) },
    });
    expect(result.pageCount).toBe(1);
    expect(result.html).not.toContain('data-printops-page=');
    expect(result.html).toContain('left:21.1mm;top:96.2mm');
    expect(result.html).toContain('left:25.6mm;top:96.2mm');
    expect(result.html).toContain('left:30.1mm;top:96.2mm');
    expect(result.html).toContain('data-printops-field="$row_index"');
    expect(result.html).toContain('>1</span>');
    expect(result.html).toContain('>2</span>');
    expect(result.html).toContain('>3</span>');
    expect(result.html).toContain('หน้า 1');
    expect(result.html).toContain('/ 1');
  });

  it('paginates 15 items into 2 pages with repeated headers, continuous $row_index, and one hoisted font style', () => {
    const result = renderLabelPagesHtml(summaryProfile(), {
      values: { patient_name: 'ผู้ป่วย B', items: makeItems(15) },
    });
    expect(result.pageCount).toBe(2);
    expect(result.pages).toHaveLength(2);
    expect(result.html).toContain('data-printops-page="1"');
    expect(result.html).toContain('data-printops-page="2"');
    expect((result.html.match(/<style data-printops-font>/g) ?? [])).toHaveLength(1);

    const [page1, page2] = result.html.split('data-printops-page="2"');
    expect(page1).toContain('ผู้ป่วย B');
    expect(page1).toContain('หน้า 1');
    expect(page1).toContain('/ 2');
    expect(page1).toContain('Drug 1');
    expect(page1).toContain('Drug 12');
    expect(page1).not.toContain('Drug 13');
    expect(page1).toContain('left:70.6mm;top:96.2mm');
    expect(page1).toContain('break-after:page;page-break-after:always;');

    expect(page2).toContain('ผู้ป่วย B');
    expect(page2).toContain('หน้า 2');
    expect(page2).toContain('/ 2');
    expect(page2).toContain('Drug 13');
    expect(page2).toContain('Drug 15');
    expect(page2).not.toContain('Drug 12');
    expect(page2).toContain('>13</span>');
    expect(page2).toContain('>14</span>');
    expect(page2).toContain('>15</span>');
    expect(page2).toContain('left:21.1mm;top:96.2mm');
    expect(page2).not.toContain('break-after:page');
  });

  it('shrinks only the overflowing row when shrinkToFit is enabled', () => {
    const longDrug = 'Furosemide Sodium Injection Very Long Pharmaceutical Description For Testing Shrink To Fit Behavior 200 mg/20 mL';
    const expectedSize = fitFontSizePt(longDrug, 8, false, 66);
    expect(expectedSize).toBeLessThan(8);

    const result = renderLabelPagesHtml(summaryProfile(), {
      values: {
        patient_name: 'Test',
        items: [
          { dispense_source: 'H', drug_name: 'ORS', qty: '2' },
          { dispense_source: 'M', drug_name: longDrug, qty: '1' },
          { dispense_source: 'H', drug_name: 'PCM', qty: '10' },
        ],
      },
    });
    expect(result.html).toContain(`font-size:${expectedSize}pt;font-weight:400;color:#000000;display:inline-block;width:66mm`);
    expect(result.html).toContain(`font-size:8pt;font-weight:400;color:#000000;display:inline-block;width:66mm;overflow:hidden;text-align:left;white-space:nowrap;">ORS</span>`);
    expect(result.html).toContain(`font-size:8pt;font-weight:400;color:#000000;display:inline-block;width:66mm;overflow:hidden;text-align:left;white-space:nowrap;">PCM</span>`);
  });

  it('keeps row positions intact when dispense_source is null or missing', () => {
    const result = renderLabelPagesHtml(summaryProfile(), {
      values: {
        patient_name: 'Test',
        items: [
          { dispense_source: 'H', drug_name: 'First', qty: '1' },
          { dispense_source: null, drug_name: 'Second', qty: '2' },
          { drug_name: 'Third', qty: '3' },
        ],
      },
    });
    expect(result.html).toContain('left:25.6mm;top:87.8mm;transform-origin:left top;transform:rotate(270deg);font-size:8pt;font-weight:700;color:#000000;white-space:nowrap;"></span>');
    expect(result.html).toContain('left:30.1mm;top:77.9mm');
    expect(result.html).toContain('Third');
  });

  it('allows exactly MAX_LABEL_PAGES (8) and throws RenderPageLimitExceededError on page 9', () => {
    const atLimit = renderLabelPagesHtml(summaryProfile(), {
      values: { patient_name: 'OK', items: makeItems(12 * MAX_LABEL_PAGES) },
    });
    expect(atLimit.pageCount).toBe(MAX_LABEL_PAGES);

    expect(() => renderLabelPagesHtml(summaryProfile(), {
      values: { patient_name: 'TooMany', items: makeItems(12 * MAX_LABEL_PAGES + 1) },
    })).toThrowError(RenderPageLimitExceededError);

    try {
      renderLabelPagesHtml(summaryProfile(), {
        values: { patient_name: 'TooMany', items: makeItems(97) },
      });
    } catch (error) {
      expect(error).toBeInstanceOf(RenderPageLimitExceededError);
      expect((error as RenderPageLimitExceededError).code).toBe('RENDER_PAGE_LIMIT_EXCEEDED');
      expect((error as RenderPageLimitExceededError).statusCode).toBe(422);
    }
  });

  it('invokes renderSymbol per row for barcode/QR fields inside a repeat group', () => {
    const renderSymbol = vi.fn(({ value }: { value: string }) => ({
      image: `data:image/svg+xml;base64,${Buffer.from(`<svg>${value}</svg>`).toString('base64')}`,
    }));
    const profile: LabelDesignProfile = {
      code: 'BC_ROWS',
      name: 'Barcode Rows',
      widthMm: 100,
      heightMm: 60,
      dpi: 203,
      orientation: 'landscape',
      marginTopMm: 2,
      marginRightMm: 2,
      marginBottomMm: 2,
      marginLeftMm: 2,
      repeatGroups: [{ id: 'g1', name: 'Rows', arrayKey: 'items', rowPitchMm: 15, rowsPerPage: 3, direction: 'down' }],
      fields: [
        { id: 'bc', repeatGroupId: 'g1', key: 'sku', type: 'barcode', xMm: 2, yMm: 2, fontSize: 8, bold: false, color: '#000000', align: 'left', barcodeWidthMm: 30, barcodeHeightMm: 10 },
      ],
    };
    const result = renderLabelPagesHtml(profile, {
      values: { items: [{ sku: 'A01' }, { sku: '' }, { sku: 'A03' }] },
      renderSymbol,
    });
    expect(renderSymbol).toHaveBeenCalledTimes(2);
    expect(renderSymbol.mock.calls.map((c) => c[0].value)).toEqual(['A01', 'A03']);
    expect(result.html).toContain('A01');
    expect(result.html).toContain('A03');
  });

  it('emits declarative template marker in renderLabelFieldsHtml and standalone multipage CSS', () => {
    const profile = summaryProfile();
    const fragment = renderLabelFieldsHtml(profile);
    expect(fragment).toContain('<template data-printops-repeat-group="rg_items" data-array-key="items" data-row-pitch-mm="4.5" data-rows-per-page="12" data-direction="auto">');
    expect(fragment).toContain('{{$row_index}}');
    expect(fragment).toContain('{{drug_name}}');
    expect(fragment).toContain('{{$page}}');

    const doc = renderLabelPagesDocumentHtml(profile, { values: { patient_name: 'Doc', items: makeItems(15) } });
    expect(doc.pageCount).toBe(2);
    expect(doc.pageDocuments).toHaveLength(2);
    expect(doc.html).toContain('[data-printops-page]:not(:last-child){break-after:page;page-break-after:always}');
  });

  it('emits line-height on multi-line repeat-group fields while preserving legacy wildcard behavior', () => {
    const profile: LabelDesignProfile = {
      code: 'WILD',
      name: 'Wildcard',
      widthMm: 100,
      heightMm: 50,
      dpi: 203,
      orientation: 'landscape',
      marginTopMm: 2,
      marginRightMm: 2,
      marginBottomMm: 2,
      marginLeftMm: 2,
      fields: [
        { id: 'w', key: 'prescriptions[].drug_name', type: 'text', xMm: 5, yMm: 5, fontSize: 10, bold: false, color: '#000000', align: 'left', displayWidthMm: 80, maxLines: 4 },
        { id: 'i', key: 'items[0].drug_name', type: 'text', xMm: 5, yMm: 30, fontSize: 10, bold: false, color: '#000000', align: 'left' },
      ],
    };
    const html = renderLabelFieldsHtml(profile, {
      prescriptions: [{ drug_name: 'A' }, { drug_name: 'B' }],
      items: [{ drug_name: 'First' }],
    });
    expect(html).toContain('max-height:4.8em;');
    expect(html).not.toContain('line-height:1.2;max-height:4.8em;');
    expect(html).toContain('A<br>B');
    expect(html).toContain('First');

    const repeatProfile: LabelDesignProfile = {
      ...profile,
      repeatGroups: [{ id: 'rg_ml', name: 'ML', arrayKey: 'items', rowPitchMm: 12, rowsPerPage: 2, direction: 'down' }],
      fields: [
        { id: 'ml', repeatGroupId: 'rg_ml', key: 'drug_name', type: 'text', xMm: 5, yMm: 5, fontSize: 8, bold: false, color: '#000000', align: 'left', displayWidthMm: 60, maxLines: 2 },
      ],
    };
    const repeatHtml = renderLabelPagesHtml(repeatProfile, { values: { items: [{ drug_name: 'Line 1\nLine 2' }] } });
    expect(repeatHtml.html).toContain('line-height:1.2;max-height:2.4em;');
  });
});
