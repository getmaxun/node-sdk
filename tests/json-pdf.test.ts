/**
 * The 'json' format (jsonOptions) and PDF parsing options (pageOptions.parsePdf,
 * maxPdfPages): request payloads, client-side checks against the server's
 * limits, Zod conversion and result parsing. Both are Maxun Cloud only; the
 * self-hosted gating is in cloud.test.ts.
 */

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { FakeMaxun, robotRecord, RUN_RESULT, asCloud, captureWarnings } from './fake-server';
import { Maxun, SCRAPE_FORMATS, PAGE_OPTION_KEYS, JSON_OPTIONS_LIMITS } from '../src';
import { simplifySchema } from '../src/json-options';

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

const SCHEMA = {
  type: 'object',
  properties: { name: { type: 'string' }, price: { type: 'number' } },
  required: ['name'],
};

describe('json format payloads', () => {
  test('scrape sends formats with json and meta.jsonOptions; PDF options go in meta.scrapeOptions', async () => {
    assert.ok(SCRAPE_FORMATS.includes('json'));
    assert.ok(PAGE_OPTION_KEYS.includes('parsePdf') && PAGE_OPTION_KEYS.includes('maxPdfPages'));
    server.on('POST /robots', { status: 201, body: { data: robotRecord() } });
    await maxun.scrape('Pricing', 'https://e.com/pricing', {
      formats: ['markdown', 'json'],
      jsonOptions: { prompt: '  List every plan  ', schema: SCHEMA },
      pageOptions: { parsePdf: true, maxPdfPages: 20 },
    });
    assert.deepEqual(server.last('POST /robots').json.meta, {
      name: 'Pricing',
      type: 'scrape',
      url: 'https://e.com/pricing',
      formats: ['markdown', 'json'],
      jsonOptions: { prompt: 'List every plan', schema: SCHEMA },
      scrapeOptions: { parsePdf: true, maxPdfPages: 20 },
    });
    await maxun.scrape.create('Schema only', 'https://e.com', { formats: ['json'], jsonOptions: { schema: SCHEMA } });
    assert.deepEqual(server.last('POST /robots').json.meta.jsonOptions, { schema: SCHEMA });
  });

  test('crawl sends crawlConfig.jsonOptions and crawlConfig.scrapeOptions', async () => {
    server.on('POST /crawl', { status: 201, body: { data: robotRecord('c1', 'crawl') } });
    await maxun.crawl('Docs', 'https://docs.e.com', {
      formats: ['markdown', 'json'],
      jsonOptions: { prompt: 'Title and author' },
      pageOptions: { parsePdf: true, maxPdfPages: 10 },
    });
    const sent = server.last('POST /crawl').json;
    assert.deepEqual(sent.formats, ['markdown', 'json']);
    assert.deepEqual(sent.crawlConfig.outputFormats, ['markdown', 'json']);
    assert.deepEqual(sent.crawlConfig.jsonOptions, { prompt: 'Title and author' });
    assert.deepEqual(sent.crawlConfig.scrapeOptions, { parsePdf: true, maxPdfPages: 10 });
    assert.ok(!('jsonOptions' in sent), 'jsonOptions is only sent inside crawlConfig');

    await maxun.crawl.create('Docs 2', 'https://docs.e.com', { limit: 5 }, { formats: ['json'], jsonOptions: { schema: SCHEMA } });
    assert.deepEqual(server.last('POST /crawl').json.crawlConfig.jsonOptions, { schema: SCHEMA });
  });

  test('scrape-mode search sends searchConfig.jsonOptions; discover mode refuses json', async () => {
    server.on('POST /search', { status: 201, body: { data: robotRecord('s1', 'search') } });
    await maxun.search('Reports', 'annual report pdf', {
      mode: 'scrape',
      formats: ['json'],
      jsonOptions: { prompt: 'Company and year' },
      pageOptions: { maxPdfPages: 5 },
    });
    const sent = server.last('POST /search').json;
    assert.deepEqual(sent.searchConfig.outputFormats, ['json']);
    assert.deepEqual(sent.searchConfig.jsonOptions, { prompt: 'Company and year' });
    assert.deepEqual(sent.searchConfig.scrapeOptions, { maxPdfPages: 5 });

    server.reset();
    await captureWarnings(() =>
      assert.rejects(
        maxun.search('D', 'q', { formats: ['json'], jsonOptions: { prompt: 'x' } }),
        /only works in mode 'scrape'/
      )
    );
    assert.equal(server.calls.length, 0);
  });

  test('robot.run({ jsonOptions }) sends a run-time override', async () => {
    server.on('GET /robots/r1', { body: { data: robotRecord('r1', 'scrape', { formats: ['json'] }) } });
    server.on('POST /robots/r1/execute', { body: { data: { ...RUN_RESULT, data: { ...RUN_RESULT.data, json: { a: 1 }, metadata: [] } } } });
    const robot = await maxun.robots.get('r1');
    await robot.run({ formats: ['json'], jsonOptions: { prompt: ' Only the price ' } });
    assert.deepEqual(server.last('POST /robots/r1/execute').json, { formats: ['json'], jsonOptions: { prompt: 'Only the price' } });
    await assert.rejects(robot.run({ jsonOptions: {} }), /needs a prompt, a schema or both/);
  });

  test('robot.update({ jsonOptions }) sends meta.jsonOptions on scrape robots', async () => {
    server.on('GET /robots/r1', { body: { data: robotRecord('r1', 'scrape') } });
    server.on('PUT /robots/r1', { body: { data: robotRecord('r1', 'scrape') } });
    const robot = await maxun.robots.get('r1');
    await robot.update({ meta: { formats: ['markdown', 'json'] }, jsonOptions: { schema: SCHEMA } });
    assert.deepEqual(server.last('PUT /robots/r1').json, { meta: { formats: ['markdown', 'json'], jsonOptions: { schema: SCHEMA } } });
    await robot.update({ pageOptions: { maxPdfPages: 3 } });
    assert.deepEqual(server.last('PUT /robots/r1').json.meta.scrapeOptions, { maxPdfPages: 3 });

    server.on('GET /robots/c1', { body: { data: robotRecord('c1', 'crawl') } });
    const crawl = await maxun.robots.get('c1');
    await assert.rejects(crawl.update({ jsonOptions: { prompt: 'x' } }), /only be updated on scrape robots/);
  });
});

