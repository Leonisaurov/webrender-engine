import type { Document, DomNode, Element } from '../dom/nodes';

type Policy = Map<string, string[]>;
export type CspDestination = 'script' | 'script-attr' | 'style' | 'style-attr' | 'image' | 'font' | 'connect' | 'frame' | 'media' | 'object';
export type CspPolicyChecker = (destination: CspDestination, resourceUrl: string | null) => boolean;
const MAX_META_POLICIES = 64;
const MAX_HEADER_POLICIES = 64;
const MAX_HEADER_CONTENT_LENGTH = 1024 * 1024;
const MAX_POLICY_CONTENT_LENGTH = 16 * 1024;
const MAX_CSP_META_INSERTION_NODES = 65_536;

interface CspMetaObserver {
  observeMeta(meta: Element): void;
  observeSubtree(node: DomNode): void;
}

const cspMetaObservers = new WeakMap<object, Set<CspMetaObserver>>();

/** Notify active policy checkers after a connected meta CSP attribute changes. */
export function notifyCspMetaAttributeChanged(element: Element, attributeName: string): void {
  const name = attributeName.toLowerCase();
  if (element.tagName !== 'meta' || (name !== 'http-equiv' && name !== 'content') || !element.ownerDocument?.contains(element)) return;
  const observers = cspMetaObservers.get(element.ownerDocument as object);
  if (!observers) return;
  for (const observer of observers) observer.observeMeta(element);
}

/** Observe CSP metas when a connected subtree is inserted into a document. */
export function notifyCspMetaSubtreeInserted(node: DomNode): void {
  if (!node.ownerDocument?.contains(node)) return;
  const observers = cspMetaObservers.get(node.ownerDocument as object);
  if (!observers) return;
  for (const observer of observers) observer.observeSubtree(node);
}
const DIRECTIVE_FALLBACKS: Record<CspDestination, string[]> = {
  script: ['script-src-elem', 'script-src', 'default-src'],
  // Inline event handlers follow script-src-attr → script-src → default-src;
  // script-src-elem intentionally does not participate in this fallback.
  'script-attr': ['script-src-attr', 'script-src', 'default-src'],
  style: ['style-src-elem', 'style-src', 'default-src'],
  'style-attr': ['style-src-attr', 'style-src', 'default-src'],
  image: ['img-src', 'default-src'],
  font: ['font-src', 'default-src'],
  connect: ['connect-src', 'default-src'],
  frame: ['frame-src', 'child-src', 'default-src'],
  media: ['media-src', 'default-src'],
  object: ['object-src', 'default-src'],
};

function exceedsUtf8ByteLimit(value: string, maxBytes: number): boolean {
  let bytes = 0;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code <= 0x7f) bytes++;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff
      && index + 1 < value.length
      && value.charCodeAt(index + 1) >= 0xdc00
      && value.charCodeAt(index + 1) <= 0xdfff) {
      bytes += 4;
      index++;
    } else bytes += 3;
    if (bytes > maxBytes) return true;
  }
  return false;
}

function parsePolicy(content: string): Policy {
  const directives: Policy = new Map();
  for (const rawDirective of content.split(';')) {
    const [rawName, ...rawValues] = rawDirective.trim().split(/\s+/);
    const name = rawName?.toLowerCase();
    if (!name || directives.has(name)) continue;
    directives.set(name, rawValues);
  }
  return directives;
}

function pathMatches(allowedPath: string, scriptPath: string): boolean {
  return allowedPath.endsWith('/')
    ? scriptPath.startsWith(allowedPath)
    : scriptPath === allowedPath || scriptPath.startsWith(`${allowedPath}/`);
}

