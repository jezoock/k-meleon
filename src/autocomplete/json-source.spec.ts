import { describe, expect, it, vi } from 'vitest';
import type { DataProvider, JsonSourceOptions, Suggestion } from '../core';
import { encodeQuery, jsonSource, suggestionOf, templateUrl } from './json-source';

// `jsonSource()`, with a `fetch` of the test: the URL it asks, what it refuses (a scheme, a response too large, not JSON, an
// error), an abort, what it reads of the items, and the list it filters itself. The threat model: docs/adr/0011-autocomplete.md.

const BASE = document.baseURI;
const at = (path: string) => new URL(path, BASE).href;

const json = (data: unknown, init: ResponseInit = {}) =>
  new Response(typeof data === 'string' ? data : JSON.stringify(data), { headers: { 'content-type': 'application/json' }, ...init });

/** A `fetch` that answers with what `respond` gives, and keeps what it was asked. */
const server = (respond: (url: string, init: RequestInit) => Response | Promise<Response> = () => json([])) => {
  const fetch = vi.fn((url: string, init: RequestInit) => Promise.resolve(respond(url, init)));
  return { fetch, urls: () => fetch.mock.calls.map(call => call[0]) };
};

const ask = async (source: DataProvider, query: string, limit = 8, signal = new AbortController().signal): Promise<readonly Suggestion[]> =>
  source.search(query, { signal, limit });

const source = (options: Partial<JsonSourceOptions>) => jsonSource({ url: '/people?q={query}', ...options });

const ITEMS = [
  { id: '1', label: 'Léa', description: 'Design', image: '/a.png' },
  { id: 2, label: 'Léon' },
];

