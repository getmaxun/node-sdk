/**
 * Client-side checks for page options (sent to the server as `scrapeOptions`),
 * mirroring the server's limits so mistakes fail before any request is made.
 */

import { PAGE_OPTION_KEYS, PAGE_OPTION_LIMITS, PageOptions, SCRAPE_PAGE_OPTION_KEYS, ScrapePageOptions } from './types';

const DISALLOWED_HEADERS = ['host', 'content-length', 'cookie'];
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function checkSelectorList(value: unknown, field: string): void {
  const L = PAGE_OPTION_LIMITS;
  if (!Array.isArray(value)) throw new TypeError(`${field} must be an array of CSS selectors.`);
  if (value.length > L.tagsMax) throw new TypeError(`${field} accepts at most ${L.tagsMax} selectors.`);
  value.forEach((entry, i) => {
    if (typeof entry !== 'string' || !entry.trim()) throw new TypeError(`${field}[${i}] must be a non-empty string.`);
    if (entry.length > L.selectorMaxLength) throw new TypeError(`${field}[${i}] must be at most ${L.selectorMaxLength} characters.`);
  });
}

/**
 * Check page options against the server's limits before sending them.
 * `mobile` and the network options are only allowed for scrape robots (`allowMobile`). Throws a
 * TypeError naming the bad field. Returns the options (undefined when empty).
 */
