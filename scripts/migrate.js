import pg from 'pg';
import { loadConfig } from '../src/config/index.js';
import { migrate } from '../src/db/migrate.js';
const client = new pg.Client({ connectionString: loadConfig().databaseUrl });
try { await client.connect(); await migrate(client); console.log('Migrations applied'); }
finally { await client.end(); }
