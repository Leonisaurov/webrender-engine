import type { RenderEngine } from '../../src/engine/engine';
import type { DomNode, Element } from '../../src/engine/dom/nodes';
import type { ComputedStyle } from '../../src/engine/css/cascade';

// Bounded trusted projection adapted from AndroidInspector. No guest evaluation.
const PAGE_SIZE = 64;
const MAX_VISITED = 32768;
const MAX_DEPTH = 128;
const MAX_STYLE_DECLARATIONS = 512;
const MAX_STYLE_CHARS = 32768;

type InspectorNode = { id: number; tag: string; label: string; hasChildren: boolean; index: number; text?: string; textOnly?: boolean };
const cut = (value: unknown, max = 256): string => typeof value === 'string' ? value.slice(0, max) : '';

/** Trusted document projection and bounded CSS editing; never exposed as page globals. */
export class LinuxInspector {
  private consoleSince = 0;
  private generation = 0;
  constructor(private readonly engine: () => RenderEngine | null) {}
  reset(): void { this.generation++; this.consoleSince = 0; }

  private root(expected: number = this.generation): Element | null {
    if (!Number.isSafeInteger(expected) || expected !== this.generation) return null;
    return this.engine()?.document?.documentElement ?? null;
  }

  private find(root: Element, id: number): DomNode | null {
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
      if (child.uid === id) return child;
      if (child.childNodes.length && stack.length < MAX_DEPTH) stack.push({ node: child, child: 0 });
    }
    return null;
  }

  private describe(node: DomNode, index: number): InspectorNode {
    if (node.nodeType !== 1) {
      const tag = node.nodeType === 3 ? '#text' : node.nodeType === 8 ? '#comment' : '#node';
      const text = cut(node.nodeValue, 512);
      const label = tag + ' ' + JSON.stringify(text.length === 512 ? text + '…' : text);
      return { id: node.uid, tag, label, text, hasChildren: node.childNodes.length > 0, index };
    }
    const el = node as Element;
    let directText = '';
    for (let i = 0; i < Math.min(el.childNodes.length, 64) && directText.length < 512; i++) {
      const child = el.childNodes[i];
      if (child.nodeType === 3) directText += cut(child.nodeValue, 512 - directText.length);
    }
    const textOnly = el.childNodes.length > 0 && el.childNodes.length <= 64 && el.childNodes.every(child => child.nodeType === 3);
    const tag = cut(el.tagName, 64);
    const id = cut(el.id, 100);
    const classes = cut(el.getAttribute('class'), 128).trim().split(/\s+/).filter(Boolean).slice(0, 3);
    return { id: el.uid, tag, label: `<${tag}${id ? '#' + id : ''}${classes.length ? '.' + classes.join('.') : ''}>`,
      hasChildren: el.childNodes.length > 0, index, text: directText, textOnly };
  }

  tree(expected = this.generation, parentId = 0, offset = 0) {
    const root = this.root(expected);
    if (!root || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(parentId)) return null;
    const parent = parentId === 0 ? null : this.find(root, parentId);
    if (parentId !== 0 && !parent) return null;
    const children = parent ? parent.childNodes : [root];
    const nodes = children.slice(offset, offset + PAGE_SIZE).map((el, n) => this.describe(el, offset + n));
    return { generation: this.generation, parentId, offset, total: children.length, nodes,
      nextOffset: offset + nodes.length < children.length ? offset + nodes.length : null };
  }


  snapshot(expected: number, id: number, offset: number, clear: boolean) {
    const engine = this.engine(), root = this.root(expected);
    if (!engine || !root) return null;
    if (clear) this.consoleSince = Date.now();
    const target = id === 0 ? root : this.find(root, id);
    if (!target) return null;
    const parent = target.parentNode;
    const parentId = parent && target !== root ? parent.uid : 0;
    const tree = this.tree(expected, target.uid, offset);
    if (!tree) return null;
    const selected = this.describe(target, 0);
    const el = target.nodeType === 1 ? target as Element : null;
    const styles: string[] = [];
    let chars = 0, count = 0, truncated = false;
    const add = (line: string) => {
      if (count >= MAX_STYLE_DECLARATIONS || chars + line.length > MAX_STYLE_CHARS) { truncated = true; return false; }
      styles.push(line); chars += line.length; count++; return true;
    };
    // Actual cascade matched rules; no guessed winner status. Linux base does not
    // have Android's newer cascade-trace/edit contract, so this is read-only.
    if (el) {
      add('Computed values');
      const cs = el._computedStyle as ComputedStyle | undefined;
      for (const [name, value] of cs?.longhands ?? []) {
        if (count >= 384 || !add(cut(name, 128) + ': ' + cut(value, 768))) { truncated = true; break; }
      }
      add(''); add('Authored / UA matching declarations (not all declarations win)');
      add('element.style');
      for (const [name] of el.style.entries()) {
        if (!add('  ' + cut(name,128) + ': ' + cut(el.style.getPropertyValue(name),768))) break;
      }
      const seen = new Set<unknown>();
      for (const entry of el._usedRules ?? []) {
        if (seen.has(entry.rule)) continue;
        if (seen.size >= 64 || !add(cut(entry.rule.selectorText, 256))) { truncated = true; break; }
        seen.add(entry.rule);
        for (const item of entry.rule.declarations ?? []) {
          if (!add('  ' + cut(item.prop,128) + ': ' + cut(item.value,768) + (item.important ? ' !important' : ''))) break;
        }
      }
    }
    if (truncated) styles.push('… bounded output truncated');
    return { ...tree, selected, parentId, targetId: target.uid, styles: styles.join('\n'),
      console: this.console().map(e => '['+e.level+' / '+e.source+'] '+e.message).join('\n') };
  }
  currentGeneration() { return this.generation; }
  console() {
    const engine = this.engine();
    const entries = engine?.consoleEntries ?? [];
    return entries.slice(-48).filter(entry => entry.time >= this.consoleSince).map(entry => {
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
      return { level: entry.level, source: entry.source, message: message.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/https?:\/\/[^\s]+/gi, '[URL]'), time: entry.time };
    });
  }

}
