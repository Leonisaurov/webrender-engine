/** Normalize URL-like ES module specifiers under Aurora's virtual origin. */
export function resolveStaticModuleSpecifier(
  documentUrl: string,
  baseModuleUrl: string,
  requestedSpecifier: string,
): string {
  const urlLike = requestedSpecifier.startsWith('./') || requestedSpecifier.startsWith('../')
    || requestedSpecifier.startsWith('/') || requestedSpecifier.startsWith('#')
    || requestedSpecifier.startsWith('?') || /^[A-Za-z][A-Za-z\d+.-]*:/.test(requestedSpecifier);
  if (!urlLike) throw new Error(`bare module specifier is not supported: ${requestedSpecifier}`);

  let target: URL;
  try { target = new URL(requestedSpecifier, baseModuleUrl); }
  catch { throw new Error(`invalid module specifier: ${requestedSpecifier}`); }
  if (target.username || target.password) throw new Error('module URLs with credentials are not allowed');

  let document: URL;
  try { document = new URL(documentUrl); }
  catch { throw new Error('ES module loading requires an HTTP(S) document URL'); }
  if (document.protocol !== 'http:' && document.protocol !== 'https:') {
    throw new Error('ES module loading requires an HTTP(S) document URL');
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new Error(`module URL scheme is not allowed: ${target.protocol}`);
  }
  if (target.origin !== document.origin) throw new Error('cross-origin module import is blocked');
  return target.href;
}
