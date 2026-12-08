/** Resolve network access against the emulated document URL, never the host page. */
export function resolveVirtualFetchUrl(documentUrl: string, inputUrl: string): string {
  let document: URL | null = null;
  try { document = new URL(documentUrl); } catch { /* Opaque or invalid document URL. */ }
  const documentOrigin = document && (document.protocol === 'http:' || document.protocol === 'https:')
    ? document.origin : null;

  let target: URL;
  try {
    target = new URL(inputUrl);
  } catch {
    if (documentOrigin === null) {
      throw new Error('HTTP(S) requests are disabled for opaque document origins');
    }
    try { target = new URL(inputUrl, document!); }
    catch { throw new Error(`URL inválida en fetch(): ${inputUrl}`); }
  }

  if (target.protocol === 'data:') return target.href;
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new Error(`Esquema no permitido en fetch(): ${target.protocol.slice(0, -1)}`);
  }
  if (documentOrigin === null) throw new Error('HTTP(S) requests are disabled for opaque document origins');
  if (target.origin !== documentOrigin) {
    throw new Error('cross-origin request blocked for virtual document');
  }
  return target.href;
}

/** Validate the final URL after redirects before reading or exposing a body. */
export function resolveVirtualFetchResponseUrl(
  documentUrl: string,
  requestUrl: string,
  responseUrl: string,
): string {
  return resolveVirtualFetchUrl(documentUrl, responseUrl || requestUrl);
}
