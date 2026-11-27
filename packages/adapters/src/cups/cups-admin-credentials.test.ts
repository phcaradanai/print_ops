import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CupsPrinterAdapter } from './cups-printer.adapter.js';

const GOOD_PASSWORD = 'Good-Pass1!';
const expectedAuth = `Basic ${Buffer.from(`cupsadmin:${GOOD_PASSWORD}`).toString('base64')}`;
let server: http.Server;
let port = 0;

beforeAll(async () => {
  server = http.createServer((request, response) => {
    const authorized = request.headers.authorization === expectedAuth;
    response.statusCode = authorized ? 200 : 401;
    response.end(authorized ? '# cupsd.conf' : 'Unauthorized');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  port = typeof address === 'object' && address ? address.port : 0;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('CUPS administrator credential verification', () => {
  it('accepts an account the scheduler allows to administer it', async () => {
    const adapter = new CupsPrinterAdapter({ server: `127.0.0.1:${port}` });
    await expect(adapter.verifyAdminCredentials({ user: 'cupsadmin', password: GOOD_PASSWORD }))
      .resolves.toEqual({ ok: true, httpStatus: 200 });
  });

  it('reports a rejected password as an authorization failure, not a transport one', async () => {
    const adapter = new CupsPrinterAdapter({ server: `127.0.0.1:${port}` });
    const result = await adapter.verifyAdminCredentials({ user: 'cupsadmin', password: 'wrong-password' });
    expect(result).toMatchObject({ ok: false, reason: 'unauthorized', httpStatus: 401 });
  });

  it('reports an unreachable scheduler separately so offline saves still work', async () => {
    const adapter = new CupsPrinterAdapter({ server: '127.0.0.1:1' });
    const result = await adapter.verifyAdminCredentials({ user: 'cupsadmin', password: GOOD_PASSWORD });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(['unreachable', 'timeout']).toContain(result.reason);
      expect(result.reason).not.toBe('unauthorized');
    }
  });
});