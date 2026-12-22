import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cupsAdminSettings } from '../infra/cups-server-settings.js';

/**
 * The CUPS administrator account has two sources: the station deployment
 * (`CUPS_ADMIN_USER`/`CUPS_ADMIN_PASSWORD`, provisioned inside the CUPS container
 * by `infra/docker/cups/bootstrap.sh`) and the account saved from the CUPS dialog.
 *
 * The deployment's environment is authoritative. Without that rule a stale
 * `cups-admin.json` from an earlier build — for example the dashboard login an
 * operator typed into the CUPS field — would keep answering 403
 * CUPS_ADMIN_REQUIRED even after the station was redeployed with a real account.
 */
describe('cupsAdminSettings credential sources', () => {
  const dirs: string[] = [];

  function settings() {
    const dir = mkdtempSync(join(tmpdir(), 'printops-cups-admin-'));
    dirs.push(dir);
    return { dir, admin: cupsAdminSettings(dir) };
  }

  function saveAccountFile(dir: string, user: string, password: string) {
    writeFileSync(join(dir, 'cups-admin.json'), JSON.stringify({ user, password }), 'utf8');
  }

  beforeEach(() => {
    vi.stubEnv('CUPS_ADMIN_USER', '');
    vi.stubEnv('CUPS_ADMIN_PASSWORD', '');
    vi.stubEnv('CUPS_ADMIN_PASSWORD_FILE', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('uses the account saved on the station when no deployment account is set', async () => {
    const { dir, admin } = settings();
    saveAccountFile(dir, 'cupsadmin', 'Station-pass1!');

    await expect(admin.read()).resolves.toEqual({ user: 'cupsadmin', password: 'Station-pass1!' });
    await expect(admin.status()).resolves.toEqual({
      configured: true,
      user: 'cupsadmin',
      source: 'file',
      managed: false,
    });
  });

  it('reports the deployment account as managed', async () => {
    const { admin } = settings();
    vi.stubEnv('CUPS_ADMIN_USER', 'printops');
    vi.stubEnv('CUPS_ADMIN_PASSWORD', 'Deployment-pass1!');

    await expect(admin.read()).resolves.toEqual({ user: 'printops', password: 'Deployment-pass1!' });
    await expect(admin.status()).resolves.toEqual({
      configured: true,
      user: 'printops',
      source: 'env',
      managed: true,
    });
  });

  it('lets the deployment win over a stale account left by an earlier build', async () => {
    const { dir, admin } = settings();
    saveAccountFile(dir, 'sysadmin@printerops.local', 'Dashboard-password1!');
    vi.stubEnv('CUPS_ADMIN_USER', 'printops');
    vi.stubEnv('CUPS_ADMIN_PASSWORD', 'Deployment-pass1!');

    await expect(admin.read()).resolves.toEqual({ user: 'printops', password: 'Deployment-pass1!' });
    await expect(admin.status()).resolves.toMatchObject({ source: 'env', managed: true, user: 'printops' });
  });

  it('reads the password from a secret file', async () => {
    const { dir, admin } = settings();
    const secret = join(dir, 'cups_admin_password');
    writeFileSync(secret, 'Secret-file-pass1!\n', 'utf8');
    vi.stubEnv('CUPS_ADMIN_USER', 'printops');
    vi.stubEnv('CUPS_ADMIN_PASSWORD_FILE', secret);

    await expect(admin.read()).resolves.toEqual({ user: 'printops', password: 'Secret-file-pass1!' });
  });

  it('keeps the station account when the deployment names a user without a password', async () => {
    const { dir, admin } = settings();
    saveAccountFile(dir, 'cupsadmin', 'Station-pass1!');
    vi.stubEnv('CUPS_ADMIN_USER', 'printops');
    vi.stubEnv('CUPS_ADMIN_PASSWORD_FILE', join(dir, 'missing-secret'));

    await expect(admin.read()).resolves.toEqual({ user: 'cupsadmin', password: 'Station-pass1!' });
    await expect(admin.status()).resolves.toMatchObject({ source: 'file', managed: false });
  });

  it('reports an unconfigured station instead of inventing an account', async () => {
    const { admin } = settings();

    await expect(admin.read()).resolves.toBeUndefined();
    await expect(admin.status()).resolves.toEqual({ configured: false, source: 'none', managed: false });
  });
});
