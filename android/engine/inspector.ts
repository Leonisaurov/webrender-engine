import type { RenderEngine } from '../../src/engine/engine';
import type { DomNode, Element } from '../../src/engine/dom/nodes';
import type { ComputedStyle } from '../../src/engine/css/cascade';
import { ClientRectGeometry, createGeometryBudgetContext } from '../../src/engine/layout/client-rects';

const PAGE_SIZE = 64;
const MAX_VISITED = 32768;
const MAX_DEPTH = 128;
const MAX_STYLE_DECLARATIONS = 512;
const MAX_STYLE_CHARS = 32768;

type InspectorNode = { id: number; tag: string; label: string; hasChildren: boolean; index: number };
type Declaration = { name: string; value: string; important: boolean };
type InspectorRule = { selector: string; source: string; declarations: Declaration[] };
const cut = (value: unknown, max = 256): string => typeof value === 'string' ? value.slice(0, max) : '';

/** Trusted host projection only. No DOM wrappers, guest code evaluation, or persistent node references. */
export class AndroidInspector {
  private generation = 0;
  constructor(private readonly engine: () => RenderEngine | null) {}
  reset(): void { this.generation++; }

  private root(expected: number = this.generation): Element | null {
    if (!Number.isSafeInteger(expected) || expected !== this.generation) return null;
    return this.engine()?.document?.documentElement ?? null;
  }

  private find(root: Element, id: number): Element | null {
    if (!Number.isSafeInteger(id) || id < 1) return null;
    // Iterative bounded walk; never serialize the whole DOM or retain dead nodes.
    const stack: Array<{ node: DomNode; child: number }> = [{ node: root, child: 0 }];
    let visited = 1;
    if (root.uid === id) return root;
    while (stack.length && visited < MAX_VISITED) {
      const frame = stack[stack.length - 1];
      if (frame.child >= frame.node.childNodes.length) { stack.pop(); continue; }
      const child = frame.node.childNodes[frame.child++];
      visited++;
      if (child.nodeType === 1 && child.uid === id) return child as Element;
      if (child.childNodes.length && stack.length < MAX_DEPTH) stack.push({ node: child, child: 0 });
    }
    return null;
  }

  private describe(el: Element, index: number): InspectorNode {
    const tag = cut(el.tagName, 64);
    const id = cut(el.id, 100);
    const classes = cut(el.getAttribute('class'), 128).trim().split(/\s+/).filter(Boolean).slice(0, 3);
    return { id: el.uid, tag, label: `<${tag}${id ? '#' + id : ''}${classes.length ? '.' + classes.join('.') : ''}>`,
      hasChildren: el.children.length > 0, index };
  }

  tree(expected = this.generation, parentId = 0, offset = 0) {
    const root = this.root(expected);
    if (!root || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(parentId)) return null;
    const parent = parentId === 0 ? null : this.find(root, parentId);
    if (parentId !== 0 && !parent) return null;
    const children = parent ? parent.children : [root];
    const nodes = children.slice(offset, offset + PAGE_SIZE).map((el, n) => this.describe(el, offset + n));
    return { generation: this.generation, parentId, offset, total: children.length, nodes,
      nextOffset: offset + nodes.length < children.length ? offset + nodes.length : null };
  }

  at(x: number, y: number) {
    const engine = this.engine();
    const root = this.root();
    if (!engine || !root || !Number.isFinite(x) || !Number.isFinite(y) ||
        x < 0 || y < 0 || x >= engine.viewport.width || y >= engine.viewport.height) return null;
    engine.flushLayout();
    const hit = engine.input?.hit({ clientX: x, clientY: y,
      docX: x + engine.rootScroll.x, docY: y + engine.rootScroll.y });
    return hit ? this.selection(engine, root, hit.element) : null;
  }

  select(expected: number, id: number) {
    const engine = this.engine();
    const root = this.root(expected);
    if (!engine || !root) return null;
    const el = this.find(root, id);
    if (!el) return null;
    engine.flushLayout();
    return this.selection(engine, root, el);
  }

  clear() { return { generation: this.generation }; }

