/**
 * Typed request boundary used by Aurora-owned document and resource loads.
 * This interface carries request context for platform adapters. It does not
 * implement browser-origin security policy.
 */
export type NetworkDestination =
  | 'document'
  | 'script'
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
  headers?: HeadersInit;
  body?: BodyInit | null;
  signal?: AbortSignal;
}

/** Network operation supplied by the embedding platform. */
export interface NetworkBackend {
  request(request: NetworkRequest): Promise<Response>;
}

/** Default adapter that preserves the existing browser-host fetch behavior. */
export const browserFetchNetworkBackend: NetworkBackend = {
  request(request) {
    const { url, method, headers, body, signal } = request;
    return globalThis.fetch(url, { method, headers, body, signal });
  },
};
