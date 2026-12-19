import { spawn, spawnSync } from 'node:child_process';
import { access, copyFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const action = process.argv[2] ?? 'start';
const run = (command, args) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { stdio: 'inherit' });
  child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}`)));
});
try {
  if (!['start', 'stop', 'logs', 'status'].includes(action)) throw new Error('Use start, stop, logs or status');
  try { await access('.env'); } catch {
    await copyFile('.env.example', '.env', constants.COPYFILE_EXCL);
    console.log('Created .env. Add paper keys there when you are ready; the dashboard works without them.');
  }
  loadEnvFile('.env');
  if (spawnSync('docker', ['--version'], { stdio: 'ignore' }).status !== 0) throw new Error('Install Docker Desktop, then run npm start again.');
  if (action !== 'start') { await run('docker', ['compose', '--profile', 'alerts', ...(action === 'logs' ? ['logs', '-f', 'trading-engine'] : [action === 'status' ? 'ps' : 'stop'])]); }
  else {
    if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) {
      if (process.platform !== 'darwin') throw new Error('Start Docker, then run npm start again.');
      console.log('Starting Docker Desktop…'); await run('open', ['-a', 'Docker']);
      let available = false;
      for (let i = 0; i < 60; i++) { if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status === 0) { available = true; break; } await delay(2000); }
      if (!available) throw new Error('Docker is still starting. Run npm start when Docker is ready.');
    }
    console.log('Building dashboard and starting the local platform…');
    await run('docker', ['compose', 'up', '-d', '--wait', 'postgres']);
    await run('docker', ['compose', 'up', '-d', '--build', '--force-recreate', '--no-deps', '--wait', 'trading-engine']);
    if (process.env.ALERT_WEBHOOK_URL?.trim()) await run('docker', ['compose', '--profile', 'alerts', 'up', '-d', '--force-recreate', '--no-deps', 'watchdog']);
    else await run('docker', ['compose', '--profile', 'alerts', 'stop', 'watchdog']);
    const port = process.env.APP_PORT ?? '3000';
    if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('Invalid APP_PORT');
    const url = `http://127.0.0.1:${port}`;
    const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('App started but health check failed. Run npm run logs.');
    console.log(`\nDashboard: ${url}\nTrading starts stopped. Use the dashboard to inspect data and review paper controls.\nStop: npm stop    Logs: npm run logs\n`);
    if (process.platform === 'darwin' && process.env.NO_OPEN !== '1') await run('open', [url]);
  }
} catch (error) { console.error(`\n${error.message}`); process.exitCode = 1; }