function sourceMatches(source: string, documentUrl: URL, scriptUrl: URL): boolean {
  const normalizedSource = source.toLowerCase();
  if (normalizedSource === "'self'") return scriptUrl.origin === documentUrl.origin;
  if (normalizedSource === '*') return scriptUrl.protocol === 'http:' || scriptUrl.protocol === 'https:';
  if (/^[a-z][a-z0-9+.-]*:$/.test(normalizedSource)) return scriptUrl.protocol === normalizedSource;
  if (normalizedSource.startsWith("'") || source.startsWith('/')) return false;
  try {
    // Host sources without a scheme inherit the document scheme. The supported
    // wildcard form matches subdomains but never the apex host itself.
    const normalized = /^[a-z][a-z0-9+.-]*:\/\//i.test(source)
      ? source
      : source.startsWith('//') ? '' : `${documentUrl.protocol}//${source}`;
    if (!normalized) return false;
    const wildcard = /^(?<scheme>[a-z][a-z0-9+.-]*):\/\/\*\.(?<host>[^/]+)(?<path>\/.*)?$/i.exec(normalized);
    if (wildcard?.groups) {
      const allowed = new URL(`${wildcard.groups.scheme}://csp-wildcard.${wildcard.groups.host}${wildcard.groups.path ?? ''}`);
      if (allowed.username || allowed.password || allowed.search || allowed.hash) return false;
      const suffix = allowed.hostname.slice('csp-wildcard.'.length);
      if (!suffix || scriptUrl.protocol !== allowed.protocol || scriptUrl.port !== allowed.port
        || scriptUrl.hostname === suffix || !scriptUrl.hostname.endsWith(`.${suffix}`)) return false;
      return pathMatches(allowed.pathname, scriptUrl.pathname);
    }
    const allowed = new URL(normalized);
    if (allowed.username || allowed.password || allowed.search || allowed.hash || allowed.origin !== scriptUrl.origin) return false;
    return pathMatches(allowed.pathname, scriptUrl.pathname);
  } catch {
    return false;
  }
}

function hasUnsupportedRestrictiveSource(sources: string[], destination: CspDestination): boolean {
  return sources.some(source => source.toLowerCase() === "'strict-dynamic'"
    || ((destination === 'script-attr' || destination === 'style-attr') && source.toLowerCase() === "'unsafe-hashes'")
    || /^'nonce-[^']+'$/i.test(source)
    || /^'(?:sha256|sha384|sha512)-[^']+'$/i.test(source));
}

/**
 * Applies a bounded set of resource directives from an HTTP CSP header and
 * meta tags. Policies are retained once observed, so removing or editing a
 * meta tag cannot relax a policy already applied to the document.
 */
