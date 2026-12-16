/**
 * Scrape - turn a single page into Markdown, HTML, text, links, a summary or screenshots.
 */

import { buildLlmPayload } from './client/maxun-client';
import { Format, JsonOptions, LlmOptions, RobotType, SCRAPE_FORMATS, ScrapePageOptions, WorkflowFile } from './types';
import { checkPageOptions, requirePdfCloud } from './page-options';
import { checkJsonFormat } from './json-options';
import { requireCloud } from './utils';
import { Robot } from './robot/robot';
import { Resource } from './resource';
import { checkName, checkUrl } from './naming';

export interface ScrapeOptions extends LlmOptions {
  /**
   * Output formats for scraping
   * - 'markdown': Page content in markdown format
   * - 'html': Page content in HTML format (cleaned)
   * - 'rawHtml': The page's full HTML, without any cleaning
   * - 'text': Plain text content
   * - 'links': All hyperlinks on the page
   * - 'summary': AI-generated summary of the page content
   * - 'json': Maxun Cloud only. Structured data shaped by `jsonOptions`; read it from `result.json`
   * - 'screenshot-visible': Screenshot of visible viewport
   * - 'screenshot-fullpage': Full page screenshot
   *
   * Default: ['markdown']
   */
  formats?: Format[];

  /**
   * Optional Smart Queries prompt. After scraping, the LLM analyzes the page
   * and answers it on every run; read the answer from `result.smartQueryResult`.
   */
  smartQueries?: string;
  /**
   * Maxun Cloud only. What the 'json' format extracts: a `prompt`, a JSON
   * `schema` (or a Zod schema), or both. Required with 'json' in `formats`.
   */
  jsonOptions?: JsonOptions;
  /** Compare every run with the previous successful run. */
  monitor?: boolean;
  /**
   * How the page is loaded and cleaned: waits, timeout, include/exclude
   * selectors, headers, cookies, mobile, ad blocking and (Maxun Cloud) PDF
   * parsing (`parsePdf`, `maxPdfPages`). Sent as `meta.scrapeOptions`.
   */
  pageOptions?: ScrapePageOptions;
}

/** Options for `maxun.scrape(name, url, options)`. */
export type ScrapeCallOptions = ScrapeOptions;

/** Reject an options argument that is not an object (usually the old name-first argument order). */
export function checkOptions(options: unknown, call: string): void {
  if (options !== undefined && (options === null || typeof options !== 'object' || Array.isArray(options))) {
    throw new TypeError(`${call} takes the settings as one options object, e.g. { formats: ['markdown'] }.`);
  }
}

/** Reject options this call does not know about (typos, or settings from the old call shape). */
export function checkKeys(options: object, allowed: string[], call: string): void {
  const unknown = Object.keys(options).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new TypeError(`${call} got unknown option${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}. Allowed: ${allowed.join(', ')}.`);
  }
}

const LLM_KEYS = ['llmProvider', 'llmModel', 'llmApiKey', 'llmBaseUrl'];
export const SCRAPE_KEYS = ['formats', 'jsonOptions', 'smartQueries', 'monitor', 'pageOptions', ...LLM_KEYS];
export const CRAWL_KEYS = [
  'mode', 'limit', 'maxDepth', 'includePaths', 'excludePaths', 'useSitemap', 'followLinks',
  'respectRobots', 'formats', 'jsonOptions', 'monitor', 'pageOptions', 'allowExternalLinks', 'ignoreQueryParameters',
  'concurrency', ...LLM_KEYS,
];
export const SEARCH_KEYS = [
  'mode', 'limit', 'timeRange', 'country', 'lang', 'formats', 'jsonOptions', 'pageOptions', 'concurrency', 'monitor', ...LLM_KEYS,
];
export const PROMPT_KEYS = ['prompt', 'monitor', 'schema', ...LLM_KEYS];

/**
 * Check `concurrency`: a whole number of at least 1. The server lowers values
 * above 10 or above your plan's limit, so only obviously wrong values are refused here.
 */
export function checkConcurrency(value: unknown, field = 'concurrency'): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new TypeError(`${field} must be a whole number of at least 1 (pages processed in parallel), e.g. 3.`);
  }
  return value;
}

