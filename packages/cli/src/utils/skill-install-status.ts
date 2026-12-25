import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// npm hides successful lifecycle output, so retain failures for CLI startup.
const failurePath = path.join(
  os.homedir(),
  '.link-cli',
  'skill-install-error.txt',
);

export function recordSkillInstallFailure(message: string): void {
  fs.mkdirSync(path.dirname(failurePath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(failurePath, message, { mode: 0o600 });
}

export function clearSkillInstallFailure(): void {
  try {
    fs.rmSync(failurePath, { force: true });
  } catch {
    // Diagnostic cleanup must not turn a successful command into a failure.
  }
}

export function reportSkillInstallFailure(): void {
  try {
    const message = fs.readFileSync(failurePath, 'utf8');
    process.stderr.write(
      `link-cli: automatic skill installation failed: ${message}\nRun 'link-cli skills add' to retry manually.\n`,
    );
  } catch {
    // Missing or unreadable diagnostics must not prevent using the CLI.
  }
}
