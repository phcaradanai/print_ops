import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const dockerfilePath = join(root, 'infra', 'docker', 'Dockerfile.app');
const verifier = join(root, 'scripts', 'verify-compiled-cups-adapter.mjs');
const adaptersDist = join(root, 'packages', 'adapters', 'dist', 'index.js');
const apiDist = join(root, 'apps', 'api', 'dist', 'routes', 'printer.routes.js');

test('the app image verifies the compiled CUPS adapter before shipping it', async () => {
  const dockerfile = await readFile(dockerfilePath, 'utf8');
  const lines = dockerfile.split(/\r?\n/);

  const buildIndex = lines.findIndex((line) => line.startsWith('RUN npm run build:packages'));
  const verifyIndex = lines.findIndex((line) => line.includes('verify-compiled-cups-adapter.mjs --root /app'));
  assert.ok(buildIndex >= 0, 'the image must build the TypeScript workspaces');
  assert.ok(verifyIndex > buildIndex, 'the compiled adapter must be verified after it is built');
  assert.match(
    dockerfile,
    /COPY scripts\/verify-compiled-cups-adapter\.mjs/,
    'the verifier must be copied into the build stage',
  );
  // The runtime stage must ship exactly the dist trees the verifier inspected.
  assert.match(dockerfile, /COPY --from=build \/app\/packages\/adapters\/dist/);
  assert.match(dockerfile, /COPY --from=build \/app\/apps\/api\/dist \.\/dist/);
  assert.match(dockerfile, /COPY --from=build \/app\/packages\/adapters\/package\.json/);
});

test(
  'the compiled workspaces pass the same verification the image build runs',
  { skip: !existsSync(adaptersDist) || !existsSync(apiDist) ? 'build packages/adapters and apps/api first' : false },
  () => {
    const output = execFileSync(process.execPath, [verifier, '--root', root], { encoding: 'utf8' });
    assert.match(output, /Compiled CUPS integration check passed/);
  },
);
