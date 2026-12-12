/**
 * Maxun Cloud detection and cloud-only gating: on a self-hosted server every
 * cloud-only feature throws CloudOnlyError before any request is sent; on
 * Maxun Cloud the same calls go through. Also checks the Cloud response fields
 * (crawlChanges, scrape page metadata) and the crawl/search format payload.
 */

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { FakeMaxun, robotRecord, RUN_RESULT, captureWarnings } from './fake-server';
import { Maxun, Client, CloudOnlyError, MaxunError, isCloudUrl } from '../src';

const server = new FakeMaxun();
let cloud: Maxun;
let selfHosted: Maxun;

before(async () => {
  await server.start();
});
after(async () => {
  await server.stop();
});
beforeEach(() => {
  server.reset();
  cloud = new Maxun({ apiKey: 'k', baseUrl: server.baseUrl, cloud: true });
  selfHosted = new Maxun({ apiKey: 'k', baseUrl: server.baseUrl });
});

function isCloudOnly(feature: RegExp) {
  return (e: any) => e instanceof CloudOnlyError && e instanceof MaxunError && feature.test(e.feature) && /Maxun Cloud only/.test(e.message);
}

describe('cloud detection', () => {
  test('the default base URL and other maxun.dev hosts are Maxun Cloud', () => {
    assert.equal(new Client({ apiKey: 'k' }).isCloud, true);
    assert.equal(new Client({ apiKey: 'k', baseUrl: 'https://eu.maxun.dev/api/sdk' }).isCloud, true);
    assert.equal(new Client({ apiKey: 'k', baseUrl: 'http://localhost:8080/api/sdk' }).isCloud, false);
    assert.equal(new Client({ apiKey: 'k', baseUrl: 'https://maxun.dev.evil.com/api/sdk' }).isCloud, false);
    assert.equal(isCloudUrl('not a url'), false);
  });

  test('the cloud option and MAXUN_CLOUD override the detection', () => {
    const saved = process.env.MAXUN_CLOUD;
    try {
      assert.equal(new Client({ apiKey: 'k', baseUrl: 'https://scraper.example.com/api/sdk', cloud: true }).isCloud, true);
      assert.equal(new Client({ apiKey: 'k', cloud: false }).isCloud, false);
      process.env.MAXUN_CLOUD = 'true';
      assert.equal(new Client({ apiKey: 'k', baseUrl: 'http://localhost:8080/api/sdk' }).isCloud, true);
      process.env.MAXUN_CLOUD = '0';
      assert.equal(new Client({ apiKey: 'k' }).isCloud, false);
      assert.equal(new Client({ apiKey: 'k', cloud: true }).isCloud, true);
      process.env.MAXUN_CLOUD = 'maybe';
      assert.throws(() => new Client({ apiKey: 'k' }), /MAXUN_CLOUD must be true or false/);
      delete process.env.MAXUN_CLOUD;
      assert.throws(() => new Client({ apiKey: 'k', cloud: 'yes' as any }), /cloud must be true or false/);
    } finally {
      if (saved === undefined) delete process.env.MAXUN_CLOUD;
      else process.env.MAXUN_CLOUD = saved;
    }
  });

  test('a printed client shows whether it is Maxun Cloud', () => {
    assert.deepEqual(cloud.client.toJSON(), { baseUrl: server.baseUrl, isCloud: true });
  });
});

