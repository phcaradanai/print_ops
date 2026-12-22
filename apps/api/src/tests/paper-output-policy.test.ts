import { describe, expect, it } from 'vitest';
import type { PaperOutputPolicy, PaperProfile, PrintTemplate } from '@printerops/domain';
import { renderLabelDocumentHtml } from '@printerops/shared';
import { buildApp } from '../app.js';
import { SimpleTemplateRenderer } from '../infra/template/simple-template-renderer.js';

/**
 * The output policy is a persisted profile setting, not a per-request flag, and
 * every print path honours it. These cases pin the three things that can drift
 * independently: what the API stores, what it echoes back, and what the
 * renderer makes of it.
 */

async function login(app: Awaited<ReturnType<typeof buildApp>>['app'], email: string): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { email, password: 'Dev-password1!' },
  });
  expect(response.statusCode).toBe(200);
  return (response.json() as { token: string }).token;
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

/** 100 x 75 mm landscape, turned a quarter: the sheet and the page disagree. */
const GEOMETRY = {
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'landscape',
  unit: 'mm',
  rotation: 90,
} as const;

function body(code: string, outputPolicy?: PaperOutputPolicy) {
  return {
    code,
    name: `Policy ${code}`,
    ...GEOMETRY,
    ...(outputPolicy !== undefined ? { outputPolicy } : {}),
  };
}

const POLICIES: PaperOutputPolicy[] = ['actual', 'rotate-media', 'fit', 'crop'];

describe('paper profile output policy', () => {
  it('stores and returns every policy, and defaults an omitted one to actual', async () => {
    const { app } = await buildApp();
    try {
      const admin = await login(app, 'admin@printerops.local');
      for (const [index, policy] of POLICIES.entries()) {
        const code = `POLICY_${index}`;
        const created = await app.inject({
          method: 'POST',
          url: '/api/v1/paper-profiles',
          headers: auth(admin),
          payload: body(code, policy),
        });
        expect(created.statusCode, code).toBe(201);
        const profile = created.json() as PaperProfile;
        expect(profile.outputPolicy, code).toBe(policy);

        const readBack = await app.inject({
          method: 'GET',
          url: `/api/v1/paper-profiles/${profile.id}`,
          headers: auth(admin),
        });
        expect((readBack.json() as PaperProfile).outputPolicy).toBe(policy);
      }

      const omitted = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles',
        headers: auth(admin),
        payload: body('POLICY_DEFAULTED'),
      });
      expect(omitted.statusCode).toBe(201);
      expect((omitted.json() as PaperProfile).outputPolicy).toBe('actual');

      const updated = await app.inject({
        method: 'PUT',
        url: `/api/v1/paper-profiles/${(omitted.json() as PaperProfile).id}`,
        headers: auth(admin),
        payload: { outputPolicy: 'rotate-media' },
      });
      expect(updated.statusCode).toBe(200);
      expect((updated.json() as PaperProfile).outputPolicy).toBe('rotate-media');

      // The list keeps its established shape (an array of profiles) and carries
      // the policy, so a client can show it without another round trip.
      const list = await app.inject({ method: 'GET', url: '/api/v1/paper-profiles', headers: auth(admin) });
      expect(list.statusCode).toBe(200);
      const stored = (list.json() as PaperProfile[]).find((profile) => profile.code === 'POLICY_0')!;
      expect(stored.outputPolicy).toBe('actual');
    } finally {
      await app.close();
    }
  });

  it('rejects a policy outside the four stored values on create and on update', async () => {
    const { app } = await buildApp();
    try {
      const admin = await login(app, 'admin@printerops.local');
      const rejected = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles',
        headers: auth(admin),
        payload: { ...body('POLICY_INVALID'), outputPolicy: 'stretch-to-fit' },
      });
      expect(rejected.statusCode).toBe(400);
      const rejectedBody = rejected.json() as { error: string; issues: Array<{ field: string }> };
      expect(rejectedBody.error).toBe('VALIDATION_ERROR');
      expect(rejectedBody.issues[0]!.field).toBe('outputPolicy');

      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/paper-profiles',
        headers: auth(admin),
        payload: body('POLICY_UPDATE_GUARD', 'fit'),
      });
      expect(created.statusCode).toBe(201);
      const profile = created.json() as PaperProfile;

      const badUpdate = await app.inject({
        method: 'PUT',
        url: `/api/v1/paper-profiles/${profile.id}`,
        headers: auth(admin),
        payload: { outputPolicy: 'scale-down' },
      });
      expect(badUpdate.statusCode).toBe(400);
      expect((badUpdate.json() as { issues: Array<{ field: string }> }).issues[0]!.field).toBe('outputPolicy');

      // A refused update changes nothing: the stored policy is still `fit`.
      const after = await app.inject({
        method: 'GET',
        url: `/api/v1/paper-profiles/${profile.id}`,
        headers: auth(admin),
      });
      expect((after.json() as PaperProfile).outputPolicy).toBe('fit');
    } finally {
      await app.close();
    }
  });

  it('prints a quarter-turned profile at 100% under actual and on the turned page under rotate-media', async () => {
    const { app } = await buildApp();
    try {
      const admin = await login(app, 'admin@printerops.local');
      const create = async (code: string, policy: PaperOutputPolicy): Promise<PaperProfile> => {
        const response = await app.inject({
          method: 'POST',
          url: '/api/v1/paper-profiles',
          headers: auth(admin),
          payload: body(code, policy),
        });
        expect(response.statusCode).toBe(201);
        return response.json() as PaperProfile;
      };
      const actual = await create('POLICY_RENDER_ACTUAL', 'actual');
      const turned = await create('POLICY_RENDER_TURNED', 'rotate-media');

      // The real print payload, as handed to every HTML transport.
      const template: PrintTemplate = {
        id: 'policy-render-template',
        templateCode: 'POLICY_RENDER',
        name: 'Policy render',
        engine: 'HTML',
        content: '<div style="font-size:10pt">{{label}}</div>',
        version: 1,
        status: 'PUBLISHED',
        createdBy: 'test',
        updatedBy: 'test',
        createdAt: new Date(0),
        updatedAt: new Date(0),
      };
      const payload = { label: 'HN 0001' };
      const renderer = new SimpleTemplateRenderer();
      const actualHtml = (await renderer.renderPrintPayload(template, payload, actual)).renderedPrintPayload;
      const turnedHtml = (await renderer.renderPrintPayload(template, payload, turned)).renderedPrintPayload;

      // `actual`: the page stays the media (100 x 75) and the quarter turn is a
      // transform on it. Nothing is scaled — an over-sized output is reported by
      // the geometry, not silently shrunk.
      expect(actualHtml).toContain('width:100mm;height:75mm');
      expect(actualHtml).toContain('transform:rotate(90deg)');
      expect(actualHtml).not.toMatch(/scale[XY]?\(/);

      // `rotate-media`: the page itself is the turned 75 x 100 sheet.
      expect(turnedHtml).toContain('width:75mm;height:100mm');
      expect(turnedHtml).toContain('transform:rotate(90deg)');
      expect(turnedHtml).not.toMatch(/scale[XY]?\(/);

      // The same page rule reaches the standalone document the HTML engine
      // prints (preview, calibration sheet, raw-9100 raster).
      expect(renderLabelDocumentHtml(actual)).toContain('@page{size:100mm 75mm;margin:0}');
      expect(renderLabelDocumentHtml(turned)).toContain('@page{size:75mm 100mm;margin:0}');
    } finally {
      await app.close();
    }
  });
});
