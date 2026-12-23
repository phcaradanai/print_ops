#!/usr/bin/env node
/**
 * build-resources.mjs — the one implementation of "copy the current SPA build
 * into every directory that is packaged or served".
 *
 * Two copies of `apps/web/dist` ship with a release:
 *   apps/api/dist/static                       (pkg-bundled server.exe snapshot)
 *   apps/desktop/src-tauri/resources/static    (Tauri MSI/NSIS resources)
 *
 * Both used to be hand-copied at different moments, which is how 0.1.88 shipped
 * a December 4th studio bundle that predates the paper-studio drag/rotation
 * work while `apps/web/dist` already contained it. This script always copies
 * from `apps/web/dist`, writes `static/build-info.json` (entry file name, web
 * version, build date), and re-reads what it wrote before reporting success.
 *
 * Usage:
 *   node scripts/build-resources.mjs                  # refresh both packaged dirs
 *   node scripts/build-resources.mjs --target api     # only apps/api/dist/static
 *   node scripts/build-resources.mjs --target desktop # only the Tauri resources
 *   node scripts/build-resources.mjs --target web     # stamp apps/web/dist in place
 *   node scripts/build-resources.mjs --check          # verify, exit 1 on drift
 *
 * `--check` is what the API test suite mirrors: a packaged static directory
 * whose build-info.json (or index.html) names a different entry than the
 * current apps/web/dist/index.html is stale and must not ship.
 */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const WEB_DIST_DIR = join(REPO_ROOT, 'apps', 'web', 'dist');
export const BUILD_INFO_FILE = 'build-info.json';

/** Every static directory that ships the SPA. */
export const PACKAGED_STATIC_DIRS = [
  join(REPO_ROOT, 'apps', 'api', 'dist', 'static'),
  join(REPO_ROOT, 'apps', 'desktop', 'src-tauri', 'resources', 'static'),
];

const TARGET_ALIASES = {
  all: PACKAGED_STATIC_DIRS,
  api: [PACKAGED_STATIC_DIRS[0]],
  desktop: [PACKAGED_STATIC_DIRS[1]],
  web: [WEB_DIST_DIR],
};

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

function readIndexHtml(dir) {
  const indexFile = join(dir, 'index.html');
  if (!existsSync(indexFile)) {
    throw new Error(`${relative(REPO_ROOT, indexFile)} is missing; build the web app first (npm run build -w apps/web)`);
  }
  return readFileSync(indexFile, 'utf8');
}

/**
 * Read the hashed entry module out of a built index.html.
 *
 * Refuses an unhashed entry: the cache policy marks `assets/*` immutable, so a
 * build with a fixed script name would be pinned forever in browsers.
 */
export function parseSpaEntry(indexHtml) {
  const match = /<script[^>]+src="([^"]+\.js)"/i.exec(indexHtml) ?? /<script[^>]+src='([^']+\.js)'/i.exec(indexHtml);
  if (!match) {
    throw new Error('index.html has no <script src="...js"> entry module; refusing to stamp an unverifiable bundle');
  }
  const src = match[1];
  const entry = src.replace(/^\/+/, '');
  const hashMatch = /[-.]([A-Za-z0-9_-]{6,})\.[A-Za-z0-9]+$/.exec(entry);
  if (!hashMatch) {
    throw new Error(`SPA entry "${src}" is not content-hashed; the immutable cache policy depends on a hashed entry name`);
  }
  return { entry, entryHash: hashMatch[1] };
}

export function readWebVersion() {
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'apps', 'web', 'package.json'), 'utf8'));
  if (typeof pkg.version !== 'string' || !pkg.version) {
    throw new Error('apps/web/package.json has no version');
  }
  return pkg.version;
}

/** The stamp written next to every packaged copy of the SPA. */
export function buildInfoForWebDist(webDistDir = WEB_DIST_DIR, now = new Date()) {
  const indexHtml = readIndexHtml(webDistDir);
  const { entry, entryHash } = parseSpaEntry(indexHtml);
  return {
    schemaVersion: 1,
    source: 'apps/web/dist',
    entry,
    entryHash,
    webVersion: readWebVersion(),
    builtAt: now.toISOString(),
    indexHtmlSha256: sha256(indexHtml),
  };
}

function writeStamp(targetDir, buildInfo) {
  const stampPath = join(targetDir, BUILD_INFO_FILE);
  writeFileSync(stampPath, `${JSON.stringify(buildInfo, null, 2)}\n`);
  // Read back instead of trusting the write: the whole point of the stamp is
  // that a deployed directory can be verified, so a silently partial write has
  // to fail here rather than in production.
  const written = JSON.parse(readFileSync(stampPath, 'utf8'));
  if (written.entry !== buildInfo.entry || written.webVersion !== buildInfo.webVersion) {
    throw new Error(`build-info.json at ${relative(REPO_ROOT, targetDir)} did not round-trip`);
  }
}

/**
 * Replace `targetDir` with an exact copy of `webDistDir` plus the build stamp.
 * The directory is removed first so files from the previous bundle (an old
 * hashed chunk, an old studio split) cannot survive a rebuild.
 */
export function writePackagedStatic(webDistDir, targetDir, buildInfo) {
  rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(dirname(targetDir), { recursive: true });
  cpSync(webDistDir, targetDir, { recursive: true });
  writeStamp(targetDir, buildInfo);
}

/** Stamp an in-place build (the Docker image serves apps/web/dist directly). */
export function stampWebDist(webDistDir, buildInfo) {
  writeStamp(webDistDir, buildInfo);
}