describe('cloud-only features on a self-hosted server', () => {
  test('search country, lang, concurrency and monitoring', async () => {
    await assert.rejects(selfHosted.search('N', 'q', { country: 'us' }), isCloudOnly(/country/));
    await assert.rejects(selfHosted.search('N', 'q', { lang: 'en' }), isCloudOnly(/language/));
    await assert.rejects(selfHosted.search.create('N', { query: 'q', filters: { country: 'de' } }), isCloudOnly(/country/));
    await assert.rejects(selfHosted.search('N', 'q', { mode: 'scrape', concurrency: 2 }), isCloudOnly(/concurrency/));
    await assert.rejects(selfHosted.search('N', 'q', { monitor: true }), isCloudOnly(/Search monitoring/));
    server.on('GET /robots/s1', { body: { data: robotRecord('s1', 'search') } });
    await assert.rejects((await selfHosted.robots.get('s1')).setMonitoring(true), isCloudOnly(/Search monitoring/));
    assert.ok(!server.called('POST /search'));
    assert.ok(!server.called('PUT /robots/s1'));
  });

  test('documents from a URL, documentUrl runs and replaceDocument', async () => {
    await assert.rejects(selfHosted.documents.extract('D', 'https://e.com/a.pdf', 'totals'), isCloudOnly(/Documents from a URL/));
    await assert.rejects(selfHosted.documents.parse('D', 'https://e.com/a.pdf'), isCloudOnly(/Documents from a URL/));
    server.on('GET /robots/d1', { body: { data: robotRecord('d1', 'doc-extract') } });
    const robot = await selfHosted.robots.get('d1');
    await assert.rejects(robot.run({ documentUrl: 'https://e.com/b.pdf' }), isCloudOnly(/documentUrl/));
    await assert.rejects(robot.replaceDocument(Buffer.from('%PDF'), { fileName: 'a.pdf' }), isCloudOnly(/replaceDocument/));
    assert.equal(server.calls.filter((c) => c.method !== 'GET').length, 0);
  });

  test('custom JSON Schemas', async () => {
    const schema = { type: 'object', properties: { price: { type: 'number' } } };
    await assert.rejects(selfHosted.extract('P', 'https://e.com', { prompt: 'prices', schema }), isCloudOnly(/JSON Schema/));
    await assert.rejects(
      selfHosted.documents.extract('D', Buffer.from('%PDF'), 'totals', { fileName: 'a.pdf', schema }),
      isCloudOnly(/JSON Schema/)
    );
    assert.equal(server.calls.length, 0);
  });

  test('features both editions support are not gated', async () => {
    server.on('POST /crawl', { status: 201, body: { data: robotRecord('c1', 'crawl') } });
    server.on('POST /search', { status: 201, body: { data: robotRecord('s1', 'search') } });
    server.on('POST /robots', { status: 201, body: { data: robotRecord('r1', 'scrape') } });
    await selfHosted.crawl('Docs', 'https://e.com', {
      formats: ['rawHtml'], allowExternalLinks: true, ignoreQueryParameters: true, concurrency: 4, pageOptions: { blockAds: true },
    });
    const crawl = server.last('POST /crawl').json;
    assert.equal(crawl.crawlConfig.concurrency, 4);
    assert.deepEqual(crawl.crawlConfig.scrapeOptions, { blockAds: true });
    await selfHosted.search('S', 'q', { mode: 'scrape', timeRange: 'week', pageOptions: { waitFor: 100 }, formats: ['rawHtml'] });
    assert.deepEqual(server.last('POST /search').json.searchConfig.filters, { timeRange: 'week' });
    await selfHosted.scrape('Page', 'https://e.com', { formats: ['rawHtml'], pageOptions: { mobile: true } });
    assert.deepEqual(server.last('POST /robots').json.meta.scrapeOptions, { mobile: true });
  });
});

