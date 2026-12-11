#!/usr/bin/env node

// Refresh release-local skills without downloading an installer or repo content.
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

async function run() {
  // Source checkouts do not have a built CLI during dependency installation.
  if (!fileURLToPath(import.meta.url).includes('node_modules')) {
    return;
  }

  if (process.env.CI || process.env.LINK_CLI_SKIP_SKILL_INSTALL) {
    return;
  }

  const { clearSkillInstallFailure, recordSkillInstallFailure } = await import(
    './dist/utils/skill-install-status.js'
  );

  process.stdout.write('link-cli: refreshing bundled agent skills…\n');

  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('./dist/cli.js', import.meta.url)), 'skills', 'add'],
    {
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      encoding: 'utf8',
      timeout: 60_000,
    },
  );

  process.stdout.write(result.stdout ?? '');
  process.stderr.write(result.stderr ?? '');

  if (result.error || result.status !== 0) {
    const message =
      result.error?.message ||
      result.stderr ||
      result.stdout ||
      `link-cli skills add exited with ${result.signal ?? result.status}`;
    recordSkillInstallFailure(message.trim());
    throw new Error(message.trim());
  }
  clearSkillInstallFailure();
}

try {
  await run();
} catch (error) {
  process.stderr.write(
    `link-cli: skill refresh failed: ${error.message}\nRun 'link-cli skills add' to retry manually.\n`,
  );
}

// Skill installation must never prevent installing the CLI itself.
process.exit(0);