  private selection(engine: RenderEngine, root: Element, el: Element) {
    if (!el.isConnected) return null;
    const ancestors: InspectorNode[] = [];
    let cursor: Element | null = el;
    let selected: InspectorNode | null = null;
    for (let depth = 0; cursor && depth < MAX_DEPTH; depth++) {
      const parent: Element | null = cursor.parentElement;
      const node = this.describe(cursor, parent ? parent.children.indexOf(cursor) : 0);
      if (!selected) selected = node;
      else ancestors.push(node);
      if (cursor === root) break;
      cursor = parent;
    }
    if (!selected || cursor !== root) return null;
    ancestors.reverse();

    // Same viewport geometry used by the JS/Lua CSSOM APIs, including scroll and transforms.
    let bounds: { x: number; y: number; width: number; height: number } | null = null;
    try {
      const geometry = new ClientRectGeometry(engine);
      const budget = { maxWork: 32768, maxResults: 1024, operation: 'Android inspector geometry' };
      const accounting = createGeometryBudgetContext(budget);
      const union = geometry.boundingClientRectFor(el, budget, accounting);
      const rect = union ? geometry.viewportRectFor(el, union, budget, accounting) : null;
      if (rect && [rect.left, rect.top, rect.width, rect.height].every(Number.isFinite)) {
        bounds = { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
      }
    } catch { /* A costly geometry query does not invalidate the node's styles. */ }

    const computed: Array<{ name: string; value: string }> = [];
    const matched: InspectorRule[] = [];
    let chars = 0, declarations = 0, truncated = false;
    const declaration = (name: unknown, value: unknown, important = false): Declaration | null => {
      const n = cut(name, 128), v = cut(value, 768);
      if (declarations >= MAX_STYLE_DECLARATIONS || chars + n.length + v.length > MAX_STYLE_CHARS) {
        truncated = true; return null;
      }
      if (typeof value === 'string' && value.length > v.length) truncated = true;
      declarations++; chars += n.length + v.length;
      return { name: n, value: v, important };
    };
    // Inline declarations first; the engine's matching stylesheet rules follow. No claims
    // that every matched declaration wins: the separate computed list contains cascade results.
    const inline: Declaration[] = [];
    for (const [name, value] of el.style?.entries?.() ?? []) {
      const d = declaration(name, value, el.style.getPropertyPriority(name) === 'important');
      if (!d) break;
      inline.push(d);
    }
    if (inline.length) matched.push({ selector: 'element.style', source: 'inline', declarations: inline });
    const cs = el._computedStyle as ComputedStyle | undefined;
    if (cs) {
      // Keep both authored and computed lists useful even for a very large rule.
      let count = 0;
      for (const [name, value] of cs.longhands) {
        if (count++ >= 384) { truncated = true; break; }
        const d = declaration(name, value);
        if (!d) break;
        computed.push({ name: d.name, value: d.value });
      }
    }
    for (const entry of el._usedRules ?? []) {
      if (matched.length >= 64 || chars >= MAX_STYLE_CHARS || declarations >= MAX_STYLE_DECLARATIONS) {
        truncated = true; break;
      }
      const selector = cut(entry.rule.selectorText, 256), source = cut(entry.rule.sheetUrl, 384);
      chars += selector.length + source.length;
      const values: Declaration[] = [];
      for (const item of entry.rule.declarations ?? []) {
        const d = declaration(item.prop, item.value, !!item.important);
        if (!d) break;
        values.push(d);
      }
      if (values.length) matched.push({ selector, source, declarations: values });
    }
    return { generation: this.generation, selected, ancestors, bounds, computed, matched, truncated };
  }

  console() {
    const engine = this.engine();
    const entries = engine?.consoleEntries ?? [];
    return entries.slice(-48).map(entry => {
      let message = '';
      // Avoid joining unlimited guest text or inspecting arbitrary guest object fields.
      for (const part of entry.parts.slice(0, 32)) {
        let text = '';
        try { text = part === null ? 'null' : ['string', 'number', 'boolean', 'undefined', 'bigint'].includes(typeof part)
          ? String(part) : '[object]'; } catch { text = '[unavailable]'; }
        const remaining = 2048 - message.length;
        message += ((message ? ' ' : '') + text).slice(0, remaining);
        if (message.length >= 2048) break;
      }
      return { level: entry.level, source: entry.source, message, time: entry.time };
    });
  }
}
