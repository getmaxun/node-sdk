/**
 * Page options (scrapeOptions), search country/lang filters, the rawHtml format
 * and extraction notices. Payload shapes follow the server's /sdk routes
 * (api/sdk.ts and utils/robotConfigValidation.ts in maxun-cloud-recording).
 */

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { FakeMaxun, robotRecord, captureWarnings } from './fake-server';
import { asCloud } from './fake-server';
import { Maxun, SCRAPE_FORMATS } from '../src';

const server = new FakeMaxun();
let maxun: Maxun;

before(async () => {
  await server.start();
});
after(async () => {
  await server.stop();
});
beforeEach(() => {
  server.reset();
  maxun = asCloud(new Maxun({ apiKey: 'k', baseUrl: server.baseUrl }));
});

const PAGE_OPTIONS = {
  onlyMainContent: false,
  waitFor: 1500,
  waitForSelector: '#main',
  timeout: 45000,
  includeTags: ['article', '.content'],
  excludeTags: ['nav', 'footer'],
  headers: { 'Accept-Language': 'de-DE' },
  cookies: [{ name: 'session', value: 'abc', domain: 'example.com', path: '/' }],
  blockAds: true,
};

describe('scrape page options', () => {
  test('pageOptions are sent as meta.scrapeOptions, with mobile', async () => {
    server.on('POST /robots', { status: 201, body: { data: robotRecord() } });
    await maxun.scrape('Home', 'https://e.com', { formats: ['markdown', 'rawHtml'], pageOptions: { ...PAGE_OPTIONS, mobile: true } });
    assert.deepEqual(server.last('POST /robots').json.meta, {
      name: 'Home', type: 'scrape', url: 'https://e.com', formats: ['markdown', 'rawHtml'],
      scrapeOptions: { ...PAGE_OPTIONS, mobile: true },
    });
    await maxun.scrape.create('Plain', 'https://e.com');
    assert.ok(!('scrapeOptions' in server.last('POST /robots').json.meta));
    await maxun.scrape('Empty', 'https://e.com', { pageOptions: {} });
    assert.ok(!('scrapeOptions' in server.last('POST /robots').json.meta));
  });

  test('rawHtml is a scrape format', () => {
    assert.ok(SCRAPE_FORMATS.includes('rawHtml'));
  });

  test('invalid page options fail before any request', async () => {
    const bad: Array<[any, RegExp]> = [
      [{ waitFor: -1 }, /pageOptions\.waitFor must be .* between 0 and 60000/],
      [{ waitFor: 60001 }, /waitFor/],
      [{ waitFor: 1.5 }, /waitFor/],
      [{ timeout: 999 }, /pageOptions\.timeout must be .* between 1000 and 120000/],
      [{ timeout: 120001 }, /timeout/],
      [{ waitForSelector: 'x'.repeat(501) }, /waitForSelector .* at most 500/],
      [{ includeTags: Array(51).fill('p') }, /includeTags accepts at most 50/],
      [{ excludeTags: ['x'.repeat(501)] }, /excludeTags\[0\] must be at most 500/],
      [{ excludeTags: 'nav' }, /excludeTags must be an array/],
      [{ headers: { Host: 'evil' } }, /cannot set Host/],
      [{ headers: { 'content-length': '1' } }, /cannot set content-length/],
      [{ headers: { Cookie: 'a=b' } }, /cannot set Cookie\. Use pageOptions\.cookies/],
      [{ headers: { 'X-A': 'v'.repeat(4097) } }, /headers\.X-A must be a single-line string of at most 4096/],
      [{ headers: Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`X-${i}`, 'v'])) }, /at most 50 headers/],
      [{ cookies: Array(101).fill({ name: 'a', value: 'b' }) }, /cookies accepts at most 100/],
      [{ cookies: [{ name: 'a' }] }, /cookies\[0\]\.value must be a string/],
      [{ cookies: [{ name: '', value: 'b' }] }, /cookies\[0\]\.name must be a non-empty string/],
      [{ blockAds: 'yes' }, /blockAds must be true or false/],
      [{ wait_for: 100 }, /pageOptions got unknown option: wait_for/],
      ['fast', /pageOptions must be an object/],
    ];
    for (const [pageOptions, message] of bad) {
      await assert.rejects(maxun.scrape('Home', 'https://e.com', { pageOptions }), (e: any) => e instanceof TypeError && message.test(e.message), String(message));
    }
    assert.equal(server.calls.length, 0);
  });

  test('robot.update takes pageOptions for scrape robots only', async () => {
    server.on('GET /robots/r1', { body: { data: robotRecord('r1') } });
    server.on('PUT /robots/r1', { body: { data: robotRecord('r1') } });
    const robot = await maxun.robots.get('r1');
    await robot.update({ pageOptions: { mobile: true, waitFor: 2000 } });
    assert.deepEqual(server.last('PUT /robots/r1').json, { meta: { scrapeOptions: { mobile: true, waitFor: 2000 } } });
    await robot.update({ pageOptions: null, meta: { name: 'Renamed' } });
    assert.deepEqual(server.last('PUT /robots/r1').json, { meta: { name: 'Renamed', scrapeOptions: null } });
    await assert.rejects(robot.update({ pageOptions: { timeout: 5 } }), /timeout/);

    server.on('GET /robots/c1', { body: { data: robotRecord('c1', 'crawl') } });
    const crawl = await maxun.robots.get('c1');
    await assert.rejects(crawl.update({ pageOptions: { waitFor: 1 } }), /only be updated on scrape robots/);
    assert.ok(!server.called('PUT /robots/c1'));
  });
});