/**
 * Compare one packaged directory against the current apps/web/dist build.
 * Returns `{ ok, problems }` rather than throwing so `--check` can list every
 * stale directory instead of stopping at the first.
 */
export function verifyPackagedStatic(webDistDir, targetDir) {
  const label = relative(REPO_ROOT, targetDir).replace(/\\/g, '/');
  const web = buildInfoForWebDist(webDistDir);
  if (!existsSync(join(targetDir, 'index.html'))) {
    return { target: label, ok: false, problems: ['index.html is missing (the SPA was never copied there)'], web };
  }

  const problems = [];
  let stamped;
  try {
    stamped = JSON.parse(readFileSync(join(targetDir, BUILD_INFO_FILE), 'utf8'));
  } catch {
    problems.push(`${BUILD_INFO_FILE} is missing or unreadable`);
  }

  let packagedEntry;
  try {
    packagedEntry = parseSpaEntry(readIndexHtml(targetDir));
  } catch (error) {
    problems.push(`packaged index.html is unreadable: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (packagedEntry && packagedEntry.entry !== web.entry) {
    problems.push(`packaged index.html names ${packagedEntry.entry} but apps/web/dist names ${web.entry}`);
  }
  if (stamped) {
    if (stamped.entry !== web.entry) {
      problems.push(`${BUILD_INFO_FILE} records entry ${String(stamped.entry)} but apps/web/dist names ${web.entry}`);
    }
    if (stamped.entryHash !== web.entryHash) {
      problems.push(`${BUILD_INFO_FILE} records entryHash ${String(stamped.entryHash)} but apps/web/dist entry hashes to ${web.entryHash}`);
    }
    if (stamped.webVersion !== web.webVersion) {
      problems.push(`${BUILD_INFO_FILE} records webVersion ${String(stamped.webVersion)} but apps/web/package.json is ${web.webVersion}`);
    }
  }

  return { target: label, ok: problems.length === 0, problems, web, stamped };
}

/**
 * Refresh every packaged static directory from the current apps/web/dist and
 * fail if any of them does not round-trip. Used by the desktop build scripts.
 */
export function copyCurrentWebBuildToPackagedStatic({ webDistDir = WEB_DIST_DIR, targets = PACKAGED_STATIC_DIRS } = {}) {
  const buildInfo = buildInfoForWebDist(webDistDir);
  const results = [];
  for (const targetDir of targets) {
    writePackagedStatic(webDistDir, targetDir, buildInfo);
    const verification = verifyPackagedStatic(webDistDir, targetDir);
    results.push({ targetDir, buildInfo, verification });
    if (!verification.ok) {
      throw new Error(`packaged static ${verification.target} is stale after copying: ${verification.problems.join('; ')}`);
    }
  }
  return results;
}

function fail(message) {
  console.error(`[build-resources] ${message}`);
  process.exit(1);
}

function selectedTargets(value) {
  if (!value) return PACKAGED_STATIC_DIRS;
  const alias = TARGET_ALIASES[value];
  if (!alias) {
    fail(`unknown --target "${value}"; expected one of ${Object.keys(TARGET_ALIASES).join(', ')}`);
  }
  return alias;
}

function main(argv) {
  const check = argv.includes('--check');
  const quiet = argv.includes('--quiet');
  const targetFlag = argv.indexOf('--target');
  const targetValue = targetFlag >= 0 ? argv[targetFlag + 1] : undefined;
  if (targetFlag >= 0 && !targetValue) fail('--target needs a value (all|api|desktop|web)');

  const targets = selectedTargets(targetValue);

  if (check) {
    let failed = false;
    for (const targetDir of targets) {
      const result = verifyPackagedStatic(WEB_DIST_DIR, targetDir);
      if (result.ok) {
        console.log(`[build-resources] OK ${result.target}: entry ${result.web.entry} (web ${result.web.webVersion})`);
      } else {
        failed = true;
        console.error(`[build-resources] STALE ${result.target}:`);
        for (const problem of result.problems) console.error(`  - ${problem}`);
      }
    }
    if (failed) {
      console.error('[build-resources] Run "node scripts/build-resources.mjs" to refresh the packaged static from apps/web/dist.');
      process.exit(1);
    }
    return;
  }

  const buildInfo = buildInfoForWebDist();
  if (targets.length === 1 && targets[0] === WEB_DIST_DIR) {
    stampWebDist(WEB_DIST_DIR, buildInfo);
    console.log(`[build-resources] Stamped apps/web/dist/${BUILD_INFO_FILE}: entry ${buildInfo.entry} (web ${buildInfo.webVersion})`);
    return;
  }

  if (!quiet) {
    console.log(
      `[build-resources] Copying apps/web/dist → ${targets.length} packaged static dir(s); entry ${buildInfo.entry} (web ${buildInfo.webVersion})`,
    );
  }
  for (const targetDir of targets) {
    if (targetDir === WEB_DIST_DIR) {
      stampWebDist(WEB_DIST_DIR, buildInfo);
      console.log(`[build-resources] Stamped apps/web/dist/${BUILD_INFO_FILE}`);
      continue;
    }
    writePackagedStatic(WEB_DIST_DIR, targetDir, buildInfo);
    const verification = verifyPackagedStatic(WEB_DIST_DIR, targetDir);
    if (!verification.ok) {
      fail(`${verification.target} did not verify after copying: ${verification.problems.join('; ')}`);
    }
    const label = relative(REPO_ROOT, targetDir).replace(/\\/g, '/');
    console.log(`[build-resources] ${label}: ${buildInfo.entry} (${buildInfo.entryHash}), web ${buildInfo.webVersion}, built ${buildInfo.builtAt}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
