import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import initSqlJs from 'sql.js';
import { afterEach, describe, expect, it } from 'vitest';
import type { PaperProfile, PrintTemplate } from '@printerops/domain';
import { AppError } from '@printerops/shared';
import { buildApp } from '../app.js';
import { closeDatabase, getDb, initDatabase } from '../infra/db/sqlite.js';
import { CURRENT_SCHEMA_VERSION, runSchemaMigration, schemaVersion } from '../infra/db/sqlite.schema.js';
import { SqlitePaperProfileRepository } from '../infra/repos/sqlite/sqlite-paper-profile.repo.js';
import { InMemoryAuditRepository } from '../infra/repos/in-memory-audit.repo.js';
import { InMemoryEventBus } from '../infra/eventbus/in-memory-eventbus.js';
import { InMemoryJobQueue } from '../infra/queue/in-memory-queue.js';
import { InMemoryJobRepository } from '../infra/repos/in-memory-job.repo.js';
import { InMemoryPaperProfileRepository } from '../infra/repos/in-memory-paper-profile.repo.js';
import { InMemoryPrinterRepository } from '../infra/repos/in-memory-printer.repo.js';
import { InMemoryPrintTemplateRepository } from '../infra/repos/in-memory-template.repo.js';
import { InMemoryTraceRepository } from '../infra/repos/in-memory-trace.repo.js';
import { SimpleTemplateRenderer } from '../infra/template/simple-template-renderer.js';
import { AcceptExternalJobService } from '../services/accept-external-job.service.js';
import { JobPreviewService } from '../services/job-preview.service.js';
import { validatePaperProfileCreate } from '../routes/v1/paper-profile-validation.js';

function summaryProfilePayload() {
  return {
    code: 'SUMMARY_REPEAT',
    name: 'Summary Repeat',
    widthMm: 75,
    heightMm: 100,
    marginTopMm: 0,
    marginRightMm: 0,
    marginBottomMm: 0,
    marginLeftMm: 0,
    dpi: 203,
    orientation: 'portrait' as const,
    unit: 'mm' as const,
    repeatGroups: [{
      id: 'rg_items',
      name: 'รายการยา',
      arrayKey: 'items',
      rowPitchMm: 4.5,
      rowsPerPage: 12,
      direction: 'auto' as const,
    }],
    fields: [
      { id: 'hdr', key: 'patient_name', label: 'ผู้ป่วย', defaultValue: '', type: 'text' as const, xMm: 8, yMm: 96, fontSize: 10, bold: true, color: '#000000', align: 'left' as const, rotation: 270 as const },
      { id: 'pg', key: '$page', label: 'Page', defaultValue: '', prefix: 'หน้า ', type: 'text' as const, xMm: 8, yMm: 20, fontSize: 8, bold: false, color: '#000000', align: 'left' as const, rotation: 270 as const },
      { id: 'tp', key: '$total_pages', label: 'Total', defaultValue: '', prefix: '/ ', type: 'text' as const, xMm: 8, yMm: 10, fontSize: 8, bold: false, color: '#000000', align: 'left' as const, rotation: 270 as const },
      { id: 'seq', repeatGroupId: 'rg_items', key: '$row_index', label: 'ลำดับ', defaultValue: '', type: 'text' as const, xMm: 21.1, yMm: 96.2, fontSize: 8, bold: false, color: '#000000', align: 'left' as const, rotation: 270 as const },
      { id: 'src', repeatGroupId: 'rg_items', key: 'dispense_source', label: 'H/M', defaultValue: '', type: 'text' as const, xMm: 21.1, yMm: 87.8, fontSize: 8, bold: true, color: '#000000', align: 'left' as const, rotation: 270 as const },
      { id: 'drug', repeatGroupId: 'rg_items', key: 'drug_name', label: 'ชื่อยา', defaultValue: '', type: 'text' as const, xMm: 21.1, yMm: 77.9, fontSize: 8, bold: false, color: '#000000', align: 'left' as const, rotation: 270 as const, displayWidthMm: 66, shrinkToFit: true },
      { id: 'qty', repeatGroupId: 'rg_items', key: 'qty', label: 'จำนวน', defaultValue: '', type: 'text' as const, xMm: 21.1, yMm: 9.5, fontSize: 8, bold: false, color: '#000000', align: 'left' as const, rotation: 270 as const },
    ],
  };
}

