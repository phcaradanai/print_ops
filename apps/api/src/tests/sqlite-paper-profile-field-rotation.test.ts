import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CreatePaperProfileInput, PaperProfileField } from '@printerops/domain';
import { renderLabelFieldsHtml } from '@printerops/shared';
import { SqlitePaperProfileRepository } from '../infra/repos/sqlite/sqlite-paper-profile.repo.js';
import { closeDatabase, initDatabase } from '../infra/db/sqlite.js';

/**
 * The field rotation lives inside the profile's `fields` JSON column, so there is
 * no schema migration. These tests prove the two halves of that claim against a
 * real SQLite file: a legacy row whose field JSON has no `rotation` key still
 * loads and prints upright, and a stored quarter turn survives a process-level
 * close/reopen.
 */

const SQL_WASM_PATH = createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm');

let tempDir: string;

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'printops-field-rotation-'));
  process.env['PRINTOPS_DB_PATH'] = join(tempDir, 'printops.db');
  process.env['SQL_WASM_PATH'] = SQL_WASM_PATH;
  await initDatabase();
});

afterEach(() => {
  closeDatabase();
  rmSync(tempDir, { recursive: true, force: true });
});

/** A profile as an older build wrote it: the field JSON has no rotation key. */
const LEGACY_NAME_FIELD = {
  id: 'f-name',
  key: 'patient_name',
  label: 'ชื่อผู้ป่วย',
  defaultValue: 'นางสาวสมศรี ใจดี',
  type: 'text',
  xMm: 5,
  yMm: 5,
  fontSize: 10,
  bold: true,
  color: '#000000',
  align: 'left',
  displayWidthMm: 40,
} as PaperProfileField;

const baseInput: Omit<CreatePaperProfileInput, 'fields'> = {
  code: 'LAB_LEGACY_ROT',
  name: 'Legacy label',
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'landscape',
  unit: 'mm',
};

describe.sequential('paper profile field rotation in SQLite', () => {
  it('reads a legacy field JSON without the key as unrotated, with no migration', async () => {
    const created = await new SqlitePaperProfileRepository().create({
      ...baseInput,
      fields: [LEGACY_NAME_FIELD],
    });
    // The field object is stored verbatim: the key simply is not there.
    expect((created.fields[0] as unknown as Record<string, unknown>)['rotation']).toBeUndefined();

    // A full close and reopen, i.e. a new process reading the same file.
    closeDatabase({ save: false });
    await initDatabase();

    const loaded = await new SqlitePaperProfileRepository().findById(created.id);
    expect(loaded?.fields[0]?.rotation).toBeUndefined();
    // Every consumer treats absent as 0, so the legacy profile prints upright.
    expect(renderLabelFieldsHtml(loaded!)).not.toContain('rotate(');
  });

  it('round-trips a stored quarter turn through the fields JSON', async () => {
    const created = await new SqlitePaperProfileRepository().create({
      ...baseInput,
      code: 'LAB_ROTATED',
      fields: [{ ...LEGACY_NAME_FIELD, rotation: 270 }],
    });
    expect(created.fields[0]?.rotation).toBe(270);

    closeDatabase({ save: false });
    await initDatabase();

    const loaded = await new SqlitePaperProfileRepository().findById(created.id);
    expect(loaded?.fields[0]?.rotation).toBe(270);
    // The renderer emits the turn from the same stored value.
    expect(renderLabelFieldsHtml(loaded!)).toContain('transform:rotate(270deg)');
  });
});
