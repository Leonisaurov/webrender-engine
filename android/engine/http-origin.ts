const HTTP_SCHEMES = new Set(['http', 'https']);

/** Resolve HTTP(S) URLs in the privileged Android engine without a host URL global. */
export function resolveAndroidResourceUrl(rawUrl: string, baseUrl: string): string {
  const input = String(rawUrl ?? '').trim();
  if (/^[a-z][a-z\d+.-]*:/i.test(input)) return input;
  const base = String(baseUrl ?? '').trim();
  const match = /^(https?):\/\/([^/?#]+)([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(base);
  if (!match) return input;
  const origin = `${match[1]}://${match[2]}`;
  const basePath = match[3] || '/';
  if (input === '') return `${origin}${basePath}${match[4] ?? ''}`;
  if (input.startsWith('//')) return `${match[1]}:${input}`;
  if (input.startsWith('#')) return `${origin}${basePath}${match[4] ?? ''}${input}`;
  if (input.startsWith('?')) return `${origin}${basePath}${input}`;
  const suffixAt = input.search(/[?#]/);
  const inputPath = suffixAt < 0 ? input : input.slice(0, suffixAt);
  const suffix = suffixAt < 0 ? '' : input.slice(suffixAt);
  const joined = inputPath.startsWith('/') ? inputPath : `${basePath.slice(0, basePath.lastIndexOf('/') + 1)}${inputPath}`;
  // Preserve empty path segments and the trailing slash of directory URLs.
  // Dropping them changes server routes and the base of dependent resources.
  const parts = joined.split('/');
  const segments: string[] = [];
  for (let index = 0; index < parts.length; index++) {
    const segment = parts[index];
    if (segment === '.') {
      if (index === parts.length - 1) segments.push('');
    } else if (segment === '..') {
      if (segments.length > 1) segments.pop();
      if (index === parts.length - 1) segments.push('');
    } else {
      segments.push(segment);
    }
  }
  return `${origin}${segments.join('/') || '/'}${suffix}`;
}

/** Parses the HTTP(S) origin without relying on a host-provided URL global. */
export function androidHttpOrigin(raw: string): string | null {
  const match = /^([a-z][a-z\d+.-]*):\/\/([^/?#]*)/i.exec(String(raw).trim());
  if (!match) return null;

  const scheme = match[1].toLowerCase();
  if (!HTTP_SCHEMES.has(scheme)) return null;

  const authority = match[2];
  if (!authority || authority.includes('@') || /[\s\u0000-\u0020%]/.test(authority)) return null;

  let hostname: string;
  let portText = '';
  if (authority.startsWith('[')) {
    const close = authority.indexOf(']');
    if (close < 0) return null;
    hostname = authority.slice(0, close + 1).toLowerCase();
    const address = hostname.slice(1, -1);
    if (!address.includes(':') || !/^[\da-f:.]+$/i.test(address)) return null;
    const suffix = authority.slice(close + 1);
    if (suffix) {
      if (!suffix.startsWith(':')) return null;
      portText = suffix.slice(1);
    }
  } else {
    const colon = authority.lastIndexOf(':');
    if (colon >= 0) {
      if (authority.indexOf(':') !== colon) return null;
      hostname = authority.slice(0, colon).toLowerCase();
      portText = authority.slice(colon + 1);
    } else {
      hostname = authority.toLowerCase();
    }
    if (!hostname || hostname.length > 253 || !/^[a-z\d.-]+$/.test(hostname)) return null;
    const labels = hostname.endsWith('.') ? hostname.slice(0, -1).split('.') : hostname.split('.');
    if (!labels.every(label => label.length > 0 && label.length <= 63 &&
      !label.startsWith('-') && !label.endsWith('-'))) return null;
  }

  let port = '';
  if (portText) {
    if (!/^\d{1,5}$/.test(portText)) return null;
    const numericPort = Number(portText);
    if (numericPort > 65535) return null;
    port = String(numericPort);
  } else if (authority.endsWith(':')) {
    return null;
  }

  const defaultPort = scheme === 'https' ? '443' : '80';
  return `${scheme}://${hostname}${port && port !== defaultPort ? `:${port}` : ''}`;
}