describe('cloud-only features on Maxun Cloud', () => {
  test('search sends country, lang, concurrency and compareRuns', async () => {
    server.on('POST /search', { status: 201, body: { data: robotRecord('s1', 'search', { compareRuns: true }) } });
    const robot = await cloud.search('N', 'q', { mode: 'scrape', country: 'US', lang: 'en', concurrency: 2, monitor: true });
    const sent = server.last('POST /search').json;
    assert.deepEqual(sent.searchConfig.filters, { country: 'us', lang: 'en' });
    assert.equal(sent.searchConfig.concurrency, 2);
    assert.equal(sent.compareRuns, true);
    assert.equal(robot.isMonitoring, true);
  });

  test('documents from a URL, documentUrl runs and replaceDocument are sent', async () => {
    server.on('POST /robots/document', { status: 201, body: { data: robotRecord('d1', 'doc-extract') } });
    await cloud.documents.extract('D', 'https://e.com/a.pdf', 'totals', { schema: { type: 'object' } });
    const form = server.last('POST /robots/document').raw.toString();
    assert.match(form, /name="documentUrl"\r\n\r\nhttps:\/\/e.com\/a.pdf/);
    assert.match(form, /name="schema"\r\n\r\n\{"type":"object"\}/);

    server.on('GET /robots/d1', { body: { data: robotRecord('d1', 'doc-extract') } });
    server.on('POST /robots/d1/execute', { body: { data: RUN_RESULT } });
    server.on('GET /robots/d1/runs/run1', { body: { data: { runId: 'run1', status: 'success', serializableOutput: {} } } });
    await (await cloud.robots.get('d1')).run({ documentUrl: ' https://e.com/b.pdf ' });
    assert.deepEqual(server.last('POST /robots/d1/execute').json, { documentUrl: 'https://e.com/b.pdf' });
    await assert.rejects((await cloud.robots.get('d1')).run({ documentUrl: 'file:///etc/passwd' }), /public http\(s\) URL/);
  });

  test('run-time smartQueries warn that Maxun Cloud ignores them', async () => {
    server.on('GET /robots/r1', { body: { data: robotRecord('r1', 'scrape', { formats: ['markdown'] }) } });
    server.on('POST /robots/r1/execute', { body: { data: { ...RUN_RESULT, data: { ...RUN_RESULT.data, metadata: [] } } } });
    const robot = await cloud.robots.get('r1');
    const warnings = await captureWarnings(() => robot.run({ smartQueries: 'price?' }));
    assert.ok(warnings.some((w) => /does not apply smartQueries passed to run/.test(w)));
    const quiet = await captureWarnings(async () => {
      const r = await selfHosted.robots.get('r1');
      await r.run({ smartQueries: 'price?' });
    });
    assert.ok(!quiet.some((w) => /smartQueries/.test(w)));
    assert.equal(server.last('POST /robots/r1/execute').json.promptInstructions, 'price?');
  });
});

describe('Cloud response fields', () => {
  test('crawlChanges become changedPages', async () => {
    const crawlChanges = [
      { group: 'Crawl', url: 'https://e.com/new', status: 'added', changedFields: [] },
      { group: 'Crawl', url: 'https://e.com/old', status: 'removed', changedFields: [] },
      { group: 'Crawl', url: 'https://e.com/', status: 'modified', changedFields: ['markdown'] },
    ];
    server.on('GET /robots/c1', { body: { data: robotRecord('c1', 'crawl', { compareRuns: true }) } });
    server.on('POST /robots/c1/execute', {
      body: { data: { ...RUN_RESULT, hasChanges: true, changedFormats: ['crawl-pages'], crawlChanges } },
    });
    const result = await (await cloud.robots.get('c1')).run();
    assert.deepEqual(result.changedPages, { added: ['https://e.com/new'], removed: ['https://e.com/old'], changed: ['https://e.com/'] });
    assert.deepEqual(result.crawlChanges, crawlChanges);
    assert.ok(!server.called('GET /robots/c1/runs'), 'no client-side comparison when the server compared');
  });

  test('a scrape run reads its page metadata from the stored run', async () => {
    const metadata = { statusCode: 200, finalUrl: 'https://e.com/', title: 'E', description: null, language: 'en' };
    server.on('GET /robots/r1', { body: { data: robotRecord('r1', 'scrape', { formats: ['markdown'] }) } });
    server.on('POST /robots/r1/execute', { body: { data: RUN_RESULT } });
    server.on('GET /robots/r1/runs/run1', {
      body: { data: { runId: 'run1', status: 'success', serializableOutput: { scrape: { metadata: [metadata] } } } },
    });
    const result = await (await cloud.robots.get('r1')).run();
    assert.deepEqual(result.metadata, metadata);
  });

  test('crawl formats are also sent as crawlConfig.outputFormats; discover searches keep them out', async () => {
    server.on('POST /crawl', { status: 201, body: { data: robotRecord('c1', 'crawl') } });
    server.on('POST /search', { status: 201, body: { data: robotRecord('s1', 'search') } });
    await cloud.crawl('Docs', 'https://e.com', { formats: ['markdown', 'rawHtml'] });
    assert.deepEqual(server.last('POST /crawl').json.crawlConfig.outputFormats, ['markdown', 'rawHtml']);
    await captureWarnings(() => cloud.search('D', 'q', { formats: ['html'] }));
    const discover = server.last('POST /search').json;
    assert.equal(discover.searchConfig.mode, 'discover');
    assert.ok(!('outputFormats' in discover.searchConfig));
    await cloud.search('S', 'q', { mode: 'scrape' });
    assert.deepEqual(server.last('POST /search').json.searchConfig.outputFormats, ['markdown']);
  });
});
