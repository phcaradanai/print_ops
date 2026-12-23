import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join, normalize } from 'node:path';
import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * Static serving for the built SPA.
 *
 * The packaged API and the desktop shell both serve `apps/web/dist`, and that
 * bundle is replaced wholesale on every release. The header policy below is the
 * one part of serving that has to be right or an operator can keep running an
 * old studio build for days:
 *
 * - content-hashed files (`assets/index-BXQeMYpL.js`, any `name-<hash>.ext`) never
 *   change bytes for a given URL, so they are cached for a year and marked
 *   immutable — no revalidation request at all;
 * - `index.html` (and every other non-hashed entry such as `ui-blueprint/*.json`)
 *   always revalidates (`no-cache`) and carries an ETag, so a replaced document
 *   is picked up on the next navigation while an unchanged one costs a 304.
 *
 * Serving that document without either header (the previous behaviour) let a
 * pinned `index.html` keep pointing at the previous release's `assets/…` chunk,
 * which is exactly the "dragging does not work" report: the fix shipped in
 * 0.1.88 but the browser never asked for the new bundle.
 */

/** Year-long immutable caching for content-hashed build output. */
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

/** Revalidate on every load for documents, entry points and other unhashed files. */
export const REVALIDATE_CACHE_CONTROL = 'no-cache';

/** Build stamp written next to the copied SPA by `scripts/build-resources.mjs`. */
export const BUILD_INFO_FILE = 'build-info.json';

const MIME_TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.cjs': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.json': 'application/json',
  '.map': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain',
};

/** What this process actually serves as the operator UI. */
export interface WebBuildInfo {
  schemaVersion: number;
  /** Entry module as referenced by index.html, without a leading slash. */
  entry: string;
  /** Content hash segment of the entry file name, when the build is hashed. */
  entryHash: string | null;
  webVersion: string | null;
  builtAt: string | null;
  /** Where the stamp came from: a `build-info.json` path or `index.html-derived`. */
  source: string;
  indexSha256: string | null;
}

interface CachedFile {
  size: number;
  mtimeMs: number;
  etag: string;
  content: Buffer;
}

/** Bounded cache so a 5 MB asset is not re-read and re-hashed on every request. */
const fileCache = new Map<string, CachedFile>();
const MAX_CACHED_FILES = 256;

export function mimeTypeForFileName(fileName: string): string | undefined {
  const dot = fileName.lastIndexOf('.');
  if (dot < 0) return undefined;
  return MIME_TYPES[fileName.slice(dot).toLowerCase()];
}

/**
 * True when the file name encodes its own content hash, which makes the URL
 * safe to cache forever. Vite emits every compiled chunk into `assets/` with a
 * hash, so the whole directory qualifies.
 */
export function isContentHashedPath(relPath: string): boolean {
  const path = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!path || path.toLowerCase().endsWith('.html')) return false;
  if (path.startsWith('assets/')) return true;
  const base = path.slice(path.lastIndexOf('/') + 1);
  // index-BXQeMYpL.js, PaperProfiles-Dx0JA5_B.js, logo.9f2c1a3b.svg
  return /[-.][A-Za-z0-9_-]{8}\.[A-Za-z0-9]+$/.test(base);
}

export function cacheControlForStaticPath(relPath: string): string {
  return isContentHashedPath(relPath) ? IMMUTABLE_CACHE_CONTROL : REVALIDATE_CACHE_CONTROL;
}

/** Strip the leading slash and any query string / fragment from a request URL. */
function toRelativePath(urlPath: string): string {
  const withoutQuery = (urlPath.split('?')[0] ?? '').split('#')[0] ?? '';
  let decoded = withoutQuery;
  try {
    decoded = decodeURIComponent(withoutQuery);
  } catch {
    // A malformed escape sequence stays as-is; the lookup below simply misses.
  }
  return decoded.replace(/^\/+/, '');
}

/**
 * Resolve `relPath` inside the first static root that has it. Returns undefined
 * for anything that would escape a root, so a crafted `..%2f` cannot read the
 * host filesystem.
 */
