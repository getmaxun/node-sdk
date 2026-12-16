/**
 * Batch scrape (Maxun Cloud only) - scrape up to 1000 URLs in one job.
 *
 *     const job = await maxun.batchScrape(['https://a.com', 'https://b.com'], { formats: ['markdown'] });
 *     for (const doc of job.data) console.log(doc.metadata.url, doc.markdown);
 *
 *     // Structured data from every page (4 credits more per page with a result):
 *     await maxun.batchScrape(urls, { formats: ['json'], jsonOptions: { prompt: 'Product name and price' } });
 *
 * PDFs are parsed by default (1 credit per parsed page): `scrapeOptions.parsePdf`
 * (false skips them as NOT_A_PAGE) and `scrapeOptions.maxPdfPages` (1-500, default 50).
 *
 * Every method throws `CloudOnlyError` before sending anything when the client
 * points at a self-hosted server.
 */

import { createHmac, timingSafeEqual } from 'crypto';
import { Client } from './client/maxun-client';
import { checkJsonFormat } from './json-options';
import { checkPageOptions } from './page-options';
import { checkFormats, checkKeys, checkOptions } from './scrape';
import {
  BATCH_SCRAPE_LIMITS,
  BATCH_SCRAPE_WEBHOOK_EVENTS,
  BatchScrapeCancelResult,
  BatchScrapeErrors,
  BatchScrapeJob,
  BatchScrapeOptions,
  BatchScrapePaging,
  BatchScrapeStartResult,
  BatchScrapeStatus,
  BatchScrapeStatusPage,
  BatchScrapeWaitOptions,
  BatchScrapeWebhook,
  Config,
  MaxunError,
} from './types';
import { requireCloud } from './utils';

export const BATCH_SCRAPE_KEYS = [
  'formats', 'jsonOptions', 'scrapeOptions', 'concurrency', 'maxConcurrency', 'respectRobots', 'ignoreInvalidURLs', 'name', 'webhook',
];
const WEBHOOK_KEYS = ['url', 'headers', 'metadata', 'events', 'secret'];
const RESERVED_WEBHOOK_HEADERS =
  /^(x-maxun-signature|x-maxun-event|x-maxun-delivery|content-type|content-length|host|transfer-encoding|connection)$/i;
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const TERMINAL: BatchScrapeStatus[] = ['completed', 'failed', 'cancelled'];
const FEATURE = 'Batch scrape';

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function checkJobId(id: unknown, call: string): string {
  if (typeof id !== 'string' || !id.trim()) throw new TypeError(`${call} needs the job id that startBatchScrape() returned.`);
  return id.trim();
}