describe('client-side checks', () => {
  test('json and jsonOptions must come together', async () => {
    await assert.rejects(maxun.scrape('P', 'https://e.com', { formats: ['json'] }), /'json' format needs jsonOptions/);
    await assert.rejects(maxun.scrape('P', 'https://e.com', { jsonOptions: { prompt: 'x' } }), /add 'json' to formats/);
    await assert.rejects(maxun.crawl('C', 'https://e.com', { formats: ['json'] }), /'json' format needs jsonOptions/);
    await assert.rejects(
      maxun.search('S', 'q', { mode: 'scrape', formats: ['markdown'], jsonOptions: { prompt: 'x' } }),
      /add 'json' to formats/
    );
    assert.equal(server.calls.length, 0);
  });

  test('jsonOptions shape and limits', async () => {
    const bad = async (jsonOptions: any, pattern: RegExp) =>
      assert.rejects(maxun.scrape('P', 'https://e.com', { formats: ['json'], jsonOptions }), pattern);
    await bad({}, /needs a prompt, a schema or both/);
    await bad({ prompt: '   ' }, /needs a prompt, a schema or both/);
    await bad({ prompt: 5 }, /prompt must be a string/);
    await bad({ prompt: 'x'.repeat(JSON_OPTIONS_LIMITS.promptMaxLength + 1) }, /at most 5000 characters/);
    await bad({ prompt: 'x', systemPrompt: 'y' }, /unknown option: systemPrompt/);
    await bad('extract prices', /must be an object/);
    await bad({ schema: [] }, /JSON Schema object/);
    await bad({ schema: { type: 'array', items: { type: 'string' } } }, /type "object" at the top level/);
    await bad({ schema: { type: 'object', properties: {} } }, /at least one property/);
    const huge = { type: 'object', properties: Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`field_${i}`, { type: 'string' }])) };
    await bad({ schema: huge }, /at most 32 KB/);
    await assert.rejects(
      maxun.scrape('P', 'https://e.com', { formats: [{ type: 'json', prompt: 'x' } as any] }),
      /formats: \['json'\] with jsonOptions/
    );
    // Keywords, depth and property counts are left to the server.
    server.on('POST /robots', { status: 201, body: { data: robotRecord() } });
    await maxun.scrape('P', 'https://e.com', { formats: ['json'], jsonOptions: { schema: { type: 'object', properties: { a: { type: 'string', minLength: 2 } } } } });
    assert.equal(server.calls.length, 1);
  });

  test('parsePdf must be a boolean and maxPdfPages 1-500', async () => {
    await assert.rejects(maxun.scrape('P', 'https://e.com', { pageOptions: { parsePdf: 'yes' as any } }), /parsePdf must be true or false/);
    for (const maxPdfPages of [0, 501, 2.5]) {
      await assert.rejects(maxun.scrape('P', 'https://e.com', { pageOptions: { maxPdfPages } }), /maxPdfPages must be a whole number of pages between 1 and 500/);
    }
    await assert.rejects(maxun.crawl('C', 'https://e.com', { pageOptions: { maxPdfPages: 1000 } }), /maxPdfPages/);
    assert.equal(server.calls.length, 0);
    server.on('POST /robots', { status: 201, body: { data: robotRecord() } });
    await maxun.scrape('P', 'https://e.com', { pageOptions: { parsePdf: false, maxPdfPages: 500 } });
    assert.deepEqual(server.last('POST /robots').json.meta.scrapeOptions, { parsePdf: false, maxPdfPages: 500 });
  });
});

