/**
 * Batch scrape (Maxun Cloud only): request payloads, paging through `next`,
 * polling to completion, errors, cancel, gating, client-side validation, run
 * output (`batchScrapeData`) and the webhook signature helper.
 */

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'crypto';
import { FakeMaxun, robotRecord, RUN_RESULT, asCloud } from './fake-server';
import {
  BatchScrape,
  Client,
  CloudOnlyError,
  ConflictError,
  Maxun,
  MaxunError,
  ValidationError,
  parseBatchScrapeNext,
  verifyWebhookSignature,
} from '../src';

const server = new FakeMaxun();
let cloud: Maxun;
let selfHosted: Maxun;
const JOB = '0b9c2f7e-8a51-4c3a-9d55-1f0e0a6b7c11';

before(async () => {
  await server.start();
});
after(async () => {
  await server.stop();
});
beforeEach(() => {
  server.reset();
  cloud = asCloud(new Maxun({ apiKey: 'k', baseUrl: server.baseUrl }));
  selfHosted = new Maxun({ apiKey: 'k', baseUrl: server.baseUrl });
});

function doc(index: number) {
  const url = `https://e.com/${index}`;
  return { markdown: `# ${index}`, metadata: { url, sourceURL: url, statusCode: 200, index, scrapedAt: '2026-12-01T00:00:00Z', title: `P${index}` } };
}

/** A status endpoint over `docs` that pages like the server (absolute `next` on another host). */
function pagedStatus(docs: any[], status: () => string = () => 'completed') {
  return (req: { query: URLSearchParams }) => {
    const skip = Number(req.query.get('skip') || 0);
    const limitGiven = req.query.has('limit');
    const limit = Number(req.query.get('limit') || 100);
    const data = docs.slice(skip, skip + limit);
    const nextSkip = skip + data.length;
    const state = status();
    const more = nextSkip < docs.length || state === 'scraping';
    return {
      body: {
        success: true, status: state, total: docs.length, completed: docs.length, creditsUsed: docs.length,
        expiresAt: '2026-12-31T00:00:00Z', createdAt: '2026-12-01T00:00:00Z',
        ...(state !== 'scraping' ? { completedAt: '2026-12-01T00:05:00Z' } : {}),
        ...(more ? { next: `https://app.maxun.dev/api/sdk/batch/scrape/${JOB}?skip=${nextSkip}${limitGiven ? `&limit=${limit}` : ''}` } : {}),
        data,
      },
    };
  };
}

function isCloudOnly(e: any) {
  return e instanceof CloudOnlyError && e.feature === 'Batch scrape';
}

