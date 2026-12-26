import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const esbuildCli = path.join(root, 'node_modules', 'esbuild', 'bin', 'esbuild');

// 1. Run frontend connector & ICS parser unit tests (bundled via esbuild)
const connectorEntry = path.join(root, 'tests', 'connectors.test.mjs');
const outFile = path.join(os.tmpdir(), `kuliahku-test-${process.pid}.mjs`);

try {
  execFileSync(
    process.execPath,
    [
      esbuildCli,
      connectorEntry,
      '--bundle',
      '--platform=node',
      '--format=esm',
      `--outfile=${outFile}`,
    ],
    { stdio: 'inherit', cwd: root }
  );

  execFileSync(process.execPath, [outFile], { stdio: 'inherit', cwd: root });
} finally {
  if (fs.existsSync(outFile)) {
    fs.unlinkSync(outFile);
  }
}

// 2. Run local backend extension-sync & security tests natively in Node
execFileSync(process.execPath, [path.join(root, 'tests', 'server.test.mjs')], {
  stdio: 'inherit',
  cwd: root,
});

// 3. Chrome extension URL validation, iCalendar bridge, Cloudflare HTML handling, manifest tests
execFileSync(process.execPath, [path.join(root, 'tests', 'extension.test.mjs')], {
  stdio: 'inherit',
  cwd: root,
});

// 4. Deadline notification schedule, reminder engine, bridge, and service worker mock tests
execFileSync(process.execPath, [path.join(root, 'tests', 'notifications.test.mjs')], {
  stdio: 'inherit',
  cwd: root,
});
