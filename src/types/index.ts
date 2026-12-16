/**
 * Unified type definitions for Maxun SDK
 */

// ======================
// Core Types
// ======================

export type RobotType = 'extract' | 'scrape' | 'crawl' | 'search' | 'doc-extract' | 'doc-parse';
export type RobotMode = 'normal' | 'bulk';
/**
 * Output formats. `'json'` (Maxun Cloud only) returns structured data shaped by
 * `jsonOptions` (a prompt and/or a JSON Schema) in `result.json` and in each
 * crawl or search page's `json`.
 */
export type Format = 'markdown' | 'html' | 'rawHtml' | 'text' | 'links' | 'summary' | 'json' | 'screenshot-visible' | 'screenshot-fullpage';
export type DocumentFormat = 'markdown' | 'html' | 'links' | 'summary';
export type RunStatus = 'running' | 'queued' | 'success' | 'failed' | 'aborting' | 'aborted';
export type TimeUnit = 'MINUTES' | 'HOURS' | 'DAYS' | 'WEEKS' | 'MONTHS';
export type Weekday = 'SUNDAY' | 'MONDAY' | 'TUESDAY' | 'WEDNESDAY' | 'THURSDAY' | 'FRIDAY' | 'SATURDAY';
export type CrawlMode = 'domain' | 'subdomain' | 'path';
export type WebhookEvent = 'run_completed' | 'run_failed';
export type PaginationType = 'scrollDown' | 'scrollUp' | 'clickNext' | 'clickLoadMore' | 'none';

export const SCRAPE_FORMATS: Format[] = [
  'markdown', 'html', 'rawHtml', 'text', 'links', 'summary', 'json', 'screenshot-visible', 'screenshot-fullpage',
];
export const DOCUMENT_FORMATS: DocumentFormat[] = ['markdown', 'html', 'links', 'summary'];
export const WEBHOOK_EVENTS: WebhookEvent[] = ['run_completed', 'run_failed'];
/** Maxun Cloud. Self-hosted users set `baseUrl` or MAXUN_BASE_URL. */
export const DEFAULT_BASE_URL = 'https://app.maxun.dev/api/sdk/';
/**
 * Hosts treated as Maxun Cloud: the official API host
 * (`app.maxun.dev`) and any other `*.maxun.dev` host.
 */
export const CLOUD_HOST_SUFFIX = 'maxun.dev';

// ======================
// Page options
// ======================

/** A cookie to set before the page loads. `domain` defaults to the target URL's host. */
export interface PageCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
}

/**
 * How each page is loaded and cleaned. Sent to the server as `scrapeOptions`.
 * Everything is optional; leaving it out keeps the default behaviour.
 *
 * Server limits (checked by the SDK before sending): `waitFor` 0-60000 ms,
 * `timeout` 1000-120000 ms (default 30000), `waitForSelector` and each
 * include/exclude selector at most 500 characters, at most 50 selectors per
 * list, at most 50 headers (values up to 4096 characters; Host,
 * Content-Length and Cookie are not allowed, use `cookies`), at most 100 cookies.
 */
export interface PageOptions {
  /** Keep only the page's main content (default true). false keeps headers, navs and footers. */
  onlyMainContent?: boolean;
  /** Extra milliseconds to wait after the page is ready (0-60000). */
  waitFor?: number;
  /** CSS selector to wait for before capturing (at most 500 characters). */
  waitForSelector?: string;
  /** Navigation timeout in milliseconds (1000-120000, default 30000). */
  timeout?: number;
  /** CSS selectors; when given, only these elements are kept for html/markdown. */
  includeTags?: string[];
  /** CSS selectors to remove before producing html/markdown. */
  excludeTags?: string[];
  /** Extra HTTP headers. Host, Content-Length and Cookie are not allowed. */
  headers?: Record<string, string>;
  /** Cookies to set before loading the page. */
  cookies?: PageCookie[];
  /** Block requests to common ad and tracker hosts. */
  blockAds?: boolean;
  /**
   * Maxun Cloud only. Parse a URL that turns out to be a PDF into the
   * requested formats instead of skipping it. On by default for scrape and
   * search; off by default for crawls (set `true` to parse linked PDFs).
   * Each parsed PDF page costs 1 credit.
   */
  parsePdf?: boolean;
  /** Maxun Cloud only. Parse at most this many pages of each PDF (1-500, default 50). */
  maxPdfPages?: number;
}