describe('startBatchScrape', () => {
  test('sends every option as the server reads it and returns id, url, robotId, invalidURLs', async () => {
    server.on('POST /batch/scrape', {
      body: { success: true, id: JOB, url: `https://app.maxun.dev/api/sdk/batch/scrape/${JOB}`, robotId: 'rb1', invalidURLs: ['nope'] },
    });
    const started = await cloud.startBatchScrape(['https://a.com', 'https://b.com', 'nope'], {
      formats: ['markdown', 'rawHtml', 'summary', 'screenshot-visible', 'screenshot-fullpage'],
      scrapeOptions: { mobile: true, onlyMainContent: false, waitFor: 500, headers: { 'X-A': '1' } },
      maxConcurrency: 4,
      respectRobots: true,
      ignoreInvalidURLs: true,
      name: '  Prices  ',
      webhook: { url: 'https://hooks.e.com/x', events: ['page', 'completed', 'page'], secret: 's'.repeat(16), metadata: { a: 1 }, headers: { 'X-T': 't' } },
    });
    assert.deepEqual(started, { success: true, id: JOB, url: `https://app.maxun.dev/api/sdk/batch/scrape/${JOB}`, robotId: 'rb1', invalidURLs: ['nope'] });
    const sent = server.last('POST /batch/scrape');
    assert.equal(sent.headers['x-api-key'], 'k');
    assert.deepEqual(sent.json, {
      urls: ['https://a.com', 'https://b.com', 'nope'],
      formats: ['markdown', 'rawHtml', 'summary', 'screenshot-visible', 'screenshot-fullpage'],
      scrapeOptions: { mobile: true, onlyMainContent: false, waitFor: 500, headers: { 'X-A': '1' } },
      concurrency: 4,
      respectRobots: true,
      ignoreInvalidURLs: true,
      name: 'Prices',
      webhook: { url: 'https://hooks.e.com/x', headers: { 'X-T': 't' }, metadata: { a: 1 }, events: ['page', 'completed'], secret: 's'.repeat(16) },
    });
  });

  test('a minimal request sends only the URLs; a string webhook stays a string; invalidURLs defaults to []', async () => {
    server.on('POST /batch/scrape', { body: { success: true, id: JOB, url: 'u', robotId: 'rb1' } });
    const started = await cloud.startBatchScrape(['https://a.com']);
    assert.deepEqual(server.last('POST /batch/scrape').json, { urls: ['https://a.com'] });
    assert.deepEqual(started.invalidURLs, []);
    await cloud.batch.startBatchScrape(['https://a.com'], { webhook: 'https://hooks.e.com/x', concurrency: 2 });
    assert.deepEqual(server.last('POST /batch/scrape').json, { urls: ['https://a.com'], concurrency: 2, webhook: 'https://hooks.e.com/x' });
  });

  test('server errors keep their fields', async () => {
    server.on('POST /batch/scrape', { status: 400, body: { success: false, error: 'Unknown key(s): foo', allowedKeys: ['urls'], field: 'urls' } });
    await assert.rejects(cloud.startBatchScrape(['https://a.com']), (e: any) => e instanceof ValidationError && e.details.allowedKeys[0] === 'urls');
    server.on('POST /batch/scrape', { status: 429, body: { success: false, error: 'Rate limit exceeded', category: 'free', limit: 5, retryAfter: 30 } });
    await assert.rejects(cloud.startBatchScrape(['https://a.com']), (e: any) => e instanceof MaxunError && e.statusCode === 429 && e.details.retryAfter === 30);
    server.on('POST /batch/scrape', { status: 402, body: { success: false, error: 'Insufficient credits' } });
    await assert.rejects(cloud.startBatchScrape(['https://a.com']), (e: any) => e.statusCode === 402 && /Insufficient credits/.test(e.message));
  });
});

