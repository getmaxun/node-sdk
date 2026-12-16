/**
 * RunResult - what `robot.run()` returns.
 */

import { inspect } from 'util';
import { changedPagesFrom } from './monitoring';
import {
  BatchScrapeData, ChangedPages, CrawlPageChange, ExtractionNotice, PageMetadata, PageResult, RunError, RunErrorCode, RunResultData, RunStatus,
} from '../types';

type DataKey = keyof RunResultData['data'];

/** [key in the result, key in the server's run data] */
const RESULT_FIELDS: Array<[string, DataKey]> = [
  ['text', 'text'],
  ['markdown', 'markdown'],
  ['html', 'html'],
  ['rawHtml', 'rawHtml'],
  ['summary', 'summary'],
  ['json', 'json'],
  ['links', 'links'],
  ['textData', 'textData'],
  ['listData', 'listData'],
  ['crawlData', 'crawlData'],
  ['searchData', 'searchData'],
  ['smartQueryResult', 'promptResult'],
  ['documentData', 'documentData'],
  ['batchScrapeData', 'batchScrapeData'],
];

function hasValue(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value as object).length > 0;
  return true;
}

export interface RunResultOptions {
  /**
   * Whether the robot has change monitoring on. When true, `hasChanges` and
   * `changedFormats` are part of the result; when false they are left out.
   * When not given, they are included only if the server reported changes.
   */
  monitored?: boolean;
}

/**
 * The result of `robot.run()`.
 *
 * It holds the run id, the status and only the outputs the run produced:
 *
 *     { runId: '…', status: 'success', markdown: '# Example Domain…', screenshots: [...] }
 *
 * `hasChanges` and `changedFormats` (and `changedPages` for crawls) are
 * included when the robot has change monitoring on. That is what you see when
 * you print it or `JSON.stringify` it.
 *
 * Every output can also be read as a property, and is always safe to read (an
 * output the run didn't produce is `undefined` or empty): `markdown`, `html`,
 * `text`, `summary`, `links`, `textData`, `listData`, `crawlData`,
 * `searchData`, `smartQueryResult`, `documentData`, `batchScrapeData`, `screenshots`,
 * `hasChanges`, `changedFormats`, `changedPages`. Code written for 0.0.x, like
 * `result.data.listData`, still works.
 *
 * `isTruncated` is true when a list, crawl or search stopped before the source
 * was exhausted for a reason other than your own limit; `notices` says why
 * each one stopped. Both are shown only when the server reported notices, and
 * are always safe to read (`false` and `[]` otherwise). `rawHtml` holds the
 * uncleaned page HTML for scrape robots with the 'rawHtml' format.
 * `metadata` holds the page's status code, final URL, title, description and
 * language (scrape robots), and `error` / `errorCode` say why a stored run
 * failed.
 *
 * Maxun Cloud: `json` holds the data the 'json' format extracted (`null` when
 * extraction failed). When the page was a PDF, `metadata` also has
 * `contentType`, `numPages`, `totalPages` (if cut off) and `pdfOcr`. Crawl
 * pages and search results carry `json`, `warning` and `metadata.creditsUsed`.
 */
export class RunResult {
  runId!: string;
  status!: RunStatus;
  private raw!: RunResultData;

  constructor(raw: RunResultData, options: RunResultOptions = {}) {
    const copy: RunResultData = { ...raw, data: { ...((raw && raw.data) || {}) } };
    Object.defineProperty(this, 'raw', { value: copy, enumerable: false, writable: true });
    this.runId = copy.runId;
    this.status = copy.status;

    const show = (key: string, value: unknown) =>
      Object.defineProperty(this, key, { value, enumerable: true, writable: true, configurable: true });

    for (const [key, source] of RESULT_FIELDS) {
      if (hasValue(copy.data[source])) show(key, copy.data[source]);
    }
    if (hasValue(copy.screenshots)) show('screenshots', copy.screenshots);

    const monitored =
      options.monitored ?? Boolean(copy.hasChanges || (copy.changedFormats && copy.changedFormats.length) || copy.changedPages);
    if (monitored) {
      show('hasChanges', Boolean(copy.hasChanges));
      show('changedFormats', [...(copy.changedFormats || [])]);
      if (copy.changedPages) show('changedPages', copy.changedPages);
    }
    if (hasValue(copy.data.metadata)) show('metadata', this.metadata);
    if (copy.error) show('error', copy.error);
    if (Array.isArray(copy.notices) && copy.notices.length) {
      show('isTruncated', this.isTruncated);
      show('notices', [...copy.notices]);
    }
  }

