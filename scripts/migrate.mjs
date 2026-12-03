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
  const url = env.DATABASE_URL_UNPOOLED || env.DATABASE_URL;
  if (!url) {
    console.log('Progress migration skipped: Preview has no DATABASE_URL_UNPOOLED or DATABASE_URL.');
    return;
  }
  await migrate(url);
  console.log('Preview progress migration applied.');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { await migratePreview(); }
  catch {
    console.error('Preview progress migration failed. Check the Preview database connection and schema permissions.');
    process.exitCode = 1;
  }
}
