# [Maxun Node.js SDK](https://docs.maxun.dev/sdk/node-sdk/sdk-overview)

> ⚠️ Please upgrade to the latest version for the best experience.

The Maxun Node.js SDK turns websites and documents into structured data from your JavaScript or TypeScript code. You create **robots** (saved, reusable jobs) and run them whenever you need fresh data.

```javascript
import { Maxun } from 'maxun-sdk';

const maxun = new Maxun({ apiKey: 'your-api-key' });

const robot = await maxun.scrape('Maxun home', 'https://maxun.dev', { formats: ['markdown'] });
const result = await robot.run();

console.log(result.markdown);
```

## Installation

```bash
npm install maxun-sdk
```

## Requirements

- Node.js 18 or later
- A Maxun Cloud account or a self-hosted Maxun instance
- An API key from the [Maxun Dashboard](https://docs.maxun.dev/api/api)

## Configuration

Pass your API key directly:

```javascript
import { Maxun } from 'maxun-sdk';

const maxun = new Maxun({ apiKey: 'your-api-key' });
```

Or set it in the environment and create `new Maxun()` with no arguments:

```bash
MAXUN_API_KEY=your-api-key
MAXUN_TEAM_ID=your-team-uuid                      # optional, Maxun Cloud teams
MAXUN_BASE_URL=http://localhost:8080/api/sdk/     # only for self-hosted Maxun
```

```javascript
import 'dotenv/config';   // only needed if your variables are in a .env file
import { Maxun } from 'maxun-sdk';

const maxun = new Maxun();
```

The SDK connects to Maxun Cloud by default. For a self-hosted instance, set `MAXUN_BASE_URL` or pass `baseUrl`:

```javascript
const maxun = new Maxun({ apiKey: 'your-api-key', baseUrl: 'http://localhost:8080/api/sdk/' });
```

A few features exist only on Maxun Cloud (see [Cloud-only features](#cloud-only-features)). On a self-hosted server a cloud-only feature throws `CloudOnlyError` (a `MaxunError`, with `error.feature` naming it) before any request is sent, instead of the server silently ignoring it.

## Everything starts from `maxun`

Each call takes the **robot name** first, then **what to work on** (a URL, a search query or a file), then an optional **options object**. It returns a [`Robot`](https://docs.maxun.dev/sdk/node-sdk/sdk-robot) saved on your account.

| Call | What the robot does | Read the result from |
|---|---|---|
| `maxun.scrape(name, url)` | Turns a page into Markdown, HTML, raw HTML, text, links, a summary or screenshots | `result.markdown`, `result.html`, ... |
| `maxun.extract(name, url, { prompt })` | Extracts structured data, described in plain English or with selectors | `result.listData`, `result.textData` |
| `maxun.crawl(name, url)` | Visits many pages of a website | `result.crawlData` |
| `maxun.search(name, query)` | Searches the web and optionally scrapes the results | `result.searchData` |
| `maxun.documents.extract(name, file, prompt)` | Extracts data from a PDF, DOCX, XLSX, CSV, JPG or PNG | `result.documentData` |
| `maxun.documents.parse(name, file)` | Converts a document to Markdown, HTML, links or a summary | `result.markdown`, ... |
| `maxun.robots` | Lists, finds and deletes robots of any type | |

`file` can be a local path, a Buffer (pass `{ fileName }`) or, on Maxun Cloud, a public `http(s)://` URL, which Maxun downloads for you. On Maxun Cloud a document robot can also run on a different document for one run, or have its stored document replaced:

```javascript
const robot = await maxun.documents.extract('Invoice', 'https://example.com/invoice.pdf', 'Total and due date');
await robot.run({ documentUrl: 'https://example.com/another-invoice.pdf' }); // this run only
await robot.replaceDocument('./new-invoice.pdf'); // or a Buffer, or an http(s) URL
```

The name is required. It is how the robot appears in the Maxun dashboard. Unknown options throw an error instead of being silently ignored.

## Scrape

```javascript
const robot = await maxun.scrape('Pricing', 'https://example.com/pricing', {
  formats: ['markdown', 'rawHtml'],   // also: html, text, links, summary, json, screenshot-visible, screenshot-fullpage
  pageOptions: {
    onlyMainContent: false,           // keep headers, navs and footers (default true)
    waitFor: 2000,                    // extra ms to wait after the page is ready
    waitForSelector: '#prices',
    timeout: 60000,                   // navigation timeout in ms (default 30000)
    includeTags: ['main', '.pricing'],
    excludeTags: ['.cookie-banner'],
    headers: { 'Accept-Language': 'de-DE' },
    cookies: [{ name: 'session', value: 'abc' }],   // domain defaults to the page's host
    mobile: true,                     // mobile viewport and user agent (scrape only)
    blockAds: true,
  },
});
const result = await robot.run();
console.log(result.markdown, result.rawHtml);
```

`html` is cleaned HTML; `rawHtml` is the page's full HTML without any cleaning. Change a scrape robot's page options later with `robot.update({ pageOptions: {...} })` (`null` clears them).

Page options are checked before anything is sent, against the server's limits: `waitFor` 0-60000 ms, `timeout` 1000-120000 ms, at most 50 `includeTags`/`excludeTags` of up to 500 characters each, at most 50 `headers` (values up to 4096 characters; `Host`, `Content-Length` and `Cookie` are not allowed, use `cookies`), at most 100 `cookies`, `maxPdfPages` 1-500. Unknown keys throw a `TypeError`.

## Crawl

```javascript
const robot = await maxun.crawl('Docs', 'https://docs.example.com', {
  limit: 100,                          // pages (default 50, server maximum 1000)
  maxDepth: 2,                         // links deep (default 3, server maximum 10)
  includePaths: ['/guides/'],
  formats: ['markdown'],
  pageOptions: { onlyMainContent: true, excludeTags: ['nav'], blockAds: true },
  allowExternalLinks: false,           // also follow links to other domains (default false)
  ignoreQueryParameters: true,         // /a?x=1 and /a?x=2 count as one page (default false)
  concurrency: 5,                      // pages loaded in parallel, 1-10 (default 3)
});
const result = await robot.run();
for (const page of result.crawlData) console.log(page.metadata?.finalUrl ?? page.url, page.metadata?.statusCode);
```

`pageOptions` takes the same keys as for scrape, except `mobile`, and applies to every page. Larger `limit` and `maxDepth` values are lowered to the server maximum.

`concurrency` must be a whole number of at least 1. Runs use at most your plan's limit (None 1, Trial 2, Pay as you go 3, Starter 3, Growth 5, Pro 8, Elite 10): a higher value is lowered, not rejected. External links are still bounded by `limit`, `maxDepth` and robots.txt.

## Search

```javascript
const robot = await maxun.search('AI news', 'AI model releases', {
  mode: 'scrape',                      // 'discover' (default) returns titles, URLs and snippets only
  limit: 10,                           // server maximum 100
  timeRange: 'week',                   // day, week, month or year
  country: 'de',                       // ISO 3166-1 alpha-2
  lang: 'de',                          // ISO 639-1
  formats: ['markdown'],
  pageOptions: { waitFor: 1000 },      // scrape mode only
  concurrency: 5,                      // scrape mode only: results scraped in parallel, 1-10 (default 3)
});
const result = await robot.run();
console.log(result.searchData);
```

`country`, `lang`, `concurrency` and `monitor: true` (compare every run with the previous one; read `result.changedPages`) are Maxun Cloud only. `country` and `lang` must be 2-letter codes and are sent lowercase. `formats` and `pageOptions` only apply in `mode: 'scrape'`; the SDK warns when you pass them to a discover search. `concurrency` also applies only in scrape mode and, as for crawls, is lowered to your plan's limit. Each scraped result carries `metadata` like crawl pages.

## Batch scrape

Maxun Cloud only. Scrape up to 1000 URLs in one job and wait for every page:

```javascript
const job = await maxun.batchScrape(
  ['https://example.com/a', 'https://example.com/b'],
  {
    formats: ['markdown', 'links'],      // also html, rawHtml, text, summary, screenshot-visible, screenshot-fullpage
    scrapeOptions: { onlyMainContent: true, mobile: false, waitFor: 500 },
    concurrency: 5,                      // 1-10 (alias maxConcurrency), lowered to your plan's limit
    respectRobots: true,                 // skip URLs robots.txt disallows (default false)
    ignoreInvalidURLs: true,             // drop bad URLs and report them in invalidURLs (default true)
    name: 'Product pages',
    webhook: { url: 'https://example.com/hooks/maxun', events: ['page', 'completed'], secret: process.env.HOOK_SECRET },
  },
  { pollInterval: 2000, timeout: 10 * 60 * 1000 } // optional; by default waits until the job ends
);
console.log(job.status, job.completed, '/', job.total, 'credits:', job.creditsUsed);
for (const doc of job.data) console.log(doc.metadata.url, doc.metadata.statusCode, doc.markdown?.length);
```

Structured data from every page, and PDFs:

```javascript
const priced = await maxun.batchScrape(urls, {
  formats: ['json'],
  jsonOptions: { prompt: 'Product name and price', schema: { type: 'object', properties: { name: { type: 'string' }, price: { type: 'number' } } } },
  scrapeOptions: { maxPdfPages: 20 },    // PDFs are parsed by default; parsePdf: false skips them
});
for (const doc of priced.data) console.log(doc.metadata.url, doc.json, doc.metadata.numPages, doc.metadata.creditsUsed);
```

Or start a job and check on it yourself:

```javascript
const { id, invalidURLs } = await maxun.startBatchScrape(urls, { formats: ['markdown'] });
const page = await maxun.getBatchScrapeStatus(id, { skip: 0, limit: 100 }); // one page; page.next is the next one
const all = await maxun.getAllBatchScrapeData(id);                         // follows next for you
const { errors, robotsBlocked } = await maxun.getBatchScrapeErrors(id);    // URLs that failed or robots.txt refused
await maxun.cancelBatchScrape(id);                                          // ConflictError if it already ended
```

`status` is `scraping`, `completed`, `failed` or `cancelled`. Each document has the requested formats (`markdown`, `html`, `rawHtml`, `text`, `links`, `summary`, `screenshot`, `screenshotFullPage`) and `metadata` (`url`, `sourceURL`, `statusCode`, `index`, `scrapedAt`, `title`, ...). Add `'json'` to `formats` with `jsonOptions: { prompt?, schema? }` (schema may be a Zod schema) to get a `json` result per page (`null` with a `warning` when extraction failed). PDFs are downloaded and parsed by default (`scrapeOptions.parsePdf`, `scrapeOptions.maxPdfPages` 1-500, default 50); their metadata has `contentType: 'application/pdf'`, `numPages`, `totalPages` (when truncated) and `pdfOcr`, and PDFs that can't be read are errors with a PDF `errorCode` (`PDF_ENCRYPTED`, `PDF_TOO_LARGE`, ...). A page is billed only when it loaded: 1 credit for a web page, 1 per parsed PDF page, plus 4 when it got a `json` result; `metadata.creditsUsed` says what each page cost. Errors, skipped and robots.txt URLs, HTTP errors and bot walls are free. The SDK checks the request before sending it (at most 1000 unique URLs, `concurrency` 1-10, webhook `events` a subset of `started`, `page`, `completed`, `failed`, `secret` 16-256 characters). A batch scrape robot's `robot.run()` result has the same documents in `result.batchScrapeData` (`{ data, errors, robotsBlocked }`).

Webhook deliveries (`batch_scrape.started`, `.page`, `.completed`, `.failed`) are signed with `X-Maxun-Signature: sha256=<hex>`, an HMAC-SHA256 of the raw body keyed by `webhook.secret` (or your API key when no secret is set). Check it against the raw body, before parsing:

```javascript
import express from 'express';
import { verifyWebhookSignature } from 'maxun-sdk';

app.post('/hooks/maxun', express.raw({ type: 'application/json' }), (req, res) => {
  if (!verifyWebhookSignature(req.body, req.get('X-Maxun-Signature'), process.env.HOOK_SECRET)) return res.sendStatus(401);
  const event = JSON.parse(req.body.toString());
  console.log(event.type, event.id);
  res.sendStatus(200);
});
```

## Page metadata

Scrape results have `result.metadata`, and every crawl page and scraped search result has `page.metadata`, with what the browser saw: `{ statusCode, finalUrl, title, description, language }` (`statusCode`, `title`, `description` and `language` may be `null`). A page that answers with HTTP 400 or higher keeps whatever content it returned and adds a notice with `stopReason: 'http_error'`.

## JSON format

Maxun Cloud only. Add `'json'` to `formats` and say what to extract in `jsonOptions`: a `prompt`, a JSON `schema`, or both. Works for scrape, crawl and search (scrape mode) robots.

```javascript
const schema = {
  type: 'object',
  properties: {
    plans: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, monthlyPrice: { type: 'number' } } } },
  },
};
const robot = await maxun.scrape('Pricing', 'https://example.com/pricing', {
  formats: ['markdown', 'json'],
  jsonOptions: { prompt: 'Every plan with its monthly price', schema },
});
const result = await robot.run();
console.log(result.json);            // { plans: [{ name: 'Pro', monthlyPrice: 29 }, ...] }, or null if extraction failed

const docs = await maxun.crawl('Docs', 'https://docs.example.com', {
  limit: 20,
  formats: ['markdown', 'json'],
  jsonOptions: { prompt: 'Page title, author and last-updated date' },
});
for (const page of (await docs.run()).crawlData) console.log(page.url, page.json, page.warning);
```

- `prompt` is at most 5,000 characters. `schema` must have `type: 'object'` at the top level and follows the same subset as below (at most 32 KB). With only a prompt, Maxun infers one schema per run, so every page returns the same keys.
- `schema` may also be a [Zod](https://zod.dev) schema. It is converted with Zod 4's `toJSONSchema` or, for Zod 3, with `zod-to-json-schema` (install it yourself; neither is a dependency of the SDK). `$ref`s are inlined, nullable fields become `type: [..., 'null']`, and keywords the server does not accept (`minLength`, `default`, ...) are dropped.
- `'json'` needs `jsonOptions`, and `jsonOptions` needs `'json'` in `formats`; both are checked before anything is sent. A discover search cannot use `'json'`.
- When extraction fails on a page, its `json` is `null`, crawl and search pages get a `warning`, and `notices` has a `json_extraction_failed` entry.
- Override the options for one run with `robot.run({ jsonOptions })`, or change a scrape robot's with `robot.update({ jsonOptions })`.
- Each page with a `json` result costs 4 credits on top of the page (5 for an HTML page). Crawl and search pages report what they cost in `page.metadata.creditsUsed`.

## PDF parsing

Maxun Cloud only. When a scraped URL turns out to be a PDF (by URL, Content-Type or a download), Maxun downloads and parses it into the requested formats (`markdown`, `html`, `text`, `links`, `summary`, `json`) instead of skipping it. Two page options control it:

```javascript
await maxun.scrape('Report', 'https://example.com/annual-report.pdf', {
  formats: ['markdown', 'json'],
  jsonOptions: { prompt: 'Company, fiscal year and revenue' },
  pageOptions: { maxPdfPages: 20 },    // parse at most 20 pages (1-500, default 50)
});
await maxun.crawl('Papers', 'https://example.com/papers', {
  pageOptions: { parsePdf: true },     // crawls skip PDFs unless you turn this on
});
```

- `parsePdf` is on by default for scrape and search, and off by default for crawls (so existing crawls do not start billing linked PDFs). `parsePdf: false` skips PDFs (`errorCode: 'NOT_A_PAGE'`).
- Parsed PDFs add `contentType: 'application/pdf'`, `numPages` (pages parsed), `totalPages` (only when the document had more than `maxPdfPages`) and `pdfOcr` (scanned PDFs read with OCR) to `metadata`. A cut-off PDF also gets a `pdf_truncated` notice.
- A parsed PDF costs 1 credit per parsed page instead of 1 for the URL, plus 4 for `json` (per document, not per page).
- A PDF that cannot be parsed has an `errorCode` on its crawl or search page (a failed scrape run says why): `PDF_TOO_LARGE` (over 20 MB), `PDF_DOWNLOAD_FAILED`, `URL_NOT_ALLOWED`, `NOT_A_PDF`, `PDF_PARSE_FAILED` or `PDF_ENCRYPTED`.

## JSON Schema extraction

Maxun Cloud only. Give prompt and document extraction a JSON Schema to get data in exactly that shape (keys kept as written), instead of a schema inferred from the prompt. Every run's output is checked against it.

```javascript
const schema = {
  type: 'object',
  properties: { name: { type: 'string' }, price: { type: 'number' } },
  required: ['name', 'price'],
};
await maxun.extract('Products', 'https://example.com/shop', { prompt: 'All products', schema });
await maxun.documents.extract('Invoice', './invoice.pdf', 'Totals', { schema }); // root must be an object
```

The server accepts a draft-07 subset: `type`, `properties`, `items`, `required`, `enum`, `description`, `title`, `format`, `additionalProperties` (boolean) and `$schema`. `$ref`, `oneOf`/`anyOf`/`allOf` and conditionals are rejected with a `ValidationError`, as are schemas over 32 KB, deeper than 6 levels or with more than 200 properties.

## Truncated results

Every run result has `isTruncated` and `notices`. `notices` says why each list, crawl or search extraction stopped (`stopReason`: `limit_reached`, `no_more_pages`, `max_iterations`, `time_limit`, `no_progress`, `error`, `page_limit_default_applied`, `http_error` (a page answered with HTTP 400 or higher) or `context_truncated` (the content was too long for the model, which saw a shortened copy), `json_extraction_failed` or `pdf_truncated` (Maxun Cloud), plus `itemsCollected`). `isTruncated` is `true` when one of them stopped before the source was exhausted for a reason other than your own limit:

```javascript
const result = await robot.run();
if (result.isTruncated) {
  for (const notice of result.notices) console.warn(notice.action, notice.stopReason, notice.itemsCollected);
}
```

Results from servers that do not report notices have `isTruncated: false` and `notices: []`.


## Cloud-only features

Everything else in this README works on both Maxun Cloud and self-hosted Maxun (`rawHtml`, page options, crawl `allowExternalLinks`/`ignoreQueryParameters`/`concurrency` and robots.txt handling need a self-hosted server recent enough to include them; older servers ignore them). These throw `CloudOnlyError` on a self-hosted server:

| Feature | SDK |
|---|---|
| Search country and language filters | `maxun.search(name, query, { country, lang })` |
| Search concurrency | `maxun.search(name, query, { mode: 'scrape', concurrency })` |
| Search monitoring | `maxun.search(name, query, { monitor: true })`, `robot.setMonitoring()` on a search robot |
| Documents from a URL | `maxun.documents.extract/parse(name, 'https://...')`, `robot.run({ documentUrl })` |
| Replacing a robot's document | `robot.replaceDocument(file)` |
| Custom JSON Schema | `schema` in `maxun.extract(...)` and `maxun.documents.extract(...)` |
| Batch scrape | `maxun.batchScrape()`, `startBatchScrape()`, `getBatchScrapeStatus()`, `getAllBatchScrapeData()`, `getBatchScrapeErrors()`, `cancelBatchScrape()`, `waitForBatchScrape()` |
| JSON format | `formats: ['json']` and `jsonOptions` on scrape, crawl and search; `robot.run({ jsonOptions })`; `robot.update({ jsonOptions })` |
| PDF parsing options | `pageOptions.parsePdf` and `pageOptions.maxPdfPages` |

Some results are only filled in by Maxun Cloud and stay empty on self-hosted servers: `notices`/`isTruncated`, run error codes, `result.metadata` and `page.metadata`, and `result.crawlChanges` (per-page changes of monitored crawl and search robots; crawl `changedPages` is computed by the SDK when the server does not compare crawls). Maxun Cloud does not apply `smartQueries` passed to `robot.run()` (the SDK warns); set them on the robot instead.

## TypeScript

The SDK is written in TypeScript and ships its own types. Options, results and errors are all typed:

```typescript
import { Maxun, Robot, RunResult } from 'maxun-sdk';

const maxun = new Maxun();
const robot: Robot = await maxun.scrape('Example', 'https://example.com');
const result: RunResult = await robot.run();
```

## Errors

Every API error is a `MaxunError` with `statusCode` and `details`. More specific errors:

| Error | When |
|---|---|
| `AuthenticationError` | The API key is missing or invalid |
| `NotFoundError` | The robot or run does not exist |
| `ConflictError` | A robot with that name already exists with different settings, or a batch scrape job to cancel already ended |
| `ValidationError` | Maxun rejected the input |
| `RunFailedError` | A run failed or was aborted; `error.code` says why |
| `CloudOnlyError` | A Maxun Cloud only feature was used against a self-hosted server (nothing was sent) |

A failed run has an error code: `blocked`, `captcha`, `timeout`, `dns`, `navigation`, `http_error`, `credits`, `aborted` or `internal`. `robot.run()` raises `RunFailedError` with `code` (and `run`, `{ runId, status, error: { code, message } }`); stored runs have `run.errorCode` and `run.runError`, and `run.result.errorCode`.

```javascript
try {
  await robot.run();
} catch (error) {
  if (error instanceof RunFailedError && error.code === 'timeout') await robot.run(); // try again
}
```

```javascript
import { ConflictError, MaxunError } from 'maxun-sdk';

let robot;
try {
  robot = await maxun.scrape('Pricing page', 'https://example.com/pricing');
} catch (error) {
  if (error instanceof ConflictError) {
    robot = await maxun.robots.find('Pricing page');
  } else if (error instanceof MaxunError) {
    console.error(error.statusCode, error.message);
  } else {
    throw error;
  }
}
```

## What's next

- [Scrape](https://docs.maxun.dev/sdk/node-sdk/sdk-scrape): turn pages into clean content
- [Extract](https://docs.maxun.dev/sdk/node-sdk/sdk-extract): pull structured data out of pages
- [Crawl](https://docs.maxun.dev/sdk/node-sdk/sdk-crawl): collect content from a whole website
- [Search](https://docs.maxun.dev/sdk/node-sdk/sdk-search): search the web
- [Document](https://docs.maxun.dev/sdk/node-sdk/sdk-document): extract data from and convert documents
- [Monitoring](https://docs.maxun.dev/sdk/node-sdk/sdk-monitoring): get notified when a page changes
- [Robot Management](https://docs.maxun.dev/sdk/node-sdk/sdk-robot): run, schedule and manage robots
