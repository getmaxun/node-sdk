/**
 * Batch scrape (Maxun Cloud only): scrape many URLs in one job.
 *
 * Shows the one-call form (start + wait), starting a job and paging through
 * its documents yourself, the failed URLs, and checking a signed webhook.
 */
import 'dotenv/config';
import { createHmac } from 'crypto';
import { Maxun, verifyWebhookSignature } from 'maxun-sdk';

const maxun = new Maxun();

const urls = [
  'https://example.com',
  'https://www.iana.org/help/example-domains',
  'not a url', // dropped and reported in invalidURLs
];

async function main() {
  // 1. Start and wait until the job is completed, failed or cancelled.
  const job = await maxun.batchScrape(
    urls,
    { formats: ['markdown', 'links'], scrapeOptions: { onlyMainContent: true }, concurrency: 2 },
    { pollInterval: 2000, timeout: 10 * 60 * 1000 }
  );
  console.log(`${job.status}: ${job.data.length} documents, ${job.creditsUsed} credits, invalid: ${job.invalidURLs?.join(', ') || 'none'}`);
  for (const doc of job.data) {
    console.log('-', doc.metadata.url, doc.metadata.statusCode, `${doc.markdown?.length ?? 0} chars`);
  }

  // 2. Or start it and read it yourself.
  const { id } = await maxun.startBatchScrape(urls, { formats: ['markdown'], respectRobots: true, name: 'Example batch' });
  const first = await maxun.getBatchScrapeStatus(id, { limit: 10 });
  console.log(first.status, `${first.completed}/${first.total}`, first.next ? 'more pages' : 'last page');
  const all = await maxun.waitForBatchScrape(id);
  console.log('Documents:', all.data.length);
  const { errors, robotsBlocked } = await maxun.getBatchScrapeErrors(id);
  errors.forEach((e) => console.log('failed', e.url, e.errorCode, e.error));
  robotsBlocked.forEach((url) => console.log('robots.txt refused', url));

  // 3. Verifying a webhook delivery (normally in your HTTP handler, on the raw body).
  const secret = 'a-secret-of-16-plus-characters';
  const rawBody = JSON.stringify({ success: true, type: 'batch_scrape.completed', id, webhookId: 'w1', data: [], error: null, metadata: null });
  const header = `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  console.log('Signature valid:', verifyWebhookSignature(rawBody, header, secret));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
