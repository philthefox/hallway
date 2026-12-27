/**
 * `pnpm backup`: writes a copy of the database into a folder and keeps the newest few.
 *
 *   DB_PATH      the database (default data/office.sqlite of the repository, as for the server)
 *   BACKUP_DIR   where the copies go (default: a folder `backups` next to the database)
 *   BACKUP_KEEP  how many copies stay (default 7)
 *
 * Works while the server runs. In the container, where there is no pnpm:
 *   node --import tsx apps/server/src/backup-cli.ts
 */
import { dirname, join } from 'node:path';
import { backupFile } from './backup.ts';
import { loadConfig } from './config.ts';

const config = loadConfig();
const dir = config.backup?.dir ?? join(dirname(config.dbPath), 'backups');
const keep = config.backup?.keep ?? Math.max(1, Number(process.env.BACKUP_KEEP) || 7);
try {
  const made = backupFile(config.dbPath, dir, keep);
  console.log(`backup of ${config.dbPath}\n  ${made.path} (${made.bytes} bytes)${made.removed.length ? `\n  removed: ${made.removed.join(', ')}` : ''}`);
} catch (err) {
  console.error(`backup failed: ${(err as Error).message}`);
  process.exit(1);
}
