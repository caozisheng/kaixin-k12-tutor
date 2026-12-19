// Exercise the installed Electron application, using only synthetic CI data.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

const evidence = path.resolve('student-source/apps/desktop/.local/linux-arm64');
await mkdir(evidence, { recursive: true });
const home = await mkdtemp(path.join(os.tmpdir(), 'Kaixin Linux CI '));
const retained = path.join(home, 'workspace/data/user/settings/linux-ci-retention.json');
await mkdir(path.dirname(retained), { recursive: true });
const marker = JSON.stringify({ synthetic: true, task: 'linux-arm64-release' });
await writeFile(retained, marker);
const executable = '/opt/kaixin-super-scholar/kaixin-super-scholar';
const get = url => fetch(url, { signal: AbortSignal.timeout(5000) });

async function backendOrigin() {
  // Find only the Python service with this synthetic workspace in its environment.
  for (const pid of (await readdir('/proc')).filter(name => /^\d+$/.test(name))) {
    try {
      const environment = (await readFile(`/proc/${pid}/environ`, 'utf8')).split('\0');
      if (!environment.includes(`DEEPTUTOR_HOME=${path.join(home, 'workspace')}`)) continue;
      const args = (await readFile(`/proc/${pid}/cmdline`, 'utf8')).split('\0');
      if (!args.includes('deeptutor_cli.main') || !args.includes('serve')) continue;
      const flag = args.indexOf('--port');
      if (flag >= 0 && /^\d+$/.test(args[flag + 1])) return `http://127.0.0.1:${args[flag + 1]}`;
    } catch (error) {
      if (!['ENOENT', 'ESRCH', 'EACCES'].includes(error.code)) throw error;
    }
  }
  throw new Error('No installed backend for the synthetic workspace');
}

async function waitFor(check, timeout = 240_000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try { const result = await check(); if (result) return result; } catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error('Installed Electron check timed out', { cause: last });
}

async function launch(attempt) {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  const log = createWriteStream(path.join(evidence, `installed-${attempt}.log`));
  const child = spawn(executable, [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1', '--disable-gpu'], {
    env: { ...process.env, OPEN_DEEPTUTOR_TEST_HOME: home },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  const exited = once(child, 'exit');
  // Report a spawn error immediately, while preserving the exit promise for cleanup.
  let spawnError;
  exited.catch(error => { spawnError = error; });
  let socket;
  try {
    const page = await waitFor(async () => {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error('Installed Electron exited before readiness');
      const pages = await (await get(`http://127.0.0.1:${port}/json/list`)).json();
      return pages.find(row => row.type === 'page' && /^http:\/\/127\.0\.0\.1:\d+\//.test(row.url));
    });
    const origin = new URL(page.url).origin;
    assert.match(await (await get(origin)).text(), /开心动力超级学霸/);
    assert.equal((await get(`${origin}/api/settings/ui`)).status, 200);
    const backend = await backendOrigin();
    assert.equal((await get(`${backend}/health/ready`)).status, 200);
    assert.equal(await readFile(retained, 'utf8'), marker);
    const active = JSON.parse(await readFile(path.join(home, 'active.json'), 'utf8'));
    const launcher = JSON.parse(await readFile(path.join(home, 'launcher-update.json'), 'utf8'));
    assert.equal(launcher.status, 'current', 'Installed shell must match its signed launcher payload');
    assert.equal(launcher.restartRequired, false);
    assert.equal(launcher.runtime.commit, active.commit);
    const browser = await (await get(`http://127.0.0.1:${port}/json/version`)).json();
    socket = new WebSocket(browser.webSocketDebuggerUrl);
    await Promise.race([once(socket, 'open'), new Promise((_, reject) => setTimeout(() => reject(new Error('DevTools connection timed out')), 10_000).unref())]);
    socket.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
    const [code] = await Promise.race([exited, new Promise((_, reject) => setTimeout(() => reject(new Error('Electron did not shut down')), 30_000).unref())]);
    assert.equal(code, 0);
    for (const address of [origin, backend]) {
      await waitFor(async () => {
        try {
          await get(address);
          return false;
        } catch (error) {
          // A timeout does not prove the listening service has stopped.
          if (error.cause?.code === 'ECONNREFUSED') return true;
          throw error;
        }
      }, 15_000);
    }
    return active;
  } finally {
    socket?.close();
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      const killTimer = setTimeout(() => child.kill('SIGKILL'), 5000).unref();
      await exited;
      clearTimeout(killTimer);
    }
    try {
      const runtimeLog = await readFile(path.join(home, 'logs/runtime.log'));
      await writeFile(path.join(evidence, `runtime-${attempt}.log`), runtimeLog);
      console.log(runtimeLog.toString('utf8').slice(-12000));
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    log.end();
  }
}

const first = await launch('fresh');
const second = await launch('restart');
assert.deepEqual(second, first, 'Restart must keep the selected runtime');
assert.equal(await readFile(retained, 'utf8'), marker);
await writeFile(path.join(evidence, 'installed-smoke.json'), JSON.stringify({
  target: 'linux-arm64', installation: 'passed', electronStartup: 'passed',
  frontendProxy: 'passed', restart: 'passed', shutdown: 'passed', syntheticDataRetention: 'passed',
  signedLauncherStaging: 'passed',
  stableOnlineUpdate: 'not-accepted', textbooksIncluded: false, physicalHardware: 'not-tested',
}, null, 2) + '\n');