describe('client-side validation (nothing is sent)', () => {
  test('urls, options, concurrency, name and formats', async () => {
    const bad: Array<[any, any, RegExp]> = [
      [[], {}, /non-empty array/],
      ['https://a.com', {}, /non-empty array/],
      [Array.from({ length: 1001 }, (_, i) => `https://e.com/${i}`), {}, /at most 1000 URLs/],
      [['https://a.com'], { concurrency: 0 }, /between 1 and 10/],
      [['https://a.com'], { concurrency: 11 }, /between 1 and 10/],
      [['https://a.com'], { maxConcurrency: 2.5 }, /maxConcurrency must be/],
      [['https://a.com'], { concurrency: 2, maxConcurrency: 3 }, /disagree/],
      [['https://a.com'], { respectRobots: 'yes' }, /respectRobots must be true or false/],
      [['https://a.com'], { ignoreInvalidURLs: 1 }, /ignoreInvalidURLs must be true or false/],
      [['https://a.com'], { name: 'x'.repeat(201) }, /up to 200 characters/],
      [['https://a.com'], { formats: ['pdf'] }, /Invalid formats: pdf/],
      [['https://a.com'], { scrapeOptions: { waitFor: 999999 } }, /scrapeOptions.waitFor/],
      [['https://a.com'], { scrapeOptions: { bogus: true } }, /scrapeOptions got unknown option/],
      [['https://a.com'], { limit: 5 }, /unknown option: limit/],
    ];
    for (const [urls, options, message] of bad) {
      await assert.rejects(cloud.startBatchScrape(urls, options), message, `${JSON.stringify(options)}`);
    }
    // 1000 unique URLs (duplicates are free) is fine.
    server.on('POST /batch/scrape', { body: { success: true, id: JOB, url: 'u', robotId: 'r' } });
    const urls = [...Array.from({ length: 1000 }, (_, i) => `https://e.com/${i}`), 'https://e.com/0'];
    await cloud.startBatchScrape(urls, { concurrency: 10, maxConcurrency: 10 });
    assert.equal(server.calls.length, 1);
  });

  test('webhooks: url, events subset, secret 16-256, metadata size, headers, unknown keys', async () => {
    const bad: Array<[any, RegExp]> = [
      [{ events: ['page'] }, /webhook.url is required/],
      ['ftp://x', /http\(s\) URL/],
      [{ url: 'https://h.com', events: [] }, /non-empty subset of: started, page, completed, failed/],
      [{ url: 'https://h.com', events: ['run_completed'] }, /non-empty subset/],
      [{ url: 'https://h.com', secret: 'short' }, /16 to 256 characters/],
      [{ url: 'https://h.com', secret: 'x'.repeat(257) }, /16 to 256 characters/],
      [{ url: 'https://h.com', metadata: { big: 'x'.repeat(10001) } }, /too large/],
      [{ url: 'https://h.com', metadata: [1] }, /metadata must be an object/],
      [{ url: 'https://h.com', headers: { 'X-Maxun-Signature': 'x' } }, /cannot set X-Maxun-Signature/],
      [{ url: 'https://h.com', retries: 3 }, /unknown key\(s\): retries/],
      [42, /URL string or an object/],
    ];
    for (const [webhook, message] of bad) {
      await assert.rejects(cloud.startBatchScrape(['https://a.com'], { webhook }), message, JSON.stringify(webhook));
    }
    assert.equal(server.calls.length, 0);
  });

  test('paging and wait options', async () => {
    await assert.rejects(cloud.getBatchScrapeStatus(JOB, { limit: 0 }), /limit must be/);
    await assert.rejects(cloud.getBatchScrapeStatus(JOB, { limit: 1001 }), /limit must be/);
    await assert.rejects(cloud.getBatchScrapeStatus(JOB, { skip: -1 }), /skip must be/);
    await assert.rejects(cloud.getBatchScrapeStatus(''), /needs the job id/);
    await assert.rejects(cloud.batchScrape(['https://a.com'], {}, { pollInterval: 0 }), /pollInterval/);
    await assert.rejects(cloud.batchScrape(['https://a.com'], {}, { every: 1 } as any), /unknown option: every/);
    assert.equal(server.calls.length, 0);
  });
});

describe('status, paging and errors', () => {
  test('getBatchScrapeStatus sends skip and limit and returns one page', async () => {
    const docs = Array.from({ length: 5 }, (_, i) => doc(i));
    server.on(`GET /batch/scrape/${JOB}`, pagedStatus(docs));
    const page = await cloud.getBatchScrapeStatus(JOB, { skip: 1, limit: 2 });
    const sent = server.last(`GET /batch/scrape/${JOB}`);
    assert.equal(sent.query.get('skip'), '1');
    assert.equal(sent.query.get('limit'), '2');
    assert.deepEqual(page.data.map((d) => d.metadata.index), [1, 2]);
    assert.equal(page.status, 'completed');
    assert.equal(page.creditsUsed, 5);
    assert.match(page.next!, /skip=3&limit=2/);
  });

  test('getAllBatchScrapeData follows next through every page, on our own base URL', async () => {
    const docs = Array.from({ length: 7 }, (_, i) => doc(i));
    server.on(`GET /batch/scrape/${JOB}`, pagedStatus(docs));
    const job = await cloud.getAllBatchScrapeData(JOB, { limit: 3 });
    assert.deepEqual(job.data.map((d) => d.metadata.index), [0, 1, 2, 3, 4, 5, 6]);
    assert.equal(job.id, JOB);
    assert.equal(job.status, 'completed');
    assert.ok(!('next' in job));
    const calls = server.calls.filter((c) => c.path === `/batch/scrape/${JOB}`);
    assert.deepEqual(calls.map((c) => [c.query.get('skip'), c.query.get('limit')]), [[null, '3'], ['3', '3'], ['6', '3']]);
  });

  test('getAllBatchScrapeData stops at the last document of a job still scraping', async () => {
    server.on(`GET /batch/scrape/${JOB}`, pagedStatus([doc(0), doc(1)], () => 'scraping'));
    const job = await cloud.getAllBatchScrapeData(JOB);
    assert.equal(job.status, 'scraping');
    assert.equal(job.data.length, 2);
    assert.equal(server.calls.length, 2);
  });

  test('parseBatchScrapeNext', () => {
    assert.deepEqual(parseBatchScrapeNext(`https://h/api/sdk/batch/scrape/${JOB}?skip=100`), { skip: 100 });
    assert.deepEqual(parseBatchScrapeNext(`https://h/x?skip=5&limit=10`), { skip: 5, limit: 10 });
    assert.equal(parseBatchScrapeNext('https://h/x'), null);
  });

  test('getBatchScrapeErrors and a missing job', async () => {
    const errors = [{ index: 2, url: 'https://e.com/2', error: 'Timeout', errorCode: 'timeout', statusCode: null, timestamp: null, timedOut: true }];
    server.on(`GET /batch/scrape/${JOB}/errors`, { body: { success: true, errors, robotsBlocked: ['https://e.com/private'] } });
    assert.deepEqual(await cloud.getBatchScrapeErrors(JOB), { success: true, errors, robotsBlocked: ['https://e.com/private'] });
    server.on('GET /batch/scrape/nope', { status: 404, body: { success: false, error: 'Batch scrape job not found' } });
    await assert.rejects(cloud.getBatchScrapeStatus('nope'), /Batch scrape job not found/);
  });
});

