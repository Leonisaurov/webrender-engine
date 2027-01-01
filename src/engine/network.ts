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

/** Default adapter that preserves the existing browser-host fetch behavior. */
export const browserFetchNetworkBackend: NetworkBackend = {
  async request(request) {
    const { url, method, headers, body, signal } = request;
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