  /** The server's raw output, as 0.0.x returned it. */
  get data(): RunResultData['data'] {
    return this.raw.data;
  }

  get markdown(): string | undefined {
    return this.raw.data.markdown;
  }

  get html(): string | undefined {
    return this.raw.data.html;
  }

  /** Scrape robots with the 'rawHtml' format: the page HTML without any cleaning. */
  get rawHtml(): string | undefined {
    return this.raw.data.rawHtml;
  }

  get text(): string | undefined {
    return this.raw.data.text;
  }

  get summary(): string | undefined {
    return this.raw.data.summary;
  }

  /**
   * Maxun Cloud, scrape robots with the 'json' format: the extracted data
   * (shaped by the robot's `jsonOptions`), or `null` when extraction failed.
   * `undefined` when the run did not produce it.
   */
  get json(): any {
    return this.raw.data.json;
  }

  get links(): string[] {
    return this.raw.data.links || [];
  }

  get textData(): Record<string, any> {
    return this.raw.data.textData || {};
  }

  get listData(): Record<string, any>[] {
    return this.raw.data.listData || [];
  }

  get crawlData(): PageResult[] {
    return this.raw.data.crawlData || [];
  }

  get searchData(): Record<string, any> {
    return this.raw.data.searchData || {};
  }

  get smartQueryResult(): string | null | undefined {
    return this.raw.data.promptResult;
  }

  get documentData(): any {
    return this.raw.data.documentData;
  }

  /**
   * Batch scrape robots (Maxun Cloud): `{ data, errors, robotsBlocked }`, the
   * same documents and errors the batch scrape status and errors calls return.
   * `null` for every other robot.
   */
  get batchScrapeData(): BatchScrapeData | null {
    const value = this.raw.data.batchScrapeData;
    if (!value || typeof value !== 'object') return null;
    return {
      data: Array.isArray(value.data) ? value.data : [],
      errors: Array.isArray(value.errors) ? value.errors : [],
      robotsBlocked: Array.isArray(value.robotsBlocked) ? value.robotsBlocked : [],
    };
  }

  get screenshots(): Array<string | { data: string; mimeType: string }> {
    return this.raw.screenshots || [];
  }

  get hasChanges(): boolean {
    return Boolean(this.raw.hasChanges);
  }

  get changedFormats(): string[] {
    return this.raw.changedFormats || [];
  }

  /** Crawl and search robots: URLs added, removed or changed since the previous run. */
  get changedPages(): ChangedPages {
    if (this.raw.changedPages) return this.raw.changedPages;
    if (Array.isArray(this.raw.crawlChanges) && this.raw.crawlChanges.length) return changedPagesFrom(this.raw.crawlChanges);
    return { added: [], removed: [], changed: [] };
  }

  /** Maxun Cloud, monitored crawl and search robots: each changed page with what changed (`changedFields`). */
  get crawlChanges(): CrawlPageChange[] {
    return Array.isArray(this.raw.crawlChanges) ? this.raw.crawlChanges : [];
  }

  /** True when an extraction stopped before the source was exhausted (see `notices`). */
  get isTruncated(): boolean {
    if (typeof this.raw.isTruncated === 'boolean') return this.raw.isTruncated;
    return this.notices.some((notice) => notice && notice.truncated === true);
  }

  /** Why each list, crawl or search extraction stopped. Empty when the server reported none. */
  get notices(): ExtractionNotice[] {
    return Array.isArray(this.raw.notices) ? this.raw.notices : [];
  }

  /**
   * Scrape robots: what the browser saw when it loaded the page (final HTTP
   * status, URL after redirects, title, description, language). Crawl and
   * search pages carry the same object as `page.metadata`.
   */
  get metadata(): PageMetadata | undefined {
    const value = this.raw.data.metadata;
    return Array.isArray(value) ? value[0] : value || undefined;
  }

  /** Failed or cancelled runs: `{ code, message }`; `null` otherwise. */
  get error(): RunError | null {
    return this.raw.error || null;
  }

  /** Failed or cancelled runs: `blocked`, `captcha`, `timeout`, `dns`, `navigation`, `http_error`, `credits`, `aborted` or `internal`. */
  get errorCode(): RunErrorCode | null {
    return this.raw.error?.code ?? null;
  }

  /** The fields shown when printed: run id, status and the outputs the run produced. */
  toJSON(): Record<string, any> {
    return Object.fromEntries(Object.keys(this).map((key) => [key, (this as any)[key]]));
  }

  [inspect.custom](_depth: number, options: any, inspectFn: typeof inspect = inspect): string {
    return inspectFn(this.toJSON(), options);
  }
}