describe('cancel', () => {
  test('cancelBatchScrape sends DELETE; an ended job is a ConflictError', async () => {
    server.on(`DELETE /batch/scrape/${JOB}`, { body: { success: true, status: 'cancelled' } });
    assert.deepEqual(await cloud.cancelBatchScrape(JOB), { success: true, status: 'cancelled' });
    server.on(`DELETE /batch/scrape/${JOB}`, { status: 409, body: { success: false, error: 'Batch scrape already completed', status: 'completed' } });
    await assert.rejects(cloud.cancelBatchScrape(JOB), (e: any) => e instanceof ConflictError && e.details.status === 'completed');
  });
});

describe('batchScrape (start + poll)', () => {
  test('polls until completed and returns every document with the start fields', async () => {
    const docs = Array.from({ length: 3 }, (_, i) => doc(i));
    let polls = 0;
    server.on('POST /batch/scrape', { body: { success: true, id: JOB, url: 'u', robotId: 'rb1', invalidURLs: ['bad'] } });
    server.on(`GET /batch/scrape/${JOB}`, (req) => {
      if (req.query.get('limit') === '1') polls += 1;
      return pagedStatus(docs, () => (polls >= 3 ? 'completed' : 'scraping'))(req);
    });
    const job = await cloud.batchScrape(['https://e.com/0', 'https://e.com/1', 'https://e.com/2', 'bad'], { formats: ['markdown'] }, { pollInterval: 5 });
    assert.equal(polls, 3);
    assert.equal(job.status, 'completed');
    assert.equal(job.id, JOB);
    assert.equal(job.robotId, 'rb1');
    assert.deepEqual(job.invalidURLs, ['bad']);
    assert.deepEqual(job.data.map((d) => d.markdown), ['# 0', '# 1', '# 2']);
  });

  test('failed and cancelled jobs end the wait too', async () => {
    for (const state of ['failed', 'cancelled']) {
      server.reset();
      server.on('POST /batch/scrape', { body: { success: true, id: JOB, url: 'u', robotId: 'rb1' } });
      server.on(`GET /batch/scrape/${JOB}`, pagedStatus([doc(0)], () => state));
      const job = await cloud.batchScrape(['https://e.com/0'], {}, { pollInterval: 5 });
      assert.equal(job.status, state);
      assert.equal(job.data.length, 1);
    }
  });

  test('a timeout leaves the job running and says how to reach it', async () => {
    server.on('POST /batch/scrape', { body: { success: true, id: JOB, url: 'u', robotId: 'rb1' } });
    server.on(`GET /batch/scrape/${JOB}`, pagedStatus([], () => 'scraping'));
    await assert.rejects(
      cloud.batchScrape(['https://e.com/0'], {}, { pollInterval: 10, timeout: 30 }),
      (e: any) => e instanceof MaxunError && /did not finish within 30ms/.test(e.message) && e.details.id === JOB
    );
    assert.ok(!server.called(`DELETE /batch/scrape/${JOB}`));
  });
});

