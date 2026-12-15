#!/usr/bin/env node
// Start one program and stop it if it runs too long, prints too much or takes too much memory. macOS has no setting
// that caps a process's memory, so it is looked at every 50 ms (resident memory: it can overshoot between looks).
// The job comes as JSON on stdin and the result goes as JSON on stdout.
import fs from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';

const { bin, args, cwd, env, timeoutMs, maxOutput, maxMemory } = JSON.parse(fs.readFileSync(0, 'utf8'));
const reply = (result) => process.stdout.write(JSON.stringify(result), () => process.exit(0));
const child = spawn(bin, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
const kept = { stdout: [], stderr: [] };
let size = 0, why = null;
const stop = (reason) => { why ||= reason; child.kill('SIGKILL'); };

for (const name of ['stdout', 'stderr']) {
  child[name].on('data', (bytes) => {
    if (size < maxOutput) kept[name].push(bytes.subarray(0, maxOutput - size));
    size += bytes.length;
    if (size > maxOutput) stop('truncated');
  });
}
const clock = setTimeout(() => stop('timedOut'), timeoutMs);
const look = setInterval(() => {
  const ps = spawnSync('/bin/ps', ['-o', 'rss=', '-p', String(child.pid)], { encoding: 'utf8' });
  if (Number(ps.stdout) * 1024 > maxMemory) stop('memory');
}, 50);
process.on('SIGTERM', () => stop('timedOut')); // asked to stop: take the program along, never leave it running
child.on('error', (e) => reply({ error: e.message }));
child.on('close', (status) => {
  clearTimeout(clock);
  clearInterval(look);
  reply({ status, why, stdout: Buffer.concat(kept.stdout).toString('base64'), stderr: Buffer.concat(kept.stderr).toString('base64') });
});
