/**
 * Run - one run of a robot, as returned by `robot.getRuns()`, `getRun()` and `getLatestRun()`.
 */

import { inspect } from 'util';
import { RunData, RunError, RunErrorCode, RunStatus } from '../types';
import { toIso } from '../utils';
import { RunResult } from './run-result';

const firstContent = (value: any): string | undefined =>
  Array.isArray(value) && value[0] && typeof value[0] === 'object' ? value[0].content || undefined : undefined;

/** The 'json' format is stored as `[{ content: <object|null> }]`; `null` means extraction failed. */
const jsonContent = (value: any): any =>
  Array.isArray(value) && value[0] && typeof value[0] === 'object' && 'content' in value[0] ? value[0].content : undefined;

/**
 * Build a RunResult from a stored run, the same way the server builds the
 * result of `robot.run()`.
 */
export function resultFromRun(raw: RunData, monitored?: boolean): RunResult {
  const output: Record<string, any> = raw.serializableOutput || {};
  const scrape: Record<string, any> = output.scrape || {};

  let listData: any[] = [];
  const scrapeList: any = output.scrapeList;
  if (scrapeList && Array.isArray(scrapeList.scrapeList)) listData = scrapeList.scrapeList;
  else if (Array.isArray(scrapeList)) listData = scrapeList;
  else if (scrapeList && typeof scrapeList === 'object') {
    const first = Object.values(scrapeList)[0];
    listData = Array.isArray(first) ? first : [];
  }

  let crawlData: any[] = [];
  if (Array.isArray(output.crawl)) crawlData = output.crawl;
  else if (output.crawl && typeof output.crawl === 'object') {
    const first = Object.values(output.crawl)[0];
    crawlData = Array.isArray(first) ? first : [];
  }

  const content = (format: string) => firstContent(output[format]) || firstContent(scrape[format]);
  const links: any[] = output.links || scrape.links || [];

  const runError = errorOf(raw);
  const notices = Array.isArray(raw.notices) ? raw.notices : Array.isArray(output._notices) ? output._notices : [];

  return new RunResult({
    runId: raw.runId,
    status: raw.status,
    notices,
    isTruncated: typeof raw.isTruncated === 'boolean'
      ? raw.isTruncated
      : notices.some((notice: any) => notice && notice.truncated === true),
    hasChanges: Boolean(raw.hasChanges),
    changedFormats: output._comparison?.changedFormats || [],
    ...(Array.isArray(output._comparison?.crawlChanges) ? { crawlChanges: output._comparison.crawlChanges } : {}),
    data: {
      textData: output.scrapeSchema || {},
      listData,
      crawlData,
      searchData: output.search || {},
      text: content('text'),
      markdown: content('markdown'),
      html: content('html'),
      rawHtml: content('rawHtml'),
      summary: content('summary'),
      ...(jsonContent(output.json) !== undefined || jsonContent(scrape.json) !== undefined
        ? { json: jsonContent(output.json) ?? jsonContent(scrape.json) ?? null }
        : {}),
      promptResult: firstContent(output.promptResult) ?? null,
      links: links.map((link) => (link && typeof link === 'object' && 'url' in link ? link.url : link)),
      documentData: output.scrapeDoc?.data,
      ...(scrape.metadata || output.metadata ? { metadata: scrape.metadata || output.metadata } : {}),
    },
    ...(runError ? { error: runError } : {}),
    screenshots: Object.values(raw.binaryOutput || {}),
  }, { monitored });
}

/**
 * The run's error as `{ code, message }`: the SDK routes send it as `error`,
 * the v1 API as `error` (message) plus `errorCode`, and the stored run keeps
 * it in `serializableOutput._error`.
 */
export function errorOf(raw: RunData): RunError | null {
  if (!raw) return null;
  const error: any = raw.error;
  if (error && typeof error === 'object' && error.code) return { code: error.code, message: String(error.message || '') };
  const stored: any = raw.serializableOutput?._error;
  if (stored && typeof stored === 'object' && stored.code) return { code: stored.code, message: String(stored.message || '') };
  if (raw.errorCode) return { code: raw.errorCode, message: typeof error === 'string' ? error : '' };
  return null;
}

