import { spawn } from 'node:child_process';
import path from 'node:path';

const root = process.cwd();
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const apiEntry = path.join(root, 'server', 'index.js');

const children = [];
let shuttingDown = false;

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }
  setTimeout(() => process.exit(exitCode), 250).unref();
}

function startProcess(label, args) {
  const child = spawn(process.execPath, args, {
    cwd: root,
    stdio: ['inherit', 'pipe', 'pipe'],
    env: process.env,
  });

  child.stdout.on('data', (chunk) => {
    const lines = chunk.toString('utf8').replace(/\r\n/g, '\n').split('\n');
    for (const line of lines) {
      if (line) console.log(`[${label}] ${line}`);
    }
  });

  child.stderr.on('data', (chunk) => {
    const lines = chunk.toString('utf8').replace(/\r\n/g, '\n').split('\n');
    for (const line of lines) {
      if (line) console.error(`[${label}] ${line}`);
    }
  });

  child.on('exit', (code) => {
    if (!shuttingDown && code && code !== 0) {
      console.error(`[${label}] Proses berhenti dengan kode ${code}.`);
      shutdown(code);
    }
  });

  children.push(child);
  return child;
}

console.log('Menjalankan KuliahKu (backend lokal + frontend Vite)...');
startProcess('api', [apiEntry]);
startProcess('web', [viteBin]);

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
