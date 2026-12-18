import { readdir, readFile } from 'node:fs/promises';
export async function migrate(client) {
  await client.query('SELECT pg_advisory_lock(19071801)');
  try {
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    for (const file of (await readdir(new URL('../../migrations/', import.meta.url))).filter(f => f.endsWith('.sql')).sort()) {
      if ((await client.query('SELECT 1 FROM schema_migrations WHERE version=$1', [file])).rowCount) continue;
      await client.query('BEGIN');
      try {
        await client.query(await readFile(new URL(`../../migrations/${file}`, import.meta.url), 'utf8'));
        await client.query('INSERT INTO schema_migrations(version) VALUES($1)', [file]);
        await client.query('COMMIT');
      } catch (e) { await client.query('ROLLBACK'); throw e; }
    }
  } finally { await client.query('SELECT pg_advisory_unlock(19071801)'); }
}