export function resolveStaticFile(roots: readonly string[], relPath: string): string | undefined {
  const normalized = normalize(relPath).replace(/^[\\/]+/, '');
  if (!normalized || normalized === '.') return undefined;
  if (normalized.split(/[\\/]/).some((segment) => segment === '..')) return undefined;
  for (const root of roots) {
    const filePath = join(root, normalized);
    try {
      if (statSync(filePath).isFile()) return filePath;
    } catch {
      // Not in this root; try the next one.
    }
  }
  return undefined;
}

function loadFile(filePath: string): CachedFile | undefined {
  try {
    const stat = statSync(filePath);
    if (!stat.isFile()) return undefined;
    const cached = fileCache.get(filePath);
    if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached;
    const content = readFileSync(filePath);
    const digest = createHash('sha1').update(content).digest('base64url').slice(0, 27);
    const entry: CachedFile = {
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      etag: `"${digest}-${content.length}"`,
      content,
    };
    if (fileCache.size >= MAX_CACHED_FILES) {
      const oldest = fileCache.keys().next();
      if (!oldest.done) fileCache.delete(oldest.value);
    }
    fileCache.set(filePath, entry);
    return entry;
  } catch {
    return undefined;
  }
}

/** RFC 9110 If-None-Match evaluation, tolerant of weak validators and lists. */
export function ifNoneMatchSatisfied(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  if (header.trim() === '*') return true;
  const expected = etag.replace(/^W\//, '');
  return header
    .split(',')
    .map((candidate) => candidate.trim().replace(/^W\//, ''))
    .some((candidate) => candidate === expected);
}

export type ByteRange = { start: number; end: number };

/**
 * Parse a single `bytes=a-b` range. Malformed headers are ignored (full body,
 * 200) per RFC 9110; a range that starts past EOF is `unsatisfiable` (416).
 */
export function parseByteRange(
  header: string | undefined,
  size: number,
): ByteRange | 'unsatisfiable' | undefined {
  if (!header) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return undefined;
  const rawStart = match[1] ?? '';
  const rawEnd = match[2] ?? '';
  if (rawStart === '' && rawEnd === '') return undefined;
  let start: number;
  let end: number;
  if (rawStart === '') {
    const suffixLength = Number(rawEnd);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) return undefined;
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? size - 1 : Number(rawEnd);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end) return undefined;
  if (start >= size) return 'unsatisfiable';
  return { start, end: Math.min(end, size - 1) };
}

function sendResolvedFile(
  req: FastifyRequest,
  reply: FastifyReply,
  filePath: string,
  relPath: string,
  cacheControl: string,
): boolean {
  const file = loadFile(filePath);
  if (!file) return false;

  const mimeType = mimeTypeForFileName(filePath) ?? 'application/octet-stream';
  reply.header('ETag', file.etag).header('Cache-Control', cacheControl);

  if (ifNoneMatchSatisfied(req.headers['if-none-match'], file.etag)) {
    reply.code(304).type(mimeType);
    reply.send();
    return true;
  }

  const range = parseByteRange(req.headers['range'], file.content.length);
  if (range === 'unsatisfiable') {
    reply.code(416).header('Content-Range', `bytes */${file.content.length}`);
    reply.send();
    return true;
  }
  if (range) {
    const chunk = file.content.subarray(range.start, range.end + 1);
    reply
      .code(206)
      .type(mimeType)
      .header('Accept-Ranges', 'bytes')
      .header('Content-Range', `bytes ${range.start}-${range.end}/${file.content.length}`)
      .send(chunk);
    return true;
  }

  reply.type(mimeType).header('Accept-Ranges', 'bytes').send(file.content);
  return true;
}

/** Read the first index.html found under the static roots. */
export function readSpaIndex(roots: readonly string[]): Buffer | undefined {
  for (const root of roots) {
    try {
      return readFileSync(join(root, 'index.html'));
    } catch {
      // Next root.
    }
  }
  return undefined;
}

/** Extract the hashed entry module referenced by a built index.html. */
export function readIndexEntry(
  indexHtml: string,
): { entry: string; entryHash: string | null; indexSha256: string } | undefined {
  const match =
    /<script[^>]+src="([^"]+\.js)"/i.exec(indexHtml) ?? /<script[^>]+src='([^']+\.js)'/i.exec(indexHtml);
  if (!match) return undefined;
  const src = match[1];
  if (!src) return undefined;
  const entry = src.replace(/^\/+/, '');
  const hashMatch = /[-.]([A-Za-z0-9_-]{6,})\.[A-Za-z0-9]+$/.exec(entry);
  return {
    entry,
    entryHash: hashMatch?.[1] ?? null,
    indexSha256: createHash('sha256').update(indexHtml).digest('hex'),
  };
}