/** The fields a run shows when printed or serialised. */
export interface RunSummary {
  id: string;
  runId: string;
  robotId: string;
  name: string;
  status: RunStatus;
  startedAt: string | null;
  finishedAt: string | null;
}

/**
 * One run of a robot.
 *
 * Printing it (or `JSON.stringify`) shows only the summary fields. The run's
 * output is in `run.result` (a `RunResult`, like the one `robot.run()`
 * returns), and the raw server record in `run.getData()`.
 */
export class Run implements RunSummary {
  id!: string;
  runId!: string;
  /** The id of the robot this run belongs to (the same as `robot.id`). */
  robotId!: string;
  /** The robot's name. */
  name!: string;
  /** `queued`, `running`, `success`, `failed`, `aborting` or `aborted`. */
  status!: RunStatus;
  /** ISO 8601, UTC. */
  startedAt!: string | null;
  /** ISO 8601, UTC; `null` while the run is still going. */
  finishedAt!: string | null;
  private raw!: RunData;
  private monitored?: boolean;

  /** @param monitored Whether the robot has change monitoring on (decides whether `run.result` shows `hasChanges`). */
  constructor(raw: RunData, monitored?: boolean) {
    Object.defineProperty(this, 'raw', { value: raw || ({} as RunData), enumerable: false, writable: true });
    Object.defineProperty(this, 'monitored', { value: monitored, enumerable: false, writable: true });
    this.id = this.raw.id;
    this.runId = this.raw.runId;
    this.robotId = this.raw.robotMetaId;
    this.name = (this.raw as any).name;
    this.status = this.raw.status;
    this.startedAt = toIso(this.raw.startedAt);
    this.finishedAt = toIso(this.raw.finishedAt);
  }

  /** The run's output, in the same shape `robot.run()` returns. */
  get result(): RunResult {
    return resultFromRun(this.raw, this.monitored);
  }

  get hasChanges(): boolean {
    return Boolean(this.raw.hasChanges);
  }

  /** @deprecated Use `robotId`. */
  get robotMetaId(): string {
    return this.raw.robotMetaId;
  }

  /** @deprecated Use `run.result`, or `run.getData()` for the raw record. */
  get serializableOutput(): RunData['serializableOutput'] {
    return this.raw.serializableOutput;
  }

  /** @deprecated Use `run.result.screenshots`, or `run.getData()` for the raw record. */
  get binaryOutput(): RunData['binaryOutput'] {
    return this.raw.binaryOutput;
  }

  /** Failed or cancelled runs: the error message. See `runError` / `errorCode` for the code. */
  get error(): string | undefined {
    const error: any = this.raw.error;
    if (error && typeof error === 'object') return error.message || undefined;
    return error || undefined;
  }

  /** Failed or cancelled runs: `{ code, message }`; `null` for runs that did not fail. */
  get runError(): RunError | null {
    return errorOf(this.raw);
  }

  /** Failed or cancelled runs: `blocked`, `captcha`, `timeout`, `dns`, `navigation`, `http_error`, `credits`, `aborted` or `internal`. */
  get errorCode(): RunErrorCode | null {
    return errorOf(this.raw)?.code ?? null;
  }

  /** The raw run record returned by the server. */
  getData(): RunData {
    return this.raw;
  }

  toJSON(): RunSummary {
    return {
      id: this.id,
      runId: this.runId,
      robotId: this.robotId,
      name: this.name,
      status: this.status,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
    };
  }

  toString(): string {
    return `Run(id=${this.id}, runId=${this.runId}, status=${this.status})`;
  }

  [inspect.custom](_depth: number, options: any, inspectFn: typeof inspect = inspect): string {
    return inspectFn(this.toJSON(), options);
  }
}
