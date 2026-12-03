import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migratePreview, migrateProduction } from '../scripts/migrate.mjs';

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

test('manual Production migration requires explicit confirmation, Production, and the API database URL', async () => {
  const unexpected = () => assert.fail('migration must not connect without every Production guard');
  const production = { VERCEL_ENV: 'production', DATABASE_URL: 'pooled', DATABASE_URL_UNPOOLED: 'direct' };
  const confirm = ['--confirm-production'];
  for (const args of [[], ['--confirm'], [...confirm, '--extra']]) {
    await assert.rejects(migrateProduction(args, production, unexpected), /requires --confirm-production/);
  }
  for (const VERCEL_ENV of ['preview', 'development', undefined]) {
    await assert.rejects(migrateProduction(confirm, { ...production, VERCEL_ENV }, unexpected), /VERCEL_ENV=production/);
  }
  await assert.rejects(migrateProduction(confirm, { ...production, DATABASE_URL: '' }, unexpected), /requires DATABASE_URL/);
  const selected = [];
  await migrateProduction(confirm, production, url => selected.push(url));
  assert.deepEqual(selected, ['pooled']);
});
