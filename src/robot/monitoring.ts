/**
 * Change monitoring for crawl robots, done in the SDK.
 *
 * The Maxun server compares runs for scrape and extract robots, but not for
 * crawl robots. For those, the SDK compares a run with the previous successful
 * run itself, page by page, and returns the result in the same shape the server
 * uses for the other robot types. If a run already carries the server's own
 * comparison (`_comparison` in its output), the SDK leaves it alone.
 */

import { diffLines } from 'diff';
import { ChangedPages, CrawlPageChange, RunData as Run, RunDiffResult } from '../types';

const COMPARABLE_FORMATS = ['text', 'markdown', 'html'] as const;

const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();

/** Pages from a run's `crawl` output (a list, or an object of lists). */
export function crawlPages(crawlOutput: unknown): any[] {
  if (Array.isArray(crawlOutput)) return crawlOutput.filter((p) => p && typeof p === 'object');
  if (crawlOutput && typeof crawlOutput === 'object') {
    return Object.values(crawlOutput as Record<string, unknown>)
      .filter(Array.isArray)
      .flat()
      .filter((p: any) => p && typeof p === 'object');
  }
  return [];
}

const pageUrl = (page: any): string => String(page?.metadata?.url || page?.url || '');

function byUrl(pages: any[]): Map<string, any> {
  const map = new Map<string, any>();
  for (const page of pages) {
    const url = pageUrl(page);
    if (!page.error || !map.has(url)) map.set(url, page);
  }
  return map;
}

function documentFor(pages: Map<string, any>, format: string): string {
  return [...pages.keys()]
    .sort()
    .filter((url) => typeof pages.get(url)[format] === 'string')
    .map((url) => `## ${url}\n${String(pages.get(url)[format]).trimEnd()}\n`)
    .join('\n');
}

/** A failed page tells us nothing about its content or whether it was removed. */
export function compareCrawl(runs: Run[], runId: string, current: any[]) {
  const index = runs.findIndex((r) => r.runId === runId);
  const older = runs.slice(index + 1).filter((r) => r.status === 'success' && r.runId !== runId);
  if (!older.length) return null;

  const prev = byUrl(crawlPages(older[0].serializableOutput?.crawl));
  const cur = byUrl(current);
  // Formats come from every page this run loaded, even one left out below for lack of a baseline.
  const loaded = [...cur.values()].filter((p) => !p.error);
  const formats = COMPARABLE_FORMATS.filter((format) => loaded.some((p) => typeof p[format] === 'string'));
  for (const [url, page] of cur) {
    if (page.error) {
      cur.delete(url);
      prev.delete(url);
    }
  }

  // Look back only across consecutive failures. Absence is a known state too.
  const unknown = new Set([...prev.keys()].filter((url) => prev.get(url).error));
  for (let i = 1; unknown.size && i < older.length; i++) {
    const snapshot = byUrl(crawlPages(older[i].serializableOutput?.crawl));
    for (const url of unknown) {
      const page = snapshot.get(url);
      if (page?.error) continue;
      if (page) prev.set(url, page);
      else prev.delete(url);
      unknown.delete(url);
    }
  }
  for (const url of unknown) {
    prev.delete(url);
    cur.delete(url);
  }

  const removed = [...prev.keys()].filter((url) => !cur.has(url)).sort();
  const changedFormats = formats.filter(
    (format) => normalize(documentFor(prev, format)) !== normalize(documentFor(cur, format))
  );
  const shared = [...cur.keys()].filter((url) => prev.has(url)).sort();
  return {
    previousRunId: older[0].runId,
    prev,
    cur,
    changedFormats,
    pages: {
      added: [...cur.keys()].filter((url) => !prev.has(url)).sort(),
      removed,
      changed: shared.filter((url) =>
        formats.some(
          (format) => normalize(String(prev.get(url)[format] ?? '')) !== normalize(String(cur.get(url)[format] ?? ''))
        )
      ),
    },
  };
}

/** A diff shaped like the server's `/runs/:id/diff` response, plus `pages`. */
export function crawlDiff(
  runs: Run[],
  current: Run,
  format?: string
): RunDiffResult {
  const { runId } = current;
  const comparison = current.status === 'success'
    ? compareCrawl(runs, runId, crawlPages(current.serializableOutput?.crawl))
    : null;
  if (!comparison) {
    return {
      runId,
      previousRunId: null,
      hasChanges: false,
      changedFormats: [],
      diffs: [],
      pages: { added: [], removed: [], changed: [] },
    };
  }
  const { previousRunId, prev, cur, changedFormats, pages } = comparison;
  return {
    runId,
    previousRunId,
    hasChanges: changedFormats.length > 0,
    changedFormats,
    diffs: changedFormats
      .filter((f) => !format || f === format)
      .map((f) => ({
        format: f,
        changes: diffLines(documentFor(prev, f), documentFor(cur, f)).map(({ value, added, removed }) => ({
          value,
          added: Boolean(added),
          removed: Boolean(removed),
        })),
      })),
    pages,
  };
}

/** Turn Maxun Cloud's per-page changes into `{ added, removed, changed }` URL lists. */
export function changedPagesFrom(changes: CrawlPageChange[]): ChangedPages {
  const pages: ChangedPages = { added: [], removed: [], changed: [] };
  for (const change of changes) {
    if (!change || typeof change.url !== 'string') continue;
    const list = change.status === 'added' ? pages.added : change.status === 'removed' ? pages.removed : pages.changed;
    if (!list.includes(change.url)) list.push(change.url);
  }
  return pages;
}
