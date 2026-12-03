import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migratePreview } from '../scripts/migrate.mjs';

test('only Preview builds with a database URL can apply the migration', async () => {
  const unexpected = () => assert.fail('migration must not connect for this environment');
  const urls = { DATABASE_URL_UNPOOLED: 'direct', DATABASE_URL: 'pooled' };
  for (const VERCEL_ENV of ['production', 'development', undefined]) {
    await migratePreview({ VERCEL_ENV, ...urls }, unexpected);
  }
  await migratePreview({ VERCEL_ENV: 'preview' }, unexpected);
  await migratePreview({ VERCEL_ENV: 'preview', DATABASE_URL_UNPOOLED: urls.DATABASE_URL_UNPOOLED }, unexpected);

  const selected = [];
  const migrate = url => selected.push(url);
  await migratePreview({ VERCEL_ENV: 'preview', ...urls }, migrate);
  await migratePreview({ VERCEL_ENV: 'preview', DATABASE_URL: urls.DATABASE_URL }, migrate);
  assert.deepEqual(selected, ['pooled', 'pooled']);
});