describe('jsonSource: the URL', () => {
  it('puts the query percent-encoded in a template, with the limit, resolved against the page', async () => {
    const { fetch, urls } = server();
    const people = jsonSource({ url: 'api/people?q={query}&limit={limit}', fetch });
    await ask(people, "a b&c=d#e?f/g:h@i'j(k)*!é%2e", 5);
    expect(urls()).toEqual([at('api/people?q=a%20b%26c%3Dd%23e%3Ff%2Fg%3Ah%40i%27j%28k%29%2A%21%C3%A9%252e&limit=5')]);
  });

  it('encodes a half of a character as U+FFFD instead of throwing', () => {
    expect(encodeQuery('a\uD800b\uDC00')).toBe('a%EF%BF%BDb%EF%BF%BD');
    expect(encodeQuery('𝐀')).toBe('%F0%9D%90%80');
  });

  it('keeps the path, the host and the scheme of the template, whatever the query', () => {
    const url = (query: string) => templateUrl('https://api.example.com/v1/users/{query}/card?a=1', encodeQuery(query), 8);
    for (const query of ['../../admin', '//evil.example', '\\\\evil', 'https://evil.example', 'x?y#z', '%2e%2e', ' \t\n', 'javascript:alert(1)']) {
      const made = url(query);
      expect(made?.origin, query).toBe('https://api.example.com');
      expect(made?.pathname, query).toBe(`/v1/users/${encodeQuery(query)}/card`);
    }
    // A segment of dots would be resolved away: no URL, no request.
    expect(url('..')).toBeUndefined();
    expect(url('.')).toBeUndefined();
  });

  it('sends no request for a query that would be a segment of dots, with what the template has around it', async () => {
    const { fetch, urls } = server();
    for (const [template, query] of [
      ['/users/{query}', '..'],
      ['/users/.{query}', '.'],
      ['/users/%2e{query}/x', '.'],
      ['{query}', '..'],
    ] as const)
      expect(await ask(jsonSource({ url: template, fetch }), query)).toEqual([]);
    const byFunction = jsonSource({ url: query => `/users/${query}`, fetch });
    expect(await ask(byFunction, '..')).toEqual([]);
    expect(await ask(byFunction, '.')).toEqual([]);
    expect(urls()).toEqual([]);
    await ask(jsonSource({ url: '/users/{query}', fetch }), '...');
    expect(urls()).toEqual([at('/users/...')]);
  });

  it('refuses a template that takes the query in its scheme or its host', () => {
    for (const url of [
      'https://{query}.example.com/',
      'https://example.com{query}',
      '//{query}/path',
      'https://{query}@example.com/',
      'https://user:{query}@example.com/',
      'https://example.com:{query}/',
      '{query}:{query}',
    ])
      expect(() => jsonSource({ url }), url).toThrow(TypeError);
  });

  it('accepts http: and https: only, when the source is made', () => {
    for (const url of [
      'javascript:alert("{query}")',
      ' JavaScript:void({query})',
      'java\tscript:{query}',
      'data:application/json,[{query}]',
      'blob:https://x/{query}',
      'file:///etc/passwd?{query}',
      'ftp://x/{query}',
    ])
      expect(() => jsonSource({ url }), url).toThrow(/http: or https:/);
    expect(() => jsonSource({ url: 'data:application/json,[]', filter: true })).toThrow(/http: or https:/);
    expect(() => jsonSource({ url: 'http://example.com/?q={query}' })).not.toThrow();
  });

  it('accepts http: and https: only from a function, at its search', async () => {
    for (const url of ['javascript:alert(1)', 'data:application/json,[]', 'blob:x', 'file:///etc/passwd']) {
      const { fetch, urls } = server();
      await expect(ask(jsonSource({ url: () => url, fetch }), 'a'), url).rejects.toThrow(/http: or https:/);
      expect(urls()).toEqual([]);
    }
  });

  it('gives a function the encoded query and the limit, and takes a URL from it', async () => {
    const { fetch, urls } = server();
    const url = vi.fn((query: string) => new URL(`https://api.example.com/search?q=${query}`));
    await ask(jsonSource({ url, fetch }), 'a&b', 4);
    expect(url).toHaveBeenCalledWith('a%26b', { limit: 4 });
    expect(urls()).toEqual(['https://api.example.com/search?q=a%26b']);
  });

  it('sends no request where a function gives no URL, and refuses what is no URL', async () => {
    const { fetch } = server();
    const answer = (given: unknown) => ask(jsonSource({ url: () => given as string, fetch }), 'a');
    for (const given of [undefined, null]) expect(await answer(given), String(given)).toEqual([]);
    for (const given of [false, true, 0, 7, {}, ['/people']]) await expect(answer(given), JSON.stringify(given)).rejects.toThrow(TypeError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('checks its options when the source is made', () => {
    const bad: Partial<Record<keyof JsonSourceOptions, unknown>>[] = [
      { url: '' },
      { url: 7 },
      { url: '/people.json' },
      { url: '/people?q={query}', filter: true },
      { url: '/people.json?limit={limit}', filter: true },
      { items: 7 },
      { map: 'label' },
      { fetch: 'fetch' },
      { headers: 'a: b' },
      { headers: { 'not a name': 'x' } },
      { timeout: 0 },
      { timeout: 1.5 },
      { timeout: 2 ** 31 },
      { timeout: Infinity },
      { credentials: 'always' },
      { maxBytes: 0 },
      { maxBytes: 1.5 },
    ];
    for (const options of bad) expect(() => source(options as Partial<JsonSourceOptions>), JSON.stringify(options)).toThrow(TypeError);
  });
});

/** A page of another origin than the one of the tests (`document.baseURI`): what a relative URL is resolved against. */
const page = (baseURI: string | undefined) => vi.stubGlobal('document', baseURI === undefined ? undefined : { baseURI });

const APPS = ['capacitor://localhost/', 'tauri://localhost/index.html', 'app://-/www/index.html'];

describe('jsonSource: an application not served over HTTP', () => {
  it('takes a URL of the origin of the page, relative or absolute, whatever its scheme', async () => {
    for (const base of APPS) {
      page(base);
      const origin = /^[^:]+:\/\/[^/]+/.exec(base)![0];
      const { fetch, urls } = server();
      await ask(jsonSource({ url: 'people.json', filter: true, fetch }), '');
      await ask(jsonSource({ url: 'api/people?q={query}&n={limit}', fetch }), 'lé', 5);
      await ask(jsonSource({ url: `${origin}/people/{query}`, fetch }), 'a');
      await ask(jsonSource({ url: () => `${origin}/people`, fetch }), 'a');
      expect(urls(), base).toEqual([new URL('people.json', base).href, new URL('api/people?q=l%C3%A9&n=5', base).href, `${origin}/people/a`, `${origin}/people`]);
    }
  });

  it('refuses another host or another scheme of an application; http: and https: stay accepted', async () => {
    page('capacitor://localhost/');
    for (const url of [
      'capacitor://evil.example/x',
      '//evil.example/x',
      'app://localhost/x',
      'capacitor://localhost:81/x',
      'capacitor://user@localhost/x',
      'capacitor:x',
      'file:///etc/passwd',
      'ftp://localhost/x',
    ]) {
      expect(() => jsonSource({ url, filter: true }), url).toThrow(/origin of the page/);
      const { fetch, urls } = server();
      await expect(ask(jsonSource({ url: () => url, fetch }), 'a'), url).rejects.toThrow(/origin of the page/);
      expect(urls()).toEqual([]);
    }
    for (const url of ['http://api.example.com/?q={query}', 'https://api.example.com/?q={query}']) expect(() => jsonSource({ url }), url).not.toThrow();
  });

  it('refuses javascript:, data: and blob: whatever the page, with a fetch of the application too', async () => {
    for (const base of [...APPS, 'file:///app/index.html', 'data:text/html,x', 'blob:https://x/1', 'about:blank']) {
      page(base);
      const { fetch } = server();
      for (const url of ['javascript:alert(1)', 'data:application/json,[]', 'blob:https://x/2']) {
        expect(() => jsonSource({ url, filter: true, fetch }), `${url} on ${base}`).toThrow(/http: or https:/);
        await expect(ask(jsonSource({ url: () => url, fetch }), 'a'), url).rejects.toThrow(/http: or https:/);
      }
      expect(fetch).not.toHaveBeenCalled();
    }
    // A page whose URL has no host part is of no origin: no scheme of its own is taken there.
    page('about:blank');
    expect(() => jsonSource({ url: 'about:srcdoc', filter: true })).toThrow(/http: or https:/);
  });

  it('keeps the scheme, host and path of a template of an application, whatever the query', () => {
    for (const base of APPS) {
      const url = (template: string, query: string) => templateUrl(template, encodeQuery(query), 8, base);
      for (const query of ['x?y#z', '%2e%2e', '%2F', 'javascript:alert(1)', ' \t\n', '...', 'é@:']) {
        const made = url('data/{query}/card?a=1', query);
        expect(made?.href, `${query} on ${base}`).toBe(new URL(`data/${encodeQuery(query)}/card?a=1`, base).href);
        expect(made?.pathname.endsWith(`/data/${encodeQuery(query)}/card`), query).toBe(true);
      }
      // What would be resolved away, or be a separator once the application decodes the path into file names: no request.
      for (const query of ['.', '..']) expect(url('data/{query}', query), query).toBeUndefined();
      for (const query of ['../secret', '/etc/passwd', '//evil.example', '\\\\evil', 'a\\..\\b', 'a/b']) expect(url('data/{query}.json', query), query).toBeUndefined();
      // In a query string or a fragment they are data like any other.
      for (const query of ['../secret', '//evil.example', 'a\\b', '..']) {
        const made = url('data.json?q={query}#{query}', query);
        expect(made?.href, query).toBe(new URL(`data.json?q=${encodeQuery(query)}#${encodeQuery(query)}`, base).href);
      }
    }
    // Over http: the server decides what %2F is, as before.
    expect(templateUrl('/data/{query}', encodeQuery('a/b'), 8)?.pathname).toBe('/data/a%2Fb');
  });

  it('refuses a template of an application that takes the query in its scheme or its host', () => {
    page('app://localhost/');
    for (const url of ['app://{query}/x', 'app://localhost{query}/x', 'app://{query}.localhost/', '//{query}/x', 'app://{query}@localhost/', '{query}:x'])
      expect(() => jsonSource({ url }), url).toThrow(TypeError);
  });

  it('sends no request where a function puts a query with a separator in a path of an application', async () => {
    page('app://localhost/');
    const { fetch, urls } = server();
    const inPath = jsonSource({ url: query => `data/${query}.json`, fetch });
    expect(await ask(inPath, '../secret')).toEqual([]);
    expect(await ask(inPath, 'a\\b')).toEqual([]);
    expect(await ask(inPath, '..')).toEqual([]);
    // A function that changes the query keeps its separators out of the path all the same.
    for (const change of [
      (query: string) => query.toLowerCase(),
      (query: string) => query.replace(/%20/g, '-'),
      (query: string) => query.split('%20')[0],
      (query: string) => query.slice(0, 40),
    ])
      expect(await ask(jsonSource({ url: query => `data/${change(query)}.json`, fetch }), '../../My Secret/file')).toEqual([]);
    expect(urls()).toEqual([]);
    await ask(jsonSource({ url: query => `data.json?q=${query}`, fetch }), 'a/b');
    expect(urls()).toEqual(['app://localhost/data.json?q=a%2Fb']);
  });

  it('on a file: page, refuses a file: URL without a fetch of the application, and says what to give', async () => {
    page('file:///opt/app/index.html');
    const message = /fetch\(\) of a browser cannot read a file: URL.*absolute http: or https: URL, or options.fetch/;
    expect(() => jsonSource({ url: 'people.json', filter: true })).toThrow(message);
    expect(() => jsonSource({ url: 'api?q={query}' })).toThrow(message);
    expect(() => jsonSource({ url: 'file:///opt/app/people.json', filter: true })).toThrow(message);
    const fetched = vi.spyOn(globalThis, 'fetch');
    await expect(ask(jsonSource({ url: () => 'people.json' }), 'a')).rejects.toThrow(message);
    expect(fetched).not.toHaveBeenCalled();
    // A server is asked as from any page.
    const { fetch, urls } = server();
    await ask(jsonSource({ url: 'https://api.example.com/?q={query}', fetch }), 'a');
    expect(urls()).toEqual(['https://api.example.com/?q=a']);
  });

  it('on a file: page, gives a fetch of the application the file: URL, the same rules as for a scheme of an application', async () => {
    page('file:///opt/app/index.html');
    const { fetch, urls } = server(() => json([{ id: '1', label: 'Lea' }]));
    expect(await ask(jsonSource({ url: 'people.json', filter: true, fetch }), 'l')).toEqual([{ id: '1', label: 'Lea' }]);
    const each = jsonSource({ url: 'people/{query}.json', fetch });
    await ask(each, 'lea');
    expect(await ask(each, '../../etc/passwd')).toEqual([]);
    expect(await ask(jsonSource({ url: 'people/{query}', fetch }), '..')).toEqual([]);
    expect(urls()).toEqual(['file:///opt/app/people.json', 'file:///opt/app/people/lea.json']);
    // A file of another host (a network share) is not the page's.
    expect(() => jsonSource({ url: 'file://server/share/people.json', filter: true, fetch })).toThrow(/origin of the page/);
    expect(() => jsonSource({ url: '//server/share/people.json', filter: true, fetch })).toThrow(/origin of the page/);
  });

  it('without a page (a server that renders one), takes http: and https: only, and a relative template', () => {
    page(undefined);
    expect(() => jsonSource({ url: '/people?q={query}' })).not.toThrow();
    for (const url of ['capacitor://localhost/{query}', 'app://localhost/{query}', 'file:///x?{query}']) expect(() => jsonSource({ url }), url).toThrow(/http: or https:/);
  });
});

describe('jsonSource: the request and the response', () => {
  it('asks with GET, same-origin credentials, Accept JSON and the headers given, and a signal that aborts it', async () => {
    const { fetch } = server();
    await ask(source({ fetch }), 'a');
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'GET', credentials: 'same-origin' });
    expect(fetch.mock.calls[0][1].headers).toEqual({ accept: 'application/json' });
    await ask(source({ fetch, credentials: 'omit', headers: { Authorization: 'Bearer t' } }), 'a');
    expect(fetch.mock.calls[1][1]).toMatchObject({ credentials: 'omit' });
    expect(fetch.mock.calls[1][1].headers).toEqual({ accept: 'application/json', authorization: 'Bearer t' });
  });

  it('takes the headers as an object, pairs or Headers, and an Accept given replaces the default, however it is written', async () => {
    const sent = async (headers: HeadersInit) => {
      const { fetch } = server();
      await ask(source({ fetch, headers }), 'a');
      return fetch.mock.calls[0][1].headers;
    };
    const expected = { accept: 'application/json', authorization: 'Bearer t' };
    expect(await sent(new Headers({ Authorization: 'Bearer t' }))).toEqual(expected);
    expect(await sent([['Authorization', 'Bearer t']])).toEqual(expected);
    for (const name of ['accept', 'Accept', 'ACCEPT']) expect(await sent({ [name]: 'application/vnd.api+json' }), name).toEqual({ accept: 'application/vnd.api+json' });
  });

  it('gives up a request that takes longer than timeout, whether fetch heeds its signal or not', async () => {
    const { fetch } = server(() => new Promise<Response>(() => undefined));
    await expect(ask(source({ fetch, timeout: 20 }), 'a')).rejects.toThrow('did not answer within 20 ms');
    expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true);
    // A body that never ends is given up too.
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({ cancel: () => void (cancelled = true) });
    const slow = server(() => new Response(body, { headers: { 'content-type': 'application/json' } }));
    await expect(ask(source({ fetch: slow.fetch, timeout: 20 }), 'a')).rejects.toThrow('did not answer');
    await vi.waitFor(() => expect(cancelled).toBe(true));
  });

  it('uses the fetch of the page without one of its own', async () => {
    const fetch = vi.fn(async () => json(ITEMS));
    vi.stubGlobal('fetch', fetch);
    expect(await ask(source({}), 'lé')).toHaveLength(2);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('fails on a status that is not ok', async () => {
    for (const status of [204, 404, 500]) {
      const { fetch } = server(() => new Response(null, { status, headers: { 'content-type': 'application/json' } }));
      await expect(ask(source({ fetch }), 'a')).rejects.toThrow(status === 204 ? SyntaxError : String(status));
    }
  });

  it('takes the content types of JSON only', async () => {
    const answer = (type: string | null) => {
      const response = new Response(new TextEncoder().encode('[]'), type === null ? {} : { headers: { 'content-type': type } });
      return ask(source({ fetch: server(() => response).fetch }), 'a');
    };
    for (const type of ['application/json', 'application/json; charset=utf-8', 'APPLICATION/JSON', 'text/json', 'application/ld+json', 'application/vnd.api+json;v=1'])
      await expect(answer(type), type).resolves.toEqual([]);
    for (const type of [null, '', 'text/html', 'text/plain', 'application/javascript', 'application/jsonp', 'image/svg+xml', 'text/html; type=application/json'])
      await expect(answer(type), String(type)).rejects.toThrow(/not JSON/);
  });

  it('parses with JSON.parse only', async () => {
    const { fetch } = server(() => json('[{"id": "1", "label": "a"}]; alert(1)'));
    await expect(ask(source({ fetch }), 'a')).rejects.toThrow(SyntaxError);
  });

  it('cuts a response longer than maxBytes as it streams in, and aborts the request', async () => {
    let pulled = 0;
    let cancelled = false;
    // An endless body: only a reader that stops ever ends it.
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new TextEncoder().encode('"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",'));
      },
      cancel() {
        cancelled = true;
      },
    });
    const { fetch } = server(() => new Response(body, { headers: { 'content-type': 'application/json' } }));
    await expect(ask(source({ fetch, maxBytes: 1000 }), 'a')).rejects.toThrow(/longer than 1000 bytes/);
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThan(30);
    expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true);
  });

  it('counts bytes, not characters, and takes a response of the size allowed; 1 MB by default', async () => {
    const text = JSON.stringify([{ id: '1', label: 'é'.repeat(20) }]);
    const bytes = new TextEncoder().encode(text).length;
    const ofSize = (maxBytes?: number, body = text) => ask(source({ fetch: server(() => json(body)).fetch, ...(maxBytes ? { maxBytes } : {}) }), 'a');
    await expect(ofSize(bytes)).resolves.toHaveLength(1);
    await expect(ofSize(bytes - 1)).rejects.toThrow(/longer than/);
    await expect(ofSize(undefined, `[${' '.repeat(999_998)}]`)).resolves.toEqual([]);
    await expect(ofSize(undefined, `[${' '.repeat(999_999)}]`)).rejects.toThrow(/longer than 1000000 bytes/);
  });

  it('reads the characters cut between two chunks, and a byte order mark', async () => {
    const bytes = new TextEncoder().encode('\uFEFF[{"id":"1","label":"é𝐀"}]');
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
        controller.close();
      },
    });
    const { fetch } = server(() => new Response(body, { headers: { 'content-type': 'application/json' } }));
    await expect(ask(source({ fetch }), 'a')).resolves.toEqual([{ id: '1', label: 'é𝐀' }]);
  });

  it('bounds a response without a stream too', async () => {
    const plain = (text: string) => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => text }) as unknown as Response;
    await expect(ask(source({ fetch: async () => plain('[]'), maxBytes: 10 }), 'a')).resolves.toEqual([]);
    await expect(ask(source({ fetch: async () => plain('["éééééé"]'), maxBytes: 10 }), 'a')).rejects.toThrow(/longer than/);
  });

  it('rejects with an AbortError when its signal aborts: before the request, during it, or while the body is read', async () => {
    const aborted = new AbortController();
    aborted.abort();
    const { fetch } = server();
    await expect(ask(source({ fetch }), 'a', 8, aborted.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).not.toHaveBeenCalled();

    const during = new AbortController();
    let requestAborted = false;
    const hanging = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) =>
          init.signal?.addEventListener('abort', () => {
            requestAborted = true;
            reject(new TypeError('the network says something else'));
          }),
        ),
    );
    const pending = ask(source({ fetch: hanging }), 'a', 8, during.signal);
    during.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(requestAborted).toBe(true);

    const reading = new AbortController();
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        reading.abort();
        controller.enqueue(new Uint8Array([91]));
      },
    });
    const slow = server(() => new Response(body, { headers: { 'content-type': 'application/json' } }));
    await expect(ask(source({ fetch: slow.fetch }), 'a', 8, reading.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('keeps an error an error', async () => {
    const offline = source({ fetch: async () => Promise.reject(new TypeError('Failed to fetch')) });
    await expect(ask(offline, 'a')).rejects.toThrow('Failed to fetch');
  });
});