export function createCspPolicyChecker(
  document: Document,
  documentUrl: string,
  headerPolicy: string | null = null,
): CspPolicyChecker {
  let parsedDocumentUrl: URL;
  try { parsedDocumentUrl = new URL(documentUrl); }
  catch { return () => false; }
  const policies: Policy[] = [];
  const observedContents = new WeakMap<object, Set<string>>();
  let policyCount = 0;
  let metaPolicyCount = 0;
  // Response Headers.get() combines repeated CSP fields into a comma-list.
  // Each serialized policy remains an independent restriction; every policy
  // must allow a destination for that resource to pass.
  let policyLimitExceeded = false;
  if (headerPolicy !== null) {
    if (!headerPolicy.trim() || exceedsUtf8ByteLimit(headerPolicy, MAX_HEADER_CONTENT_LENGTH)) {
      policyLimitExceeded = true;
    } else {
      const headerPolicies = headerPolicy.split(',');
      if (headerPolicies.length > MAX_HEADER_POLICIES) {
        policyLimitExceeded = true;
      } else {
        for (const rawPolicy of headerPolicies) {
          const content = rawPolicy.trim();
          if (!content || exceedsUtf8ByteLimit(content, MAX_POLICY_CONTENT_LENGTH)
            || policyCount >= MAX_HEADER_POLICIES) {
            policyLimitExceeded = true;
            break;
          }
          policies.push(parsePolicy(content));
          policyCount++;
        }
      }
    }
  }
  const observeMeta = (meta: Element) => {
    if ((meta.getAttribute('http-equiv') ?? '').trim().toLowerCase() !== 'content-security-policy') return;
    const content = meta.getAttribute('content') ?? '';
    if (exceedsUtf8ByteLimit(content, MAX_POLICY_CONTENT_LENGTH)) {
      policyLimitExceeded = true;
      return;
    }
    let contents = observedContents.get(meta);
    if (!contents) {
      contents = new Set();
      observedContents.set(meta, contents);
    }
    if (contents.has(content)) return;
    if (metaPolicyCount >= MAX_META_POLICIES || policyCount >= MAX_META_POLICIES + MAX_HEADER_POLICIES) {
      policyLimitExceeded = true;
      return;
    }
    contents.add(content);
    metaPolicyCount++;
    policyCount++;
    policies.push(parsePolicy(content));
  };
  const observer: CspMetaObserver = {
    observeMeta,
    observeSubtree(root) {
      if (root.nodeType === 1 && (root as Element).tagName === 'meta') observeMeta(root as Element);
      try {
        // Keep a depth-sized stack and stop after the insertion visit limit.
        // Do not push all siblings before checking the limit.
        const stack: Array<{ node: DomNode; childIndex: number }> = [{ node: root, childIndex: 0 }];
        let visited = 0;
        while (stack.length > 0) {
          const frame = stack[stack.length - 1]!;
          if (frame.childIndex >= frame.node.childNodes.length) {
            stack.pop();
            continue;
          }
          if (visited >= MAX_CSP_META_INSERTION_NODES - 1) throw new Error('CSP meta insertion traversal limit exceeded');
          const node = frame.node.childNodes[frame.childIndex++]!;
          visited++;
          if (node.nodeType === 1 && (node as Element).tagName === 'meta') observeMeta(node as Element);
          stack.push({ node, childIndex: 0 });
        }
      } catch {
        // An unvisited suffix could contain a restrictive policy. Fail closed
        // rather than let a very large inserted subtree bypass CSP observation.
        policyLimitExceeded = true;
      }
    },
  };
  let observers = cspMetaObservers.get(document as object);
  if (!observers) {
    observers = new Set();
    cspMetaObservers.set(document as object, observers);
  }
  observers.add(observer);

  // One initial scan is necessary for parser-created metas. Subsequent changes
  // arrive synchronously from the DOM mutation hooks, avoiding a whole-document
  // walk on every CSP decision and inline-handler invocation.
  for (const meta of document.getElementsByTagName('meta')) observeMeta(meta);
  return (destination: CspDestination, resourceUrl: string | null): boolean => {
    if (policyLimitExceeded) return false;
    for (const policy of policies) {
      const sources = DIRECTIVE_FALLBACKS[destination]
        .map(directive => policy.get(directive))
        .find((candidate): candidate is string[] => candidate !== undefined);
      if (!sources) continue;
      // Nonces, hashes, and strict-dynamic change script/style source
      // semantics. Since those mechanisms are not implemented, reject rather
      // than silently widening their policy.
      if ((destination === 'script' || destination === 'script-attr' || destination === 'style' || destination === 'style-attr')
        && hasUnsupportedRestrictiveSource(sources, destination)) return false;
      if (resourceUrl === null) {
        if ((destination !== 'script' && destination !== 'script-attr' && destination !== 'style' && destination !== 'style-attr')
          || !sources.some(source => source.toLowerCase() === "'unsafe-inline'")) return false;
        continue;
      }
      let parsedResourceUrl: URL;
      try { parsedResourceUrl = new URL(resourceUrl, parsedDocumentUrl); }
      catch { return false; }
      if (!sources.some(source => sourceMatches(source, parsedDocumentUrl, parsedResourceUrl))) return false;
    }
    return true;
  };
}

/** Inline style text is retained in the DOM but cannot affect rendering if CSP blocks it. */
export function isInlineStyleAttributeAllowed(element: Element): boolean {
  const engine = (element.ownerDocument as any)?._engine;
  return typeof engine?.allowsCspResource !== 'function'
    || engine.allowsCspResource('style-attr', null);
}