describe('gating', () => {
  test('every batch method throws CloudOnlyError on self-hosted before any request', async () => {
    await assert.rejects(selfHosted.startBatchScrape(['https://a.com']), isCloudOnly);
    await assert.rejects(selfHosted.batchScrape(['https://a.com']), isCloudOnly);
    await assert.rejects(selfHosted.getBatchScrapeStatus(JOB), isCloudOnly);
    await assert.rejects(selfHosted.getAllBatchScrapeData(JOB), isCloudOnly);
    await assert.rejects(selfHosted.getBatchScrapeErrors(JOB), isCloudOnly);
    await assert.rejects(selfHosted.cancelBatchScrape(JOB), isCloudOnly);
    await assert.rejects(selfHosted.waitForBatchScrape(JOB), isCloudOnly);
    // Gating comes before validation.
    await assert.rejects(selfHosted.startBatchScrape([]), isCloudOnly);
    await assert.rejects(new BatchScrape({ apiKey: 'k', baseUrl: server.baseUrl }).startBatchScrape(['https://a.com']), isCloudOnly);
    await assert.rejects(new Client({ apiKey: 'k', baseUrl: server.baseUrl }).batchScrapeRequest({ method: 'GET', url: '/batch/scrape/x' }), isCloudOnly);
    assert.equal(server.calls.length, 0);
  });

  test('the default Maxun Cloud base URL is allowed', () => {
    assert.equal(new BatchScrape({ apiKey: 'k' }).client.isCloud, true);
  });
});

describe('batch scrape robot runs', () => {
  test('result.batchScrapeData holds documents, errors and robotsBlocked', async () => {
    const batchScrapeData = {
      data: [doc(0)],
      errors: [{ index: 1, url: 'https://e.com/1', error: 'HTTP 500', errorCode: 'http_error', statusCode: 500, timestamp: null }],
      robotsBlocked: ['https://e.com/2'],
    };
    server.on('GET /robots/b1', { body: { data: robotRecord('b1', 'batch-scrape') } });
    server.on('POST /robots/b1/execute', { body: { data: { ...RUN_RESULT, data: { ...RUN_RESULT.data, batchScrapeData } } } });
    const robot = await cloud.robots.get('b1');
    assert.equal(robot.type, 'batch-scrape');
    const result = await robot.run();
    assert.deepEqual(result.batchScrapeData, batchScrapeData);
    assert.deepEqual((result.toJSON() as any).batchScrapeData, batchScrapeData);
  });

  test('other robots have batchScrapeData null', async () => {
    server.on('GET /robots/r1', { body: { data: robotRecord('r1', 'scrape') } });
    server.on('POST /robots/r1/execute', { body: { data: RUN_RESULT } });
    server.on('GET /robots/r1/runs/run1', { body: { data: { runId: 'run1', status: 'success', serializableOutput: {} } } });
    const result = await (await cloud.robots.get('r1')).run();
    assert.equal(result.batchScrapeData, null);
    assert.ok(!('batchScrapeData' in result.toJSON()));
  });
});

describe('verifyWebhookSignature', () => {
  const secret = 'whsec_0123456789abcdef';
  const body = JSON.stringify({ success: true, type: 'batch_scrape.page', id: JOB, webhookId: 'w', data: [doc(0)], error: null, metadata: null });
  const sign = (raw: string | Buffer, key = secret) => `sha256=${createHmac('sha256', key).update(raw).digest('hex')}`;

  test('accepts the right signature for a string or Buffer body', () => {
    assert.equal(verifyWebhookSignature(body, sign(body), secret), true);
    assert.equal(verifyWebhookSignature(Buffer.from(body), sign(body), secret), true);
    assert.equal(verifyWebhookSignature(body, sign(body).toUpperCase().replace('SHA256=', 'sha256='), secret), true);
    assert.equal(verifyWebhookSignature(body, [sign(body)], secret), true);
  });

  test('rejects a wrong key, a changed body and malformed headers', () => {
    assert.equal(verifyWebhookSignature(body, sign(body, 'another-secret-value'), secret), false);
    assert.equal(verifyWebhookSignature(body + ' ', sign(body), secret), false);
    assert.equal(verifyWebhookSignature(body, sign(body).slice('sha256='.length), secret), false);
    assert.equal(verifyWebhookSignature(body, 'sha256=abc', secret), false);
    assert.equal(verifyWebhookSignature(body, undefined, secret), false);
    assert.equal(verifyWebhookSignature(body, '', secret), false);
  });

  test('refuses parsed JSON and an empty secret', () => {
    assert.throws(() => verifyWebhookSignature(JSON.parse(body), sign(body), secret), /raw request body/);
    assert.throws(() => verifyWebhookSignature(body, sign(body), ''), /secret/);
  });
});

