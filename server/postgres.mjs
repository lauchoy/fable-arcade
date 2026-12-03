import pg from 'pg';
import { preserveSavedAwards } from './progress.mjs';

export function createPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error('DATABASE_URL is required');
  return new pg.Pool({
    connectionString, max: 4, idleTimeoutMillis: 5000, connectionTimeoutMillis: 3000,
    allowExitOnIdle: true
  });
}

export async function transaction(pool, run) {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); }
    catch { discard = true; }
    throw error;
  } finally { client.release(discard); }
}

export async function upsertPlayer(client, { id, doc, updated_at, synced_at }, { replaceOnTie = true } = {}) {
  const result = await client.query(`
    INSERT INTO players (id, doc, updated_at, synced_at) VALUES ($1, $2, $3, $4)
    ON CONFLICT (id) DO UPDATE SET doc = EXCLUDED.doc, updated_at = EXCLUDED.updated_at, synced_at = EXCLUDED.synced_at
    WHERE players.updated_at < EXCLUDED.updated_at
       OR ($5::boolean AND players.updated_at = EXCLUDED.updated_at)
    RETURNING id
  `, [id, doc, updated_at, synced_at, replaceOnTie]);
  return result.rowCount > 0;
}

export async function upsertScores(client, id, scores) {
  if (!scores.length) return;
  await client.query(`
    INSERT INTO scores (player_id, game_id, best, stars, plays, completed)
    SELECT $1, game_id, best, stars, plays, completed
    FROM json_to_recordset($2) AS s(game_id text, best integer, stars integer, plays integer, completed integer)
    ON CONFLICT (player_id, game_id) DO UPDATE SET
      best = GREATEST(scores.best, EXCLUDED.best), stars = GREATEST(scores.stars, EXCLUDED.stars),
      plays = GREATEST(scores.plays, EXCLUDED.plays), completed = GREATEST(scores.completed, EXCLUDED.completed)
  `, [id, JSON.stringify(scores)]);
}

async function getPlayer(client, id, lock = false) {
  const { rows: [row] } = await client.query('SELECT doc, updated_at FROM players WHERE id = $1' + (lock ? ' FOR UPDATE' : ''), [id]);
  return row && { doc: JSON.parse(row.doc), updated_at: Number(row.updated_at) };
}

export function createPostgresStore(pool) {
  return {
    async countPlayers() {
      const { rows: [row] } = await pool.query('SELECT COUNT(*) n FROM players');
      return Number(row.n);
    },
    async stats() {
      const { rows } = await pool.query(`
        SELECT game_id, COUNT(DISTINCT player_id) players,
          COALESCE(SUM(plays), 0) plays, COALESCE(SUM(completed), 0) cleared, MAX(best) best
        FROM scores GROUP BY GROUPING SETS ((), (game_id))
      `);
      const totals = rows.find(row => row.game_id === null);
      return [
        { players: Number(totals.players), plays: Number(totals.plays), completed: Number(totals.cleared) },
        rows.filter(row => row.game_id !== null).map(row => ({
          game_id: row.game_id, plays: Number(row.plays), cleared: Number(row.cleared), best: row.best
        }))
      ];
    },
    async leaderboard(game) {
      const { rows } = game
        ? await pool.query('SELECT player_id, game_id, best, stars FROM scores WHERE game_id = $1 ORDER BY best DESC, player_id LIMIT 10', [game])
        : await pool.query('SELECT player_id, game_id, best, stars FROM scores WHERE best > 0 ORDER BY best DESC, player_id LIMIT 12');
      return rows;
    },
    get: id => getPlayer(pool, id),
    put(id, doc, now) {
      return transaction(pool, async client => {
        const inserted = await client.query(`
          INSERT INTO players (id, doc, updated_at, synced_at) VALUES ($1, $2, $3, $4)
          ON CONFLICT (id) DO NOTHING
        `, [id, JSON.stringify(doc), doc.updatedAt, now]);
        if (!inserted.rowCount) {
          const saved = await getPlayer(client, id, true);
          if (saved.updated_at > doc.updatedAt) return saved.doc;
          preserveSavedAwards(doc, saved.doc);
          await client.query('UPDATE players SET doc = $2, updated_at = $3, synced_at = $4 WHERE id = $1',
            [id, JSON.stringify(doc), doc.updatedAt, now]);
        }
        await upsertScores(client, id, Object.entries(doc.games).map(([game_id, g]) => ({
          game_id, best: g.best, stars: g.stars, plays: g.plays, completed: g.completed ? 1 : 0
        })));
      });
    }
  };
}
