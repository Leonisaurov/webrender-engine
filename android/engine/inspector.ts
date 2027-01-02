import type { RenderEngine } from '../../src/engine/engine';
import { androidHttpOrigin, resolveAndroidResourceUrl } from './http-origin';
import type { DomNode, Element } from '../../src/engine/dom/nodes';
import { parseStylesheet, type StyleRule } from '../../src/engine/css/parser';
import { supportsEngineDeclaration } from '../../src/engine/css/supports';
import type { ComputedStyle, InspectorCascadeTrace, InspectorDeclarationStatus } from '../../src/engine/css/cascade';
import { ClientRectGeometry, createGeometryBudgetContext } from '../../src/engine/layout/client-rects';

const PAGE_SIZE = 64;
const MAX_VISITED = 32768;
const MAX_DEPTH = 128;
const MAX_STYLE_DECLARATIONS = 512;
const MAX_STYLE_CHARS = 32768;

type InspectorNode = { id: number; tag: string; label: string; hasChildren: boolean; index: number; text?: string; textOnly?: boolean; attributes?: Array<{name:string;value:string;editable:boolean}>; attributesTruncated?:boolean };
type Declaration = { name: string; value: string; important: boolean; index: number; status: InspectorDeclarationStatus; editable: boolean };
type InspectorRule = { selector: string; source: string; declarations: Declaration[]; ruleId: number; editable: boolean };
const MAX_DOM_EDIT_NODES=1024;
const MAX_DOM_EDIT_DEPTH=64;
const PASSIVE_TAGS=new Set('div span p section article aside header footer main nav h1 h2 h3 h4 h5 h6 ul ol li dl dt dd strong em b i small mark code pre blockquote figure figcaption'.split(' '));
const SECRET_ATTR=/(?:token|password|passcode|secret|credential|authorization|cookie|session|authcode|one-time|otp|(?:^|[-_])pin(?:$|[-_])|cvv|cvc|cardnumber|creditcard)/i;
const RESERVED_ATTR=/^(?:on|src|href|action|formaction|ping|poster|srcdoc|xlink|xmlns|integrity|nonce|value|contenteditable|autofocus|form|download|target)/i;
const SAFE_ATTR=/^(?:id|class|name|title|lang|dir|role|hidden|width|height|style|(?:aria|data)-[a-z0-9][a-z0-9_-]{0,90})$/;
const safeAttributeName=(name:string)=>SAFE_ATTR.test(name)&&!SECRET_ATTR.test(name)&&!RESERVED_ATTR.test(name);
const MAX_ATTR_EDIT=2048;
const SAFE_LOCAL_STYLE=/^(?:color|background-color|opacity|display|visibility|position|top|right|bottom|left|z-index|box-sizing|font-size|font-weight|line-height|letter-spacing|word-spacing|text-align|(?:min-|max-)?(?:width|height)|(?:margin|padding)(?:-(?:top|right|bottom|left|block|inline)(?:-start|-end)?)?|border(?:-(?:top|right|bottom|left))?-(?:color|width|style)|border-radius|flex(?:-grow|-shrink|-basis|-direction|-wrap)?|justify-content|align-items|align-self|gap|row-gap|column-gap|overflow(?:-x|-y)?)$/;
function safeAttributeValue(name:string,value:string):boolean {
  if(value.length>MAX_ATTR_EDIT||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(value))return false;
  if(name==='dir')return ['','ltr','rtl','auto'].includes(value);
  if(name==='width'||name==='height')return /^\d{1,6}$/.test(value);
  if(name!=='style')return true;
  if(/[{}@\\]/.test(value)||/(?:url|image-set)\s*\(/i.test(value))return false;
  const items=value.split(';').map(s=>s.trim()).filter(Boolean);
  if(items.length>32)return false;
  for(const item of items){const i=item.indexOf(':');if(i<=0)return false;
    const key=item.slice(0,i).trim().toLowerCase();const val=item.slice(i+1).trim().replace(/\s*!important$/i,'').trim();
    if(!SAFE_LOCAL_STYLE.test(key)||!val||!supportsEngineDeclaration(key,val))return false;}
  return true;
}
const editableElement=(node:DomNode)=>passive(node)||node.nodeType===1&&(node as Element).namespaceURI==='http://www.w3.org/1999/xhtml'&&(node as Element).tagName==='img';
const attributeRedacted=(name:string)=>/^(?:value|nonce|integrity|authorization|cookie)$/i.test(name)||SECRET_ATTR.test(name);
const visibleAttr=(value:string)=>value.replace(/[\u202a-\u202e\u2066-\u2069]/g,'\ufffd');
const passive=(node:DomNode)=>node.nodeType===1&&(node as Element).namespaceURI==='http://www.w3.org/1999/xhtml'&&PASSIVE_TAGS.has((node as Element).tagName);
const cut = (value: unknown, max = 256): string => typeof value === 'string' ? value.slice(0, max).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ') : '';


/** Trusted document projection and bounded CSS editing; never exposed as page globals. */
export class AndroidInspector {
  private generation = 0;
  private selectedId = 0;
  private rules = new WeakMap<StyleRule, number>();
  private nextRuleId = 1;
  private ruleId(rule: StyleRule): number {
    let id = this.rules.get(rule);
    if (id === undefined) { id = this.nextRuleId++; this.rules.set(rule, id); }
    return id;
  }
  constructor(private readonly engine: () => RenderEngine | null) {}
  reset(): void { this.generation++; this.selectedId=0; this.rules = new WeakMap(); this.nextRuleId = 1; }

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
    const attributes: Array<{name:string;value:string;editable:boolean;truncated?:boolean;redacted?:boolean}>=[];
    let attributesTruncated=false,chars=0;
    for(const [name,value] of el._attrs) {
      if(attributes.length>=64||chars>=8192){attributesTruncated=true;break;}
      const redacted=attributeRedacted(name);
      const safeName=visibleAttr(name).slice(0,256),safeValue=redacted?'[redacted]':visibleAttr(value).slice(0,Math.min(2048,8192-chars));
      const truncated=!redacted&&(safeValue!==value||safeName!==name);
      attributes.push({name:safeName,value:safeValue,editable:editableElement(el)&&!redacted&&!truncated&&safeAttributeName(name)&&safeAttributeValue(name,value),truncated,redacted});
      chars+=safeName.length+safeValue.length;
      if(truncated)attributesTruncated=true;
    }
    const id = cut(el.id, 100);
    const classes = cut(el.getAttribute('class'), 128).trim().split(/\s+/).filter(Boolean).slice(0,3);
    // Keep the established host descriptor (used by navigation and tests); the UI renders structured attributes instead.
    return { id: el.uid, tag, label: `<${tag}${id ? '#' + id : ''}${classes.length ? '.' + classes.join('.') : ''}>`,
      hasChildren: el.childNodes.length > 0, index, text: directText, textOnly, attributes, attributesTruncated };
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

  attributeDetails(expected:number,id:number,index:number,offset:number){
    const root=this.root(expected),node=root&&this.find(root,id);
    if(!node||node.uid!==this.selectedId||node.nodeType!==1||!Number.isSafeInteger(index)||index<0||!Number.isSafeInteger(offset)||offset<0)return null;
    const el=node as Element;if(index>=el._attrs.size)return null;
    let position=0;for(const [name,value] of el._attrs){if(position++!==index)continue;
      const redacted=attributeRedacted(name),full=redacted?'[redacted]':visibleAttr(value);
      if(offset>full.length)return null;
      const chunk=full.slice(offset,offset+4096);return {name:visibleAttr(name).slice(0,1024),value:chunk,offset,totalValue:full.length,total:el._attrs.size,index,nextOffset:offset+chunk.length<full.length?offset+chunk.length:null,editable:offset===0&&full.length<=MAX_ATTR_EDIT&&editableElement(el)&&!redacted&&full===value&&safeAttributeName(name)&&safeAttributeValue(name,value)};
    }return null;
  }

  /** Small trusted browser-shell projection. Never expose page globals or evaluate page code. */
  metadata() {
    const engine = this.engine(), doc = engine?.document;
    if (!engine || !doc) return null;
    const icons: string[] = [];
    const isHead = (node: DomNode): boolean => node.nodeType === 1 && (node as Element).tagName.toLowerCase() === 'head';
    // Current parser's HEAD_ELEMENTS excludes explicit "head": its authored
    // element can be a direct child of the implicit body. Read that actual
    // parsed element as a bounded compatibility fallback, not synthesized HTML.
    const htmlHead = doc.documentElement?.childNodes.slice(0,128).find(isHead) as Element | undefined;
    const bodyHead = doc.body?.childNodes.slice(0,128).find(isHead) as Element | undefined;
    const head = doc.head ?? htmlHead ?? bodyHead;
    const headSource = doc.head ? 'document' : htmlHead ? 'html-child' : bodyHead ? 'body-child' : 'none';
    let title = '';
    let linkCount = 0;
    let base = engine.baseUrl || engine.currentUrl;
    if (head) {
      for (const node of head.childNodes.slice(0,128)) {
        if (node.nodeType === 1 && (node as Element).tagName.toLowerCase() === 'title') { title = cut((node as Element).textContent,100).trim(); break; }
      }
      for (const child of head.childNodes.slice(0, 128)) {
        if (child.nodeType !== 1 || (child as Element).tagName.toLowerCase() !== 'base') continue;
        const href = (child as Element).getAttribute('href');
        if (href && href.length <= 2048) { const resolved = resolveAndroidResourceUrl(href, base); if (androidHttpOrigin(resolved)) base = resolved; }
        break;
      }
      for (const child of head.childNodes.slice(0, 128)) {
        if (child.nodeType !== 1) continue;
        const link = child as Element;
        if (link.tagName.toLowerCase() !== 'link' || !(link.getAttribute('rel') || '').toLowerCase().split(/\s+/).includes('icon')) continue;
        linkCount++;
        const href = link.getAttribute('href');
        if (!href || href.length > 2048) continue;
        try {
          const url = resolveAndroidResourceUrl(href, base);
          if (androidHttpOrigin(url) && url.length <= 2048 && !icons.includes(url)) {
            icons.push(url);
            if (icons.length >= 3) break;
          }
        } catch {}
      }
    }
    return { title: title || cut(doc._title,100).trim(), icons, headFound: !!head, headSource, linkCount };
  }

  /** Trusted shell-only context; do not project values of sensitive controls. */
  context(x: number, y: number) {
    const engine=this.engine();
    if (!engine || !this.root() || !Number.isFinite(x) || !Number.isFinite(y) ||
        x<0 || y<0 || x>=engine.viewport.width || y>=engine.viewport.height) return null;
    engine.flushLayout();
    const hit=engine.input?.hit({clientX:x,clientY:y,docX:x+engine.rootScroll.x,docY:y+engine.rootScroll.y});
    const node=hit?.element;
    if(!node)return null;
    let el:Element|null=node,href='';
    for(let i=0;el&&i<64;i++,el=el.parentElement){
      if(el.tagName.toLowerCase()==='a'){
        const raw=el.getAttribute('href');
        if(raw&&raw.length<=4096){try{const resolved=resolveAndroidResourceUrl(raw,engine.baseUrl||engine.currentUrl);if(resolved.length<=4096&&androidHttpOrigin(resolved))href=resolved;}catch{}}
        break;
      }
    }
    const target=engine.focusedElement;
    const same=!!target&&target===node&&!target.disabled;
    const editable=same&&(target!.tagName==='textarea'||target!.tagName==='input'&&['text','search','url','tel','email','number'].includes(target!.type));
    const sensitive=!!target&&(target.type==='password'||/(?:password|passcode|secret|token|credential|otp|(?:^|[-_])pin(?:$|[-_])|cvv|cvc|cardnumber|creditcard|authcode)/i.test([target.id,target.getAttribute('name'),target.getAttribute('autocomplete')].join(' '))||/^(?:one-time-code|current-password|new-password|cc-)/i.test(target.getAttribute('autocomplete')??''));
    let length=0, start=0,end=0, selectedText='';
    if(editable&&!sensitive){
      const value=String(target!.value??'');
      const a=(target as any)._selectionStart,z=(target as any)._selectionEnd;
      if(value.length<=65536){
        length=value.length;
        if(Number.isSafeInteger(a)&&Number.isSafeInteger(z)&&a>=0&&z>=0&&a<=length&&z<=length){
          start=Math.min(a,z);end=Math.max(a,z);
          if(end-start<=4096)selectedText=value.slice(start,end);
        }
      }
    }
    return {generation:this.generation,node:node.uid,href,editable:editable&&!sensitive&&length>0,length,start,end,selectedText};
  }

  contextSelectAll(x:number,y:number,generation:number,node:number,length:number) {
    const engine=this.engine(), context=this.context(x,y);
    if(!engine||!context||context.generation!==generation||context.node!==node||!context.editable||context.length!==length)
      throw new Error('Stale context selection');
    engine.input?.setSelection(0,length);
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

  clear() { this.selectedId=0; return { generation: this.generation }; }

  private selection(engine: RenderEngine, root: Element, target: DomNode) {
    if (!target.isConnected) return null;
    const el = target.nodeType === 1 ? target as Element : null;
    const ancestors: InspectorNode[] = [];
    let cursor: DomNode | null = target;
    let selected: InspectorNode | null = null;
    for (let depth = 0; cursor && depth < MAX_DEPTH; depth++) {
      const parent: DomNode | null = cursor.parentNode;
      const node = this.describe(cursor, cursor === root ? 0 : parent ? parent.childNodes.indexOf(cursor) : 0);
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
      if (!el) throw new Error('No element box');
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
    let trace: InspectorCascadeTrace | undefined;
    if (el) {
      try { trace = engine.styleEngine.inspectCascade(el, (el.parentElement?._computedStyle as ComputedStyle | undefined) ?? null); }
      catch { /* An unavailable trace is marked unknown; never infer from value strings. */ }
    }
    let chars = 0, declarations = 0, truncated = false;
    const declaration = (name: unknown, value: unknown, important = false, index = -1, status: InspectorDeclarationStatus = 'unknown', canEdit = false): Declaration | null => {
      const n = cut(name, 128), v = cut(value, 768);
      if (declarations >= MAX_STYLE_DECLARATIONS || chars + n.length + v.length > MAX_STYLE_CHARS) {
        truncated = true; return null;
      }
      if (typeof value === 'string' && value.length > v.length) truncated = true;
      declarations++; chars += n.length + v.length;
      return { name: n, value: v, important, index, status, editable: canEdit && typeof value === 'string' && value.length === v.length };
    };
    // Inline declarations first; the engine's matching stylesheet rules follow. No claims
    // that every matched declaration wins: the separate computed list contains cascade results.
    const inline: Declaration[] = [];
    let inlineIndex = 0;
    for (const [name] of el?.style?.entries?.() ?? []) {
      const d = declaration(name, el!.style.getPropertyValue(name), el!.style.getPropertyPriority(name) === 'important', inlineIndex++, trace?.status(name) ?? 'unknown', true);
      if (!d) break;
      inline.push(d);
    }
    if (el) matched.push({ selector: 'element.style', source: 'inline', declarations: inline, ruleId: 0, editable: true });
    const seen = new Set<StyleRule>();
    for (const entry of el?._usedRules ?? []) {
      if (seen.has(entry.rule)) continue;
      seen.add(entry.rule);
      if (matched.length >= 64 || chars >= MAX_STYLE_CHARS || declarations >= MAX_STYLE_DECLARATIONS) {
        truncated = true; break;
      }
      const selector = cut(entry.rule.selectorText, 256), source = cut(entry.rule.sheetUrl, 384);
      chars += selector.length + source.length;
      const values: Declaration[] = [];
      const ua = engine.uaSheet.rules.includes(entry.rule);
      const editable = ua || engine.styleSheets.some(sheet => sheet.rules.includes(entry.rule));
      let ruleIndex = 0;
      for (const item of entry.rule.declarations ?? []) {
        const d = declaration(item.prop, item.value, !!item.important, ruleIndex++, trace?.status(item) ?? 'unknown', editable);
        if (!d) break;
        values.push(d);
      }
      matched.push({ selector, source: ua ? 'user agent · documento actual' : source || 'stylesheet', declarations: values, ruleId: this.ruleId(entry.rule), editable });
    }
    const cs = el?._computedStyle as ComputedStyle | undefined;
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
    this.selectedId=target.uid;
    const canDelete=this.canDelete(root,target);
    const domPolicy={canAdd:!!el&&editableElement(el)&&el._attrs.size<64,canRename:!!el&&passive(el)&&canDelete&&this.retainedAttrs(el),canDelete};
    return { generation: this.generation, selected, ancestors, bounds, computed, matched, truncated, domPolicy };
  }

  edit(expected: number, nodeId: number, ruleId: number, rawName: string, rawValue: string, important: boolean, original?: {index:number; name:string; value:string; important:boolean}) {
    const engine = this.engine(), root = this.root(expected);
    const target = root && this.find(root, nodeId);
    if (!engine || !target || target.nodeType !== 1) throw new Error('Elemento no disponible');
    if (!Number.isSafeInteger(ruleId) || typeof rawName !== 'string' || typeof rawValue !== 'string' ||
        rawName.length > 128 || rawValue.length > 4096 || typeof important !== 'boolean') {
      throw new Error('Declaración inválida');
    }
    const name = rawName.trim().startsWith('--') ? rawName.trim() : rawName.trim().toLowerCase();
    const value = rawValue.trim();
    if (!/^(?:--[\w-]+|[a-z][a-z0-9-]*)$/.test(name) || (value && !supportsEngineDeclaration(name, value))) {
      throw new Error('Propiedad o valor CSS no compatible');
    }
    const parsed = value ? parseStylesheet('.aurora-inspector { ' + name + ': ' + value +
      (important ? ' !important' : '') + '; }', null).rules : [];
    const candidate = parsed[0] as StyleRule | undefined;
    if (value && (parsed.length !== 1 || candidate?.declarations?.length !== 1 ||
        candidate.declarations[0].prop !== name || candidate.declarations[0].important !== important)) {
      throw new Error('Introduce una única declaración CSS válida');
    }
    const el = target as Element;
    engine.flushLayout();
    if (original && (!Number.isSafeInteger(original.index) || original.index < 0 ||
        typeof original.name !== 'string' || typeof original.value !== 'string' ||
        typeof original.important !== 'boolean')) throw new Error('Declaración original inválida');
    if (ruleId === 0) {
      if (original && (el.style.getPropertyValue(original.name) !== original.value ||
          (el.style.getPropertyPriority(original.name) === 'important') !== original.important)) {
        throw new Error('La declaración cambió; actualiza la selección');
      }
      // Apply the requested value before removing a renamed property.
      if (value) {
        el.style.setProperty(name, value, important ? 'important' : '');
        if (!el.style.getPropertyValue(name)) throw new Error('El estilo inline no aceptó ese valor');
      }
      if (!value || original && original.name !== name) el.style.removeProperty(original?.name ?? name);
    } else {
      const rule = el._usedRules?.find(entry => this.rules.get(entry.rule) === ruleId)?.rule as StyleRule | undefined;
      if (!rule || (!engine.uaSheet.rules.includes(rule) && !engine.styleSheets.some(sheet => sheet.rules.includes(rule)))) {
        throw new Error('Regla no editable o desactualizada. Actualiza la selección.');
      }
      // A new Android page constructs a fresh per-engine UA sheet. Editing this
      // exact rule preserves UA origin and cannot alter defaults in another document.
      if (original) {
        const item=rule.declarations[original.index];
        if (!item || item.prop!==original.name || item.value!==original.value || !!item.important!==original.important)
          throw new Error('La declaración cambió; actualiza la selección');
        const next=[...rule.declarations];
        next.splice(original.index,1,...(value?[candidate!.declarations[0]]:[]));
        rule.declarations=next;
      } else {
        const index = rule.declarations.findIndex(decl => decl.prop === name);
        const next = rule.declarations.filter(decl => decl.prop !== name);
        if (value) next.splice(index < 0 ? next.length : Math.min(index, next.length), 0, candidate!.declarations[0]);
        rule.declarations = next;
      }
      engine.invalidate('style');
    }
    engine.flushLayout();
    return this.selection(engine, root!, el);
  }

  private safeSubtree(node:DomNode):boolean {
    const stack=[{node,depth:0}];let count=0;
    while(stack.length){
      const item=stack.pop()!;
      if(++count>MAX_DOM_EDIT_NODES||item.depth>MAX_DOM_EDIT_DEPTH)return false;
      const child=item.node;
      if(child.nodeType===1){
        if(!passive(child))return false;
        const el=child as Element;if(el._attrs.size>32)return false;
        for(const [name,value] of el._attrs){
          if(SECRET_ATTR.test(name)||RESERVED_ATTR.test(name))return false;
          if(name==='style'&&(/(?:url\s*\(|@import|image-set\s*\(|\\)/i.test(value)||value.length>1024))return false;
        }
      }else if(child.nodeType!==3&&child.nodeType!==8)return false;
      if(count+stack.length+child.childNodes.length>MAX_DOM_EDIT_NODES)return false;
      for(let n=child.childNodes.length-1;n>=0;n--)stack.push({node:child.childNodes[n],depth:item.depth+1});
    }
    return true;
  }
  private canDelete(root:Element,node:DomNode):boolean {
    return node!==root&&!!node.parentNode&&node.isConnected&&
      (passive(node)||(node.nodeType===3||node.nodeType===8)&&passive(node.parentNode))&&this.safeSubtree(node);
  }
  private retainedAttrs(el:Element):boolean {
    // Rename never silently drops or rewrites existing attributes. If a
    // target has anything outside the ordinary safe set, refuse replacement.
    return el._attrs.size<=64&&Array.from(el._attrs).every(([name,value])=>safeAttributeName(name)&&safeAttributeValue(name,value));
  }
  editDom(expected:number,id:number,operation:unknown,originalTag:unknown,originalName:unknown,originalValue:unknown,name:unknown,value:unknown){
    const reject=(editError:string):never=>{throw new Error(editError);};
    const root=this.root(expected),engine=this.engine(),node=root&&this.find(root,id);
    if(!root||!engine||!node||node.uid!==this.selectedId||!node.isConnected)return reject('Selected node or document changed; refresh');
    const tag=node.nodeType===1?(node as Element).tagName:node.nodeType===3?'#text':node.nodeType===8?'#comment':'#node';
    if(originalTag!==tag)return reject('Node type changed; refresh');
    const parent=node.parentNode;
    if(!parent)return reject('Protected document node');
    let selection=node;
    if(operation==='attribute'||operation==='removeAttribute'){
      if(!editableElement(node)||typeof originalName!=='string'||typeof originalValue!=='string'||typeof name!=='string'||typeof value!=='string')return reject('Protected attribute or element');
      const el=node as Element;
      const prior=originalName!==''?el.getAttribute(originalName):null;
      if(originalName!==''&&(!safeAttributeName(originalName)||!safeAttributeValue(originalName,originalValue)||prior!==originalValue))return reject('Attribute changed or protected; refresh');
      if(operation==='removeAttribute'){
        if(originalName==='')return reject('No attribute to remove');
        el.removeAttribute(originalName);
      }else{
        const key=name.trim().toLowerCase();
        if(!safeAttributeName(key)||!safeAttributeValue(key,value))return reject('Only safe local attributes or bounded local inline styles are editable');
        if(key!==originalName&&el.hasAttribute(key))return reject('Attribute already exists');
        if(originalName===''&&el._attrs.size>=64)return reject('Attribute display budget reached');
        el.setAttribute(key,value);
        if(originalName!==''&&key!==originalName)el.removeAttribute(originalName);
      }
    }else if(operation==='rename'||operation==='delete'){
      if(!this.canDelete(root,node))return reject('Protected, active or oversized subtree');
      if(operation==='rename'){
        if(!passive(node)||typeof name!=='string')return reject('Only ordinary HTML tags can be renamed');
        const targetName=name.trim().toLowerCase(),el=node as Element;
        if(!PASSIVE_TAGS.has(targetName)||!this.retainedAttrs(el)||!el.ownerDocument)return reject('Unsupported tag or protected existing attribute');
        if(targetName===el.tagName)return reject('Tag is unchanged');
        const replacement=el.ownerDocument.createElement(targetName);
        for(const [key,attribute] of el._attrs)replacement.setAttribute(key,attribute);
        
        // The safe preflight above bounds adoption depth and disallows active
        // descendants. Move the original children, not a parsed HTML copy.
        let focus:DomNode|null=engine.focusedElement;
        while(focus){if(focus===el){engine.requestFocus(null);break;}focus=focus.parentNode;}
        while(el.firstChild)replacement.appendChild(el.firstChild);
        parent.replaceChild(replacement,el); selection=replacement;
      }else{
        let focus:DomNode|null=engine.focusedElement;
        while(focus){if(focus===node){engine.requestFocus(null);break;}focus=focus.parentNode;}
        parent.removeChild(node); selection=parent;
      }
    }else return reject('Unknown local DOM edit');
    engine.invalidate('style');engine.flushLayout();engine.requestPaint();
    const snapshot=this.selection(engine,root,selection);
    return snapshot??reject('DOM changed; refresh inspector');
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