/** Page options for a single-page scrape: everything in `PageOptions`, plus `mobile`. */
export interface ScrapePageOptions extends PageOptions {
  /** Load the page with a mobile viewport (390x844) and a mobile user agent. */
  mobile?: boolean;
}

/** Keys allowed in `PageOptions` (crawl and search). */
export const PAGE_OPTION_KEYS: Array<keyof PageOptions> = [
  'onlyMainContent', 'waitFor', 'waitForSelector', 'timeout', 'includeTags', 'excludeTags',
  'headers', 'cookies', 'blockAds', 'parsePdf', 'maxPdfPages',
];
/** Page options that only Maxun Cloud supports. */
export const CLOUD_PAGE_OPTION_KEYS: Array<keyof PageOptions> = ['parsePdf', 'maxPdfPages'];
/** Keys allowed in `ScrapePageOptions` (scrape). */
export const SCRAPE_PAGE_OPTION_KEYS: Array<keyof ScrapePageOptions> = [...PAGE_OPTION_KEYS, 'mobile'];

/** Server-side limits for page options. */
export const PAGE_OPTION_LIMITS = {
  waitForMax: 60000,
  timeoutMin: 1000,
  timeoutMax: 120000,
  selectorMaxLength: 500,
  tagsMax: 50,
  headersMax: 50,
  headerValueMaxLength: 4096,
  cookiesMax: 100,
  maxPdfPagesMin: 1,
  maxPdfPagesMax: 500,
};

/**
 * Maxun Cloud only. Settings for the `'json'` format: what to extract from each
 * page. Give a `prompt`, a `schema`, or both.
 *
 * - `prompt`: what to extract, in plain English (at most 5,000 characters).
 * - `schema`: a JSON Schema whose top level is an object (see `JsonSchema` for
 *   the supported keywords; at most 32 KB, 6 levels deep and 200 properties).
 *   A Zod schema is converted for you when `zod` (v4 schemas) or
 *   `zod-to-json-schema` (v3 schemas) is installed.
 *
 * With only a prompt, Maxun infers one schema for the whole run, so every
 * crawl or search page returns the same keys. Each page with a `json` result
 * costs 4 credits on top of the page itself.
 */
export interface JsonOptions {
  prompt?: string;
  schema?: JsonSchema | Record<string, any> | ZodLike;
}

/** A Zod schema (v3 or v4), detected at run time; Zod is not a dependency of the SDK. */
export interface ZodLike {
  safeParse: (...args: any[]) => any;
  [key: string]: any;
}

/** Server-side limits for `jsonOptions`. */
export const JSON_OPTIONS_LIMITS = {
  promptMaxLength: 5000,
  schemaMaxBytes: 32 * 1024,
};

/** Why an extraction stopped. */
export type ExtractionStopReason =
  | 'limit_reached'
  | 'no_more_pages'
  | 'max_iterations'
  | 'time_limit'
  | 'no_progress'
  | 'error'
  | 'page_limit_default_applied'
  /** The page answered with HTTP status 400 or higher; whatever content it returned is kept. */
  | 'http_error'
  /** The document or page was too long for the model; the LLM saw a truncated copy. */
  | 'context_truncated'
  /** Maxun Cloud: the `json` format failed on some pages; those pages have `json: null` and a `warning`. */
  | 'json_extraction_failed'
  /** Maxun Cloud: a PDF had more pages than `maxPdfPages` (or the OCR limit); only the first pages were parsed. */
  | 'pdf_truncated';

/** Why a run failed or was cancelled. */
export type RunErrorCode =
  | 'blocked'
  | 'captcha'
  | 'timeout'
  | 'dns'
  | 'navigation'
  | 'http_error'
  | 'credits'
  | 'aborted'
  | 'internal';

