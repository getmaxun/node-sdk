/**
 * Crawl - visit many pages of a site, starting from one URL, and scrape each one.
 */

import { CrawlConfig, DEFAULT_CRAWL_CONFIG, Format, JsonOptions, LlmOptions, RobotType } from './types';
import { Robot } from './robot/robot';
import { Resource } from './resource';
import {
  checkConcurrency, checkFormats, checkJsonForCloud, checkKeys, checkOptions, checkPageOptions, CRAWL_KEYS, requirePdfCloud,
} from './scrape';
import { checkName, checkUrl } from './naming';

export interface CrawlCreateOptions extends LlmOptions {
  /** What to capture from each page. Defaults to ['markdown']. */
  formats?: Format[];
  /**
   * Maxun Cloud only. What the 'json' format extracts from each page: a
   * `prompt`, a JSON `schema` (or a Zod schema), or both. Sent as `crawlConfig.jsonOptions`.
   */
  jsonOptions?: JsonOptions;
  /** Compare every run with the previous successful run. */
  monitor?: boolean;
}

/**
 * Options for `maxun.crawl(name, url, options)`: which pages to visit and what
 * to capture from each.
 */
export interface CrawlCallOptions extends CrawlConfig, CrawlCreateOptions {}

export class Crawl extends Resource {
  protected readonly robotTypes: RobotType[] = ['crawl'];

  /**
   * Create a crawl robot. Run it with `await robot.run()` and read
   * `result.crawlData` (one entry per page).
   *
   * @param crawlConfig - Defaults to the same domain, up to 50 pages, 3 links
   *   deep, using the sitemap. Anything you pass overrides those defaults.
   *   The server caps `limit` at 1000 and `maxDepth` at 10. `pageOptions`
   *   applies to every crawled page and is sent as `crawlConfig.scrapeOptions`.
   *   `allowExternalLinks`, `ignoreQueryParameters` and `concurrency` (1-10,
   *   lowered to your plan's limit) are sent as given. PDF links are skipped
   *   unless `pageOptions.parsePdf` is true (Maxun Cloud only).
   */
  async create(name: string, url: string, crawlConfig?: CrawlConfig, options?: CrawlCreateOptions): Promise<Robot> {
    if (!url) {
      throw new Error('URL is required');
    }

    const config: CrawlConfig = { ...DEFAULT_CRAWL_CONFIG };
    for (const [key, value] of Object.entries(crawlConfig || {})) {
      if (value !== undefined) (config as any)[key] = value;
    }
    checkPageOptions(config.pageOptions, 'pageOptions');
    requirePdfCloud(this.client, config.pageOptions);
    checkConcurrency(config.concurrency);

    const { monitor, formats, jsonOptions, ...llm } = options || {};
    const checkedFormats = checkFormats(formats);
    const checkedJson = checkJsonForCloud(this.client, checkedFormats, jsonOptions);
    const robot = await this.client.createCrawlRobot(url, {
      name,
      crawlConfig: config,
      ...(checkedFormats ? { formats: checkedFormats } : {}),
      ...(checkedJson ? { jsonOptions: checkedJson } : {}),
      ...llm,
    });

    return await this.afterCreate(robot, monitor);
  }

  /**
   * Create a crawl robot. Same as `maxun.crawl(name, url, options)`:
   *
   *     const robot = await maxun.crawl('Docs', 'https://docs.example.com', { limit: 20, formats: ['markdown'] });
   *
   * Defaults: `mode: 'domain'`, `limit: 50`, `maxDepth: 3`, `useSitemap`,
   * `followLinks` and `respectRobots` all true. `pageOptions` controls how
   * each page is loaded and cleaned (no `mobile` for crawls).
   * `allowExternalLinks` follows links to other domains, `ignoreQueryParameters`
   * treats `?a=1` and `?a=2` as one page, and `concurrency` sets how many pages
   * load in parallel (1-10; runs use at most your plan's limit: None 1, Trial 2,
   * Pay as you go 3, Starter 3, Growth 5, Pro 8, Elite 10).
   */
  async fromUrl(name: string, url: string, options: CrawlCallOptions = {}): Promise<Robot> {
    const call = 'maxun.crawl(name, url, options)';
    const target = checkUrl(url, call, name);
    const robotName = checkName(name, call);
    checkOptions(options, call);
    checkKeys(options, CRAWL_KEYS, call);
    const { formats, jsonOptions, monitor, llmProvider, llmModel, llmApiKey, llmBaseUrl, ...configInput } = options;
    checkFormats(formats);
    checkPageOptions(configInput.pageOptions, 'pageOptions');
    const crawlConfig: CrawlConfig = { ...DEFAULT_CRAWL_CONFIG };
    for (const [key, value] of Object.entries(configInput)) {
      if (value !== undefined) (crawlConfig as any)[key] = value;
    }
    return await this.create(robotName, target, crawlConfig, {
      formats,
      jsonOptions,
      monitor,
      llmProvider,
      llmModel,
      llmApiKey,
      llmBaseUrl,
    });
  }
}
