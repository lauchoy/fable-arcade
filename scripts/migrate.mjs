import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createPool } from '../server/postgres.mjs';

async function applyMigration(url) {
  const pool = createPool(url);
  try {
    for (const file of ['001_progress.sql', '002_progress_rate_limits.sql']) {
      await pool.query(await readFile(new URL('../migrations/' + file, import.meta.url), 'utf8'));
    }
  }
  finally { await pool.end(); }
}

export async function migrateBuild(env = process.env, migrate = applyMigration) {
  if (env.VERCEL_ENV === 'production') {
    if (env.MIGRATE_PRODUCTION !== '1') {
      console.log('Progress migration skipped: Production migration was not approved.');
      return;
    }
    if (!env.DATABASE_URL) throw new Error('Production migration requires DATABASE_URL.');
    await migrate(env.DATABASE_URL);
    console.log('Production progress migration applied.');
    return;
  }
  if (env.VERCEL_ENV !== 'preview') {
    console.log('Progress migration skipped: not a Preview build.');
    return;
  }
  const url = env.DATABASE_URL;
  if (!url) {
    console.log('Progress migration skipped: Preview has no DATABASE_URL.');
    return;
  }
  await migrate(url);
  console.log('Preview progress migration applied.');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { await migrateBuild(); }
  catch {
    const target = process.env.VERCEL_ENV === 'production' ? 'Production' : 'Preview';
    console.error(target + ' progress migration failed. Check DATABASE_URL, database connectivity and schema permissions.');
    process.exitCode = 1;
  }
}