/** The machine-readable error of a failed or cancelled run. */
export interface RunError {
  code: RunErrorCode;
  message: string;
}

/**
 * What the browser saw when it loaded a page: the final HTTP status, the URL
 * after redirects and the page's title, description and language. Present on
 * scrape output (`result.metadata`) and on each crawl and search page.
 */
export interface PageMetadata {
  statusCode: number | null;
  finalUrl: string;
  title: string | null;
  description: string | null;
  language: string | null;
  /** Maxun Cloud: the response's content type, e.g. `'application/pdf'` for a parsed PDF. */
  contentType?: string;
  /** Maxun Cloud, PDFs: pages parsed (and billed). */
  numPages?: number;
  /** Maxun Cloud, PDFs: pages in the document, present only when more than `numPages` (cut off by `maxPdfPages`). */
  totalPages?: number;
  /** Maxun Cloud, PDFs: true when the PDF had no text layer and was read with OCR. */
  pdfOcr?: boolean;
  /** Maxun Cloud, PDFs: the document's author, when it names one. */
  author?: string;
  /** Maxun Cloud, scrape robots: set when something degraded but content was kept (e.g. a PDF was cut off). */
  warning?: string;
  /** Maxun Cloud, crawl and search pages: credits this page cost (PDF pages plus the `json` surcharge). */
  creditsUsed?: number;
  [key: string]: any;
}

/**
 * Why a crawl page or search result has no content. The PDF codes are Maxun
 * Cloud only; `NOT_A_PAGE` is a skipped file link (or a PDF with `parsePdf: false`).
 */
export type PageErrorCode =
  | 'PDF_TOO_LARGE'
  | 'PDF_DOWNLOAD_FAILED'
  | 'URL_NOT_ALLOWED'
  | 'NOT_A_PDF'
  | 'PDF_PARSE_FAILED'
  | 'PDF_ENCRYPTED'
  | 'NOT_A_PAGE'
  | 'ROBOTS_DISALLOWED'
  | (string & {});

/** One crawled page or scraped search result: the requested formats plus metadata. */
export interface PageResult {
  url?: string;
  markdown?: string;
  html?: string;
  rawHtml?: string;
  text?: string;
  links?: string[];
  summary?: string;
  /** Maxun Cloud, the `'json'` format: the extracted data, or `null` when extraction failed (see `warning`). */
  json?: any;
  /** Maxun Cloud: set when something degraded but content was kept, e.g. JSON extraction failed or a PDF was cut off. */
  warning?: string;
  metadata?: PageMetadata;
  error?: string;
  errorCode?: PageErrorCode;
  [key: string]: any;
}
/**
 * A JSON Schema (draft-07 subset) for LLM extraction. The server accepts
 * `type`, `properties`, `items`, `required`, `enum`, `description`, `title`,
 * `format`, `additionalProperties` (boolean) and `$schema`; `$ref`,
 * combinators and conditionals are rejected. At most 32 KB, 6 levels deep and
 * 200 properties.
 */
export interface JsonSchema {
  $schema?: string;
  type?: 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array' | 'null' | Array<'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array' | 'null'>;
  title?: string;
  description?: string;
  format?: string;
  enum?: Array<string | number | boolean | null>;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  additionalProperties?: boolean;
}

/**
 * Why a list, crawl, search or scrape extraction stopped. `truncated` is true
 * when it stopped before the source was exhausted for a reason other than
 * your own limit.
 */
export interface ExtractionNotice {
  action: 'scrapeList' | 'crawl' | 'search' | 'scrape';
  stopReason: ExtractionStopReason;
  truncated: boolean;
  itemsCollected: number;
  /** Name of the list, when known. */
  listKey?: string;
  detail?: string;
  /** Maxun Cloud: the page error code when a scrape failed (e.g. `PDF_TOO_LARGE`). */
  errorCode?: PageErrorCode;
}

/**
 * LLM settings. Self-hosted Maxun only: Maxun Cloud manages its own model and
 * rejects requests that set any of these.
 */