describe('schema conversion', () => {
  test('generated schemas are reduced to the subset the server accepts', () => {
    const generated = {
      $schema: 'http://json-schema.org/draft-07/schema#',
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', minLength: 1, title: 'Name' },
        price: { anyOf: [{ type: 'number' }, { type: 'null' }], default: null },
        tags: { type: 'array', items: { type: 'string' }, maxItems: 5 },
        seller: { $ref: '#/$defs/Seller' },
        kind: { const: 'product' },
        id: { anyOf: [{ type: 'string' }, { type: 'integer' }] },
      },
      required: ['name', 'missing'],
      $defs: { Seller: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
    };
    assert.deepEqual(simplifySchema(generated), {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', title: 'Name' },
        price: { type: ['number', 'null'] },
        tags: { type: 'array', items: { type: 'string' } },
        seller: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
        kind: { enum: ['product'] },
        id: { type: ['string', 'integer'] },
      },
      required: ['name'],
    });
    assert.throws(
      () => simplifySchema({ type: 'object', properties: { a: { anyOf: [{ type: 'object', properties: { x: { type: 'string' } } }, { type: 'string' }] } } }),
      /union of different shapes/
    );
    assert.throws(
      () => simplifySchema({ type: 'object', properties: { a: { $ref: '#/$defs/A' } }, $defs: { A: { type: 'object', properties: { a: { $ref: '#/$defs/A' } } } } }),
      /recursive/
    );
  });

  test('a Zod schema is converted when zod 4 is installed', async (t) => {
    let z: any;
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      z = require('zod/v4');
    } catch {
      t.skip('zod/v4 is not installed');
      return;
    }
    server.on('POST /robots', { status: 201, body: { data: robotRecord() } });
    const schema = z.object({ name: z.string(), price: z.number().nullable(), tags: z.array(z.string()).optional() });
    await maxun.scrape('Z', 'https://e.com', { formats: ['json'], jsonOptions: { schema } });
    assert.deepEqual(server.last('POST /robots').json.meta.jsonOptions.schema, {
      type: 'object',
      properties: {
        name: { type: 'string' },
        price: { type: ['number', 'null'] },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['name', 'price'],
      additionalProperties: false,
    });
  });
});

