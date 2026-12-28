import { afterAll, describe, expect, it } from 'vitest';
import { chromium, type Browser } from '@playwright/test';
import type { PaperProfile, PrintTemplate } from '@printerops/domain';
import { fitFontSizePt, PRINT_FONT_NAME, printTextWidthMm } from '@printerops/shared';
import { buildApp } from '../app.js';
import { SimpleTemplateRenderer } from '../infra/template/simple-template-renderer.js';

/**
 * Renders the real print HTML (companion template + renderer, exactly what
 * reaches WebView2) in headless Chromium and measures every field in mm. The
 * editor canvas is checked against the same model and the same shared width
 * function in apps/web/e2e, so together they pin canvas == print.
 */

const PX_PER_MM = 96 / 25.4;
// The evaluate() callbacks run inside Chromium; the API tsconfig has no DOM types.
/* eslint-disable @typescript-eslint/no-explicit-any */
declare const document: any;
declare const getComputedStyle: any;
type HTMLElement = any;
const browser: Browser | null = await chromium.launch().catch(() => null);
afterAll(async () => browser?.close());

const FIELDS = [
  { id: 'l', key: 'left_text', type: 'text', xMm: 3, yMm: 2, fontSize: 10, bold: false, align: 'left' },
  { id: 'c', key: 'center_text', type: 'text', xMm: 28, yMm: 8, fontSize: 12, bold: true, align: 'center' },
  { id: 'r', key: 'right_text', type: 'text', xMm: 50, yMm: 14, fontSize: 9, bold: false, align: 'right' },
  { id: 's', key: 'shrink_text', type: 'text', xMm: 3, yMm: 20, fontSize: 12, bold: false, align: 'left', displayWidthMm: 25, shrinkToFit: true },
  { id: 'w', key: 'wrap_text', type: 'text', xMm: 3, yMm: 8, fontSize: 8, bold: false, align: 'left', displayWidthMm: 14, maxLines: 2 },
].map((f) => ({ label: f.key, defaultValue: '', color: '#000000', ...f }));

const PAYLOAD = {
  left_text: 'HN 0012345',
  center_text: 'นายทดสอบ ระบบ',
  right_text: 'Ward 7A',
  shrink_text: 'นางสาวชื่อยาว นามสกุลยาวมาก',
  wrap_text: 'อาคาร 3 ชั้น 5 ห้อง 512 เตียง 4 ฝั่งหน้าต่าง',
};