function normalizeBuildInfo(raw: unknown, source: string): WebBuildInfo | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const value = raw as Record<string, unknown>;
  const entry = typeof value['entry'] === 'string' ? value['entry'].trim() : '';
  if (!entry) return undefined;
  return {
    schemaVersion: typeof value['schemaVersion'] === 'number' ? value['schemaVersion'] : 1,
    entry,
    entryHash: typeof value['entryHash'] === 'string' ? value['entryHash'] : null,
    webVersion: typeof value['webVersion'] === 'string' ? value['webVersion'] : null,
    builtAt: typeof value['builtAt'] === 'string' ? value['builtAt'] : null,
    source: typeof value['source'] === 'string' ? value['source'] : source,
    indexSha256: typeof value['indexHtmlSha256'] === 'string'
      ? value['indexHtmlSha256']
      : typeof value['indexSha256'] === 'string'
        ? value['indexSha256']
        : null,
  };
}

/**
 * Report what the served bundle is.
 *
 * Prefers the `build-info.json` stamp written by the release flow. When a
 * deployment serves an unstamped `apps/web/dist` (Docker image, `tsx` dev), the
 * entry is derived from index.html so `GET /api/v1/app-build` still answers
 * "which studio chunk is this process running?" instead of returning nothing.
 */
export function readWebBuildInfo(roots: readonly string[]): WebBuildInfo | undefined {
  for (const root of roots) {
    try {
      const raw = JSON.parse(readFileSync(join(root, BUILD_INFO_FILE), 'utf8')) as unknown;
      const info = normalizeBuildInfo(raw, root);
      if (info) return info;
    } catch {
      // No stamp in this root; fall back to derivation below.
    }
  }
  const index = readSpaIndex(roots);
  if (!index) return undefined;
  const entry = readIndexEntry(index.toString('utf8'));
  if (!entry) return undefined;
  return {
    schemaVersion: 1,
    entry: entry.entry,
    entryHash: entry.entryHash,
    webVersion: null,
    builtAt: null,
    source: 'index.html-derived',
    indexSha256: entry.indexSha256,
  };
}

export interface SpaStaticServer {
  readonly roots: readonly string[];
  /** Raw index.html bytes for callers that only need to know one exists. */
  readIndex(): Buffer | undefined;
  /** Send index.html with no-cache + ETag (304 on revalidation). */
  sendIndex(req: FastifyRequest, reply: FastifyReply): boolean;
  /** Send an arbitrary static file from the roots; false when it does not exist. */
  sendFile(req: FastifyRequest, reply: FastifyReply, urlPath: string): boolean;
  /** The build stamp (or index-derived equivalent) this server exposes. */
  buildInfo(): WebBuildInfo | undefined;
}

export function createSpaStaticServer(roots: readonly string[]): SpaStaticServer {
  return {
    roots,
    readIndex() {
      return readSpaIndex(roots);
    },
    sendIndex(req, reply) {
      const indexPath = resolveStaticFile(roots, 'index.html');
      if (!indexPath) return false;
      return sendResolvedFile(req, reply, indexPath, 'index.html', REVALIDATE_CACHE_CONTROL);
    },
    sendFile(req, reply, urlPath) {
      const relPath = toRelativePath(urlPath);
      const filePath = resolveStaticFile(roots, relPath);
      if (!filePath) return false;
      return sendResolvedFile(req, reply, filePath, relPath, cacheControlForStaticPath(relPath));
    },
    buildInfo() {
      return readWebBuildInfo(roots);
    },
  };
}