describe('crawl page options', () => {
  test('pageOptions are sent as crawlConfig.scrapeOptions', async () => {
    server.on('POST /crawl', { status: 201, body: { data: robotRecord('r1', 'crawl') } });
    await maxun.crawl('Docs', 'https://e.com', { limit: 5, formats: ['rawHtml'], pageOptions: PAGE_OPTIONS });
    const sent = server.last('POST /crawl').json;
    assert.deepEqual(sent.formats, ['rawHtml']);
    assert.deepEqual(sent.crawlConfig, {
      mode: 'domain', limit: 5, maxDepth: 3, respectRobots: true, useSitemap: true, followLinks: true,
      scrapeOptions: PAGE_OPTIONS, outputFormats: ['rawHtml'],
    });
    assert.ok(!('pageOptions' in sent.crawlConfig));

    await maxun.crawl.create('Docs 2', 'https://e.com', { limit: 2, pageOptions: { blockAds: true } });
    assert.deepEqual(server.last('POST /crawl').json.crawlConfig.scrapeOptions, { blockAds: true });
  });

  test('mobile is scrape-only and bad values are rejected', async () => {
    await assert.rejects(
      maxun.crawl('Docs', 'https://e.com', { pageOptions: { mobile: true } as any }),
      (e: any) => e instanceof TypeError && /unknown option: mobile \(mobile is only available for scrape robots\)/.test(e.message)
    );
    await assert.rejects(maxun.crawl('Docs', 'https://e.com', { pageOptions: { timeout: 0 } }), /timeout/);
    assert.equal(server.calls.length, 0);
  });
});

describe('search filters and page options', () => {
  test('country and lang go into filters, lowercase', async () => {
    server.on('POST /search', { status: 201, body: { data: robotRecord('r1', 'search') } });
    await maxun.search('News', 'AI', { timeRange: 'week', country: 'US', lang: ' De ' });
    assert.deepEqual(server.last('POST /search').json.searchConfig, {
      query: 'AI', mode: 'discover', limit: 10, filters: { timeRange: 'week', country: 'us', lang: 'de' },
    });
    await maxun.search.create('Cfg', { query: 'q', filters: { country: 'GB' }, lang: 'en' });
    assert.deepEqual(server.last('POST /search').json.searchConfig, {
      query: 'q', mode: 'discover', limit: 10, filters: { country: 'gb', lang: 'en' },
    });
  });

  test('country and lang must be 2-letter codes', async () => {
    await assert.rejects(maxun.search('N', 'q', { country: 'usa' }), (e: any) => e instanceof TypeError && /country must be a 2-letter/.test(e.message));
    await assert.rejects(maxun.search('N', 'q', { lang: 'english' }), /lang must be a 2-letter ISO 639-1/);
    await assert.rejects(maxun.search('N', 'q', { country: 1 as any }), /country/);
    await assert.rejects(maxun.search('N', 'q', { region: 'us' } as any), /unknown option: region/);
    assert.equal(server.calls.length, 0);
  });

  test('pageOptions are sent as searchConfig.scrapeOptions, with a warning in discover mode', async () => {
    server.on('POST /search', { status: 201, body: { data: robotRecord('r1', 'search') } });
    await maxun.search('S', 'q', { mode: 'scrape', formats: ['rawHtml'], pageOptions: { onlyMainContent: false, waitFor: 500 } });
    const sent = server.last('POST /search').json;
    assert.deepEqual(sent.formats, ['rawHtml']);
    assert.deepEqual(sent.searchConfig, {
      query: 'q', mode: 'scrape', limit: 10, scrapeOptions: { onlyMainContent: false, waitFor: 500 }, outputFormats: ['rawHtml'],
    });

    const warnings = await captureWarnings(() => maxun.search('D', 'q', { pageOptions: { blockAds: true } }));
    assert.ok(warnings.some((w) => /pageOptions only apply in mode 'scrape'/.test(w)));
    await assert.rejects(maxun.search('S', 'q', { mode: 'scrape', pageOptions: { mobile: true } as any }), /mobile/);
  });
});

