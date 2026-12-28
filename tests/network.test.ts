/** The `network` format: scrape robots on Maxun Cloud only, with pageOptions.networkUrls. */

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { asCloud, FakeMaxun, robotRecord } from './fake-server';
import { CloudOnlyError, Maxun } from '../src';

const server = new FakeMaxun();
let maxun: Maxun;

before(() => server.start());
after(() => server.stop());
beforeEach(() => {
  server.reset();
  maxun = asCloud(new Maxun({ apiKey: 'k', baseUrl: server.baseUrl }));
});

const RESPONSE = { url: 'https://e.com/api/p?page=1', status: 200, contentType: 'application/json', body: '{"a":1}', encoding: 'utf8' };
const scrape = (formats: any, pageOptions?: any) => maxun.scrape('Shop', 'https://e.com', { formats, pageOptions });

test('formats and networkUrls are sent to the server', async () => {
  server.on('POST /robots', { status: 201, body: { data: robotRecord() } });
  await scrape(['markdown', 'network'], { networkUrls: ['*/api/*'], networkScrolls: 3, waitFor: 500 });
  const { meta } = server.last('POST /robots').json;
  assert.deepEqual(meta.formats, ['markdown', 'network']);
  assert.deepEqual(meta.scrapeOptions, { networkUrls: ['*/api/*'], networkScrolls: 3, waitFor: 500 });
});

test('networkUrls is optional', async () => {
  server.on('POST /robots', { status: 201, body: { data: robotRecord() } });
  await scrape(['network']);
  const { meta } = server.last('POST /robots').json;
  assert.deepEqual(meta.formats, ['network']);
  assert.equal(meta.scrapeOptions, undefined);
});

test('mistakes fail before any request', async () => {
  await assert.rejects(scrape(['markdown'], { networkUrls: ['*'] }), /only applies with 'network'/);
  await assert.rejects(scrape(['markdown'], { networkScrolls: 2 }), /networkScrolls only applies with 'network'/);
  for (const networkScrolls of [-1, 51, 1.5, '2']) await assert.rejects(scrape(['network'], { networkScrolls }), /between 0 and 50/);
  await assert.rejects(scrape(['network'], { networkUrls: '*' }), /must be an array/);
  await assert.rejects(scrape(['network'], { networkUrls: Array(11).fill('*') }), /at most 10/);
  await assert.rejects(scrape(['network'], { networkUrls: [' '] }), /networkUrls\[0\] must be a non-empty/);
  await assert.rejects(scrape(['network'], { networkUrls: ['x'.repeat(2049)] }), /at most 2048/);
  await assert.rejects(maxun.crawl('C', 'https://e.com', { formats: ['network'] }), /Invalid formats: network/);
  await assert.rejects(maxun.search('S', 'q', { mode: 'scrape', formats: ['network'] }), /Invalid formats: network/);
  await assert.rejects(maxun.crawl('C', 'https://e.com', { pageOptions: { networkUrls: ['*'] } as any }), /networkUrls is only available for scrape robots/);
  assert.equal(server.calls.length, 0);
});

test('self-hosted servers do not support it', async () => {
  const selfHosted = new Maxun({ apiKey: 'k', baseUrl: server.baseUrl });
  await assert.rejects(
    selfHosted.scrape('Shop', 'https://e.com', { formats: ['network'], pageOptions: { networkUrls: ['*'] } }),
    CloudOnlyError,
  );
  assert.equal(server.calls.length, 0);
});

test('results: matches, no matches and not requested', async () => {
  server.on('GET /robots/r1', { body: { data: robotRecord() } });
  const robot = await maxun.robots.get('r1');
  const run = async (data: any) => {
    server.on('POST /robots/r1/execute', { body: { data: { runId: 'r', status: 'success', data: { metadata: { statusCode: 200 }, ...data } } } });
    return robot.run();
  };
  const found = await run({ network: [RESPONSE] });
  assert.deepEqual(found.network, [RESPONSE]);
  assert.deepEqual(found.toJSON().network, [RESPONSE]);
  assert.deepEqual((await run({ network: [] })).toJSON().network, []);
  const without = await run({ markdown: 'm' });
  assert.deepEqual(without.network, []);
  assert.ok(!('network' in without.toJSON()));
});

test('stored runs expose network', async () => {
  server.on('GET /robots/r1', { body: { data: robotRecord() } });
  server.on('GET /robots/r1/runs', { body: { data: [
    { id: '1', runId: 'a', status: 'success', startedAt: '2026-01-02T00:00:00Z', serializableOutput: { scrape: { network: [RESPONSE] } } },
  ] } });
  const [run] = await (await maxun.robots.get('r1')).getRuns();
  assert.deepEqual(run.result.network, [RESPONSE]);
});