describe('jsonSource: the items', () => {
  const given = (data: unknown, options: Partial<JsonSourceOptions> = {}, limit = 8) => ask(source({ fetch: server(() => json(data)).fetch, ...options }), 'a', limit);

  it('reads id, label, description and image as strings, and nothing else', async () => {
    const items = [...ITEMS, { id: '3', label: 'Paul', description: 7, image: {}, icon: 'user', disabled: true, data: { role: 'admin' }, highlight: [[0, 1]] }];
    expect(await given(items)).toEqual([
      { id: '1', label: 'Léa', description: 'Design', image: '/a.png' },
      { id: '2', label: 'Léon' },
      { id: '3', label: 'Paul' },
    ]);
  });

  it('takes a number as an id where it is exact only', async () => {
    // JSON.parse() rounds the second one: it would be the id of another entity.
    const body = '[{"id":9007199254740991,"label":"a"},{"id":12345678901234567890,"label":"b"},{"id":1.5,"label":"c"},{"id":"12345678901234567890","label":"d"}]';
    const { fetch } = server(() => new Response(body, { headers: { 'content-type': 'application/json' } }));
    expect((await ask(source({ fetch }), 'a')).map(item => item.id)).toEqual(['9007199254740991', '12345678901234567890']);
  });

  it('leaves out what has no id or label', async () => {
    expect(
      await given([null, 7, 'text', [], {}, { id: '1' }, { label: 'a' }, { id: '', label: 'a' }, { id: true, label: 'a' }, { id: 1, label: 2 }, { id: 'ok', label: 'Ok' }]),
    ).toEqual([{ id: 'ok', label: 'Ok' }]);
  });

  it('cannot reach a prototype: __proto__ and constructor are data like another', async () => {
    const data =
      '[{"id":"1","label":"a","__proto__":{"polluted":true,"image":"/x.png"},"constructor":{"prototype":{"polluted":true}}},{"__proto__":{"id":"2","label":"b"}},{"id":"__proto__","label":"constructor"}]';
    const found = await ask(source({ fetch: server(() => json(data)).fetch }), 'a');
    expect(found).toEqual([
      { id: '1', label: 'a' },
      { id: '__proto__', label: 'constructor' },
    ]);
    for (const suggestion of found) {
      expect(Object.getPrototypeOf(suggestion)).toBe(Object.prototype);
      expect(Object.keys(suggestion).sort()).toEqual(['id', 'label']);
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    // Nor what the prototype of every object has.
    expect(suggestionOf(Object.create({ id: '9', label: 'inherited' }))).toBeNull();
  });

  it('finds the list at a path or through a function, and fails without one', async () => {
    const data = { data: { users: ITEMS } };
    expect(await given(data, { items: 'data.users' })).toHaveLength(2);
    expect(await given(data, { items: value => (value as typeof data).data.users })).toHaveLength(2);
    await expect(given(data)).rejects.toThrow(/no list/);
    await expect(given(data, { items: 'data.people' })).rejects.toThrow(/no list at "data.people"/);
    // A path reads own properties only.
    for (const items of ['__proto__', 'constructor.prototype', 'data.users.__proto__', 'toString']) await expect(given(data, { items }), items).rejects.toThrow(/no list/);
  });

  it('maps the items with map, leaving out those it gives none for', async () => {
    const map = (item: unknown) => {
      const { login } = item as { login: string };
      return login ? { id: login, label: `@${login}` } : null;
    };
    expect(await given([{ login: 'lea' }, { login: '' }, { login: 'paul' }], { map })).toEqual([
      { id: 'lea', label: '@lea' },
      { id: 'paul', label: '@paul' },
    ]);
  });

  it('gives at most the limit, mapping no further', async () => {
    const map = vi.fn(suggestionOf);
    const items = Array.from({ length: 100 }, (_, i) => ({ id: String(i), label: `n${i}` }));
    expect(await given(items, { map }, 3)).toHaveLength(3);
    expect(map).toHaveBeenCalledTimes(3);
  });
});

describe('jsonSource: a list filtered in the page', () => {
  const FILE = [
    { id: '1', label: 'Anne Leroy' },
    { id: '2', label: 'Léa Martin' },
    { id: '3', label: 'Coralee' },
  ];
  const labels = async (source: DataProvider, query: string) => (await ask(source, query)).map(item => item.label);

  it('fetches once, whatever the queries, and filters as staticSource does', async () => {
    const { fetch, urls } = server(() => json(FILE));
    const people = jsonSource({ url: 'people.json', filter: { anywhere: true }, fetch });
    expect(urls()).toEqual([]);
    const both = await Promise.all([labels(people, 'le'), labels(people, 'léa')]);
    expect(both).toEqual([['Léa Martin', 'Anne Leroy', 'Coralee'], ['Léa Martin']]);
    // Loaded: answered at once, without a promise.
    const now = people.search('ann', { signal: new AbortController().signal, limit: 8 });
    expect(now).toEqual([FILE[0]]);
    expect(await labels(people, '')).toHaveLength(3);
    expect(urls()).toEqual([at('people.json')]);
  });

  it('gives a function URL an empty query', async () => {
    const url = vi.fn(() => '/people.json');
    await ask(jsonSource({ url, filter: true, fetch: server(() => json(FILE)).fetch }), 'ann', 5);
    // The list is asked for whole: the limit of the list first shown would cut it for every later search.
    expect(url).toHaveBeenCalledWith('', { limit: Number.MAX_SAFE_INTEGER });
  });

  it('gives up a load that never answers, and the next search loads again', async () => {
    let answers = 0;
    const { fetch } = server(() => (answers++ ? json(FILE) : new Promise<Response>(() => undefined)));
    const people = jsonSource({ url: 'people.json', filter: true, timeout: 20, fetch });
    await expect(ask(people, 'ann')).rejects.toThrow('did not answer');
    expect(await labels(people, 'ann')).toEqual(['Anne Leroy']);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('loads nothing while a function gives no URL, and asks it again at the next search', async () => {
    let ready = false;
    const { fetch } = server(() => json(FILE));
    const people = jsonSource({ url: () => (ready ? 'people.json' : null), filter: true, fetch });
    expect(await labels(people, 'ann')).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    ready = true;
    expect(await labels(people, 'ann')).toEqual(['Anne Leroy']);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('tries again after a failure', async () => {
    let answers = 0;
    const { fetch } = server(() => (answers++ ? json(FILE) : new Response('', { status: 503 })));
    const people = jsonSource({ url: 'people.json', filter: true, fetch });
    await expect(ask(people, 'ann')).rejects.toThrow('503');
    expect(await labels(people, 'ann')).toEqual(['Anne Leroy']);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('a search that is aborted stops waiting; the load goes on for the next one', async () => {
    let answer: (response: Response) => void = () => undefined;
    const { fetch } = server(() => new Promise<Response>(resolve => (answer = resolve)));
    const people = jsonSource({ url: 'people.json', filter: true, fetch });
    const controller = new AbortController();
    const first = ask(people, 'a', 8, controller.signal);
    controller.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    const second = labels(people, 'ann');
    expect(fetch.mock.calls[0][1].signal?.aborted).toBe(false);
    answer(json(FILE));
    expect(await second).toEqual(['Anne Leroy']);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('refuses a response too large or not JSON as for a query', async () => {
    const people = (response: () => Response, maxBytes?: number) => jsonSource({ url: 'people.json', filter: true, fetch: server(response).fetch, maxBytes });
    await expect(
      ask(
        people(() => json(FILE), 10),
        'a',
      ),
    ).rejects.toThrow(/longer than/);
    await expect(
      ask(
        people(() => new Response('<p>', { headers: { 'content-type': 'text/html' } })),
        'a',
      ),
    ).rejects.toThrow(/not JSON/);
  });
});