describe('results: rawHtml, isTruncated and notices', () => {
  const NOTICE = { action: 'crawl', stopReason: 'time_limit', truncated: true, itemsCollected: 12, detail: 'stopped after 10 min' };

  test('run results expose rawHtml and notices', async () => {
    const raw: any = {
      runId: 'r', status: 'success', hasChanges: false, changedFormats: [],
      isTruncated: true, notices: [NOTICE],
      data: { rawHtml: '<html><body>x</body></html>', crawlData: [{ url: 'https://e.com', rawHtml: '<html></html>' }] },
      screenshots: [],
    };
    server.on('GET /robots/r1', { body: { data: robotRecord() } });
    server.on('POST /robots/r1/execute', () => ({ body: { data: raw } }));
    const robot = await maxun.robots.get('r1');
    const result = await robot.run();
    assert.equal(result.rawHtml, '<html><body>x</body></html>');
    assert.equal(result.crawlData[0].rawHtml, '<html></html>');
    assert.equal(result.isTruncated, true);
    assert.deepEqual(result.notices, [NOTICE]);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), {
      runId: 'r', status: 'success', rawHtml: '<html><body>x</body></html>',
      crawlData: [{ url: 'https://e.com', rawHtml: '<html></html>' }], isTruncated: true, notices: [NOTICE],
    });
  });

  test('missing notices are safe: isTruncated false, notices []', async () => {
    server.on('GET /robots/r1', { body: { data: robotRecord() } });
    server.on('POST /robots/r1/execute', { body: { data: { runId: 'r', status: 'success', data: { markdown: 'm' } } } });
    const result = await (await maxun.robots.get('r1')).run();
    assert.equal(result.isTruncated, false);
    assert.deepEqual(result.notices, []);
    assert.equal(result.rawHtml, undefined);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), { runId: 'r', status: 'success', markdown: 'm' });
  });

  test('stored runs read rawHtml and serializableOutput._notices', async () => {
    const limitNotice = { action: 'scrapeList', stopReason: 'limit_reached', truncated: false, itemsCollected: 10, listKey: 'list' };
    server.on('GET /robots/r1', { body: { data: robotRecord() } });
    server.on('GET /robots/r1/runs', {
      body: {
        data: [
          { id: '1', runId: 'a', status: 'success', startedAt: '2026-01-02T00:00:00Z', serializableOutput: { scrape: { rawHtml: [{ content: '<p>raw</p>' }] }, _notices: [NOTICE] } },
          { id: '2', runId: 'b', status: 'success', startedAt: '2026-01-01T00:00:00Z', serializableOutput: { _notices: [limitNotice] } },
          { id: '3', runId: 'c', status: 'success', startedAt: '2025-12-31T00:00:00Z', serializableOutput: {} },
        ],
      },
    });
    const runs = await (await maxun.robots.get('r1')).getRuns();
    const [a, b, c] = runs.map((run) => run.result);
    assert.equal(a.rawHtml, '<p>raw</p>');
    assert.equal(a.isTruncated, true);
    assert.deepEqual(a.notices, [NOTICE]);
    assert.equal(b.isTruncated, false);
    assert.deepEqual(b.notices, [limitNotice]);
    assert.equal(c.isTruncated, false);
    assert.deepEqual(c.notices, []);
  });
});