describe('json format and PDF options', () => {
  test('json with jsonOptions and PDF scrapeOptions are sent as the server reads them', async () => {
    server.on('POST /batch/scrape', { body: { success: true, id: JOB, url: 'u', robotId: 'rb1' } });
    await cloud.startBatchScrape(['https://a.com/r.pdf'], {
      formats: ['markdown', 'json'],
      jsonOptions: { prompt: '  Title and price  ', schema: { type: 'object', properties: { title: { type: 'string' } } } },
      scrapeOptions: { parsePdf: true, maxPdfPages: 10 },
    });
    assert.deepEqual(server.last('POST /batch/scrape').json, {
      urls: ['https://a.com/r.pdf'],
      formats: ['markdown', 'json'],
      jsonOptions: { prompt: 'Title and price', schema: { type: 'object', properties: { title: { type: 'string' } } } },
      scrapeOptions: { parsePdf: true, maxPdfPages: 10 },
    });
  });

  test('json and jsonOptions must come together; bad PDF options are refused (nothing is sent)', async () => {
    await assert.rejects(cloud.startBatchScrape(['https://a.com'], { formats: ['json'] }), /needs jsonOptions/);
    await assert.rejects(cloud.startBatchScrape(['https://a.com'], { formats: ['markdown'], jsonOptions: { prompt: 'x' } }), /only applies with the 'json' format/);
    await assert.rejects(cloud.startBatchScrape(['https://a.com'], { formats: ['json'], jsonOptions: {} }), /needs a prompt, a schema or both/);
    await assert.rejects(cloud.startBatchScrape(['https://a.com'], { formats: ['json'], jsonOptions: { prompt: 'x'.repeat(5001) } }), /at most 5000/);
    await assert.rejects(cloud.startBatchScrape(['https://a.com'], { formats: [{ type: 'json' } as any] }), TypeError);
    await assert.rejects(cloud.startBatchScrape(['https://a.com'], { scrapeOptions: { maxPdfPages: 501 } }), /maxPdfPages/);
    await assert.rejects(cloud.startBatchScrape(['https://a.com'], { scrapeOptions: { parsePdf: 'yes' as any } }), /parsePdf must be true or false/);
    assert.equal(server.called('POST /batch/scrape'), false);
  });

  test('documents and errors carry json, warning, PDF metadata and PDF error codes', async () => {
    const pdfDoc = {
      json: { title: 'Annual report' }, warning: 'PDF truncated: parsed 2 of 9 pages', markdown: '# r',
      metadata: { url: 'https://e.com/r.pdf', sourceURL: 'https://e.com/r.pdf', statusCode: 200, index: 0, scrapedAt: null, contentType: 'application/pdf', numPages: 2, totalPages: 9, pdfOcr: false, creditsUsed: 6 },
    };
    server.on(`GET /batch/scrape/${JOB}`, pagedStatus([pdfDoc]));
    const job = await cloud.getAllBatchScrapeData(JOB);
    const d = job.data[0];
    assert.deepEqual(d.json, { title: 'Annual report' });
    assert.equal(d.warning, 'PDF truncated: parsed 2 of 9 pages');
    assert.equal(d.metadata.numPages, 2);
    assert.equal(d.metadata.totalPages, 9);
    assert.equal(d.metadata.creditsUsed, 6);
    server.on(`GET /batch/scrape/${JOB}/errors`, { body: { errors: [{ index: 1, url: 'https://e.com/x.pdf', error: 'encrypted', errorCode: 'PDF_ENCRYPTED', statusCode: null, timestamp: null }], robotsBlocked: [] } });
    const errs = await cloud.getBatchScrapeErrors(JOB);
    assert.equal(errs.errors[0].errorCode, 'PDF_ENCRYPTED');
  });
});
