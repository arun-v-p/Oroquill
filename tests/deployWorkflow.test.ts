import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { it, expect } from 'vitest';
import pkg from '../package.json';

type Step = {
  uses?: string;
  run?: string;
  if?: string;
  with?: Record<string, string>;
  env?: Record<string, string>;
};
type Job = { permissions?: Record<string, string>; steps: Step[]; if?: string; needs?: string };
const yaml = createRequire(import.meta.url)('js-yaml');
const {
  permissions,
  jobs: { verify, deploy },
} = yaml.load(readFileSync('.github/workflows/deploy.yml', 'utf8')) as {
  permissions: Record<string, string>;
  jobs: { verify: Job; deploy: Job };
};
const steps = verify.steps;
const upload = steps.find((s) => s.uses?.startsWith('actions/upload-pages-artifact@'))!;
const guard =
  "github.event_name != 'pull_request' && (github.ref == 'refs/heads/main' || github.ref == 'refs/heads/master')";
const run = (url = '', key = '', optional = false) =>
  spawnSync(
    process.execPath,
    ['scripts/validate-supabase-env.mjs', ...(optional ? ['--allow-missing'] : [])],
    {
      encoding: 'utf8',
      env: { ...process.env, VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: key },
    },
  );
it('T01 pins actions to full commit hashes', () => {
  const actions = [...steps, ...deploy.steps].filter((step) => step.uses);
  expect(actions.length).toBeGreaterThanOrEqual(4);
  for (const step of actions) expect(step.uses).toMatch(/@[a-f0-9]{40}$/);
});
it('T02 pins a compatible Node patch', () => {
  const node = steps.find((s) => s.uses?.startsWith('actions/setup-node@'))?.with?.['node-version'];
  expect(node).toMatch(/^22\.\d+\.\d+$/);
  expect(Number(node?.split('.')[1])).toBeGreaterThanOrEqual(12);
  expect(pkg.engines.node).toContain('^22.12.0');
});
it('T03 verifies with read only permissions', () => {
  expect(permissions).toEqual({ contents: 'read' });
  expect(verify.permissions).toBeUndefined();
});
it('T04 grants deployment job the required permissions', () => {
  expect(deploy.needs).toBe('verify');
  expect(deploy.permissions).toEqual({ pages: 'write', 'id-token': 'write' });
});
it('T05 T06 gates artifact upload and deployment for PRs and integration refs', () => {
  expect(upload.if).toBe(guard);
  expect(deploy.if).toBe(guard);
});
it('T07 requires the deployment pair and passes the same URL to CSP verification', () => {
  const strict = steps.find((s) => s.run === 'node scripts/validate-supabase-env.mjs')!;
  const check = steps.find((s) => s.run === 'npm run verify:dist')!;
  expect(strict.if).toBe(guard);
  expect(check.env?.REQUIRE_SUPABASE_CSP).toContain(guard);
  for (const step of [strict, steps.find((s) => s.run === 'npm run build')!, check])
    expect(step.env?.VITE_SUPABASE_URL).toBe('${{ vars.VITE_SUPABASE_URL }}');
  expect(run().status).toBe(1);
  expect(run('https://example.supabase.co', 'sb_publishable_abcdefghijabcdefghij').status).toBe(0);
});
it('T08 permits fully missing PR config and rejects incomplete pairs', () => {
  expect(steps.find((s) => s.run?.includes('--allow-missing'))?.if).toContain(
    "github.event_name == 'pull_request'",
  );
  expect(run('', '', true).status).toBe(0);
  expect(run('https://example.supabase.co', '', true).status).toBe(1);
  expect(run('', 'example', true).status).toBe(1);
});
it('T09 verifies the built artifact before upload', () => {
  const indices = ['build', 'verify:dist', 'verify:pwa'].map((name) =>
    steps.findIndex((s) => s.run === 'npm run ' + name),
  );
  expect(indices[0]).toBeGreaterThan(-1);
  expect(indices).toEqual([...indices].sort((a, b) => a - b));
  expect(indices[2]).toBeLessThan(steps.indexOf(upload));
  expect(pkg.scripts['verify:dist']).toContain('npm run scan:dist');
  expect(pkg.scripts.ci).toContain('npm run verify:dist && npm run verify:pwa');
});
it('T10 checks formatting across checkout styles and keeps canonical LF', () => {
  expect(readFileSync('.gitattributes', 'utf8')).toContain('text=auto eol=lf');
  expect(pkg.scripts['format:check']).toContain('--end-of-line auto');
});
