/**
 * Runs the server and restarts it when the code is edited.
 *
 * `node --watch` does this too, but it also watches every installed package. Windows reports a file
 * as changed when it is only read for the first time in a while, so loading the AI model restarted
 * the server in the middle of the work. Here, only our own code counts, and only when it was saved.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { statSync, watch } from 'node:fs';
import { join } from 'node:path';

const entry = process.argv[2] ?? 'src/index.ts';
const folders = ['src', 'migrations'];
let server: ChildProcess;
let startedAt = 0;
let stopping = false;
let waiting: NodeJS.Timeout | undefined;

function start() {
  startedAt = Date.now();
  const child = spawn(process.execPath, [entry], { stdio: 'inherit' });
  server = child;
  child.on('exit', (code) => {
    if (server === child && code) console.log('The server stopped. It starts again when you save a change.');
  });
}

function restart() {
  if (stopping) return; // it is about to start with the newest code anyway
  console.log('The code was edited, restarting.');
  const old = server;
  if (old.exitCode !== null || old.signalCode !== null) return start();
  stopping = true;
  old.once('exit', () => {
    stopping = false;
    start();
  });
  old.kill();
}

for (const folder of folders) {
  watch(folder, { recursive: true }, (_event, name) => {
    const saved = name ? statSync(join(folder, name), { throwIfNoEntry: false }) : undefined;
    if (!saved?.isFile() || saved.mtimeMs <= startedAt) return;
    // Saving one file causes several events.
    clearTimeout(waiting);
    waiting = setTimeout(restart, 200);
  });
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.once('exit', () => process.exit());
    server.kill(signal);
  });
}
start();
