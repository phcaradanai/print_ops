import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Drift gate for the packaged SPA.
 *
 * `apps/api/dist/static` and `apps/desktop/src-tauri/resources/static` are the
 * copies that actually ship (server.exe snapshot and Tauri resources). They are
 * populated by `scripts/build-resources.mjs` from `apps/web/dist` and stamped
 * with `build-info.json`. Release 0.1.88 shipped a studio bundle frozen on
 * 2026-12-04 while `apps/web/dist` already contained the paper-studio drag
 * fixes, so this test fails whenever a packaged copy no longer matches what the
 * web workspace currently builds.
 */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const WEB_DIST = join(REPO_ROOT, 'apps', 'web', 'dist');
const WEB_PACKAGE_JSON = join(REPO_ROOT, 'apps', 'web', 'package.json');
const BUILD_INFO_FILE = 'build-info.json';

const PACKAGED_STATIC_DIRS = [
  join(REPO_ROOT, 'apps', 'api', 'dist', 'static'),
  join(REPO_ROOT, 'apps', 'desktop', 'src-tauri', 'resources', 'static'),
];

const webIndexPath = join(WEB_DIST, 'index.html');
const webBuilt = existsSync(webIndexPath);

function sha256(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function readEntry(dir: string): { entry: string; entryHash: string | null } {
  const html = readFileSync(join(dir, 'index.html'), 'utf8');
  const match = /<script[^>]+src="([^"]+\.js)"/i.exec(html);
  if (!match?.[1]) throw new Error(`${dir}/index.html has no <script src="…js"> entry module`);
  const entry = match[1].replace(/^\/+/, '');
  const hashMatch = /[-.]([A-Za-z0-9_-]{6,})\.[A-Za-z0-9]+$/.exec(entry);
  return { entry, entryHash: hashMatch?.[1] ?? null };
}

function readBuildInfo(dir: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(dir, BUILD_INFO_FILE), 'utf8')) as Record<string, unknown>;
}

const suite = webBuilt ? describe : describe.skip;

suite('packaged static matches the current apps/web/dist bundle', () => {
  for (const packagedDir of PACKAGED_STATIC_DIRS) {
    const label = relative(REPO_ROOT, packagedDir).replace(/\\/g, '/');
    const packagedIt = existsSync(join(packagedDir, 'index.html')) ? it : it.skip;

    packagedIt(`${label}/${BUILD_INFO_FILE} records the current apps/web/dist entry`, () => {
      const web = readEntry(WEB_DIST);
      const info = readBuildInfo(packagedDir);

      // The stamp is the thing a deployed revision is verified against, so it
      // has to name the same entry the current web build produces.
      expect(info['entry']).toBe(web.entry);
      expect(info['entryHash']).toBe(web.entryHash);
      expect(readEntry(packagedDir).entry).toBe(web.entry);
      expect(info['webVersion']).toBe(
        (JSON.parse(readFileSync(WEB_PACKAGE_JSON, 'utf8')) as { version: string }).version,
      );
      expect(Date.parse(String(info['builtAt']))).not.toBeNaN();
      expect(info['source']).toBe('apps/web/dist');
    });

    packagedIt(`${label} ships the same index.html and entry chunk as apps/web/dist`, () => {
      const web = readEntry(WEB_DIST);
      const info = readBuildInfo(packagedDir);

      expect(info['indexHtmlSha256']).toBe(sha256(webIndexPath));
      expect(sha256(join(packagedDir, 'index.html'))).toBe(sha256(webIndexPath));
      expect(sha256(join(packagedDir, web.entry))).toBe(sha256(join(WEB_DIST, web.entry)));
    });
  }
});
