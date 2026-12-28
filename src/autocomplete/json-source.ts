// `jsonSource()`: suggestions from a JSON endpoint, or from a static JSON file filtered here. What it guards against, each
// with a test (docs/adr/0011-autocomplete.md, "Threat model of jsonSource"):
//
// - the query, which is whatever was typed, sending the request elsewhere: it is percent-encoded, a template takes it in the
//   path, the query string or the fragment only, and a query that would still change the path (`..`) sends no request;
// - a URL that is no request to a server (`javascript:`, `data:`, `blob:`, `file:`): `http:` and `https:` only;
// - a response that is too large (read as a stream, cut past `maxBytes`), an error page or anything but JSON;
// - data that would reach the prototypes or carry more than a suggestion: `JSON.parse()`, own properties only, and a
//   suggestion built of four strings; no object of the response is copied or merged.
//
// What the list shows is checked again by the plugin and by `<ds-suggestions>` (text as text, image URLs). The URL function,
// `map`, `items` and `fetch` are code of the application, and trusted as such.

import type { DataProvider, JsonSourceOptions, SearchOptions, Suggestion } from '../core';
import { staticSource } from './static-source';

/** The longest response read, in bytes. */
export const MAX_BYTES = 1_000_000;
/** How long a request may take, in milliseconds. */
export const TIMEOUT = 30_000;
/** The media types of JSON: `application/json`, `text/json`, and the types with the `+json` suffix. */
const JSON_TYPE = /^\s*(?:application|text)\/(?:[\w.!#$&^-]+\+)?json\s*(?:;|$)/i;
const PLACEHOLDER = /\{(query|limit)\}/g;
/** Stands for the query while a template is checked: what a URL parser keeps as it is, in small letters as a host is. */
const PROBE = 'kmqueryprobe';
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
/** Where a template is checked without a page (a server that renders one): the page checks it again at each request. */
const NO_PAGE = 'http://localhost/';

/**
 * A query as a URL component writes it: `encodeURIComponent()`, and `!'()*` too, which a URL parser would rewrite in some
 * places. A lone half of a character (what was read may cut one) becomes U+FFFD.
 */
export const encodeQuery = (query: string): string =>
  encodeURIComponent(query.replace(LONE_SURROGATE, '\uFFFD')).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

/** An `http:` or `https:` URL, resolved against the page; a `TypeError` for anything else. */
const resolveUrl = (url: unknown, base: string | undefined): URL => {
  let resolved: URL;
  try {
    resolved = new URL(url as string, base);
  } catch {
    throw new TypeError(`jsonSource(): "${String(url)}" is not a URL`);
  }
  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') throw new TypeError(`jsonSource(): the URL must be an http: or https: one, not "${resolved.protocol}"`);
  return resolved;
};

const pageBase = (): string | undefined => (typeof document !== 'undefined' && document.baseURI) || undefined;

const fill = (template: string, query: string, limit: number): string => template.replace(PLACEHOLDER, (_match, name: string) => (name === 'query' ? query : String(limit)));

/**
 * The URL of a template for an encoded query, or `undefined` when the query would change the path (a segment `.` or `..`,
 * alone or with what the template has around it). A `TypeError` for a template that is no `http:` or `https:` URL, or that
 * takes the query anywhere but in its path, query string or fragment.
 */
export const templateUrl = (template: string, encoded: string, limit: number, base = pageBase()): URL | undefined => {
  const probe = resolveUrl(fill(template, PROBE, limit), base);
  if ([probe.protocol, probe.username, probe.password, probe.host].some(part => part.includes(PROBE)))
    throw new TypeError(`jsonSource(): {query} cannot be in the scheme or the host of "${template}"`);
  const url = resolveUrl(fill(template, encoded, limit), base);
  // The path is the one of the template, with the query where the template has it, and nothing resolved away.
  const same = url.host === probe.host && url.protocol === probe.protocol && url.pathname === probe.pathname.split(PROBE).join(encoded);
  return same ? url : undefined;
};

const abortError = (): Error => new DOMException('The search was aborted.', 'AbortError');

/** The body of a response as text, read as a stream and cut past `maxBytes`. */
const readText = async (response: Response, maxBytes: number, signal: AbortSignal): Promise<string> => {
  const tooLarge = () => new Error(`jsonSource(): the response is longer than ${maxBytes} bytes`);
  const reader = response.body?.getReader?.();
  if (!reader) {
    // A `fetch` of the application without streams: the length is known only once read.
    const text = await response.text();
    if (new TextEncoder().encode(text).length > maxBytes) throw tooLarge();
    return text;
  }
  // A body that never ends is cancelled with its request, also where the `fetch` of the application heeds no signal.
  const cancel = () => void reader.cancel().catch(() => undefined);
  if (signal.aborted) cancel();
  else signal.addEventListener('abort', cancel, { once: true });
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (signal.aborted) throw abortError();
    if (done) return text + decoder.decode();
    if (!ArrayBuffer.isView(value)) throw new TypeError('jsonSource(): the body of the response is not made of bytes');
    size += value.byteLength;
    if (size > maxBytes) {
      reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    text += decoder.decode(value, { stream: true });
  }
};

const own = (value: unknown, key: string): unknown =>
  value !== null && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, key) ? (value as Record<string, unknown>)[key] : undefined;

/** The suggestion of an item of a response by default: four strings (the `id` may be a number), and nothing else of it. */
export const suggestionOf = (item: unknown): Suggestion | null => {
  const given = own(item, 'id');
  // A number beyond the safe integers has been rounded by JSON.parse(): the id of another entity.
  const id = typeof given === 'number' && Number.isSafeInteger(given) ? String(given) : given;
  const label = own(item, 'label');
  if (typeof id !== 'string' || !id || typeof label !== 'string' || !label) return null;
  const suggestion: Suggestion = { id, label };
  const description = own(item, 'description');
  const image = own(item, 'image');
  if (typeof description === 'string') suggestion.description = description;
  if (typeof image === 'string') suggestion.image = image;
  return suggestion;
};

const fail = (problem: string): never => {
  throw new TypeError(`jsonSource(): ${problem}`);
};

/** Checks the options when the source is made, not at the first keystroke. */
const check = (options: JsonSourceOptions): void => {
  if (!options || typeof options !== 'object') fail('options must be an object');
  const { url, items, map, filter, headers, credentials, fetch, maxBytes, timeout } = options;
  if (typeof url !== 'function') {
    if (typeof url !== 'string' || !url) fail('options.url must be a URL or a function');
    const template = url as string;
    const asks = template.includes('{query}');
    if (filter && asks) fail('options.filter fetches the list once: the URL takes no {query}');
    // The limit is that of one list shown: the file asked for with it would be cut for every later search.
    if (filter && template.includes('{limit}')) fail('options.filter fetches the whole list once: the URL takes no {limit}');
    if (!filter && !asks) fail('options.url needs {query}; for a list to fetch once and filter here, set options.filter');
    templateUrl(template, PROBE, 1, pageBase() ?? NO_PAGE);
  }
  if (items !== undefined && typeof items !== 'string' && typeof items !== 'function') fail('options.items must be a path or a function');
  if (map !== undefined && typeof map !== 'function') fail('options.map must be a function');
  if (fetch !== undefined && typeof fetch !== 'function') fail('options.fetch must be a function');
  if (headers !== undefined && (!headers || typeof headers !== 'object')) fail('options.headers must be an object');
  if (credentials !== undefined && !['omit', 'same-origin', 'include'].includes(credentials)) fail('options.credentials must be "omit", "same-origin" or "include"');
  if (maxBytes !== undefined && !(Number.isInteger(maxBytes) && maxBytes > 0)) fail('options.maxBytes must be a positive integer');
  // The longest delay of a timer: a longer one runs at once.
  if (timeout !== undefined && !(Number.isInteger(timeout) && timeout > 0 && timeout <= 2_147_483_647)) fail('options.timeout must be a positive integer of milliseconds');
};

/**
 * The headers of the requests, as a plain object (names in small letters) whatever form they were given in, so that a `fetch`
 * of the application can spread them: `Accept: application/json` unless an `Accept` is given.
 */
const headersOf = (given: HeadersInit | undefined): Record<string, string> => {
  const headers = new Headers(given);
  if (!headers.has('accept')) headers.set('accept', 'application/json');
  const plain: Record<string, string> = {};
  headers.forEach((value, name) => (plain[name] = value));
  return plain;
};

/**
 * A `DataProvider` over a JSON endpoint (`GET`, the list in the response), or, with `filter`, over a JSON file fetched once
 * and filtered here. Throws a `TypeError` for options it cannot run; a request or a response it refuses is a failure of the
 * provider, which the plugin reports once on the console. An aborted request is no failure.
 * @experimental
 */
export const jsonSource = (options: JsonSourceOptions): DataProvider => {
  check(options);
  const { url, items, map = suggestionOf, filter, credentials = 'same-origin', maxBytes = MAX_BYTES, timeout = TIMEOUT } = options;
  const headers = headersOf(options.headers);

  /** The URL of a query; `undefined` for a query no request is sent for. */
  const urlOf = (query: string, limit: number): URL | undefined => {
    const encoded = encodeQuery(query);
    if (typeof url === 'string') return templateUrl(url, encoded, limit);
    // A query of dots only would be a segment of the path wherever a function puts it in one.
    if (encoded === '.' || encoded === '..') return undefined;
    const given: unknown = url(encoded, { limit });
    // No URL: no request (the application has none to give yet, or none for this query).
    if (given === undefined || given === null) return undefined;
    if (typeof given !== 'string' && Object.prototype.toString.call(given) !== '[object URL]') fail('options.url must return a string, a URL, undefined or null');
    return resolveUrl(given, pageBase());
  };

  /** The JSON of a response, its status, type and size checked. */
  const read = async (target: URL, signal: AbortSignal): Promise<unknown> => {
    // Headers of its own for each request: a `fetch` of the application may add to them.
    const init: RequestInit = { method: 'GET', headers: { ...headers }, credentials, signal };
    const response = await (options.fetch ? options.fetch(target.href, init) : fetch(target.href, init));
    if (!response.ok) throw new Error(`jsonSource(): ${target.href} answered ${response.status}`);
    const type = response.headers.get('content-type') ?? '';
    if (!JSON_TYPE.test(type)) throw new Error(`jsonSource(): ${target.href} is not JSON (its content type is "${type}")`);
    return JSON.parse(await readText(response, maxBytes, signal)) as unknown;
  };

  /** `read()`, ended by the signal of a search or past `timeout`, whether `fetch` heeds its signal or not. */
  const request = async (target: URL, signal: AbortSignal): Promise<unknown> => {
    if (signal.aborted) throw abortError();
    // A controller of its own: the request is also cancelled when it takes too long or its response is refused.
    const controller = new AbortController();
    let stop: (error: Error) => void = () => undefined;
    const stopped = new Promise<never>((_resolve, reject) => {
      // Rejected before the request is aborted: the race ends with this error, not with what the abort makes the request throw.
      stop = error => {
        reject(error);
        controller.abort();
      };
    });
    const abort = () => stop(abortError());
    signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => stop(new Error(`jsonSource(): ${target.href} did not answer within ${timeout} ms`)), timeout);
    try {
      return await Promise.race([read(target, controller.signal), stopped]);
    } catch (error) {
      controller.abort();
      // An abort is told as one, whatever it made the request or the reading throw.
      throw signal.aborted ? abortError() : error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  };

  /** The suggestions of a response, at most `limit`. */
  const suggestionsOf = (data: unknown, limit: number): Suggestion[] => {
    const list = typeof items === 'function' ? items(data) : typeof items === 'string' ? items.split('.').reduce(own, data) : data;
    if (!Array.isArray(list)) throw new Error(`jsonSource(): the response has no list${typeof items === 'string' ? ` at "${items}"` : ''}`);
    const suggestions: Suggestion[] = [];
    for (let i = 0; i < list.length && suggestions.length < limit; i++) {
      const suggestion = map(list[i]);
      if (suggestion) suggestions.push(suggestion);
    }
    return suggestions;
  };

  if (!filter) {
    return {
      search: async (query, { signal, limit }) => {
        const target = urlOf(query, limit);
        return target ? suggestionsOf(await request(target, signal), limit) : [];
      },
    };
  }

  // The whole list, loaded once for the source, whichever editor asks first. No search owns the load, so none aborts it (the
  // next keystroke would start it over): a search that is aborted stops waiting for it.
  let loaded: DataProvider | undefined;
  let loading: Promise<DataProvider | undefined> | undefined;
  const load = async (): Promise<DataProvider | undefined> => {
    // The whole list: no limit is that of this request.
    const target = urlOf('', Number.MAX_SAFE_INTEGER);
    if (!target) return undefined;
    const data = await request(target, new AbortController().signal);
    return (loaded = staticSource(suggestionsOf(data, Infinity), typeof filter === 'object' ? filter : {}));
  };
  const waitFor = (signal: SearchOptions['signal']): Promise<DataProvider | undefined> => {
    loading ??= load().then(
      source => {
        // No URL yet: nothing is kept, the next search asks again.
        if (!source) loading = undefined;
        return source;
      },
      error => {
        // A failure is not kept: the next search tries again.
        loading = undefined;
        throw error;
      },
    );
    const pending = loading;
    return new Promise((resolve, reject) => {
      const abort = () => reject(abortError());
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
      pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
  };
  return {
    // Once the list is there, it is a list in memory: answered at once.
    search: (query, searching) => (loaded ? loaded.search(query, searching) : waitFor(searching.signal).then(source => source?.search(query, searching) ?? [])),
  };
};
