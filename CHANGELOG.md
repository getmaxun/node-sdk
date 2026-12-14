# Changelog

## Unreleased

### Added

- Batch scrape (Maxun Cloud only): `maxun.batchScrape(urls, options, { pollInterval, timeout })` starts a job and waits until it is completed, failed or cancelled, returning every document. Also `startBatchScrape()`, `getBatchScrapeStatus(id, { skip, limit })`, `getAllBatchScrapeData(id)` (follows `next`), `getBatchScrapeErrors(id)`, `cancelBatchScrape(id)` and `waitForBatchScrape(id)`, on `maxun`, `maxun.batch` and the standalone `BatchScrape` class. Options: `formats`, `scrapeOptions` (including `mobile`), `concurrency` (alias `maxConcurrency`), `respectRobots`, `ignoreInvalidURLs`, `name` and `webhook` (a URL or `{ url, headers, metadata, events, secret }`), checked against the server's limits before sending. On a self-hosted server every batch method throws `CloudOnlyError` without sending a request.
- `verifyWebhookSignature(rawBody, signatureHeader, secret)` checks `X-Maxun-Signature: sha256=<hex>` (HMAC-SHA256 of the raw body) in constant time.
- `result.batchScrapeData` (`{ data, errors, robotsBlocked }`) on runs of `batch-scrape` robots, and the `batch-scrape` robot type.
