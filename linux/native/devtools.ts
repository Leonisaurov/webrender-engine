import type { RenderEngine } from '../../src/engine/engine';
import type { DomNode, Element } from '../../src/engine/dom/nodes';
import type { ComputedStyle } from '../../src/engine/css/cascade';
import { ClientRectGeometry, createGeometryBudgetContext } from '../../src/engine/layout/client-rects';
import { parseStylesheet, type StyleRule } from '../../src/engine/css/parser';
import { supportsEngineDeclaration } from '../../src/engine/css/supports';

// Bounded trusted projection adapted from AndroidInspector. No guest evaluation.
const PAGE_SIZE = 64;
const MAX_VISITED = 32768;
const MAX_DEPTH = 128;
const MAX_STYLE_DECLARATIONS = 512;
const MAX_STYLE_CHARS = 32768;

type InspectorNode = { id: number; tag: string; label: string; hasChildren: boolean; index: number; text?: string; textOnly?: boolean };
const cut = (value: unknown, max = 256): string => typeof value === 'string' ? value.slice(0, max).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ') : '';

/** Trusted document projection and bounded CSS editing; never exposed as page globals. */
export class LinuxInspector {
  private consoleSince = 0;
  private generation = 0;
  private ruleIds=new WeakMap<StyleRule,number>();
  private nextRuleId=1;
  private disabledRules=new WeakMap<StyleRule,{item:StyleRule['declarations'][number];index:number;remaining:StyleRule['declarations']}>();
  private ruleId(rule:StyleRule){let id=this.ruleIds.get(rule);if(!id){id=this.nextRuleId++;this.ruleIds.set(rule,id);}return id;}
  constructor(private readonly engine: () => RenderEngine | null) {}
  reset(): void { this.generation++; this.consoleSince = 0;this.ruleIds=new WeakMap();this.disabledRules=new WeakMap();this.nextRuleId=1; }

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
      const label = node.nodeType === 8 ? '<!-- '+text+' -->' : tag + ' ' + JSON.stringify(text.length === 512 ? text + '…' : text);
      return { id: node.uid, tag, label, hasChildren: node.childNodes.length > 0, index };
    }
    const el = node as Element;
    let directText = '';
    for (let i = 0; i < Math.min(el.childNodes.length, 64) && directText.length < 512; i++) {
      const child = el.childNodes[i];
      if (child.nodeType === 3) directText += cut(child.nodeValue, 512 - directText.length);
    }
    const textOnly = el.childNodes.length > 0 && el.childNodes.length <= 64 && el.childNodes.every(child => child.nodeType === 3);
    const tag = cut(el.tagName, 64);
    let attrs = '';
    let count = 0;
    for(const [name,value] of el._attrs) {
      if(count++>=12||attrs.length>=512){attrs+=' …';break;}
      const redacted=/^(?:value|nonce|integrity|authorization|cookie)$/i.test(name)||/token|password|secret|credential/i.test(name);
      attrs+=' '+cut(name,64)+'='+JSON.stringify(redacted?'[redacted]':cut(value,128));
    }
    return { id: el.uid, tag, label: '<'+tag+attrs+'>',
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


  private bounds(engine: RenderEngine, el: DomNode) {
    if(el.nodeType!==1)return null;
    try {
      const geometry = new ClientRectGeometry(engine);
      const budget = {maxWork:32768,maxResults:1024,operation:'Linux DevTools bounds'};
      const accounting=createGeometryBudgetContext(budget);
      const union=geometry.boundingClientRectFor(el,budget,accounting);
      const rect=union?geometry.viewportRectFor(el,union,budget,accounting):null;
      if(rect&&[rect.left,rect.top,rect.width,rect.height].every(Number.isFinite))return {x:rect.left,y:rect.top,width:rect.width,height:rect.height};
    } catch {}
    return null;
  }
  at(x:number,y:number) {
    const engine=this.engine();
    if(!engine||!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>=engine.viewport.width||y>=engine.viewport.height)return null;
    const hit=engine.input?.hit({clientX:x,clientY:y,docX:x+engine.rootScroll.x,docY:y+engine.rootScroll.y});
    return hit?this.snapshot(this.generation,hit.element.uid,0,false):null;
  }
  highlight(expected:number,id:number) {
    const engine=this.engine(),root=this.root(expected),node=root&&this.find(root,id);
    return {highlightOnly:true,bounds:engine&&node?this.bounds(engine,node):null};
  }
  editRule(expected:number,id:number,ruleId:number,index:number,originalName:string,originalValue:string,originalImportant:boolean,name:string,value:string,important:boolean,operation='edit') {
    const engine=this.engine(),root=this.root(expected),node=root&&this.find(root,id);
    if(!engine||!node||node.nodeType!==1||!node.isConnected)return {editError:'Element or document changed'};
    if(!Number.isSafeInteger(ruleId)||!Number.isSafeInteger(index)||index< -1||typeof name!=='string'||typeof value!=='string'||typeof important!=='boolean'||name.length>128||value.length>2048)return {editError:'Invalid declaration'};
    name=name.trim().toLowerCase();value=value.trim();
    const safe=/^(?:color|background-color|opacity|display|visibility|font-size|font-weight|line-height|letter-spacing|word-spacing|text-align|text-decoration-color|(?:min-|max-)?(?:width|height)|(?:margin|padding)(?:-(?:top|right|bottom|left|block|inline)(?:-start|-end)?)?|border(?:-(?:top|right|bottom|left))?-(?:color|width|style)|border-radius|flex(?:-grow|-shrink|-basis|-direction|-wrap)?|justify-content|align-items|align-self|gap|row-gap|column-gap|overflow(?:-x|-y)?)$/;
    if(!safe.test(name)||value&&!supportsEngineDeclaration(name,value)||/url\s*\(/i.test(value))return {editError:'Property or value outside the supported CSS editor'};
    const parsed=value?parseStylesheet('.aurora-inspector { '+name+': '+value+(important?' !important':'')+'; }',null).rules:[];
    const candidate=parsed[0] as StyleRule|undefined;
    if(value&&(parsed.length!==1||candidate?.declarations?.length!==1||candidate.declarations[0].prop!==name||candidate.declarations[0].important!==important))return {editError:'Enter one CSS declaration'};
    const el=node as Element;
    if(!['edit','disable','restore'].includes(operation))return {editError:'Invalid declaration operation'};
    if(ruleId===0){
      if(operation!=='edit')return {editError:'Disable is currently supported for author rules only'};
      if(index>=0&&(el.style.getPropertyValue(originalName)!==originalValue||(el.style.getPropertyPriority(originalName)==='important')!==originalImportant))return {editError:'Declaration changed; refresh'};
      if(value)el.style.setProperty(name,value,important?'important':'');
      if(index>=0&&(!value||name!==originalName))el.style.removeProperty(originalName);
    }else{
      const rule=el._usedRules?.find(entry=>this.ruleIds.get(entry.rule)===ruleId)?.rule;
      if(!rule||engine.uaSheet.rules.includes(rule)||!engine.styleSheets.some(sheet=>sheet.rules.includes(rule)))return {editError:'Author rule changed; refresh'};
      const disabled=this.disabledRules.get(rule);
      if(operation==='restore'){
        if(!disabled||disabled.index!==index||disabled.item.prop!==originalName||disabled.item.value!==originalValue||!!disabled.item.important!==originalImportant||disabled.remaining!==rule.declarations)return {editError:'Disabled declaration changed; refresh'};
        const restored=[...rule.declarations];restored.splice(index,0,disabled.item);rule.declarations=restored;this.disabledRules.delete(rule);
      }else{
      if(disabled)return {editError:'Restore the disabled declaration before editing this rule'};
      const current=rule.declarations[index];
      if(index>=0&&(!current||current.prop!==originalName||current.value!==originalValue||!!current.important!==originalImportant))return {editError:'Declaration changed; refresh'};
      const next=[...rule.declarations];
      if(operation==='disable'){
        if(index<0||!current||rule.declarations.length<2)return {editError:'Disable requires a rule with at least two declarations'};
        next.splice(index,1);rule.declarations=next;this.disabledRules.set(rule,{item:current,index,remaining:next});
      }else{
        next.splice(index<0?next.length:index,index<0?0:1,...(value?[candidate!.declarations[0]]:[]));rule.declarations=next;
      }
      }
    }
    engine.invalidate('style');engine.flushLayout();engine.requestPaint();
    return {...this.snapshot(expected,id,0,false),edited:true};
  }
  edit(expected:number,id:number,name:string,value:string,important:boolean) {
    const engine=this.engine(),root=this.root(expected),node=root&&this.find(root,id);
    if(!engine||!node||node.nodeType!==1||!node.isConnected)return {editError:'Element or document changed'};
    if(typeof name!=='string'||typeof value!=='string'||typeof important!=='boolean'||name.length>128||value.length>2048)return {editError:'Invalid declaration'};
    name=name.trim();if(!name.startsWith('--'))name=name.toLowerCase();value=value.trim();
    const safe=/^(?:color|background-color|opacity|display|visibility|font-size|font-weight|line-height|letter-spacing|word-spacing|text-align|text-decoration-color|(?:min-|max-)?(?:width|height)|(?:margin|padding)(?:-(?:top|right|bottom|left|block|inline)(?:-start|-end)?)?|border(?:-(?:top|right|bottom|left))?-(?:color|width|style)|border-radius|flex(?:-grow|-shrink|-basis|-direction|-wrap)?|justify-content|align-items|align-self|gap|row-gap|column-gap|overflow(?:-x|-y)?)$/;
    if(!safe.test(name)||value&&!supportsEngineDeclaration(name,value))return {editError:'Property or value outside the supported inline layout/color editor'};
    if(/url\s*\(/i.test(value))return {editError:'Resource URLs are not editable'};
    const parsed=value?parseStylesheet('.aurora-inspector { '+name+': '+value+(important?' !important':'')+'; }',null).rules:[];
    const candidate=parsed[0] as StyleRule|undefined;
    if(value&&(parsed.length!==1||candidate?.declarations?.length!==1||candidate.declarations[0].prop!==name||candidate.declarations[0].important!==important))return {editError:'Enter one CSS declaration'};
    const el=node as Element;
    if(value)el.style.setProperty(name,value,important?'important':'');else el.style.removeProperty(name);
    engine.invalidate('style');engine.flushLayout();engine.requestPaint();
    return {...this.snapshot(expected,id,0,false),edited:true};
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
    const rules:Array<{id:number;selector:string;source:string;editable:boolean;declarations:Array<{name:string;value:string;important:boolean;index:number;lower:boolean;editable:boolean;disabled?:boolean}>}>=[];
    const canEdit=/^(?:color|background-color|opacity|display|visibility|font-size|font-weight|line-height|letter-spacing|word-spacing|text-align|text-decoration-color|(?:min-|max-)?(?:width|height)|(?:margin|padding)(?:-(?:top|right|bottom|left|block|inline)(?:-start|-end)?)?|border(?:-(?:top|right|bottom|left))?-(?:color|width|style)|border-radius|flex(?:-grow|-shrink|-basis|-direction|-wrap)?|justify-content|align-items|align-self|gap|row-gap|column-gap|overflow(?:-x|-y)?)$/;
    let chars = 0, count = 0, truncated = false;
    const add = (line: string) => {
      if (count >= MAX_STYLE_DECLARATIONS || chars + line.length > MAX_STYLE_CHARS) { truncated = true; return false; }
      styles.push(line); chars += line.length; count++; return true;
    };
    // Actual same-property rank only, not final expanded longhand outcome.
    if (el) {
      const cs = el._computedStyle as ComputedStyle | undefined;
      add('Matched rules');
      add('Lower-ranked same-property declarations marked [lower rank]; expanded/revert outcome not inferred.');
      const winner=(cs as any)?._winner as Map<string,{origin:string;order:number;inlineOrder:number;value:string}>|undefined;
      add('element.style {');
      const inline={id:0,selector:'element.style',source:'Inline',editable:true,declarations:[] as typeof rules[number]['declarations']};rules.push(inline);let inlineIndex=0;
      for (const [name] of el.style.entries()) {
        const w=winner?.get(name),value=el.style.getPropertyValue(name),important=el.style.getPropertyPriority(name)==='important';
        inline.declarations.push({name:cut(name,128),value:cut(value,768),important,index:inlineIndex++,lower:!!w&&w.origin!=='inline',editable:canEdit.test(name)&&value===cut(value,768)});
        if (!add('  ' + cut(name,128) + ': ' + cut(el.style.getPropertyValue(name),768)+(el.style.getPropertyPriority(name)==='important'?' !important':'')+(w&&w.origin!=='inline'?' [lower rank]':''))) break;
      }
      add('}');
      const seen = new Set<unknown>();
      for (const entry of el._usedRules ?? []) {
        if (seen.has(entry.rule)) continue;
        const ua=engine.uaSheet.rules.includes(entry.rule);
        if (seen.size >= 64 || !add((ua?'[UA] ':'[Author] ')+cut(entry.rule.selectorText, 256) + ' {')) { truncated = true; break; }
        seen.add(entry.rule);
        const disabled=this.disabledRules.get(entry.rule);
        const group={id:this.ruleId(entry.rule),selector:cut(entry.rule.selectorText,256),source:ua?'UA':'Author',editable:!ua&&engine.styleSheets.some(sheet=>sheet.rules.includes(entry.rule)),declarations:[] as typeof rules[number]['declarations']};rules.push(group);
        let index=0;
        for (const item of entry.rule.declarations ?? []) {
          const w=winner?.get(item.prop),start=(entry.rule.cascadeOrder??entry.rule.order)*1_000_000;
          const order=w? w.order-start : NaN;
          const lower=!!w&&(w.origin!==(ua?'ua':'author')||order<0||order>=1_000_000||order%1000!==index);
          group.declarations.push({name:cut(item.prop,128),value:cut(item.value,768),important:!!item.important,index,lower,editable:!disabled&&group.editable&&canEdit.test(item.prop)&&item.value===cut(item.value,768)});
          if (!add('  ' + cut(item.prop,128) + ': ' + cut(item.value,768) + (item.important ? ' !important' : '') + (lower?' [lower rank]':''))) break;
          index++;
        }
        if(disabled&&disabled.remaining===entry.rule.declarations){const item=disabled.item;group.declarations.splice(disabled.index,0,{name:cut(item.prop,128),value:cut(item.value,768),important:!!item.important,index:disabled.index,lower:false,editable:true,disabled:true});group.editable=false;}
        add('}');
      }
    }
    if (truncated) styles.push('… bounded output truncated');
    const computed: string[] = [];
    let computedChars=0;
    for(const [name,value] of (el?._computedStyle as ComputedStyle|undefined)?.longhands ?? []) {
      const line=cut(name,128)+': '+cut(value,768);
      if(computed.length>=384||computedChars+line.length>MAX_STYLE_CHARS){computed.push('… bounded output truncated');break;}
      computed.push(line);computedChars+=line.length;
    }
    const crumbs:string[]=[];
    let ancestor:DomNode|null=target;
    while(ancestor&&crumbs.length<12){
      const element=ancestor.nodeType===1?ancestor as Element:null;
      const id=element?cut(element.getAttribute('id'),60):'';
      crumbs.unshift(element?cut(element.tagName,64)+(id?'#'+id:''):ancestor.nodeType===8?'#comment':'#text');
      if(ancestor===root)break;ancestor=ancestor.parentNode;
    }
    return { ...tree, selected, rules, breadcrumb:crumbs.join(' › '), computed:computed.join('\n'), parentId, targetId: target.uid, bounds:this.bounds(engine,target), editable:!!el, styles: styles.join('\n'),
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
