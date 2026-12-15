/**
 * Local Postgres without Docker. Starts a real PostgreSQL via `embedded-postgres`
 * and keeps it running until Ctrl+C. Data lives in %LOCALAPPDATA%/fixo-pgdata (override with FIXO_PGDATA).
 * Creates the `fixo` (dev) and `fixo_test` (tests) databases on first run.
 * Use docker-compose instead if you have Docker; both listen on port 5433 (5432 is often taken by a system Postgres).
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

// Kept OUTSIDE the project on purpose: OneDrive syncing a live database folder corrupts it.
const dataDir =
  process.env.FIXO_PGDATA ??
  path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), '.local', 'share'), 'fixo-pgdata');
const port = Number(process.env.PGPORT ?? 5433);

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'fixo',
  password: 'fixo',
  port,
  persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
});

const firstRun = !existsSync(path.join(dataDir, 'PG_VERSION'));
if (firstRun) await pg.initialise();
await pg.start();

if (firstRun) {
  await pg.createDatabase('fixo');
  await pg.createDatabase('fixo_test');
}

// eslint-disable-next-line no-console
console.log(`Postgres ready on localhost:${port} (dbs: fixo, fixo_test). Ctrl+C to stop.`);

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  await pg.stop();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
setInterval(() => {}, 1 << 30); // keep the process alive
