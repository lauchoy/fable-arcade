import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createPool, transaction, upsertPlayer, upsertScores } from '../server/postgres.mjs';

export async function importProgress(file, pool) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('BEGIN');
    const players = db.prepare('SELECT id, doc, updated_at, synced_at FROM players ORDER BY id');
    const scores = db.prepare('SELECT game_id, best, stars, plays, completed FROM scores WHERE player_id = ?');
    let imported = 0;
    for (const player of players.iterate()) {
      await transaction(pool, async client => {
        await upsertPlayer(client, player, { replaceOnTie: false });
        await upsertScores(client, player.id, scores.all(player.id));
      });
      imported++;
    }
    return imported;
  } finally { db.close(); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv[2] || !process.env.DATABASE_URL) {
    console.error('Usage: set DATABASE_URL and run node scripts/import-progress.mjs path/to/progress.sqlite');
    process.exitCode = 1;
  } else {
    const pool = createPool();
    try {
      const count = await importProgress(process.argv[2], pool);
      console.log(`Imported ${count} SQLite players and their score maxima.`);
    } catch {
      console.error('Import failed. Check the SQLite path, database connection and schema. You can rerun the import.');
      process.exitCode = 1;
    } finally { await pool.end(); }
  }
}
