# Local database backup and recovery

From the project folder, with Docker Desktop running:

```sh
npm run backup
npm run backup:verify
npm run backup:restore-test
```

`backup` streams a PostgreSQL custom-format dump of the local `trading` database into `backups/`, writes a SHA-256 sidecar, and checks that `pg_restore` can list table-data entries. The directory is ignored by Git and restricted to the local user. `backup:verify` repeats the checksum and archive-list checks on the latest archive. `backup:restore-test` restores that archive into a uniquely named disposable database, checks for migration history, then drops only the disposable database. It never restores into or changes the active `trading` database.

The archive contains local trading data and audit history. Keep it private and copy it to a separate secure location if you need protection from disk failure. This command does not back up `.env`, the ChatGPT authorization volume or Docker configuration, and it is not scheduled automatically. Keep a record of which archive you intend to restore. Restoring the active database is deliberately a manual recovery operation: stop the engine, verify the chosen archive, and follow a reviewed restore plan before replacing any live data.