function makeItems(count: number) {
  return Array.from({ length: count }, (_, idx) => ({
    dispense_source: idx % 2 === 0 ? 'H' : 'M',
    drug_name: `Item ${idx + 1}`,
    qty: String(idx + 1),
  }));
}

describe('paper profile repeat group validation & rendering', () => {
  it('accepts summary 75x100 with rowsPerPage=12 and rejects rowsPerPage=13, multiple groups, and dangling repeatGroupId', () => {
    const valid = summaryProfilePayload();
    expect(validatePaperProfileCreate(valid)).toEqual([]);

    const overflow = { ...valid, repeatGroups: [{ ...valid.repeatGroups[0]!, rowsPerPage: 13 }] };
    const overflowIssues = validatePaperProfileCreate(overflow);
    expect(overflowIssues.some((issue) => issue.field === 'repeatGroups.rg_items.rowsPerPage')).toBe(true);

    const tooMany = {
      ...valid,
      repeatGroups: [
        valid.repeatGroups[0]!,
        { id: 'rg_2', name: 'Second', arrayKey: 'other', rowPitchMm: 4.5, rowsPerPage: 2, direction: 'auto' },
      ],
    };
    expect(validatePaperProfileCreate(tooMany).some((issue) => issue.field === 'repeatGroups')).toBe(true);

    const dangling = {
      ...valid,
      fields: [{ ...valid.fields[0]!, repeatGroupId: 'missing_group' }],
    };
    expect(validatePaperProfileCreate(dangling).some((issue) => issue.field === 'fields.hdr.repeatGroupId')).toBe(true);
  });

  it('creates one job with pageCount=2 for 15 items and rejects 97 items with HTTP 422 RENDER_PAGE_LIMIT_EXCEEDED', async () => {
    const printers = new InMemoryPrinterRepository();
    const printer = await printers.create({
      code: 'P1',
      name: 'Label Printer',
      protocol: 'fake',
      connectionUri: 'fake://p1',
      isActive: true,
      metadata: {},
    });
    const papers = new InMemoryPaperProfileRepository();
    const templates = new InMemoryPrintTemplateRepository();
    const jobs = new InMemoryJobRepository();
    const renderer = new SimpleTemplateRenderer();

    const paper = await papers.create(summaryProfilePayload());
    const tpl = await templates.create({
      templateCode: 'TPL_SUMMARY',
      name: 'Summary (auto)',
      engine: 'HTML',
      status: 'PUBLISHED',
      paperProfileId: paper.id,
      content: '<template data-printops-repeat-group="rg_items" data-array-key="items" data-row-pitch-mm="4.5" data-rows-per-page="12" data-direction="auto"></template>',
      createdBy: 'test',
    });

    const service = new AcceptExternalJobService(
      jobs,
      printers,
      new InMemoryJobQueue(),
      new InMemoryTraceRepository(),
      new InMemoryAuditRepository(),
      new InMemoryEventBus(),
      templates,
      papers,
      renderer,
    );

    const res = await service.execute({
      request_id: 'REQ-15',
      source_system: 'his',
      printer_code: printer.code,
      template_code: tpl.templateCode,
      payload: { patient_name: 'สมชาย', items: makeItems(15) },
    }, 'tester');

    const storedJob = await jobs.findById(res.print_job_id);
    expect(storedJob).toBeDefined();
    expect(storedJob!.metadata['pageCount']).toBe(2);
    expect(storedJob!.renderedPrintPayload).toContain('data-printops-page="1"');
    expect(storedJob!.renderedPrintPayload).toContain('data-printops-page="2"');
    expect(storedJob!.renderedPrintPayload).toContain('Item 12');
    expect(storedJob!.renderedPrintPayload).toContain('Item 13');
    expect(storedJob!.renderedPrintPayload).toContain('หน้า 2');

    // Job preview must preserve both pages without a single-page overflow:hidden frame.
    const previewService = new JobPreviewService(templates, papers, renderer);
    const jobPreview = await previewService.renderForJob(storedJob!);
    expect(jobPreview.available).toBe(true);
    expect(jobPreview.renderedPreview).toContain('data-printops-page="1"');
    expect(jobPreview.renderedPreview).toContain('data-printops-page="2"');
    expect(jobPreview.renderedPreview).not.toContain('<div style="width:75mm;height:100mm;background:#fff;overflow:hidden');

    // 97 items / 12 per page = 9 pages > MAX_LABEL_PAGES (8)
    await expect(service.execute({
      request_id: 'REQ-97',
      source_system: 'his',
      printer_code: printer.code,
      template_code: tpl.templateCode,
      payload: { patient_name: 'เกินหน้า', items: makeItems(97) },
    }, 'tester')).rejects.toSatisfy((err: unknown) => (
      err instanceof AppError && err.code === 'RENDER_PAGE_LIMIT_EXCEEDED' && err.statusCode === 422
    ));
  });

  it('emits REPEAT_GROUP_UNSUPPORTED warning for native engines (DPL, ZPL, TSPL)', async () => {
    const renderer = new SimpleTemplateRenderer();
    const paper: PaperProfile = {
      ...summaryProfilePayload(),
      id: 'p-native',
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    for (const engine of ['DPL', 'ZPL', 'TSPL'] as const) {
      const tpl: PrintTemplate = {
        id: `t-${engine}`,
        templateCode: `T_${engine}`,
        name: engine,
        engine,
        status: 'PUBLISHED',
        version: 1,
        content: engine === 'ZPL' ? '^XA^FO20,20^FD{{patient_name}}^FS^XZ' : '{{patient_name}}',
        paperProfileId: paper.id,
        createdBy: 'test',
        updatedBy: 'test',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const result = await renderer.renderPrintPayload(tpl, { patient_name: 'Alice', items: makeItems(2) }, paper);
      expect(result.renderWarnings?.some((w) => w.code === 'REPEAT_GROUP_UNSUPPORTED' && w.engine === engine)).toBe(true);
      expect(result.warnings.some((w) => w.includes('REPEAT_GROUP_UNSUPPORTED'))).toBe(true);
    }
  });

  it('round-trips repeatGroups through CRUD, export, import, and version restore endpoints', async () => {
    const { app } = await buildApp();
    try {
      const login = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'admin@printerops.local', password: 'Dev-password1!' },
      });
      const auth = { authorization: `Bearer ${(login.json() as { token: string }).token}` };

      const createdRes = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles',
        headers: auth,
        payload: summaryProfilePayload(),
      });
      expect(createdRes.statusCode).toBe(201);
      const created = createdRes.json() as PaperProfile;
      expect(created.repeatGroups).toHaveLength(1);
      expect(created.repeatGroups![0]!.arrayKey).toBe('items');

      const templates = (await app.inject({ method: 'GET', url: '/api/v1/templates', headers: auth })).json() as PrintTemplate[];
      const companion = templates.find((t) => t.paperProfileId === created.id)!;
      expect(companion.content).toContain('data-printops-repeat-group="rg_items"');

      const exported = (await app.inject({
        method: 'GET',
        url: `/api/v1/paper-profiles/${created.id}/export`,
        headers: auth,
      })).json() as { profiles: Array<{ repeatGroups?: unknown[] }> };
      expect(exported.profiles[0]!.repeatGroups).toHaveLength(1);

      const importedRes = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles/import',
        headers: auth,
        payload: exported,
      });
      expect(importedRes.statusCode).toBe(201);
      const imported = (importedRes.json() as { imported: PaperProfile[] }).imported[0]!;
      expect(imported.repeatGroups).toEqual(created.repeatGroups);

      // Update rowsPerPage to 10, then restore version 1 (rowsPerPage: 12)
      const updatedRes = await app.inject({
        method: 'PUT',
        url: `/api/v1/paper-profiles/${created.id}`,
        headers: auth,
        payload: { repeatGroups: [{ ...created.repeatGroups![0]!, rowsPerPage: 10 }] },
      });
      expect(updatedRes.statusCode).toBe(200);
      expect((updatedRes.json() as PaperProfile).repeatGroups![0]!.rowsPerPage).toBe(10);

      const versions = (await app.inject({
        method: 'GET',
        url: `/api/v1/paper-profiles/${created.id}/versions`,
        headers: auth,
      })).json() as Array<{ versionId: string; action: string }>;
      const createdVersion = versions.find((v) => v.action === 'paper_profile.created')!;
      const restoredRes = await app.inject({
        method: 'POST',
        url: `/api/v1/paper-profiles/${created.id}/versions/${createdVersion.versionId}/restore`,
        headers: auth,
      });
      expect(restoredRes.statusCode).toBe(200);
      expect((restoredRes.json() as PaperProfile).repeatGroups![0]!.rowsPerPage).toBe(12);
    } finally {
      await app.close();
    }
  });
});