describe.skipIf(!browser)('print HTML fidelity in Chromium', () => {
  it('prints every field at the modelled position and width, in the embedded font', async () => {
    const { app } = await buildApp();
    const login = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: 'admin@printerops.local', password: 'Dev-password1!' } });
    const auth = { authorization: `Bearer ${(login.json() as { token: string }).token}` };
    const created = await app.inject({
      method: 'POST', url: '/api/v1/paper-profiles', headers: auth,
      payload: {
        code: 'FIDELITY_60X30', name: 'Fidelity 60x30', widthMm: 60, heightMm: 30,
        marginTopMm: 2, marginRightMm: 2, marginBottomMm: 2, marginLeftMm: 2,
        dpi: 203, orientation: 'landscape', unit: 'mm', fields: FIELDS,
      },
    });
    expect(created.statusCode).toBe(201);
    const profile = created.json() as PaperProfile;
    const templates = await app.inject({ method: 'GET', url: '/api/v1/templates', headers: auth });
    const template = (templates.json() as PrintTemplate[]).find((t) => t.paperProfileId === profile.id)!;

    const { renderedPrintPayload: html } = await new SimpleTemplateRenderer().renderPrintPayload(template, PAYLOAD, profile);
    expect(html).toContain('@font-face');

    const page = await browser!.newPage();
    await page.setContent(html);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate((name) => document.fonts.check(`10pt "${name}"`, 'กA'), PRINT_FONT_NAME)).toBe(true);

    const boxes = await page.evaluate(() => {
      const spans: HTMLElement[] = Array.from(document.querySelectorAll('span[style*="position:absolute"]'));
      const origin = spans[0]!.offsetParent!.getBoundingClientRect();
      return spans.map((span: HTMLElement) => {
        const r = span.getBoundingClientRect();
        return { text: span.textContent ?? '', left: r.left - origin.left, top: r.top - origin.top, width: r.width, height: r.height, fontSize: getComputedStyle(span).fontSize };
      });
    });
    await page.close();

    for (const field of FIELDS) {
      const value = PAYLOAD[field.key as keyof typeof PAYLOAD];
      const box = boxes.find((b) => b.text === value)!;
      expect(box, field.key).toBeDefined();
      const sizePt = field.shrinkToFit ? fitFontSizePt(value, field.fontSize, field.bold, field.displayWidthMm!) : field.fontSize;
      const modelWidthMm = field.displayWidthMm ?? printTextWidthMm(value, sizePt, field.bold);
      const leftMm = box.left / PX_PER_MM;
      const widthMm = box.width / PX_PER_MM;
      const anchorMm = field.align === 'center' ? leftMm + widthMm / 2 : field.align === 'right' ? leftMm + widthMm : leftMm;
      // Anchor within 0.1 mm of margin + field position (landscape: no axis swap).
      expect(Math.abs(anchorMm - (2 + field.xMm)), `${field.key} anchor`).toBeLessThan(0.1);
      expect(Math.abs(box.top / PX_PER_MM - (2 + field.yMm)), `${field.key} top`).toBeLessThan(0.1);
      // The real glyphs match the shared width table the canvas uses: within 1.5%.
      if (!field.displayWidthMm) expect(Math.abs(widthMm - modelWidthMm) / modelWidthMm, `${field.key} width`).toBeLessThan(0.015);
      if (field.maxLines) {
        // Wraps, then clips at exactly maxLines lines of the print line height.
        expect(box.height / PX_PER_MM, 'wrapped height').toBeCloseTo(field.maxLines * 1.2 * field.fontSize * 25.4 / 72, 1);
      }
      if (field.shrinkToFit) {
        expect(parseFloat(box.fontSize) * 0.75, 'shrunk size in pt').toBeCloseTo(sizePt, 1);
        expect(sizePt).toBeLessThan(field.fontSize);
        // The shrunk text itself fits the box.
        expect(printTextWidthMm(value, sizePt, field.bold)).toBeLessThanOrEqual(field.displayWidthMm!);
      }
    }
  }, 60_000);

  it('renders a 15-item repeating-row summary profile to an exact 2-page PDF with rotated row pitch fidelity', async () => {
    const { app } = await buildApp();
    try {
      const login = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: 'admin@printerops.local', password: 'Dev-password1!' } });
      const auth = { authorization: `Bearer ${(login.json() as { token: string }).token}` };
      const created = await app.inject({
        method: 'POST', url: '/api/v1/paper-profiles', headers: auth,
        payload: {
          code: 'SUMMARY_PDF_75X100', name: 'Summary PDF 75x100', widthMm: 75, heightMm: 100,
          marginTopMm: 0, marginRightMm: 0, marginBottomMm: 0, marginLeftMm: 0,
          dpi: 203, orientation: 'portrait', unit: 'mm',
          repeatGroups: [{
            id: 'rg_items', name: 'รายการยา', arrayKey: 'items',
            rowPitchMm: 4.5, rowsPerPage: 12, direction: 'auto',
          }],
          fields: [
            { id: 'pg', key: '$page', label: 'Page', defaultValue: '', prefix: 'หน้า ', type: 'text', xMm: 8, yMm: 20, fontSize: 8, bold: false, color: '#000000', align: 'left', rotation: 270 },
            { id: 'seq', repeatGroupId: 'rg_items', key: '$row_index', label: 'ลำดับ', defaultValue: '', type: 'text', xMm: 21.1, yMm: 96.2, fontSize: 8, bold: false, color: '#000000', align: 'left', rotation: 270 },
            { id: 'drug', repeatGroupId: 'rg_items', key: 'drug_name', label: 'ชื่อยา', defaultValue: '', type: 'text', xMm: 21.1, yMm: 77.9, fontSize: 8, bold: false, color: '#000000', align: 'left', rotation: 270, displayWidthMm: 66, shrinkToFit: true },
          ],
        },
      });
      expect(created.statusCode).toBe(201);
      const profile = created.json() as PaperProfile;
      const templates = await app.inject({ method: 'GET', url: '/api/v1/templates', headers: auth });
      const template = (templates.json() as PrintTemplate[]).find((t) => t.paperProfileId === profile.id)!;

      const items = Array.from({ length: 15 }, (_, idx) => ({ drug_name: `Drug ${idx + 1}` }));
      const rendered = await new SimpleTemplateRenderer().renderPrintPayload(template, { items }, profile);
      expect(rendered.pageCount).toBe(2);

      const page = await browser!.newPage();
      const doc = `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:75mm 100mm;margin:0}html,body{margin:0;padding:0;background:#fff}[data-printops-page]:not(:last-child){break-after:page;page-break-after:always}</style></head><body>${rendered.renderedPrintPayload}</body></html>`;
      await page.setContent(doc);
      await page.evaluate(() => document.fonts.ready);

      const pdfBuffer = await page.pdf({
        width: '75mm',
        height: '100mm',
        margin: { top: '0mm', right: '0mm', bottom: '0mm', left: '0mm' },
        printBackground: true,
      });
      const pdfPages = pdfBuffer.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) ?? [];
      expect(pdfPages.length).toBe(2);

      const positions = await page.evaluate(() => {
        const readRow = (pageNum: number, seqText: string) => {
          const section = document.querySelector(`[data-printops-page="${pageNum}"]`);
          const layer = section?.querySelector('[data-printops-label-layer="true"]');
          if (!section || !layer) return null;
          const spans: HTMLElement[] = Array.from(section.querySelectorAll('[data-printops-field="$row_index"]'));
          const target = spans.find((span) => (span.textContent ?? '').trim() === seqText);
          if (!target) return null;
          return { leftCss: target.style.left, topCss: target.style.top };
        };
        return {
          row1: readRow(1, '1'),
          row12: readRow(1, '12'),
          row13: readRow(2, '13'),
        };
      });
      await page.close();

      expect(positions.row1).toEqual({ leftCss: '21.1mm', topCss: '96.2mm' });
      expect(positions.row12).toEqual({ leftCss: '70.6mm', topCss: '96.2mm' });
      expect(positions.row13).toEqual({ leftCss: '21.1mm', topCss: '96.2mm' });
    } finally {
      await app.close();
    }
  }, 60_000);
});
