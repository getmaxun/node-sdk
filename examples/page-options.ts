/**
 * Control how pages are loaded and cleaned (pageOptions), get the raw HTML,
 * search by country and language, and check whether a run was truncated.
 */
import 'dotenv/config';
import { Maxun, RunResult } from 'maxun-sdk';

const maxun = new Maxun();

function reportTruncation(label: string, result: RunResult) {
  if (!result.isTruncated) return;
  for (const notice of result.notices) {
    console.warn(`${label}: ${notice.action} stopped (${notice.stopReason}) after ${notice.itemsCollected} item(s)`);
  }
}

async function main() {
  // Scrape: wait for content, keep the whole page, load it as a phone would.
  const page = await maxun.scrape('Example (mobile)', 'https://example.com', {
    formats: ['markdown', 'rawHtml'],
    pageOptions: {
      onlyMainContent: false,
      waitForSelector: 'h1',
      waitFor: 500,
      timeout: 45000,
      excludeTags: ['script', 'style'],
      headers: { 'Accept-Language': 'en-US' },
      mobile: true,
      blockAds: true,
    },
  });
  const scraped = await page.run();
  console.log(scraped.markdown);
  console.log(`${(scraped.rawHtml || '').length} characters of raw HTML`);

  // Change the page options later; null clears them.
  await page.update({ pageOptions: { waitFor: 1000, mobile: false } });

  // Crawl: the same options (except mobile) apply to every page.
  const crawl = await maxun.crawl('YC Blog (main content)', 'https://www.ycombinator.com/blog', {
    mode: 'path',
    limit: 5,
    formats: ['markdown'],
    pageOptions: { onlyMainContent: true, excludeTags: ['nav', 'footer'], blockAds: true },
  });
  const crawled = await crawl.run();
  console.log(`${crawled.crawlData.length} page(s) crawled`);
  reportTruncation('crawl', crawled);

  // Search: German results in German, each result scraped.
  const search = await maxun.search('KI Nachrichten', 'KI Modelle', {
    mode: 'scrape',
    limit: 5,
    country: 'de',                 // country and lang: Maxun Cloud only
    lang: 'de',
    timeRange: 'month',
    pageOptions: { waitFor: 1000 },
  });
  const found = await search.run();
  console.log(JSON.stringify(found.searchData, null, 2).slice(0, 1000));
  reportTruncation('search', found);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