describe.sequential('SQLite schema v12 -> v13 repeat_groups migration', () => {
  const dirs: string[] = [];
  const originalDbPath = process.env['PRINTOPS_DB_PATH'];

  afterEach(async () => {
    closeDatabase();
    if (originalDbPath === undefined) delete process.env['PRINTOPS_DB_PATH'];
    else process.env['PRINTOPS_DB_PATH'] = originalDbPath;
    while (dirs.length > 0) {
      rmSync(dirs.pop()!, { recursive: true, force: true });
    }
  });

  it('upgrades a v12 paper_profiles table and reads NULL repeat_groups as []', async () => {
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    db.run(`
      CREATE TABLE paper_profiles (
        id TEXT PRIMARY KEY NOT NULL,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        width_mm REAL NOT NULL,
        height_mm REAL NOT NULL,
        gap_mm REAL NOT NULL DEFAULT 0,
        margin_top_mm REAL NOT NULL DEFAULT 0,
        margin_right_mm REAL NOT NULL DEFAULT 0,
        margin_bottom_mm REAL NOT NULL DEFAULT 0,
        margin_left_mm REAL NOT NULL DEFAULT 0,
        dpi INTEGER NOT NULL DEFAULT 203,
        orientation TEXT NOT NULL DEFAULT 'portrait',
        unit TEXT NOT NULL DEFAULT 'mm',
        rotation REAL NOT NULL DEFAULT 0,
        flip_horizontal INTEGER NOT NULL DEFAULT 0,
        flip_vertical INTEGER NOT NULL DEFAULT 0,
        output_policy TEXT NOT NULL DEFAULT 'actual',
        fields TEXT NOT NULL DEFAULT '[]',
        layout TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO paper_profiles (id, code, name, width_mm, height_mm, created_at, updated_at)
      VALUES ('legacy-1', 'LEGACY', 'Legacy', 100, 50, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
      PRAGMA user_version=12;
    `);
    runSchemaMigration(db);
    expect(schemaVersion(db)).toBe(CURRENT_SCHEMA_VERSION);
    expect(CURRENT_SCHEMA_VERSION).toBe(13);
    const cols = db.exec('PRAGMA table_info(paper_profiles)')[0]!.values.map((row) => row[1]);
    expect(cols).toContain('repeat_groups');
    db.close();

    const dir = mkdtempSync(join(tmpdir(), 'printops-v13-'));
    dirs.push(dir);
    process.env['PRINTOPS_DB_PATH'] = join(dir, 'printops.db');
    await initDatabase();
    const repo = new SqlitePaperProfileRepository();
    const created = await repo.create(summaryProfilePayload());
    const reloaded = await repo.findById(created.id);
    expect(reloaded?.repeatGroups).toEqual(summaryProfilePayload().repeatGroups);

    // Explicitly null out repeat_groups to simulate a migrated v12 row.
    getDb().run('UPDATE paper_profiles SET repeat_groups = NULL WHERE id = ?', [created.id]);
    const legacyRead = await repo.findById(created.id);
    expect(legacyRead?.repeatGroups).toEqual([]);
  });
});
