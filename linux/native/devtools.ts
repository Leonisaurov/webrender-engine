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

type InspectorNode = { id: number; tag: string; label: string; hasChildren: boolean; index: number; text?: string; textOnly?: boolean; attributes?: Array<{name:string;value:string;editable:boolean}>; attributesTruncated?: boolean };
type TreeRow = (InspectorNode & {kind:'node';depth:number;expanded:boolean}) | {kind:'page';depth:number;parentId:number;offset:number;label:string};
const MAX_TREE_ROWS=384;
const MAX_EXPANDED=128;
const MAX_DOM_EDIT_NODES=1024;
const MAX_DOM_EDIT_DEPTH=64;
const PASSIVE_TAGS=new Set('div span p section article aside header footer main nav h1 h2 h3 h4 h5 h6 ul ol li dl dt dd strong em b i small mark code pre blockquote figure figcaption'.split(' '));
const SECRET_ATTR=/(?:token|password|passcode|secret|credential|authorization|cookie|session|authcode|one-time|otp|(?:^|[-_])pin(?:$|[-_])|cvv|cvc|cardnumber|creditcard)/i;
const RESERVED_ATTR=/^(?:on|src|href|action|formaction|ping|poster|srcdoc|xlink|xmlns|integrity|nonce|value|contenteditable|autofocus|form|download|target)/i;
const SAFE_ATTR=/^(?:id|class|name|title|lang|dir|role|hidden|(?:aria|data)-[a-z0-9][a-z0-9_-]{0,90})$/;
const safeAttributeName=(name:string)=>SAFE_ATTR.test(name)&&!SECRET_ATTR.test(name)&&!RESERVED_ATTR.test(name);
const safeAttributeValue=(name:string,value:string)=>value.length<=128&&cut(value,128)===value&&(name!=='dir'||['','ltr','rtl','auto'].includes(value));
const passive=(node:DomNode)=>node.nodeType===1&&(node as Element).namespaceURI==='http://www.w3.org/1999/xhtml'&&PASSIVE_TAGS.has((node as Element).tagName);
const cut = (value: unknown, max = 256): string => typeof value === 'string' ? value.slice(0, max).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ') : '';

