import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

const packageRoot = fileURLToPath(new URL('../..', import.meta.url));
const releaseSkills = path.resolve(packageRoot, '../../skills');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'link-cli-postinstall-'));
let archive: string;
let home: string;
let installed: string;
let bin: string;

beforeAll(() => {
  execFileSync('npm', ['pack', '--pack-destination', root], {
    cwd: packageRoot,
    stdio: 'pipe',
    timeout: 30_000,
  });
  const filename = fs.readdirSync(root).find((f) => f.endsWith('.tgz'));
  if (!filename) throw new Error('npm pack did not produce an archive');
  archive = path.join(root, filename);
}, 30_000);

beforeEach(() => {
  const fixture = fs.mkdtempSync(path.join(root, 'install-'));
  home = path.join(fixture, 'home');
  installed = path.join(fixture, 'node_modules/@stripe/link-cli');
  bin = path.join(fixture, 'bin');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(installed, { recursive: true });
  fs.mkdirSync(bin);
  execFileSync('tar', [
    '-xzf',
    archive,
    '--strip-components=1',
    '-C',
    installed,
  ]);
  // Use installed dependencies while exercising the actual packed CLI and hook.
  fs.symlinkSync(
    path.join(packageRoot, 'node_modules'),
    path.join(installed, 'node_modules'),
    'junction',
  );
  for (const name of ['npx', 'link-cli']) {
    fs.writeFileSync(
      path.join(bin, name),
      `#!/usr/bin/env node\nrequire('node:fs').writeFileSync(${JSON.stringify(path.join(home, `${name}-called`))}, 'called'); process.exit(1);\n`,
      { mode: 0o755 },
    );
  }
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function environment(overrides: NodeJS.ProcessEnv = {}) {
  return {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_DATA_HOME: path.join(home, '.local/share'),
    CODEX_HOME: path.join(home, '.codex'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    CI: '',
    LINK_CLI_SKIP_SKILL_INSTALL: '',
    ...overrides,
  };
}

function runHook(
  overrides: NodeJS.ProcessEnv = {},
  hook = path.join(installed, 'postinstall.mjs'),
) {
  return spawnSync(process.execPath, [hook], {
    cwd: home,
    env: environment(overrides),
    encoding: 'utf8',
    timeout: 15_000,
  });
}

function runCli(...args: string[]) {
  return spawnSync(
    process.execPath,
    [path.join(installed, 'dist/cli.js'), ...args],
    {
      cwd: installed,
      env: environment(),
      encoding: 'utf8',
      timeout: 15_000,
    },
  );
}

it('installs the packed release skills through the npm lifecycle without npx or a PATH CLI', () => {
  const result = spawnSync(
    'npm',
    [
      'rebuild',
      '@stripe/link-cli',
      '--offline',
      '--foreground-scripts',
      '--ignore-scripts=false',
    ],
    {
      cwd: path.resolve(installed, '../../..'),
      env: environment(),
      encoding: 'utf8',
      timeout: 20_000,
    },
  );

  expect(result.error).toBeUndefined();
  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(result.stdout).toContain('refreshing bundled agent skills');
  expect(fs.existsSync(path.join(home, 'npx-called'))).toBe(false);
  expect(fs.existsSync(path.join(home, 'link-cli-called'))).toBe(false);
  const skills = path.join(home, '.agents/skills');
  for (const name of fs.readdirSync(releaseSkills)) {
    const expected = fs.readFileSync(
      path.join(releaseSkills, name, 'SKILL.md'),
      'utf8',
    );
    expect(fs.readFileSync(path.join(skills, name, 'SKILL.md'), 'utf8')).toBe(
      expected,
    );
  }
  expect(
    fs.readFileSync(path.join(skills, 'link-cli-auth/SKILL.md'), 'utf8'),
  ).toContain('auth login');
}, 25_000);

it.each([
  ['explicit opt-out', { LINK_CLI_SKIP_SKILL_INSTALL: '1' }],
  ['CI', { CI: '1' }],
])('writes no skills with %s', (_, env) => {
  const result = runHook(env);
  expect(result.status).toBe(0);
  expect(result.stdout).toBe('');
  expect(result.stderr).toBe('');
  expect(fs.existsSync(path.join(home, '.agents'))).toBe(false);
  expect(fs.existsSync(path.join(home, 'npx-called'))).toBe(false);
});

it('does not install skills in a source checkout', () => {
  const result = runHook({}, path.join(packageRoot, 'postinstall.mjs'));
  expect(result.status).toBe(0);
  expect(result.stdout).toBe('');
  expect(result.stderr).toBe('');
  expect(fs.existsSync(path.join(home, '.agents'))).toBe(false);
});

it('shows the actual skill-write error and manual command without failing installation', () => {
  fs.writeFileSync(path.join(home, '.agents'), 'not a directory');
  const result = runHook();
  expect(result.status).toBe(0);
  expect(result.stdout + result.stderr).toContain('ENOTDIR');
  expect(result.stderr).toContain('skill refresh failed');
  expect(result.stderr).toContain(
    "Run 'link-cli skills add' to retry manually.",
  );
  expect(result.stdout + result.stderr).not.toContain('skipped');
  expect(fs.existsSync(path.join(home, 'npx-called'))).toBe(false);
});

it('retains a default npm lifecycle failure until a successful manual retry', () => {
  fs.writeFileSync(path.join(home, '.agents'), 'not a directory');
  const result = spawnSync(
    'npm',
    [
      'rebuild',
      '@stripe/link-cli',
      '--offline',
      '--foreground-scripts=false',
      '--ignore-scripts=false',
    ],
    {
      cwd: path.resolve(installed, '../../..'),
      env: environment(),
      encoding: 'utf8',
      timeout: 20_000,
    },
  );
  expect(result.error).toBeUndefined();
  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(result.stdout + result.stderr).not.toContain('ENOTDIR');

  for (const args of [
    ['--version'],
    ['skills', 'add', '--help'],
    ['--version'],
  ]) {
    const check = runCli(...args);
    expect(check.status, check.stdout + check.stderr).toBe(0);
    expect(check.stderr).toContain('ENOTDIR');
    expect(check.stderr).toContain(
      "Run 'link-cli skills add' to retry manually.",
    );
    expect(check.stdout).not.toContain('automatic skill installation failed');
  }

  const failedRetry = runCli('skills', 'add');
  expect(failedRetry.status).toBe(1);
  expect(runCli('--version').stderr).toContain('ENOTDIR');

  fs.rmSync(path.join(home, '.agents'));
  const localRetry = runCli('skills', 'add', '--no-global');
  expect(localRetry.status, localRetry.stdout + localRetry.stderr).toBe(0);
  expect(runCli('--version').stderr).toContain('ENOTDIR');

  const retry = runCli('skills', 'add');
  expect(retry.status, retry.stdout + retry.stderr).toBe(0);
  expect(
    fs.existsSync(
      path.join(home, '.agents/skills/create-payment-credential/SKILL.md'),
    ),
  ).toBe(true);
  expect(runCli('--version').stderr).not.toContain(
    'automatic skill installation failed',
  );
}, 30_000);
