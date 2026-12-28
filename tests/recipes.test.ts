import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { FakeMaxun, asCloud } from './fake-server';
import { CloudOnlyError, Maxun } from '../src';

const server = new FakeMaxun();
let maxun: Maxun;
before(async () => { await server.start(); });
after(async () => { await server.stop(); });
beforeEach(() => {
  server.reset();
  maxun = asCloud(new Maxun({ apiKey: 'k', baseUrl: server.baseUrl }));
});

test('recipes use the v1 API next to the SDK API', async () => {
  server.on('POST /api/v1/recipes/saas-pricing-watch/jobs', { status: 201, body: { success: true, data: { id: 'j' } } });
  const job = await maxun.recipes.create('saas-pricing-watch', { targets: [{ url: 'https://example.com/pricing' }], schedule: null });
  assert.equal(job.id, 'j');
  assert.deepEqual(server.calls[0].json, { targets: [{ url: 'https://example.com/pricing' }], schedule: null });
  assert.equal(server.calls[0].headers['x-api-key'], 'k');
});

test('changes sends its filters', async () => {
  server.on('GET /api/v1/recipe-jobs/j/changes', { body: { success: true, data: [{ id: '1' }] } });
  const changes = await maxun.recipes.changes('j', { since: new Date(0), verifiedOnly: true, limit: 5 });
  assert.equal(changes.length, 1);
  assert.equal(server.calls[0].query.toString(), new URLSearchParams({ since: '1970-01-01T00:00:00.000Z', verified: 'true', limit: '5' }).toString());
});

test('unknown options and self-hosted servers are refused before a request', async () => {
  await assert.rejects(maxun.recipes.create('x', { urls: [] } as any), /unknown option/);
  await assert.rejects(new Maxun({ apiKey: 'k', baseUrl: server.baseUrl }).recipes.list(), CloudOnlyError);
  assert.equal(server.calls.length, 0);
});