/** Trusted document projection and bounded CSS editing; never exposed as page globals. */
export class LinuxInspector {
  private consoleSince = 0;
  private expanded = new Map<number,number>();
  private selectedId = 0;
  private generation = 0;
  private ruleIds=new WeakMap<StyleRule,number>();
  private nextRuleId=1;
  private disabledRules=new WeakMap<StyleRule,{item:StyleRule['declarations'][number];index:number;remaining:StyleRule['declarations']}>();
  private ruleId(rule:StyleRule){let id=this.ruleIds.get(rule);if(!id){id=this.nextRuleId++;this.ruleIds.set(rule,id);}return id;}
  constructor(private readonly engine: () => RenderEngine | null) {}
  reset(): void { this.generation++; this.consoleSince = 0;this.expanded.clear();this.selectedId=0;this.ruleIds=new WeakMap();this.disabledRules=new WeakMap();this.nextRuleId=1; }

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
    let attrs = '';
    const attributes: Array<{name:string;value:string;editable:boolean}>=[];
    let attributesTruncated=false;
    let count = 0;
    for(const [name,value] of el._attrs) {
      if(count++>=12||attrs.length>=512){attrs+=' …';attributesTruncated=true;break;}
      const redacted=/^(?:value|nonce|integrity|authorization|cookie)$/i.test(name)||SECRET_ATTR.test(name);
      const safeName=cut(name,64),safeValue=redacted?'[redacted]':cut(value,128);
      attributes.push({name:safeName,value:safeValue,editable:passive(el)&&!redacted&&safeName===name&&safeValue===value&&safeAttributeName(name)&&safeAttributeValue(name,value)});
      attrs+=' '+safeName+'='+JSON.stringify(safeValue);
    }
    return { id: el.uid, tag, label: '<'+tag+attrs+'>',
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

  // Expansion state holds numeric ids only, never live guest node references.
  private rememberExpanded(id:number,offset:number) {
    if(!this.expanded.has(id)&&this.expanded.size>=MAX_EXPANDED) {
      const root=this.root();
      for(const key of this.expanded.keys()) {if(key!==root?.uid){this.expanded.delete(key);break;}}
    }
    this.expanded.set(id,offset);
  }
  private path(root:Element,target:DomNode):DomNode[] {
    const nodes:DomNode[]=[];
    let cursor:DomNode|null=target;
    while(cursor&&nodes.length<MAX_DEPTH){nodes.unshift(cursor);if(cursor===root)return nodes;cursor=cursor.parentNode;}
    return [];
  }
  private revealPath(path:DomNode[]) {
    for(let i=0;i+1<path.length;i++){
      const parent=path[i],child=path[i+1],idx=parent.childNodes.indexOf(child);
      const current=this.expanded.get(parent.uid);
      if(idx>=0&&(current===undefined||idx<current||idx>=current+PAGE_SIZE))
        this.rememberExpanded(parent.uid,Math.floor(idx/PAGE_SIZE)*PAGE_SIZE);
    }
  }
  private visibleRows(root:Element,path:DomNode[]):{rows:TreeRow[];limited:boolean} {
    const render=(onlyPath:boolean)=>{
      const rows:TreeRow[]=[];let limited=false;
      const selectedPath=new Set(path.map(n=>n.uid));
      const visit=(node:DomNode,depth:number,index:number)=>{
        if(onlyPath&&!selectedPath.has(node.uid)){limited=true;return;}
        if(rows.length>=MAX_TREE_ROWS||depth>=MAX_DEPTH){limited=true;return;}
        const expanded=node.childNodes.length>0&&this.expanded.has(node.uid)&&(!onlyPath||selectedPath.has(node.uid));
        rows.push({...this.describe(node,index),kind:'node',depth,expanded});
        if(!expanded)return;
        const raw=this.expanded.get(node.uid)??0;
        const start=Math.min(raw,Math.floor((node.childNodes.length-1)/PAGE_SIZE)*PAGE_SIZE);
        this.expanded.set(node.uid,start);
        if(start>0&&rows.length<MAX_TREE_ROWS) rows.push({kind:'page',depth:depth+1,parentId:node.uid,offset:Math.max(0,start-PAGE_SIZE),label:'Earlier children'});
        const end=Math.min(node.childNodes.length,start+PAGE_SIZE);
        for(let i=start;i<end;i++)visit(node.childNodes[i],depth+1,i);
        if(end<node.childNodes.length&&rows.length<MAX_TREE_ROWS)rows.push({kind:'page',depth:depth+1,parentId:node.uid,offset:end,label:'More children ('+(node.childNodes.length-end)+')'});
      };
      visit(root,0,0);return {rows,limited};
    };
    let result=render(false);
    if(!result.rows.some(row=>row.kind==='node'&&row.id===this.selectedId)){
      // Reveal an already selected deep branch even when wide expanded siblings
      // would consume the visual budget; restore only path pages as needed.
      const ids=new Set(path.map(n=>n.uid));
      for(const id of this.expanded.keys())if(!ids.has(id))this.expanded.delete(id);
      result=render(true);
    }
    return result;
  }
  toggle(expected:number,id:number){
    const root=this.root(expected),target=root&&this.find(root,id);
    if(!root||!target||target.childNodes.length===0)return null;
    let selection=this.find(root,this.selectedId)??root;
    if(this.expanded.has(id)){
      this.expanded.delete(id);
      if(this.path(root,selection).some(n=>n.uid===id))selection=target;
    }else this.rememberExpanded(id,0);
    return this.snapshot(expected,selection.uid,0,false);
  }
  pageChildren(expected:number,id:number,offset:number){
    const root=this.root(expected),node=root&&this.find(root,id);
    if(!root||!node||!this.expanded.has(id)||!Number.isSafeInteger(offset)||offset<0||offset%PAGE_SIZE!==0||offset>=node.childNodes.length)return null;
    this.rememberExpanded(id,offset);
    return this.snapshot(expected,id,0,false);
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

  // A deliberately narrow local-inspector authority. No innerHTML, eval,
  // executable/resource element creation, form mutation or network/secret
  // attributes. Moving existing passive children is preflighted as a whole.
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
    return el._attrs.size<=12&&Array.from(el._attrs).every(([name,value])=>safeAttributeName(name)&&safeAttributeValue(name,value));
  }
  editDom(expected:number,id:number,operation:unknown,originalTag:unknown,originalName:unknown,originalValue:unknown,name:unknown,value:unknown){
    const reject=(editError:string)=>({editError,domEditError:true});
    const root=this.root(expected),engine=this.engine(),node=root&&this.find(root,id);
    if(!root||!engine||!node||node.uid!==this.selectedId||!node.isConnected)return reject('Selected node or document changed; refresh');
    const tag=node.nodeType===1?(node as Element).tagName:node.nodeType===3?'#text':node.nodeType===8?'#comment':'#node';
    if(originalTag!==tag)return reject('Node type changed; refresh');
    const parent=node.parentNode;
    if(!parent)return reject('Protected document node');
    let selection=node.uid,clearBounds=false;
    if(operation==='attribute'||operation==='removeAttribute'){
      if(!passive(node)||typeof originalName!=='string'||typeof originalValue!=='string'||typeof name!=='string'||typeof value!=='string')return reject('Protected attribute or element');
      const el=node as Element;
      const prior=originalName!==''?el.getAttribute(originalName):null;
      if(originalName!==''&&(!safeAttributeName(originalName)||!safeAttributeValue(originalName,originalValue)||prior!==originalValue))return reject('Attribute changed or protected; refresh');
      if(operation==='removeAttribute'){
        if(originalName==='')return reject('No attribute to remove');
        el.removeAttribute(originalName);
      }else{
        const key=name.trim().toLowerCase();
        if(!safeAttributeName(key)||!safeAttributeValue(key,value))return reject('Only ordinary local id/class/name/title/lang/dir/role/hidden/data/aria attributes are editable');
        if(key!==originalName&&el.hasAttribute(key))return reject('Attribute already exists');
        if(originalName===''&&el._attrs.size>=12)return reject('Attribute display budget reached');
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
        const oldOffset=this.expanded.get(el.uid),index=parent.childNodes.indexOf(el);
        // The safe preflight above bounds adoption depth and disallows active
        // descendants. Move the original children, not a parsed HTML copy.
        let focus:DomNode|null=engine.focusedElement;
        while(focus){if(focus===el){engine.requestFocus(null);break;}focus=focus.parentNode;}
        while(el.firstChild)replacement.appendChild(el.firstChild);
        parent.replaceChild(replacement,el);this.expanded.delete(el.uid);
        if(oldOffset!==undefined&&replacement.childNodes.length)this.rememberExpanded(replacement.uid,Math.min(oldOffset,Math.floor((replacement.childNodes.length-1)/PAGE_SIZE)*PAGE_SIZE));
        this.rememberExpanded(parent.uid,Math.floor(Math.max(0,index)/PAGE_SIZE)*PAGE_SIZE);
      }else{
        const index=parent.childNodes.indexOf(node);
        let focus:DomNode|null=engine.focusedElement;
        while(focus){if(focus===node){engine.requestFocus(null);break;}focus=focus.parentNode;}
        const ids=[node];while(ids.length){const n=ids.pop()!;this.expanded.delete(n.uid);for(const child of n.childNodes)ids.push(child);}
        parent.removeChild(node);
        if(parent.childNodes.length)this.rememberExpanded(parent.uid,Math.floor(Math.max(0,Math.min(index,parent.childNodes.length-1))/PAGE_SIZE)*PAGE_SIZE);
      }
      selection=parent.uid;clearBounds=true;
    }else return reject('Unknown local DOM edit');
    engine.invalidate('style');engine.flushLayout();engine.requestPaint();
    const snapshot=this.snapshot(expected,selection,0,false);
    return snapshot?{...snapshot,edited:true,domEdited:true,domOperation:operation,...(clearBounds?{bounds:null}:{})}:reject('DOM changed; refresh inspector');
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
    this.selectedId=target.uid;
    const path=this.path(root,target);
    if(!path.length)return null;
    if(!this.expanded.has(root.uid)&&id===0)this.rememberExpanded(root.uid,0);
    this.revealPath(path);
    const view=this.visibleRows(root,path);
    const selected = this.describe(target, 0);
    const el = target.nodeType === 1 ? target as Element : null;
    const canDelete=this.canDelete(root,target);
    const domPolicy={canAdd:!!el&&passive(el)&&el._attrs.size<12,canRename:!!el&&passive(el)&&canDelete&&this.retainedAttrs(el),canDelete};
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
    const crumbs=path.map(ancestor=>{
      const element=ancestor.nodeType===1?ancestor as Element:null;
      const name=element?cut(element.getAttribute('id'),60):'';
      return {id:ancestor.uid,label:element?cut(element.tagName,64)+(name?'#'+name:''):ancestor.nodeType===8?'#comment':'#text'};
    });
    return { ...tree, selected, domPolicy, rules, breadcrumbs:crumbs, treeRows:view.rows, treeLimited:view.limited, computed:computed.join('\n'), parentId, targetId: target.uid, bounds:this.bounds(engine,target), editable:!!el, styles: styles.join('\n'),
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
