import { createHash } from 'node:crypto';
import { isIP } from 'node:net';

export const PROGRESS_LIMITS = Object.freeze({ readsPerIP: 300, writesPerIP: 600, writesPerCode: 180 });

const consume = `
  WITH clock AS (
    SELECT statement_timestamp() AS now, date_trunc('minute', statement_timestamp()) AS window_start
  ), attempt AS (
    INSERT INTO progress_rate_limits AS bucket (scope, identity, window_start, hits)
    SELECT $1, $2, window_start, 1 FROM clock
    ON CONFLICT (scope, identity) DO UPDATE SET
      window_start = excluded.window_start,
      hits = CASE WHEN bucket.window_start < excluded.window_start THEN 1 ELSE bucket.hits + 1 END
    WHERE bucket.window_start < excluded.window_start
       OR (bucket.window_start = excluded.window_start AND bucket.hits < $3)
    RETURNING 1
  )
  SELECT CASE WHEN EXISTS (SELECT 1 FROM attempt) THEN 0
    ELSE ceil(extract(epoch FROM window_start + interval '1 minute' - now))::int END AS retry_after
  FROM clock
`;

export function vercelClientIP(headers) {
  const ip = headers['x-vercel-forwarded-for'];
  const version = typeof ip === 'string' && isIP(ip);
  if (version === 4) return ip;
  if (version === 6) return new URL('http://[' + ip.split('%')[0] + ']/').hostname;
  return 'unknown';
}

export function createPostgresRateLimit(pool, { limits = PROGRESS_LIMITS, random = Math.random } = {}) {
  async function check(scope, value, limit) {
    const identity = createHash('sha256').update(value).digest('hex');
    const { rows: [row] } = await pool.query(consume, [scope, identity, limit]);
    return row.retry_after;
  }
  return async function rateLimit(req, id) {
    if (id === undefined) return 0;
    const write = req.method === 'PUT';
    const retry = await check(write ? 'write-ip' : 'read-ip', vercelClientIP(req.headers),
      write ? limits.writesPerIP : limits.readsPerIP);
    if (random() < 1 / 128) {
      await pool.query(`
        DELETE FROM progress_rate_limits WHERE ctid IN (
          SELECT ctid FROM progress_rate_limits
          WHERE window_start < date_trunc('minute', statement_timestamp()) - interval '1 minute'
          ORDER BY window_start LIMIT 1000 FOR UPDATE SKIP LOCKED
        )
      `);
    }
    if (retry || !write || !id) return retry;
    return check('write-code', id, limits.writesPerCode);
  };
}
