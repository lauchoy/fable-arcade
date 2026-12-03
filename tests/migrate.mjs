import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migrateBuild } from '../scripts/migrate.mjs';

test('only Preview builds with a database URL can apply the migration', async () => {
  const unexpected = () => assert.fail('migration must not connect for this environment');
  const urls = { DATABASE_URL_UNPOOLED: 'direct', DATABASE_URL: 'pooled' };
  for (const VERCEL_ENV of ['production', 'development', undefined]) {
    await migrateBuild({ VERCEL_ENV, ...urls }, unexpected);
  }
  await migrateBuild({ VERCEL_ENV: 'preview' }, unexpected);
  await migrateBuild({ VERCEL_ENV: 'preview', DATABASE_URL_UNPOOLED: urls.DATABASE_URL_UNPOOLED }, unexpected);

  const selected = [];
  const migrate = url => selected.push(url);
  await migrateBuild({ VERCEL_ENV: 'preview', ...urls }, migrate);
  await migrateBuild({ VERCEL_ENV: 'preview', DATABASE_URL: urls.DATABASE_URL }, migrate);
  assert.deepEqual(selected, ['pooled', 'pooled']);
});

test('Production builds require explicit opt-in and the API database URL', async () => {
  const unexpected = () => assert.fail('migration must not connect without every Production guard');
  const production = { VERCEL_ENV: 'production', DATABASE_URL: 'pooled', DATABASE_URL_UNPOOLED: 'direct' };
  for (const MIGRATE_PRODUCTION of [undefined, '0', 'true']) {
    await migrateBuild({ ...production, MIGRATE_PRODUCTION }, unexpected);
  }
  for (const VERCEL_ENV of ['development', undefined]) {
    await migrateBuild({ ...production, VERCEL_ENV, MIGRATE_PRODUCTION: '1' }, unexpected);
  }
  await migrateBuild({ VERCEL_ENV: 'preview', MIGRATE_PRODUCTION: '1' }, unexpected);
  await assert.rejects(migrateBuild({ ...production, MIGRATE_PRODUCTION: '1', DATABASE_URL: '' }, unexpected), /requires DATABASE_URL/);
  const selected = [];
  await migrateBuild({ ...production, MIGRATE_PRODUCTION: '1' }, url => selected.push(url));
  assert.deepEqual(selected, ['pooled']);
});