/** Check a user JSON Schema: it must be a plain object. The server checks the keywords and limits. */
export function checkSchema(value: unknown, field = 'schema'): Record<string, any> | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${field} must be a JSON Schema object, e.g. { type: 'object', properties: { price: { type: 'number' } } }.`);
  }
  return value as Record<string, any>;
}

export function checkFormats(formats: Format[] | undefined, allowed: string[] = SCRAPE_FORMATS): Format[] | undefined {
  if (!formats) return undefined;
  const list = Array.isArray(formats) ? formats : [formats as unknown as Format];
  if (list.some((f: any) => f && typeof f === 'object' && f.type === 'json')) {
    throw new TypeError("Pass the JSON format as formats: ['json'] with jsonOptions: { prompt, schema }, not as an object in formats.");
  }
  const invalid = list.filter((f) => !allowed.includes(f));
  if (invalid.length > 0) {
    throw new Error(`Invalid formats: ${invalid.join(', ')}. Use any of: ${allowed.join(', ')}.`);
  }
  return list;
}

/**
 * Cloud gating and the 'json'/`jsonOptions` pairing, shared by scrape, crawl
 * and search: throws CloudOnlyError on a self-hosted server and returns the
 * checked `jsonOptions` payload.
 */
export function checkJsonForCloud(
  client: { isCloud: boolean },
  formats: readonly string[] | undefined,
  jsonOptions: unknown
): { prompt?: string; schema?: Record<string, any> } | undefined {
  if ((Array.isArray(formats) && formats.includes('json')) || (jsonOptions !== undefined && jsonOptions !== null)) {
    requireCloud(client, 'JSON format (formats: ["json"])');
  }
  return checkJsonFormat(formats, jsonOptions);
}

export { checkPageOptions, requirePdfCloud };

export class Scrape extends Resource {
  protected readonly robotTypes: RobotType[] = ['scrape'];

  /**
   * Create a scrape robot. Run it with `await robot.run()`.
   *
   * @param name - Robot name. Creating again with the same name and settings
   *   returns the existing robot; different settings raise ConflictError.
   * @param url - Page to scrape
   * @param options - formats, jsonOptions, smartQueries, monitor, pageOptions and (self-hosted only) llm* settings
   */
  async create(name: string, url: string, options?: ScrapeOptions): Promise<Robot> {
    if (!url) {
      throw new Error('URL is required');
    }

    const smartQueries = options?.smartQueries?.trim();
    const scrapeOptions = checkPageOptions(options?.pageOptions, 'pageOptions', { allowMobile: true });
    requirePdfCloud(this.client, scrapeOptions);
    const formats = checkFormats(options?.formats) || ['markdown'];
    const jsonOptions = checkJsonForCloud(this.client, formats, options?.jsonOptions);
    const workflowFile: WorkflowFile = {
      meta: {
        name,
        type: 'scrape',
        url,
        formats,
        ...(jsonOptions ? { jsonOptions } : {}),
        ...(options?.monitor !== undefined ? { monitor: options.monitor } : {}),
        ...(smartQueries ? { promptInstructions: smartQueries } : {}),
        ...(scrapeOptions ? { scrapeOptions } : {}),
        ...buildLlmPayload(options || {}),
      } as any,
      workflow: [],
    };

    const robot = await this.client.createRobot(workflowFile);
    return new Robot(this.client, robot);
  }

  /**
   * Create a scrape robot. Same as `maxun.scrape(name, url, options)`:
   *
   *     const robot = await maxun.scrape('Maxun home', 'https://maxun.dev', { formats: ['markdown', 'html'] });
   */
  async fromUrl(name: string, url: string, options: ScrapeCallOptions = {}): Promise<Robot> {
    const call = 'maxun.scrape(name, url, options)';
    const target = checkUrl(url, call, name);
    const robotName = checkName(name, call);
    checkOptions(options, call);
    checkKeys(options, SCRAPE_KEYS, call);
    checkFormats(options.formats);
    checkPageOptions(options.pageOptions, 'pageOptions', { allowMobile: true });
    return await this.create(robotName, target, options);
  }
}
