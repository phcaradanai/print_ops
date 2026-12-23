import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { IMMUTABLE_CACHE_CONTROL, REVALIDATE_CACHE_CONTROL } from '../infra/http/static-assets.js';

type BuiltApp = Awaited<ReturnType<typeof buildApp>>;

/**
 * `apps/web/dist` is the static root the API resolves for a workspace dev/test
 * run (`process.cwd()` is apps/api, so `../web/dist` wins). The suite drives the
 * real built bundle, not a fixture, because the whole defect was about which
 * bytes a browser is allowed to keep.
 */
const WEB_DIST = fileURLToPath(new URL('../../../web/dist', import.meta.url));
const webIndexPath = join(WEB_DIST, 'index.html');
const webBuilt = existsSync(webIndexPath);
const entryPath = webBuilt
  ? (/src="([^"]+\.js)"/.exec(readFileSync(webIndexPath, 'utf8'))?.[1] ?? '').replace(/^\/+/, '')
  : '';
const suite = webBuilt && entryPath ? describe : describe.skip;

suite('SPA static caching policy', () => {
  let app: BuiltApp['app'];

  beforeAll(async () => {
    ({ app } = await buildApp({ jwtSecret: 'spa-static-cache-test-secret' }));
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves index.html with no-cache and an ETag so a replaced document is picked up on the next load', async () => {
    const response = await app.inject({ method: 'GET', url: '/index.html' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.headers['cache-control']).toBe(REVALIDATE_CACHE_CONTROL);
    expect(REVALIDATE_CACHE_CONTROL).toBe('no-cache');
    expect(response.headers['etag']).toMatch(/^"[^"]+"$/);
    expect(response.body).toContain('<div id="root"></div>');
  });

  it('serves a content-hashed asset as public, max-age=31536000, immutable', async () => {
    const response = await app.inject({ method: 'GET', url: `/${entryPath}` });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('javascript');
    expect(response.headers['cache-control']).toBe(IMMUTABLE_CACHE_CONTROL);
    expect(IMMUTABLE_CACHE_CONTROL).toBe('public, max-age=31536000, immutable');
    expect(Number(response.headers['content-length'] ?? response.rawPayload.length)).toBeGreaterThan(0);
  });

  it('answers 304 Not Modified when index.html is revalidated with If-None-Match', async () => {
    const first = await app.inject({ method: 'GET', url: '/index.html' });
    const etag = first.headers['etag'];
    expect(etag).toBeTruthy();

    const revalidated = await app.inject({
      method: 'GET',
      url: '/index.html',
      headers: { 'if-none-match': String(etag) },
    });

    expect(revalidated.statusCode).toBe(304);
    expect(revalidated.body).toBe('');
    expect(revalidated.headers['etag']).toBe(etag);
    expect(revalidated.headers['cache-control']).toBe(REVALIDATE_CACHE_CONTROL);
  });

  it('serves the SPA fallback for an unknown route as revalidated index.html', async () => {
    const response = await app.inject({ method: 'GET', url: '/definitely-not-a-route-9c1f' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.headers['cache-control']).toBe(REVALIDATE_CACHE_CONTROL);
    expect(response.headers['etag']).toMatch(/^"[^"]+"$/);
    expect(response.body).toContain('<div id="root"></div>');
  });

  it('keeps byte-range requests working for hashed assets', async () => {
    const response = await app.inject({
      method: 'GET',
      url: `/${entryPath}`,
      headers: { range: 'bytes=0-15' },
    });

    expect(response.statusCode).toBe(206);
    expect(response.headers['accept-ranges']).toBe('bytes');
    expect(String(response.headers['content-range'])).toMatch(/^bytes 0-15\/\d+$/);
    expect(response.headers['cache-control']).toBe(IMMUTABLE_CACHE_CONTROL);
    expect(response.rawPayload.length).toBe(16);
  });

  it('leaves the JSON API outside the static cache policy', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/health' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.headers['cache-control']).not.toBe(IMMUTABLE_CACHE_CONTROL);
    expect(response.json()).toMatchObject({ status: 'ok' });
  });

  it('reports the served SPA build from GET /api/v1/app-build', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/app-build' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toMatchObject({ web: { entry: entryPath } });
  });

  it('reports the served SPA build in the /health/ready payload', async () => {
    const response = await app.inject({ method: 'GET', url: '/health/ready' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'ready', web: { entry: entryPath } });
  });
});
