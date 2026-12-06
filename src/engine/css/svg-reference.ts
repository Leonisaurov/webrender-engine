import { Element } from '../dom/nodes';

const URL_FUNCTION = /^url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^)]*))\s*\)$/i;

function unescapeCss(value: string): string {
  return value.replace(/\\([0-9a-fA-F]{1,6})(?:\r\n|[\t\n\f\r ])?|\\([\s\S])/g,
    (_match, hex: string | undefined, escaped: string | undefined) => {
      if (!hex) return escaped ?? '';
      const codePoint = parseInt(hex, 16);
      return codePoint === 0 || codePoint > 0x10ffff || codePoint >= 0xd800 && codePoint <= 0xdfff
        ? '\ufffd' : String.fromCodePoint(codePoint);
    });
}

export function cssReferenceBaseUrl(element: Element, properties: string[]): string {
  const engine = (element.ownerDocument as any)?._engine;
  const style = (element as any)._computedStyle;
  const resourceBases = style?._resourceBases as Map<string, string | null> | undefined;
  for (const property of properties) {
    if (resourceBases?.has(property) && /url\(/i.test(style?.get?.(property) ?? '')) {
      return resourceBases.get(property) || engine?.baseUrl || engine?.currentUrl || '';
    }
  }
  const inline = element.style;
  if (inline && properties.some(property => /url\(/i.test(inline.getPropertyValue(property)))) {
    return engine?.baseUrl || engine?.currentUrl || '';
  }
  const rules = (element as any)._usedRules as Array<{
    rule?: { sheetUrl?: string | null };
    declarations?: Array<{ prop: string }>;
  }> | undefined;
  for (let index = (rules?.length ?? 0) - 1; index >= 0; index--) {
    const used = rules![index];
    if (used.declarations?.some(declaration => properties.includes(declaration.prop)) && used.rule?.sheetUrl) {
      return used.rule.sheetUrl;
    }
  }
  return engine?.baseUrl || engine?.currentUrl || '';
}

function findById(root: Element, id: string): Element | null {
  if (root.id === id) return root;
  for (const child of root.children) {
    const match = findById(child, id);
    if (match) return match;
  }
  return null;
}

export function resolveSvgCssReference(
  element: Element,
  raw: string,
  expectedTag: string,
  resolveDocument?: (url: string, baseUrl: string) => Element | null,
  requestDocument?: (url: string, baseUrl: string) => void,
  properties = ['clip-path'],
): Element | null {
  const trimmed = raw.trim();
  const match = trimmed.match(URL_FUNCTION);
  if (!element.ownerDocument || /^url\(/i.test(trimmed) && !match) return null;
  const reference = unescapeCss(match
    ? match[1] ?? match[2] ?? match[3] ?? ''
    : trimmed).trim();
  const hash = reference.lastIndexOf('#');
  if (hash < 0) return null;
  const documentUrl = reference.slice(0, hash).trim();
  let id = reference.slice(hash + 1);
  try { id = decodeURIComponent(id); } catch { /* Preserve partially escaped fragment IDs. */ }
  if (!id) return null;

  let target: Element | null;
  if (!documentUrl) target = element.ownerDocument.getElementById(id);
  else {
    const baseUrl = cssReferenceBaseUrl(element, properties);
    const engine = (element.ownerDocument as any)?._engine;
    const resources = engine?.resources;
    const absoluteUrl = resources?.resolveUrl
      ? resources.resolveUrl(documentUrl, baseUrl || engine.baseUrl || '/')
      : documentUrl;
    const externalDocument = resolveDocument
      ? resolveDocument(documentUrl, baseUrl)
      : resources?.getCachedSvgDocument?.(absoluteUrl) ?? null;
    if (!externalDocument) {
      if (requestDocument) requestDocument(documentUrl, baseUrl);
      else if (resources?.loadSvgDocument) {
        void resources.loadSvgDocument(absoluteUrl).then((loaded: Element | null) => {
          if (loaded) engine.invalidate?.('paint');
        });
      }
      return null;
    }
    target = findById(externalDocument, id);
  }
  return target?.namespace === 'svg' && target.tagName === expectedTag ? target : null;
}