/** Check a batch scrape `webhook` option the way the server does, and return what to send. */
export function checkBatchScrapeWebhook(webhook: unknown): string | BatchScrapeWebhook | undefined {
  if (webhook === undefined || webhook === null || webhook === '') return undefined;
  const L = BATCH_SCRAPE_LIMITS;
  const raw: Record<string, any> = typeof webhook === 'string' ? { url: webhook } : (webhook as any);
  if (!isPlainObject(raw)) throw new TypeError('webhook must be a URL string or an object with a url.');
  const unknown = Object.keys(raw).filter((key) => !WEBHOOK_KEYS.includes(key));
  if (unknown.length) throw new TypeError(`webhook got unknown key(s): ${unknown.join(', ')}. Allowed: ${WEBHOOK_KEYS.join(', ')}.`);
  if (typeof raw.url !== 'string' || !raw.url.trim()) throw new TypeError('webhook.url is required.');
  const url = raw.url.trim();
  if (url.length > L.webhookUrlMaxLength) throw new TypeError(`webhook.url must be at most ${L.webhookUrlMaxLength} characters.`);
  if (!/^https?:\/\//i.test(url)) throw new TypeError('webhook.url must be an http(s) URL.');

  if (raw.headers !== undefined && raw.headers !== null) {
    if (!isPlainObject(raw.headers)) throw new TypeError('webhook.headers must be an object of header names to string values.');
    const entries = Object.entries(raw.headers);
    if (entries.length > L.webhookHeadersMax) throw new TypeError(`webhook.headers accepts at most ${L.webhookHeadersMax} headers.`);
    for (const [name, value] of entries) {
      if (!HEADER_NAME.test(name)) throw new TypeError(`webhook.headers has an invalid header name "${name}".`);
      if (RESERVED_WEBHOOK_HEADERS.test(name)) throw new TypeError(`webhook.headers cannot set ${name}.`);
      if (typeof value !== 'string' || value.length > 4096 || /[\r\n]/.test(value)) {
        throw new TypeError(`webhook.headers.${name} must be a single-line string of at most 4096 characters.`);
      }
    }
  }
  if (raw.metadata !== undefined && raw.metadata !== null) {
    if (!isPlainObject(raw.metadata)) throw new TypeError('webhook.metadata must be an object.');
    if (JSON.stringify(raw.metadata).length > L.webhookMetadataMaxLength) throw new TypeError('webhook.metadata is too large (at most 10KB as JSON).');
  }
  if (raw.events !== undefined && raw.events !== null) {
    if (
      !Array.isArray(raw.events) ||
      raw.events.length === 0 ||
      raw.events.some((event: unknown) => !(BATCH_SCRAPE_WEBHOOK_EVENTS as unknown[]).includes(event))
    ) {
      throw new TypeError(`webhook.events must be a non-empty subset of: ${BATCH_SCRAPE_WEBHOOK_EVENTS.join(', ')}.`);
    }
  }
  if (raw.secret !== undefined && raw.secret !== null) {
    if (typeof raw.secret !== 'string' || raw.secret.length < L.webhookSecretMinLength || raw.secret.length > L.webhookSecretMaxLength) {
      throw new TypeError(`webhook.secret must be a string of ${L.webhookSecretMinLength} to ${L.webhookSecretMaxLength} characters.`);
    }
  }
  if (typeof webhook === 'string') return url;
  const out: Record<string, any> = { url };
  for (const key of ['headers', 'metadata', 'events', 'secret']) {
    if (raw[key] !== undefined && raw[key] !== null) out[key] = key === 'events' ? Array.from(new Set(raw.events)) : raw[key];
  }
  return out as BatchScrapeWebhook;
}

/**
 * Check `urls` and `options` against the server's limits and build the request
 * body for POST /batch/scrape. Throws a TypeError naming the bad field.
 */
export function buildBatchScrapePayload(urls: string[], options: BatchScrapeOptions = {}): Record<string, any> {
  const call = 'startBatchScrape(urls, options)';
  const L = BATCH_SCRAPE_LIMITS;
  if (!Array.isArray(urls) || urls.length === 0) throw new TypeError(`${call} needs a non-empty array of URLs.`);
  const unique = new Set(urls.map((url) => (typeof url === 'string' ? url.trim() : url)));
  if (urls.length > L.maxUrls * 10 || unique.size > L.maxUrls) {
    throw new TypeError(`A batch can contain at most ${L.maxUrls} URLs (got ${unique.size}).`);
  }
  checkOptions(options, call);
  options = options || {};
  checkKeys(options, BATCH_SCRAPE_KEYS, call);

  const payload: Record<string, any> = { urls: [...urls] };
  const formats = checkFormats(options.formats);
  if (formats) payload.formats = formats;
  const jsonOptions = checkJsonFormat(formats, options.jsonOptions);
  if (jsonOptions) payload.jsonOptions = jsonOptions;
  const scrapeOptions = checkPageOptions(options.scrapeOptions, 'scrapeOptions', { allowMobile: true });
  if (scrapeOptions) payload.scrapeOptions = scrapeOptions;

  let concurrency: number | undefined;
  for (const key of ['concurrency', 'maxConcurrency'] as const) {
    const value = options[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < L.minConcurrency || value > L.maxConcurrency) {
      throw new TypeError(`${key} must be a whole number between ${L.minConcurrency} and ${L.maxConcurrency}.`);
    }
    if (concurrency !== undefined && concurrency !== value) {
      throw new TypeError('concurrency and maxConcurrency (its alias) disagree; pass only concurrency.');
    }
    concurrency = value;
  }
  if (concurrency !== undefined) payload.concurrency = concurrency;

  for (const key of ['respectRobots', 'ignoreInvalidURLs'] as const) {
    const value = options[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'boolean') throw new TypeError(`${key} must be true or false.`);
    payload[key] = value;
  }
  if (options.name !== undefined && options.name !== null && options.name !== '') {
    if (typeof options.name !== 'string' || options.name.trim().length > L.nameMaxLength) {
      throw new TypeError(`name must be a string of up to ${L.nameMaxLength} characters.`);
    }
    if (options.name.trim()) payload.name = options.name.trim();
  }
  const webhook = checkBatchScrapeWebhook(options.webhook);
  if (webhook !== undefined) payload.webhook = webhook;
  return payload;
}

function checkPaging(paging: BatchScrapePaging | undefined): Record<string, number> | undefined {
  if (paging === undefined || paging === null) return undefined;
  if (!isPlainObject(paging)) throw new TypeError('Paging must be an object, e.g. { skip: 100, limit: 100 }.');
  checkKeys(paging, ['skip', 'limit'], 'getBatchScrapeStatus(id, paging)');
  const params: Record<string, number> = {};
  if (paging.skip !== undefined && paging.skip !== null) {
    if (!Number.isInteger(paging.skip) || paging.skip < 0) throw new TypeError('skip must be a whole number of at least 0.');
    params.skip = paging.skip;
  }
  if (paging.limit !== undefined && paging.limit !== null) {
    if (!Number.isInteger(paging.limit) || paging.limit < 1 || paging.limit > BATCH_SCRAPE_LIMITS.pageSizeMax) {
      throw new TypeError(`limit must be a whole number between 1 and ${BATCH_SCRAPE_LIMITS.pageSizeMax}.`);
    }
    params.limit = paging.limit;
  }
  return Object.keys(params).length ? params : undefined;
}

/** The skip and limit of a status page's `next` URL. */
export function parseBatchScrapeNext(next: string): BatchScrapePaging | null {
  try {
    const params = new URL(next, 'http://maxun.invalid').searchParams;
    const skip = Number.parseInt(params.get('skip') ?? '', 10);
    if (!Number.isInteger(skip) || skip < 0) return null;
    const limit = Number.parseInt(params.get('limit') ?? '', 10);
    return Number.isInteger(limit) && limit > 0 ? { skip, limit } : { skip };
  } catch {
    return null;
  }
}

function checkMs(value: unknown, field: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new TypeError(`${field} must be a positive number of milliseconds.`);
  return value;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Batch scrape jobs. Reached as `maxun.startBatchScrape()` etc., or on its own:
 * `new BatchScrape({ apiKey })`.
 */
export class BatchScrape {
  readonly client: Client;

  constructor(configOrClient?: Config | Client) {
    this.client = configOrClient instanceof Client ? configOrClient : new Client(configOrClient);
  }

  /**
   * Start scraping up to 1000 URLs and return at once with the job id.
   * Read the results with `getBatchScrapeStatus(id)` or wait with `batchScrape()`.
   */
  async startBatchScrape(urls: string[], options: BatchScrapeOptions = {}): Promise<BatchScrapeStartResult> {
    requireCloud(this.client, FEATURE);
    const payload = buildBatchScrapePayload(urls, options);
    const body = await this.client.batchScrapeRequest({ method: 'POST', url: '/batch/scrape', data: payload, timeout: 120000 });
    if (!body.id) throw new MaxunError('Failed to start batch scrape', undefined, body);
    return {
      success: body.success !== false,
      id: body.id,
      url: body.url,
      robotId: body.robotId,
      invalidURLs: Array.isArray(body.invalidURLs) ? body.invalidURLs : [],
    };
  }

  /** The job's status and one page of documents (`skip`, `limit` 1-1000; default 100). Follow `next` for more. */
  async getBatchScrapeStatus(id: string, paging?: BatchScrapePaging): Promise<BatchScrapeStatusPage> {
    requireCloud(this.client, FEATURE);
    const jobId = checkJobId(id, 'getBatchScrapeStatus(id)');
    const params = checkPaging(paging);
    const body = await this.client.batchScrapeRequest({ method: 'GET', url: `/batch/scrape/${encodeURIComponent(jobId)}`, params });
    return { ...body, data: Array.isArray(body.data) ? body.data : [] } as BatchScrapeStatusPage;
  }

  /**
   * Every document of the job so far, following `next` page by page. Stops at
   * the last page (or, for a job still scraping, at the last document so far).
   * `limit` sets the page size (1-1000).
   */
  async getAllBatchScrapeData(id: string, options: { limit?: number } = {}): Promise<BatchScrapeJob> {
    requireCloud(this.client, FEATURE);
    const jobId = checkJobId(id, 'getAllBatchScrapeData(id)');
    let page = await this.getBatchScrapeStatus(jobId, options.limit ? { limit: options.limit } : undefined);
    const data = [...page.data];
    while (page.next && page.data.length > 0) {
      const next = parseBatchScrapeNext(page.next) || { skip: data.length };
      page = await this.getBatchScrapeStatus(jobId, { limit: options.limit, ...next });
      data.push(...page.data);
    }
    const { next: _next, ...rest } = page;
    return { ...rest, id: jobId, data };
  }

  /** URLs that could not be scraped (`errors`) and the URLs robots.txt refused (`robotsBlocked`). */
  async getBatchScrapeErrors(id: string): Promise<BatchScrapeErrors> {
    requireCloud(this.client, FEATURE);
    const jobId = checkJobId(id, 'getBatchScrapeErrors(id)');
    const body = await this.client.batchScrapeRequest({ method: 'GET', url: `/batch/scrape/${encodeURIComponent(jobId)}/errors` });
    return {
      success: body.success !== false,
      errors: Array.isArray(body.errors) ? body.errors : [],
      robotsBlocked: Array.isArray(body.robotsBlocked) ? body.robotsBlocked : [],
    };
  }

  /** Cancel a queued or running job. A job that already ended raises `ConflictError` (409). */
  async cancelBatchScrape(id: string): Promise<BatchScrapeCancelResult> {
    requireCloud(this.client, FEATURE);
    const jobId = checkJobId(id, 'cancelBatchScrape(id)');
    const body = await this.client.batchScrapeRequest({ method: 'DELETE', url: `/batch/scrape/${encodeURIComponent(jobId)}` });
    return { success: body.success !== false, status: body.status || 'cancelled' };
  }

  /**
   * Wait for a job to end (completed, failed or cancelled) and return every
   * document. Throws `MaxunError` if `timeout` passes first; the job keeps running.
   */
  async waitForBatchScrape(id: string, wait: BatchScrapeWaitOptions = {}): Promise<BatchScrapeJob> {
    requireCloud(this.client, FEATURE);
    const jobId = checkJobId(id, 'waitForBatchScrape(id)');
    if (!isPlainObject(wait)) throw new TypeError('Wait options must be an object, e.g. { pollInterval: 2000, timeout: 600000 }.');
    checkKeys(wait, ['pollInterval', 'timeout'], 'batchScrape(urls, options, wait)');
    const pollInterval = checkMs(wait.pollInterval, 'pollInterval') ?? 2000;
    const timeout = checkMs(wait.timeout, 'timeout');
    const deadline = timeout !== undefined ? Date.now() + timeout : undefined;
    for (;;) {
      const page = await this.getBatchScrapeStatus(jobId, { limit: 1 });
      if (TERMINAL.includes(page.status)) return await this.getAllBatchScrapeData(jobId);
      if (deadline !== undefined && Date.now() + pollInterval > deadline) {
        throw new MaxunError(
          `Batch scrape ${jobId} did not finish within ${timeout}ms (${page.completed}/${page.total} URLs done). ` +
            `It is still running; check it with getBatchScrapeStatus('${jobId}') or stop it with cancelBatchScrape('${jobId}').`,
          undefined,
          { id: jobId, status: page.status, completed: page.completed, total: page.total }
        );
      }
      await sleep(pollInterval);
    }
  }

  /**
   * Start a batch scrape and wait until it ends. Returns the job with every
   * document, plus `robotId` and `invalidURLs` from the start.
   *
   *     const job = await maxun.batchScrape(urls, { formats: ['markdown', 'links'] }, { pollInterval: 5000 });
   */
  async batchScrape(urls: string[], options: BatchScrapeOptions = {}, wait: BatchScrapeWaitOptions = {}): Promise<BatchScrapeJob> {
    requireCloud(this.client, FEATURE);
    if (!isPlainObject(wait)) throw new TypeError('Wait options must be an object, e.g. { pollInterval: 2000, timeout: 600000 }.');
    checkKeys(wait, ['pollInterval', 'timeout'], 'batchScrape(urls, options, wait)');
    checkMs(wait.pollInterval, 'pollInterval');
    checkMs(wait.timeout, 'timeout');
    const started = await this.startBatchScrape(urls, options);
    const job = await this.waitForBatchScrape(started.id, wait);
    return { ...job, robotId: started.robotId, invalidURLs: started.invalidURLs };
  }
}

/**
 * Check a webhook delivery's `X-Maxun-Signature` header (`sha256=<hex>`): an
 * HMAC-SHA256 of the raw request body, keyed by the webhook's `secret` (or
 * your API key when the job set none). Pass the body exactly as received
 * (a string or Buffer, not parsed JSON). Compares in constant time.
 *
 *     app.post('/hook', express.raw({ type: 'application/json' }), (req, res) => {
 *       if (!verifyWebhookSignature(req.body, req.get('X-Maxun-Signature'), SECRET)) return res.sendStatus(401);
 *       ...
 *     });
 */
export function verifyWebhookSignature(
  rawBody: string | Buffer | Uint8Array,
  signature: string | string[] | null | undefined,
  secret: string
): boolean {
  if (typeof rawBody !== 'string' && !(rawBody instanceof Uint8Array)) {
    throw new TypeError('verifyWebhookSignature needs the raw request body (a string or Buffer), not parsed JSON.');
  }
  if (typeof secret !== 'string' || !secret) throw new TypeError('verifyWebhookSignature needs the webhook secret (or your API key).');
  const header = Array.isArray(signature) ? signature[0] : signature;
  if (typeof header !== 'string') return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!match) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const given = Buffer.from(match[1], 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