export interface LlmOptions {
  llmProvider?: LLMProvider;
  llmModel?: string;
  llmApiKey?: string;
  llmBaseUrl?: string;
}

export interface RobotMeta extends LlmOptions {
  name: string;
  id: string;
  type?: RobotType;
  robotType?: RobotType;
  mode?: RobotMode;
  url?: string;
  formats?: Format[];
  subscriptionLevel?: number;
  smartQueries?: string;
  promptInstructions?: string;
  monitor?: boolean;
  compareRuns?: boolean;
  /** Scrape robots: page options (see `ScrapePageOptions`). null clears them on update. */
  scrapeOptions?: ScrapePageOptions | null;
  /** Scrape robots with the 'json' format (Maxun Cloud): what to extract. */
  jsonOptions?: JsonOptions;
  [key: string]: any;
}

export interface Where {
  url?: string;
  cookies?: Array<{ name: string; value: string; domain?: string }>;
  [key: string]: any;
}

export interface What {
  action: string;
  args?: any[];
  name?: string;
  actionId?: string;
}

export interface WhereWhatPair {
  id?: string;
  where: Where;
  what: What[];
}

export type Workflow = WhereWhatPair[];

export interface WorkflowFile {
  meta?: RobotMeta;
  workflow: Workflow;
}

