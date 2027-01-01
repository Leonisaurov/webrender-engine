/**
 * Typed request boundary used by Aurora-owned document and resource loads.
 * This interface carries request context for platform adapters. It does not
 * implement browser-origin security policy.
 */
export type NetworkDestination =
  | 'document'
  | 'script'
  | 'module'
  | 'stylesheet'
  | 'svg'
  | 'image'
  | 'font'
  | 'fetch'
  | 'other';

export interface NetworkRequest {
  /** Absolute or host-resolvable request URL. */
  url: string;
  /** Kind of resource requested by Aurora. */
  destination: NetworkDestination;
  /** URL of the document or resource that initiated this request. */
  initiatorUrl?: string;
  method?: string;
  headers?: Readonly<Record<string, string>>;
  body?: string | Uint8Array | null;
  mode?: 'cors' | 'no-cors' | 'same-origin';
  credentials?: 'omit' | 'same-origin' | 'include';
  redirect?: 'error' | 'follow' | 'manual';
  cache?: 'default' | 'no-store' | 'reload' | 'no-cache' | 'force-cache' | 'only-if-cached';
  signal?: AbortSignal;
}

/** Normalized data returned by any platform backend, without the web Response object. */
export interface NetworkResponse {
  status: number;
  statusText: string;
  url: string;
  redirected: boolean;
  /** True only when the final document response was reached by explicit POST. */
  responsePost?: boolean;
  type: string;
  headers: Readonly<Record<string, string>>;
  body: string | Uint8Array;
}

/** Network operation supplied by the embedding platform. */
export interface NetworkBackend {
  request(request: NetworkRequest): Promise<NetworkResponse>;
  /** Optional host-only binary image path; true also for remote refusals to prevent silent direct retries. */
  imageViaNetwork?(url: string): boolean;
  /** Optional platform URL resolution for hosts without the browser URL global. */
  resolveUrl?(url: string, baseUrl: string): string;
}

export function networkResponseOk(response: NetworkResponse): boolean {
  return response.status >= 200 && response.status < 300;
}

export function networkResponseText(response: NetworkResponse): string {
  return typeof response.body === 'string' ? response.body : new TextDecoder().decode(response.body);
}

/** Shared HTTP admission for bounded guest Fetch/XHR adapters. Unknown
 * extension methods retain their case, as HTTP method tokens are case-sensitive.
 * No method grants an adapter capability: WISP/native policies still apply. */
export function normalizeHttpMethod(raw: string = 'GET'): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 64 ||
      !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(raw)) {
    throw new TypeError('Invalid HTTP method');
  }
  const upper = raw.toUpperCase();
  if (['CONNECT', 'TRACE', 'TRACK'].includes(upper)) throw new TypeError('Forbidden HTTP method');
  return ['DELETE', 'GET', 'HEAD', 'OPTIONS', 'POST', 'PUT'].includes(upper) ? upper : raw;
}

export const MAX_GUEST_HTTP_REQUEST_BYTES = 512 * 1024;

export function validateGuestHttpRequest(method: string | undefined, headers: readonly (readonly [string, string])[], body: string | Uint8Array | null | undefined): string {
  const canonical = normalizeHttpMethod(method);
  if ((canonical === 'GET' || canonical === 'HEAD') && body != null) {
    throw new TypeError('GET and HEAD cannot have a body');
  }
  if (body != null && (typeof body === 'string'
      ? body.length > MAX_GUEST_HTTP_REQUEST_BYTES || new TextEncoder().encode(body).byteLength > MAX_GUEST_HTTP_REQUEST_BYTES
      : body.byteLength > MAX_GUEST_HTTP_REQUEST_BYTES)) {
    throw new TypeError('HTTP request body exceeds 512 KiB');
  }
  if (headers.length > 32) throw new TypeError('Too many HTTP request headers');
  let total = 0;
  for (const entry of headers) {
    if (!Array.isArray(entry) || entry.length !== 2 ||
        typeof entry[0] !== 'string' || typeof entry[1] !== 'string') throw new TypeError('Invalid HTTP request header');
    const [rawName, value] = entry;
    const name = rawName.toLowerCase();
    if (name.length > 128 || value.length > 2048 ||
        !/^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(name) || /[\x00-\x08\x0a-\x1f\x7f]/.test(value)) {
      throw new TypeError('Invalid HTTP request header');
    }
    if (['accept-charset', 'accept-encoding', 'access-control-request-headers', 'access-control-request-method',
         'connection', 'content-length', 'cookie', 'cookie2', 'date', 'dnt', 'expect', 'host', 'keep-alive',
         'origin', 'referer', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'via'].includes(name) ||
        name.startsWith('proxy-') || name.startsWith('sec-') ||
        (['x-http-method', 'x-http-method-override', 'x-method-override'].includes(name) &&
          value.split(',').some(v => /^(connect|trace|track)$/i.test(v.trim())))) {
      throw new TypeError('Forbidden HTTP request header');
    }
    total += name.length + value.length;
    if (total > 16 * 1024) throw new TypeError('HTTP request header metadata exceeds 16 KiB');
  }
  return canonical;
}

/** Default adapter that preserves the existing browser-host fetch behavior. */
export const browserFetchNetworkBackend: NetworkBackend = {
  async request(request) {
    const { url, headers, body, signal } = request;
    const method = request.destination === 'fetch'
      ? validateGuestHttpRequest(request.method, Object.entries(headers ?? {}), body)
      : normalizeHttpMethod(request.method);
    const response = await globalThis.fetch(url, {
      method,
      headers,
      body: body as BodyInit | null | undefined,
      signal,
      mode: request.mode,
      credentials: request.credentials,
      redirect: request.redirect,
      cache: request.cache,
    });
    // Fetch normally rejects an aborted request itself, but a response can
    // arrive just as its owner is disposed. Do not consume its body after the
    // document/resource lifetime has ended.
    signal?.throwIfAborted();
    return {
      status: response.status,
      statusText: response.statusText,
      url: response.url || url,
      redirected: response.redirected,
      type: response.type,
      headers: Object.fromEntries(response.headers.entries()),
      body: await response.text(),
    };
  },
};
