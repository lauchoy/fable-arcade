import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createPool } from '../server/postgres.mjs';

async function applyMigration(url) {
  const sql = await readFile(new URL('../migrations/001_progress.sql', import.meta.url), 'utf8');
  const pool = createPool(url);
  try { await pool.query(sql); }
  finally { await pool.end(); }
}

export async function migratePreview(env = process.env, migrate = applyMigration) {
  if (env.VERCEL_ENV === 'production') {
    console.log('Progress migration skipped: never run migrations on Production builds.');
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

export async function migrateProduction(args, env = process.env, migrate = applyMigration) {
  if (args.length !== 1 || args[0] !== '--confirm-production' || env.VERCEL_ENV !== 'production') {
    throw new Error('Production migration requires --confirm-production and VERCEL_ENV=production.');
  }
  if (!env.DATABASE_URL) throw new Error('Production migration requires DATABASE_URL.');
  await migrate(env.DATABASE_URL);
  console.log('Production progress migration applied.');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2);
  const target = args.length ? 'Production' : 'Preview';
  try {
    if (args.length) await migrateProduction(args);
    else await migratePreview();
  } catch {
    console.error(target + ' progress migration failed. Check the environment, confirmation, database connection and schema permissions.');
    process.exitCode = 1;
  }
}