export interface RobotData {
  id: string;
  userId?: number;
  recording_meta: RobotMeta;
  recording: {
    meta?: RobotMeta;
    workflow: Workflow;
    outputFormats?: DocumentFormat[];
    [key: string]: any;
  };
  google_sheet_email?: string | null;
  google_sheet_name?: string | null;
  airtable_base_id?: string | null;
  airtable_table_name?: string | null;
  schedule?: ScheduleConfig | null;
  webhooks?: StoredWebhook[] | null;
  proxy_url?: string | null;
  proxy_username?: string | null;
  proxy_password?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Coordinates of a single list limit within a robot's workflow,
 * plus the new value to set.
 */
export interface ListLimitUpdate {
  pairIndex: number;
  actionIndex: number;
  argIndex: number;
  limit: number;
}

/** A run record as the server stores it. `robot.getRuns()` returns `Run` objects built from these. */
export interface RunData {
  id: string;
  status: RunStatus;
  robotMetaId: string;
  robotId?: string;
  name?: string;
  runId: string;
  startedAt: string;
  finishedAt: string | null;
  hasChanges?: boolean;
  serializableOutput?: {
    scrapeSchema?: Record<string, any>;
    scrapeList?: Record<string, any>[];
    [key: string]: any;
  };
  binaryOutput?: Record<string, string>;
  /** Failed or cancelled runs: `{ code, message }` from the SDK run routes (older servers send the message string). */
  error?: string | RunError | null;
  /** Failed or cancelled runs: the error code (v1 API shape). */
  errorCode?: RunErrorCode | null;
  /** Extraction notices, when the server returns them on the run (otherwise read from `serializableOutput._notices`). */
  notices?: ExtractionNotice[];
  isTruncated?: boolean;
}

/**
 * When a robot runs on its own.
 *
 * `atTimeStart` ("HH:MM") is the time of day for DAYS/WEEKS/MONTHS schedules
 * (for HOURS only its minutes are used), `startFrom` the weekday for WEEKS and
 * `dayOfMonth` the day for MONTHS. `timezone` defaults to "UTC".
 * `cronExpression`, `lastRunAt` and `nextRunAt` are set by the server.
 */
export interface ScheduleConfig {
  runEvery: number;
  runEveryUnit: TimeUnit;
  timezone?: string;
  startFrom?: Weekday;
  dayOfMonth?: number;
  atTimeStart?: string;
  atTimeEnd?: string;
  cronExpression?: string;
  lastRunAt?: string;
  nextRunAt?: string;
}

/**
 * A URL Maxun POSTs to when a run finishes.
 *
 * `events` defaults to both `run_completed` and `run_failed`. `retryAttempts`
 * (default 3), `retryDelay` (seconds, default 5, doubled per retry) and
 * `timeout` (seconds, default 30) control delivery.
 */
export interface WebhookConfig {
  url: string;
  events?: Array<WebhookEvent | string>;
  /** Not supported by the server; ignored with a warning. */
  headers?: Record<string, string>;
  retryAttempts?: number;
  retryDelay?: number;
  timeout?: number;
}

/** A webhook as stored on the robot. */
export interface StoredWebhook {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  createdAt: string;
  updatedAt: string;
  lastCalledAt?: string | null;
  retryAttempts?: number;
  retryDelay?: number;
  timeout?: number;
}

/**
 * Connection settings. Anything left out is read from the environment:
 * `MAXUN_API_KEY`, `MAXUN_BASE_URL` and `MAXUN_TEAM_ID`.
 */
export interface Config {
  apiKey?: string;
  /** Defaults to Maxun Cloud (`https://app.maxun.dev/api/sdk/`). Set it for self-hosted Maxun. */
  baseUrl?: string;
  teamId?: string;
  /** Milliseconds for ordinary API calls (default 30000). Runs have no timeout unless you pass one to `run()`. */
  timeout?: number;
}

export interface ApiResponse<T> {
  data?: T;
  error?: string;
  message?: string;
  existing?: boolean;
}

/** The raw shape of a run result. `robot.run()` returns a `RunResult`, which has these fields plus shortcuts. */
export interface RunResultData {
  data: {
    textData?: Record<string, any>;
    listData?: Record<string, any>[];
    /** Crawl robots: one entry per page. */
    crawlData?: PageResult[];
    searchData?: Record<string, any>;
    text?: string;
    markdown?: string;
    html?: string;
    /** Scrape robots with the 'rawHtml' format: the page HTML without any cleaning. */
    rawHtml?: string;
    links?: string[];
    summary?: string;
    /** Scrape robots with the 'json' format (Maxun Cloud): the extracted data, or `null` when extraction failed. */
    json?: any;
    promptResult?: string | null;
    documentData?: any;
    binaryOutput?: Record<string, string>;
    /** Scrape robots: what the browser saw when it loaded the page. */
    metadata?: PageMetadata | PageMetadata[];
  };
  screenshots?: Array<string | { data: string; mimeType: string }>;
  status: RunStatus;
  runId: string;
  hasChanges?: boolean;
  changedFormats?: string[];
  changedPages?: ChangedPages;
  /** Maxun Cloud, monitored crawl and search robots: each page or result that was added, removed or modified. */
  crawlChanges?: CrawlPageChange[];
  /** True when at least one extraction stopped before the source was exhausted (see `notices`). */
  isTruncated?: boolean;
  /** Why each list, crawl or search extraction stopped. */
  notices?: ExtractionNotice[];
  /** Failed or cancelled runs: why. */
  error?: RunError | null;
}

/**
 * One page (crawl) or result (search) that changed since the previous run, as
 * Maxun Cloud reports it on monitored crawl and search runs. `group` names the
 * crawl or search the page belongs to; `changedFields` lists what differs on a
 * `modified` page (`title`, `markdown`, `statusCode`, ...).
 */
export interface CrawlPageChange {
  group?: string;
  url: string;
  status: 'added' | 'removed' | 'modified';
  changedFields: string[];
}

export interface ChangedPages {
  added: string[];
  removed: string[];
  changed: string[];
}

export interface RunDiffChange {
  value: string;
  added: boolean;
  removed: boolean;
}

export interface RunFormatDiff {
  format: string;
  changes: RunDiffChange[];
}

export interface RunDiffResult {
  runId: string;
  previousRunId: string | null;
  hasChanges: boolean;
  changedFormats: string[];
  diffs: RunFormatDiff[];
  /** Crawl robots only: page URLs that were added, removed or changed. */
  pages?: ChangedPages;
}

/**
 * Options for one `robot.run()`.
 */
export interface ExecutionOptions {
  /** Output formats for this run only (defaults to the robot's). */
  formats?: Format[];
  /**
   * Maxun Cloud only: JSON extraction settings for this run only, replacing the
   * robot's stored `jsonOptions` (scrape, crawl and search robots).
   */
  jsonOptions?: JsonOptions;
  /** A question for the LLM about the page, this run only (scrape robots). */
  smartQueries?: string;
  /** Document robots only, Maxun Cloud only: run on the document at this public http(s) URL instead of the stored one (this run only). */
  documentUrl?: string;
  /** Milliseconds to wait. By default waits until the run finishes. */
  timeout?: number;
  /** @deprecated Never used by the server; ignored with a warning. */
  params?: Record<string, any>;
  /** @deprecated Never used by the server; use `robot.addWebhook()`. */
  webhook?: WebhookConfig;
  /** @deprecated `run()` always waits for completion. */
  waitForCompletion?: boolean;
}

// ======================
// Errors
// ======================

/** Base class for every error the SDK raises about an API call. */
export class MaxunError extends Error {
  constructor(
    message: string,
    public statusCode?: number,
    public details?: any
  ) {
    super(message);
    this.name = 'MaxunError';
  }
}

/** The API key is missing, invalid or not allowed to do this (401/403). */
export class AuthenticationError extends MaxunError {
  constructor(message: string, statusCode?: number, details?: any) {
    super(message, statusCode, details);
    this.name = 'AuthenticationError';
  }
}

/** The robot or run does not exist (404). */
export class NotFoundError extends MaxunError {
  constructor(message: string, statusCode?: number, details?: any) {
    super(message, statusCode, details);
    this.name = 'NotFoundError';
  }
}

/** A robot with this name already exists with a different configuration (409). */
export class ConflictError extends MaxunError {
  constructor(message: string, statusCode?: number, details?: any) {
    super(message, statusCode, details);
    this.name = 'ConflictError';
  }
}

/** The server rejected the request's input (400). */
export class ValidationError extends MaxunError {
  constructor(message: string, statusCode?: number, details?: any) {
    super(message, statusCode, details);
    this.name = 'ValidationError';
  }
}

/** The robot ran but the run failed or was aborted. */
export class RunFailedError extends MaxunError {
  /** Why the run failed (`blocked`, `captcha`, `timeout`, ...), when the server classified it. */
  code: RunErrorCode | null;
  /** The ended run, `{ runId, status, error: { code, message } }`, when the server returned it. */
  run: { runId: string; status: RunStatus; error: RunError | null } | null;

