import type { Document } from '../dom/nodes';

type Policy = Map<string, string[]>;
const MAX_META_POLICIES = 64;
const MAX_POLICY_CONTENT_LENGTH = 16 * 1024;

function parsePolicy(content: string): Policy {
  const directives: Policy = new Map();
  for (const rawDirective of content.split(';')) {
    const [rawName, ...rawValues] = rawDirective.trim().split(/\s+/);
    const name = rawName?.toLowerCase();
    if (!name || directives.has(name)) continue;
    directives.set(name, rawValues.map(value => value.toLowerCase()));
  }
  return directives;
}

function sourceMatches(source: string, documentUrl: URL, scriptUrl: URL): boolean {
  if (source === "'self'") return scriptUrl.origin === documentUrl.origin;
  if (source === '*') return scriptUrl.protocol === 'http:' || scriptUrl.protocol === 'https:';
  if (/^[a-z][a-z0-9+.-]*:$/.test(source)) return scriptUrl.protocol === source;
  if (source.startsWith("'")) return false;
  try {
    const allowed = new URL(source);
    if (allowed.username || allowed.password || allowed.search || allowed.hash || allowed.origin !== scriptUrl.origin) return false;
    const prefix = allowed.pathname;
    return prefix.endsWith('/')
      ? scriptUrl.pathname.startsWith(prefix)
      : scriptUrl.pathname === prefix || scriptUrl.pathname.startsWith(`${prefix}/`);
  } catch {
    return false;
  }
}

function hasUnsupportedRestrictiveSource(sources: string[]): boolean {
  return sources.some(source => source === "'strict-dynamic'"
    || /^'nonce-[^']+'$/.test(source)
    || /^'(?:sha256|sha384|sha512)-[^']+'$/.test(source));
}

/**
 * Applies recognized script-element source expressions from CSP meta tags.
 * Policies are retained once observed, so removing or editing a meta tag
 * cannot relax a policy already applied to the document.
 */
export function createMetaCspScriptChecker(document: Document, documentUrl: string): (scriptUrl: string | null) => boolean {
  let parsedDocumentUrl: URL;
  try { parsedDocumentUrl = new URL(documentUrl); }
  catch { return () => false; }
  const policies: Policy[] = [];
  const observedContents = new WeakMap<object, Set<string>>();
  let policyLimitExceeded = false;
  const refreshPolicies = () => {
    for (const meta of document.getElementsByTagName('meta')) {
      if ((meta.getAttribute('http-equiv') ?? '').trim().toLowerCase() !== 'content-security-policy') continue;
      const content = meta.getAttribute('content') ?? '';
      if (content.length > MAX_POLICY_CONTENT_LENGTH) {
        policyLimitExceeded = true;
        return;
      }
      let contents = observedContents.get(meta);
      if (!contents) {
        contents = new Set();
        observedContents.set(meta, contents);
      }
      if (contents.has(content)) continue;
      if (policies.length >= MAX_META_POLICIES) {
        policyLimitExceeded = true;
        return;
      }
      contents.add(content);
      policies.push(parsePolicy(content));
    }
  };
  refreshPolicies();
  return (scriptUrl: string | null): boolean => {
    refreshPolicies();
    if (policyLimitExceeded) return false;
    for (const policy of policies) {
      const sources = policy.get('script-src-elem') ?? policy.get('script-src') ?? policy.get('default-src');
      if (!sources) continue;
      // Nonces, hashes, and strict-dynamic change host-source semantics. Since
      // those mechanisms are not implemented, reject instead of widening them.
      if (hasUnsupportedRestrictiveSource(sources)) return false;
      if (scriptUrl === null) {
        if (!sources.includes("'unsafe-inline'")) return false;
        continue;
      }
      let parsedScriptUrl: URL;
      try { parsedScriptUrl = new URL(scriptUrl, parsedDocumentUrl); }
      catch { return false; }
      if (!sources.some(source => sourceMatches(source, parsedDocumentUrl, parsedScriptUrl))) return false;
    }
    return true;
  };
}
