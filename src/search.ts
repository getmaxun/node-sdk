/**
 * Search - search the web (DuckDuckGo) and optionally scrape every result.
 */

import { Format, JsonOptions, LlmOptions, PageOptions, RobotType, SearchConfig, SearchMode, SearchTimeRange } from './types';
import { Robot } from './robot/robot';
import { Resource } from './resource';
import {
  checkConcurrency, checkFormats, checkJsonForCloud, checkKeys, checkOptions, checkPageOptions, requirePdfCloud, SEARCH_KEYS,
} from './scrape';
import { checkName } from './naming';
import { warn } from './utils';

export interface SearchCreateOptions extends LlmOptions {
  /** What to capture from each result in scrape mode. Defaults to ['markdown']. */
  formats?: Format[];
  /**
   * Maxun Cloud only, scrape mode. What the 'json' format extracts from each
   * result: a `prompt`, a JSON `schema` (or a Zod schema), or both. Sent as `searchConfig.jsonOptions`.
   */
  jsonOptions?: JsonOptions;
  /**
   * Maxun Cloud only: compare every run with the previous one and report the
   * results that were added, removed or changed (`result.changedPages`).
   */
  monitor?: boolean;
}

/** Options for `maxun.search(name, query, options)`. */
export interface SearchCallOptions extends SearchCreateOptions {
  /** `'discover'` (default) returns titles, URLs and snippets; `'scrape'` also opens and scrapes every result. */
  mode?: SearchMode;
  /** Number of results (default 10; the server caps it at 100). */
  limit?: number;
  /** Only results from the past day, week, month or year. */
  timeRange?: SearchTimeRange;
  /** Maxun Cloud only. Results for this country: an ISO 3166-1 alpha-2 code such as 'us', 'de' or 'gb'. */
  country?: string;
  /** Maxun Cloud only. Results in this language: an ISO 639-1 code such as 'en' or 'de'. */
  lang?: string;
  /** Scrape mode: how every result page is loaded and cleaned. Sent as `searchConfig.scrapeOptions`. */
  pageOptions?: PageOptions;
  /**
   * Scrape mode: result pages scraped in parallel, 1-10 (server default 3).
   * Runs use at most your plan's limit (None 1, Trial 2, Pay as you go 3,
   * Starter 3, Growth 5, Pro 8, Elite 10); higher values are lowered, not rejected.
   * Maxun Cloud only.
   */
  concurrency?: number;
}

/** Check a 2-letter country or language code and return it lowercase. */
function checkCode(value: unknown, field: string, example: string, standard: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !/^[a-z]{2}$/i.test(value.trim())) {
    throw new TypeError(`${field} must be a 2-letter ${standard} code, e.g. '${example}'.`);
  }
  return value.trim().toLowerCase();
}

export class Search extends Resource {
  protected readonly robotTypes: RobotType[] = ['search'];

  /**
   * Create a search robot. Run it with `await robot.run()` and read `result.searchData`.
   *
   * @param searchConfig - A SearchConfig, or just the query string.
   *   `mode: 'discover'` (default) returns titles/URLs/snippets only;
   *   `mode: 'scrape'` also scrapes each result. `timeRange`, `country` and
   *   `lang` go into `filters`; `pageOptions` is sent as `scrapeOptions`.
   */
  async create(name: string, searchConfig: SearchConfig | string, options?: SearchCreateOptions): Promise<Robot> {
    if (!searchConfig) {
      throw new Error('Search configuration is required');
    }
    const input: SearchConfig = typeof searchConfig === 'string' ? { query: searchConfig } : searchConfig;
    if (!input.query) {
      throw new Error('Search query is required');
    }

    const { timeRange, country, lang, pageOptions, ...rest } = input;
    const given = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined));
    const config: SearchConfig = { mode: 'discover', limit: 10, ...given } as SearchConfig;
    if (config.mode !== 'discover' && config.mode !== 'scrape') {
      throw new Error("mode must be 'discover' or 'scrape'");
    }
    const filters = { ...(config.filters || {}) };
    if (timeRange) filters.timeRange = timeRange;
    const countryCode = checkCode(country ?? filters.country, 'country', 'us', 'ISO 3166-1 alpha-2 country');
    const langCode = checkCode(lang ?? filters.lang, 'lang', 'en', 'ISO 639-1 language');
    delete filters.country;
    delete filters.lang;
    if (countryCode) filters.country = countryCode;
    if (langCode) filters.lang = langCode;
    if (Object.keys(filters).length) config.filters = filters;
    else delete config.filters;

    if (checkPageOptions(pageOptions, 'pageOptions')) {
      config.pageOptions = pageOptions;
    }
    requirePdfCloud(this.client, config.pageOptions);
    checkConcurrency(config.concurrency);
    if (config.concurrency !== undefined && config.mode === 'discover') {
      warn("concurrency only applies in mode 'scrape'; a discover search does not open the result pages.");
    }
    if (config.mode === 'discover' && (options?.formats?.includes('json') || (options?.jsonOptions !== undefined && options?.jsonOptions !== null))) {
      throw new TypeError("The 'json' format only works in mode 'scrape'; a discover search does not open the result pages.");
    }
    if (options?.formats && config.mode === 'discover') {
      warn("formats only apply in mode 'scrape'; a discover search returns result links only. Pass mode: 'scrape' to scrape each result.");
    }
    if (config.pageOptions && config.mode === 'discover') {
      warn("pageOptions only apply in mode 'scrape'; a discover search does not open the result pages. Pass mode: 'scrape' to scrape each result.");
    }

    const { formats, jsonOptions, monitor, ...llm } = options || {};
    const checkedFormats = checkFormats(formats);
    const checkedJson = checkJsonForCloud(this.client, checkedFormats, jsonOptions);
    const robot = await this.client.createSearchRobot({
      name,
      searchConfig: config,
      ...(checkedFormats ? { formats: checkedFormats } : {}),
      ...(checkedJson ? { jsonOptions: checkedJson } : {}),
      ...(monitor !== undefined ? { monitor } : {}),
      ...llm,
    });

    return new Robot(this.client, robot);
  }

  /**
   * Create a search robot. Same as `maxun.search(name, query, options)`:
   *
   *     const robot = await maxun.search('AI news', 'AI model releases', { mode: 'discover', timeRange: 'week', country: 'us', lang: 'en' });
   */
  async fromQuery(name: string, query: string, options: SearchCallOptions = {}): Promise<Robot> {
    const call = 'maxun.search(name, query, options)';
    const robotName = checkName(name, call);
    if (typeof query !== 'string' || !query.trim()) {
      throw new Error("maxun.search(name, query, options) needs a search query, e.g. maxun.search('AI news', 'AI model releases').");
    }
    checkOptions(options, call);
    checkKeys(options, SEARCH_KEYS, call);
    const { mode = 'discover', limit = 10, timeRange, country, lang, pageOptions, concurrency, formats, jsonOptions, monitor, ...llm } = options;
    const searchConfig: SearchConfig = {
      query: query.trim(),
      mode,
      limit,
      ...(timeRange ? { timeRange } : {}),
      ...(country !== undefined ? { country } : {}),
      ...(lang !== undefined ? { lang } : {}),
      ...(pageOptions !== undefined ? { pageOptions } : {}),
      ...(concurrency !== undefined ? { concurrency } : {}),
    };
    return await this.create(robotName, searchConfig, { formats, jsonOptions, monitor, ...llm });
  }
}
