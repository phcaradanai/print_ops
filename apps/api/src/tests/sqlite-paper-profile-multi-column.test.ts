import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CreatePaperProfileInput } from '@printerops/domain';
import { resolvePaperProfileGeometry } from '@printerops/domain';
import { SqlitePaperProfileRepository } from '../infra/repos/sqlite/sqlite-paper-profile.repo.js';
import { closeDatabase, initDatabase } from '../infra/db/sqlite.js';

/**
 * The multi-column switch lives inside the profile's layout JSON column, so the
 * production SQLite path needs the same read migration as the in-memory one: a
 * row written before the switch existed reads back with the effective flag made
 * explicit, and a switched-off row keeps its numbers byte for byte.
 */

const SQL_WASM_PATH = createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm');

let tempDir: string;

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'printops-multicol-'));
  process.env['PRINTOPS_DB_PATH'] = join(tempDir, 'printops.db');
  process.env['SQL_WASM_PATH'] = SQL_WASM_PATH;
  await initDatabase();
});

afterEach(() => {
  closeDatabase();
  rmSync(tempDir, { recursive: true, force: true });
});

const baseInput: Omit<CreatePaperProfileInput, 'fields'> = {
  code: 'LAB_MULTI',
  name: 'Multi-column label',
  widthMm: 104,
  heightMm: 30,
  marginTopMm: 1,
  marginRightMm: 2,
  marginBottomMm: 1,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'landscape',
  unit: 'mm',
};

const TILING = { columns: 2, cellWidthMm: 48, cellHeightMm: 25, columnGapMm: 4, rowPitchMm: 28 };

describe.sequential('paper profile multi-column switch in SQLite', () => {
  it('reads a legacy layout JSON without the flag as a tiling and prints its cells', async () => {
    const created = await new SqlitePaperProfileRepository().create({ ...baseInput, layout: TILING });
    // The row is stored exactly as the older build wrote it: no enabled key.
    expect((created.layout as unknown as Record<string, unknown>)['enabled']).toBe(true);
    expect(created.layout).toMatchObject(TILING);

    // A full close and reopen, i.e. a new process reading the same file.
    closeDatabase({ save: false });
    await initDatabase();

    const loaded = await new SqlitePaperProfileRepository().findById(created.id);
    expect(loaded?.layout).toMatchObject({ ...TILING, enabled: true });
    // The domain resolver therefore still lays out one label per cell.
    const geometry = resolvePaperProfileGeometry(loaded!);
    expect(geometry.layout.columns).toBe(2);
    expect(geometry.cells).toHaveLength(2);
  });

  it('keeps the numbers of a switched-off tiling and resolves it as a single label', async () => {
    const disabled = { ...TILING, enabled: false };
    const created = await new SqlitePaperProfileRepository().create({
      ...baseInput,
      code: 'LAB_MULTI_OFF',
      layout: disabled,
    });
    expect(created.layout).toEqual(disabled);

    closeDatabase({ save: false });
    await initDatabase();

    const loaded = await new SqlitePaperProfileRepository().findById(created.id);
    expect(loaded?.layout).toEqual(disabled);
    const geometry = resolvePaperProfileGeometry(loaded!);
    expect(geometry.layout.columns).toBe(1);
    expect(geometry.cells).toHaveLength(1);
    expect(geometry.printableWidthMm).toBe(100);
  });

  it('reads a legacy one-column layout as single and writes the migrated flag on update', async () => {
    const created = await new SqlitePaperProfileRepository().create({
      ...baseInput,
      code: 'LAB_SINGLE_LEGACY',
      layout: { columns: 1, cellWidthMm: 100, cellHeightMm: 28, columnGapMm: 0, rowPitchMm: 28 },
    });
    expect((created.layout as unknown as Record<string, unknown>)['enabled']).toBe(false);

    const updated = await new SqlitePaperProfileRepository().update(created.id, { layout: { ...TILING } });
    expect(updated.layout).toMatchObject({ ...TILING, enabled: true });
  });
});