  constructor(message: string, statusCode?: number, details?: any) {
    super(message, statusCode, details);
    this.name = 'RunFailedError';
    const run = details && typeof details === 'object' && details.run && typeof details.run === 'object' ? details.run : null;
    this.run = run;
    this.code = (details && typeof details === 'object' && details.code) || run?.error?.code || null;
  }
}

/**
 * A Maxun Cloud only feature was used against a self-hosted server. Thrown
 * before any request is made. `feature` names it. The client uses Maxun
 * Cloud when `baseUrl` is left at its default (or is any `maxun.dev` host).
 */
export class CloudOnlyError extends MaxunError {
  feature: string;

  constructor(feature: string) {
    super(
      `${feature} is available on Maxun Cloud only, and this client points at a self-hosted server. ` +
        'Maxun Cloud is used when baseUrl is left unset (https://app.maxun.dev/api/sdk/).'
    );
    this.name = 'CloudOnlyError';
    this.feature = feature;
  }
}

// ======================
// Extract-specific Types
// ======================

export interface ExtractFields {
  [fieldName: string]: string;
}

/**
 * A repeated element to capture as a list. Fields inside each item are detected
 * automatically. `maxItems` defaults to 100. Leave `pagination` out to let
 * Maxun detect it, or use `{ type: 'none' }` to read only the first page.
 */
export interface ExtractListConfig {
  selector: string;
  pagination?: PaginationConfig;
  maxItems?: number;
}

export interface PaginationConfig {
  type: PaginationType;
  selector?: string | null;
}

/**
 * LLM Provider Configuration
 */

export type LLMProvider = 'anthropic' | 'openai' | 'ollama';

export interface LLMConfig {
  provider: LLMProvider;
  apiKey?: string;        // For cloud providers (Anthropic, OpenAI)
  baseUrl?: string;       // For custom endpoints (Ollama, custom OpenAI)
  model?: string;         // Model name
  temperature?: number;   // 0-1, creativity level
  maxTokens?: number;     // Max response tokens
}

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMResponse {
  content: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

// ======================
// Crawl-specific Types
// ======================

/**
 * Which pages a crawl visits. Defaults: `mode: 'domain'`, `limit: 50` pages,
 * `maxDepth: 3`, `useSitemap`, `followLinks` and `respectRobots` all true.
 */
export interface CrawlConfig {
  mode?: CrawlMode;
  includePaths?: string[];
  excludePaths?: string[];
  limit?: number;
  maxDepth?: number;
  respectRobots?: boolean;
  useSitemap?: boolean;
  followLinks?: boolean;
  /** Also follow links to other domains (still bounded by `limit`, `maxDepth` and robots.txt). Default false. */
  allowExternalLinks?: boolean;
  /** Treat URLs that differ only in their query string as the same page. Default false. */
  ignoreQueryParameters?: boolean;
  /**
   * Pages crawled in parallel, 1-10 (server default 3). Runs use at most your
   * plan's limit (None 1, Trial 2, Pay as you go 3, Starter 3, Growth 5, Pro 8,
   * Elite 10); higher values are lowered, not rejected.
   */
  concurrency?: number;
  /** How every crawled page is loaded and cleaned. Sent as `crawlConfig.scrapeOptions`. */
  pageOptions?: PageOptions;
}

export const DEFAULT_CRAWL_CONFIG: Required<Omit<CrawlConfig, 'includePaths' | 'excludePaths' | 'pageOptions' | 'allowExternalLinks' | 'ignoreQueryParameters' | 'concurrency'>> = {
  mode: 'domain',
  limit: 50,
  maxDepth: 3,
  respectRobots: true,
  useSitemap: true,
  followLinks: true,
};

export interface CrawlOptions extends LlmOptions {
  name?: string;
  crawlConfig: CrawlConfig;
  formats?: Format[];
  /** Maxun Cloud only: settings for the 'json' format, sent as `crawlConfig.jsonOptions`. */
  jsonOptions?: JsonOptions;
}

export type SearchMode = 'discover' | 'scrape';
export type SearchProvider = 'duckduckgo';
export type SearchTimeRange = 'day' | 'week' | 'month' | 'year';

/**
 * Search filters. `country` is an ISO 3166-1 alpha-2 code ("us", "de", "gb")
 * and `lang` an ISO 639-1 code ("en", "de"); both are sent lowercase.
 * `country` and `lang` are Maxun Cloud only.
 */
export interface SearchFilters {
  timeRange?: SearchTimeRange;
  country?: string;
  lang?: string;
}

/**
 * A web search (DuckDuckGo). `mode: 'discover'` (default) returns titles, URLs
 * and snippets; `mode: 'scrape'` also scrapes every result. `limit`
 * defaults to 10 (the server caps it at 100). `timeRange`, `country` and
 * `lang` are shortcuts for the same keys in `filters`. `pageOptions` (scrape
 * mode) is sent as `searchConfig.scrapeOptions`.
 */
export interface SearchConfig {
  query: string;
  mode?: SearchMode;
  provider?: SearchProvider;
  filters?: SearchFilters;
  limit?: number;
  timeRange?: SearchTimeRange;
  country?: string;
  lang?: string;
  pageOptions?: PageOptions;
  /**
   * Scrape mode: result pages scraped in parallel, 1-10 (server default 3).
   * Runs use at most your plan's limit; higher values are lowered, not rejected.
   * Maxun Cloud only.
   */
  concurrency?: number;
}

export interface SearchOptions extends LlmOptions {
  name?: string;
  searchConfig: SearchConfig;
  formats?: Format[];
  /** Maxun Cloud only: settings for the 'json' format, sent as `searchConfig.jsonOptions`. */
  jsonOptions?: JsonOptions;
  /** Maxun Cloud only: compare every run with the previous one (sent as `compareRuns`). */
  monitor?: boolean;
}
