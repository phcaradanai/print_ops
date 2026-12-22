import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { SqlitePaperProfileRepository } from '../infra/repos/sqlite/sqlite-paper-profile.repo.js';
import { closeDatabase, initDatabase } from '../infra/db/sqlite.js';

const SQL_WASM_PATH = createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm');

let tempDir: string;

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'printops-sqlite-persistence-'));
  process.env['PRINTOPS_DB_PATH'] = join(tempDir, 'printops.db');
  process.env['SQL_WASM_PATH'] = SQL_WASM_PATH;
  await initDatabase();
});

afterEach(() => {
  closeDatabase();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('SQLite write durability', () => {
  it('persists a paper profile before the process performs its shutdown save', async () => {
    const profiles = new SqlitePaperProfileRepository();
    const created = await profiles.create({
      code: 'DURABLE_LABEL',
      name: 'Durable label',
      widthMm: 70,
      heightMm: 30,
      gapMm: 2,
      marginTopMm: 2,
      marginRightMm: 2,
      marginBottomMm: 2,
      marginLeftMm: 2,
      dpi: 203,
      orientation: 'portrait',
      unit: 'mm',
    });

    // Simulate the desktop host terminating the API sidecar without allowing
    // its normal shutdown hook to run.
    closeDatabase({ save: false });
    await initDatabase();

    await expect(new SqlitePaperProfileRepository().findById(created.id))
      .resolves.toMatchObject({
        code: 'DURABLE_LABEL',
        widthMm: 70,
        heightMm: 30,
        gapMm: 2,
      });
  });

  it('persists the output policy and refuses a value outside the whitelist', async () => {
    const base = {
      name: 'Policy label',
      widthMm: 70,
      heightMm: 30,
      marginTopMm: 1,
      marginRightMm: 1,
      marginBottomMm: 1,
      marginLeftMm: 1,
      dpi: 203,
      orientation: 'landscape' as const,
      unit: 'mm' as const,
    };
    const profiles = new SqlitePaperProfileRepository();
    const created = await profiles.create({ ...base, code: 'POLICY_LABEL', outputPolicy: 'rotate-media' });
    expect(created.outputPolicy).toBe('rotate-media');

    closeDatabase({ save: false });
    await initDatabase();

    await expect(new SqlitePaperProfileRepository().findById(created.id))
      .resolves.toMatchObject({ outputPolicy: 'rotate-media' });

    // An omitted policy is materialised as the documented default, never NULL.
    const defaulted = await new SqlitePaperProfileRepository().create({ ...base, code: 'POLICY_LABEL_DEFAULT' });
    expect(defaulted.outputPolicy).toBe('actual');

    // The repository is the last line of defence for a physical printing
    // decision, exactly like the calibration offsets.
    await expect(new SqlitePaperProfileRepository().update(created.id, { outputPolicy: 'stretch' as never }))
      .rejects.toThrow(/outputPolicy/);
  });
});
