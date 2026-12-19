import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const directory = fileURLToPath(new URL('../backups/', import.meta.url));
const archiveName = /^day-trading-\d{8}-\d{6}-[0-9a-f]{8}-UTC\.dump$/;

async function docker(args, input = null, output = null) {
  const child = spawn('docker', ['compose', 'exec', '-T', 'postgres', ...args],
    { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
  let stderr = '', listing = '';
  child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-2000); });
  const written = output ? pipeline(child.stdout, output) : new Promise((resolve, reject) => {
    child.stdout.on('data', chunk => {
      listing += chunk.toString();
      if (listing.length > 2_000_000) { child.kill(); reject(new Error('Archive listing is unexpectedly large')); }
    });
    child.stdout.on('end', resolve); child.stdout.on('error', reject);
  });
  const supplied = input ? pipeline(input, child.stdin) : Promise.resolve();
  const closed = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve() :
      reject(new Error(`Docker backup command failed (${code}): ${stderr.trim().slice(0, 500)}`)));
  });
  try { await Promise.all([written, supplied, closed]); }
  catch (error) { child.kill(); throw error; }
  return listing;
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function verify(file) {
  const expected = (await readFile(`${file}.sha256`, 'utf8')).trim();
  if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error('Backup checksum file is invalid');
  const actual = await digest(file);
  if (expected !== actual) throw new Error('Backup checksum does not match');
  const contents = await docker(['pg_restore', '--list'], createReadStream(file));
  if (!contents.includes('TABLE DATA')) throw new Error('Archive listing has no table data entries');
  const size = (await stat(file)).size;
  if (!size) throw new Error('Backup archive is empty');
  return { size, entries: contents.split('\n').filter(line => /^\d+;/.test(line)).length, sha256: actual };
}

async function create() {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15).replace('T', '-');
  const name = `day-trading-${stamp}-${randomUUID().slice(0, 8)}-UTC.dump`;
  const file = join(directory, name);
  try {
    await docker(['pg_dump', '-U', 'trading', '-d', 'trading', '-Fc', '--no-owner', '--no-privileges'],
      null, createWriteStream(file, { flags: 'wx', mode: 0o600 }));
    await writeFile(`${file}.sha256`, `${await digest(file)}\n`, { flag: 'wx', mode: 0o600 });
    const result = await verify(file);
    console.log(`Backup verified: ${file}\nArchive: ${result.size} bytes, ${result.entries} entries\nSHA-256: ${result.sha256}`);
  } catch (error) {
    await Promise.allSettled([unlink(file), unlink(`${file}.sha256`)]);
    throw error;
  }
}

async function latestArchive() {
  let names;
  try { names = await readdir(directory); }
  catch (error) { if (error.code === 'ENOENT') throw new Error('No local backup archive found; run npm run backup first'); throw error; }
  const files = names.filter(name => archiveName.test(name)).sort();
  const file = files.at(-1);
  if (!file) throw new Error('No local backup archive found; run npm run backup first');
  return join(directory, file);
}

async function verifyLatest() {
  const path = await latestArchive();
  const result = await verify(path);
  console.log(`Backup verified: ${path}\nArchive: ${result.size} bytes, ${result.entries} entries\nSHA-256: ${result.sha256}`);
}

async function restoreTest() {
  const path = await latestArchive();
  await verify(path);
  const database = `trading_verify_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  await docker(['createdb', '-U', 'trading', database]);
  try {
    await docker(['pg_restore', '--exit-on-error', '--no-owner', '--no-privileges', '-U', 'trading', '-d', database],
      createReadStream(path));
    const result = await docker(['psql', '-U', 'trading', '-d', database, '-t', '-A', '-c',
      'SELECT count(*) FROM schema_migrations']);
    if (!/^\d+$/.test(result.trim()) || Number(result.trim()) < 1) {
      throw new Error('Restored database is missing migration history');
    }
    console.log(`Restore test passed: ${path}\n${result.trim()} migrations found in a disposable database`);
  } finally { await docker(['dropdb', '--if-exists', '-U', 'trading', database]); }
}

try {
  const action = process.argv[2] ?? 'create';
  if (action === 'create') await create();
  else if (action === 'verify') await verifyLatest();
  else if (action === 'restore-test') await restoreTest();
  else throw new Error('Use create, verify or restore-test');
} catch (error) { console.error(error.message); process.exitCode = 1; }