describe('results', () => {
  test('a scrape run returns json and the PDF metadata', async () => {
    const metadata = {
      statusCode: 200, finalUrl: 'https://e.com/report.pdf', title: 'Annual report', description: null, language: null,
      contentType: 'application/pdf', numPages: 50, totalPages: 120, pdfOcr: true,
    };
    server.on('GET /robots/r1', { body: { data: robotRecord('r1', 'scrape', { formats: ['markdown', 'json'] }) } });
    server.on('POST /robots/r1/execute', {
      body: { data: { ...RUN_RESULT, data: { markdown: '# Report', json: { company: 'Acme', year: 2025 }, metadata } } },
    });
    const result = await (await maxun.robots.get('r1')).run();
    assert.deepEqual(result.json, { company: 'Acme', year: 2025 });
    assert.equal(result.metadata?.numPages, 50);
    assert.equal(result.metadata?.totalPages, 120);
    assert.equal(result.metadata?.contentType, 'application/pdf');
    assert.deepEqual(JSON.parse(JSON.stringify(result)).json, { company: 'Acme', year: 2025 });
    assert.ok(!server.called('GET /robots/r1/runs/run1'), 'nothing missing, so the stored run is not read');
  });

  test('json missing from the run response is read from the stored run; null means extraction failed', async () => {
    server.on('GET /robots/r1', { body: { data: robotRecord('r1', 'scrape', { formats: ['json'] }) } });
    server.on('POST /robots/r1/execute', { body: { data: { ...RUN_RESULT, data: { metadata: [] } } } });
    server.on('GET /robots/r1/runs/run1', {
      body: { data: { runId: 'run1', status: 'success', serializableOutput: { json: [{ content: { a: 1 } }] } } },
    });
    const robot = await maxun.robots.get('r1');
    assert.deepEqual((await robot.run()).json, { a: 1 });

    server.on('GET /robots/r1/runs/run1', {
      body: { data: { runId: 'run1', status: 'success', serializableOutput: { scrape: { json: [{ content: null }] } } } },
    });
    const failed = await robot.run();
    assert.equal(failed.json, null);
    assert.ok(!('json' in failed.toJSON()));

    const run = await robot.getRun('run1');
    assert.equal(run.result.json, null);
  });

  test('stored runs expose json', async () => {
    server.on('GET /robots/r1', { body: { data: robotRecord('r1', 'scrape') } });
    server.on('GET /robots/r1/runs', {
      body: { data: [{ id: '1', runId: 'run1', status: 'success', serializableOutput: { json: [{ content: { plans: [] } }], markdown: [{ content: '# P' }] } }] },
    });
    const run = await (await maxun.robots.get('r1')).getLatestRun();
    assert.deepEqual(run?.result.json, { plans: [] });
    assert.equal(run?.result.markdown, '# P');
  });

  test('crawl and search pages carry json, warning, PDF metadata and creditsUsed', async () => {
    const crawlData = [
      { url: 'https://e.com/', markdown: '# Home', json: { title: 'Home' }, metadata: { statusCode: 200, creditsUsed: 5 } },
      {
        url: 'https://e.com/a.pdf', markdown: '# A', json: null, warning: 'JSON extraction failed: model returned no valid JSON',
        metadata: { statusCode: 200, contentType: 'application/pdf', numPages: 12, creditsUsed: 12 },
      },
      { url: 'https://e.com/big.pdf', error: 'PDF is larger than 20 MB', errorCode: 'PDF_TOO_LARGE' },
    ];
    server.on('GET /robots/c1', { body: { data: robotRecord('c1', 'crawl') } });
    server.on('POST /robots/c1/execute', {
      body: {
        data: {
          ...RUN_RESULT,
          data: { crawlData },
          notices: [{ action: 'crawl', stopReason: 'json_extraction_failed', truncated: false, itemsCollected: 1 }],
        },
      },
    });
    const result = await (await maxun.robots.get('c1')).run();
    const [home, pdf, big] = result.crawlData;
    assert.deepEqual(home.json, { title: 'Home' });
    assert.equal(pdf.json, null);
    assert.match(pdf.warning || '', /JSON extraction failed/);
    assert.equal(pdf.metadata?.numPages, 12);
    assert.equal(pdf.metadata?.creditsUsed, 12);
    assert.equal(big.errorCode, 'PDF_TOO_LARGE');
    assert.equal(result.notices[0].stopReason, 'json_extraction_failed');
    assert.equal(result.isTruncated, false);
  });
});