export function checkPageOptions<T extends PageOptions>(
  options: T | undefined | null,
  field = 'pageOptions',
  { allowMobile = false }: { allowMobile?: boolean } = {}
): T | undefined {
  if (options === undefined || options === null) return undefined;
  if (!isPlainObject(options)) {
    throw new TypeError(`${field} must be an object, e.g. { waitFor: 1000, onlyMainContent: false }.`);
  }
  const allowed: string[] = allowMobile ? SCRAPE_PAGE_OPTION_KEYS : PAGE_OPTION_KEYS;
  const unknown = Object.keys(options).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    const scrapeOnly = allowMobile ? [] : unknown.filter((key) => (SCRAPE_PAGE_OPTION_KEYS as string[]).includes(key));
    const hint = scrapeOnly.length ? ` (${scrapeOnly.join(' and ')} ${scrapeOnly.length > 1 ? 'are' : 'is'} only available for scrape robots)` : '';
    throw new TypeError(
      `${field} got unknown option${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}${hint}. Allowed: ${allowed.join(', ')}.`
    );
  }
  const o = options as Record<string, any>;
  const L = PAGE_OPTION_LIMITS;

  for (const key of ['onlyMainContent', 'blockAds', 'mobile']) {
    if (o[key] !== undefined && typeof o[key] !== 'boolean') throw new TypeError(`${field}.${key} must be true or false.`);
  }
  if (o.waitFor !== undefined && (!Number.isInteger(o.waitFor) || o.waitFor < 0 || o.waitFor > L.waitForMax)) {
    throw new TypeError(`${field}.waitFor must be a whole number of milliseconds between 0 and ${L.waitForMax}.`);
  }
  if (o.timeout !== undefined && (!Number.isInteger(o.timeout) || o.timeout < L.timeoutMin || o.timeout > L.timeoutMax)) {
    throw new TypeError(`${field}.timeout must be a whole number of milliseconds between ${L.timeoutMin} and ${L.timeoutMax}.`);
  }
  if (o.waitForSelector !== undefined && (typeof o.waitForSelector !== 'string' || o.waitForSelector.length > L.selectorMaxLength)) {
    throw new TypeError(`${field}.waitForSelector must be a CSS selector of at most ${L.selectorMaxLength} characters.`);
  }
  if (o.includeTags !== undefined) checkSelectorList(o.includeTags, `${field}.includeTags`);
  if (o.excludeTags !== undefined) checkSelectorList(o.excludeTags, `${field}.excludeTags`);

  if (o.networkScrolls !== undefined && (!Number.isInteger(o.networkScrolls) || o.networkScrolls < 0 || o.networkScrolls > L.networkScrollsMax)) {
    throw new TypeError(`${field}.networkScrolls must be a whole number between 0 and ${L.networkScrollsMax}.`);
  }
  if (o.networkUrls !== undefined) {
    if (!Array.isArray(o.networkUrls)) throw new TypeError(`${field}.networkUrls must be an array of URL patterns, e.g. ['*/api/products*'].`);
    if (o.networkUrls.length > L.networkUrlsMax) throw new TypeError(`${field}.networkUrls accepts at most ${L.networkUrlsMax} URL patterns.`);
    o.networkUrls.forEach((pattern: any, i: number) => {
      if (typeof pattern !== 'string' || !pattern.trim()) throw new TypeError(`${field}.networkUrls[${i}] must be a non-empty string.`);
      if (pattern.length > L.networkUrlMaxLength) throw new TypeError(`${field}.networkUrls[${i}] must be at most ${L.networkUrlMaxLength} characters.`);
    });
  }

  if (o.headers !== undefined) {
    if (!isPlainObject(o.headers)) throw new TypeError(`${field}.headers must be an object of header names to string values.`);
    const entries = Object.entries(o.headers);
    if (entries.length > L.headersMax) throw new TypeError(`${field}.headers accepts at most ${L.headersMax} headers.`);
    for (const [name, value] of entries) {
      if (!HEADER_NAME.test(name)) throw new TypeError(`${field}.headers has an invalid header name "${name}".`);
      if (DISALLOWED_HEADERS.includes(name.toLowerCase())) {
        const hint = name.toLowerCase() === 'cookie' ? ' Use pageOptions.cookies instead.' : '';
        throw new TypeError(`${field}.headers cannot set ${name}.${hint}`);
      }
      if (typeof value !== 'string' || value.length > L.headerValueMaxLength || /[\r\n]/.test(value)) {
        throw new TypeError(`${field}.headers.${name} must be a single-line string of at most ${L.headerValueMaxLength} characters.`);
      }
    }
  }

  if (o.cookies !== undefined) {
    if (!Array.isArray(o.cookies)) throw new TypeError(`${field}.cookies must be an array of { name, value, domain?, path? }.`);
    if (o.cookies.length > L.cookiesMax) throw new TypeError(`${field}.cookies accepts at most ${L.cookiesMax} cookies.`);
    o.cookies.forEach((cookie: any, i: number) => {
      const at = `${field}.cookies[${i}]`;
      if (!isPlainObject(cookie)) throw new TypeError(`${at} must be an object with name and value.`);
      if (typeof cookie.name !== 'string' || !cookie.name.trim()) throw new TypeError(`${at}.name must be a non-empty string.`);
      if (typeof cookie.value !== 'string') throw new TypeError(`${at}.value must be a string.`);
      if (cookie.value.length > L.headerValueMaxLength) {
        throw new TypeError(`${at}.value must be at most ${L.headerValueMaxLength} characters.`);
      }
      for (const key of ['domain', 'path']) {
        if (cookie[key] !== undefined && cookie[key] !== null && (typeof cookie[key] !== 'string' || cookie[key].length > 500)) {
          throw new TypeError(`${at}.${key} must be a string.`);
        }
      }
    });
  }

  return Object.keys(options).some((key) => o[key] !== undefined) ? options : undefined;
}

/** `networkUrls` and `networkScrolls` only apply to the 'network' format. */
export function checkNetworkOptions(formats: string[] | undefined, options: ScrapePageOptions | undefined): void {
  if ((formats || []).includes('network')) return;
  const unused = options?.networkUrls?.length ? 'networkUrls' : options?.networkScrolls ? 'networkScrolls' : null;
  if (unused) throw new TypeError(`pageOptions.${unused} only applies with 'network' in formats.`);
}
