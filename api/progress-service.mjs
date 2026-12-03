import { Readable } from 'node:stream';
import { createPool, createPostgresStore } from '../server/postgres.mjs';
import { createProgressHandler, json } from '../server/progress.mjs';
import { createPostgresRateLimit } from '../server/rate-limit.mjs';

export function createHandler(pool) {
  const handleProgress = pool ? createProgressHandler(createPostgresStore(pool), {
    cachePublic: true, capScores: true, rateLimit: createPostgresRateLimit(pool)
  })
    : (_req, res) => json(res, 503, { ok: false, error: 'server error' });

  return async function handler(request) {
    const url = new URL(request.url);
    if (/^\/api\/progress-service(?:\.mjs)?\/?$/.test(url.pathname)) {
      url.pathname = '/api/' + (url.searchParams.get('arcadeRoute') || '');
    }
    const req = Object.assign(request.body ? Readable.fromWeb(request.body) : Readable.from([]), {
      method: request.method, url: url.href, headers: Object.fromEntries(request.headers)
    });
    let response, init;
    await handleProgress(req, {
      writeHead(status, headers) { init = { status, headers }; },
      end(body) { response = new Response(request.method === 'HEAD' ? null : body, init); }
    });
    return response;
  };
}

let handler;
export default {
  fetch(request) {
    if (!handler) {
      const pool = process.env.DATABASE_URL ? createPool() : null;
      pool?.on('error', () => console.error('Idle Postgres connection failed'));
      handler = createHandler(pool);
    }
    return handler(request);
  }
};
