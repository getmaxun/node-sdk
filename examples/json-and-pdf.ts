/**
 * Structured JSON from pages, crawls and searches, and PDF parsing.
 * Both are Maxun Cloud only: against a self-hosted server these calls throw
 * CloudOnlyError before anything is sent.
 */
import 'dotenv/config';
import { Maxun } from 'maxun-sdk';

const maxun = new Maxun();

async function main() {
  // Scrape: a prompt plus a schema fixes the shape of result.json.
  const companies = await maxun.scrape('YC companies (JSON)', 'https://www.ycombinator.com/companies', {
    formats: ['markdown', 'json'],
    jsonOptions: {
      prompt: 'The first five companies listed, with their one-line description',
      schema: {
        type: 'object',
        properties: {
          companies: {
            type: 'array',
            items: { type: 'object', properties: { name: { type: 'string' }, description: { type: 'string' } } },
          },
        },
      },
    },
  });
  const scraped = await companies.run();
  console.log(JSON.stringify(scraped.json, null, 2)); // null if extraction failed

  // Another question for one run only, without changing the robot.
  const once = await companies.run({ jsonOptions: { prompt: 'Just the company names' } });
  console.log(once.json);

  // Crawl: a prompt alone; Maxun infers one schema so every page has the same keys.
  // parsePdf: true also parses linked PDFs (crawls skip them by default).
  const crawl = await maxun.crawl('YC Blog (JSON)', 'https://www.ycombinator.com/blog', {
    mode: 'path',
    limit: 5,
    formats: ['json'],
    jsonOptions: { prompt: 'Post title, author and publication date' },
    pageOptions: { parsePdf: true, maxPdfPages: 10 },
  });
  const crawled = await crawl.run();
  for (const page of crawled.crawlData) {
    const pdf = page.metadata?.contentType === 'application/pdf' ? ` (PDF, ${page.metadata.numPages} pages)` : '';
    console.log(page.url + pdf, page.json ?? page.warning ?? page.errorCode, `${page.metadata?.creditsUsed ?? '?'} credits`);
  }

  // Scrape a PDF directly: markdown plus PDF metadata.
  const report = await maxun.scrape('Bitcoin whitepaper', 'https://bitcoin.org/bitcoin.pdf', {
    formats: ['markdown'],
    pageOptions: { maxPdfPages: 5 },
  });
  const parsed = await report.run();
  console.log(parsed.metadata?.numPages, 'of', parsed.metadata?.totalPages ?? parsed.metadata?.numPages, 'pages parsed');
  console.log(parsed.markdown?.slice(0, 500));

  for (const robot of [companies, crawl, report]) await robot.delete();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
