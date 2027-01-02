// Native Linux host only. Reuse the actual shared Aurora SVG parser/painter.
import '../../android/engine/entry';
import { CanvasRecorder } from '../../android/engine/canvas-recorder';
import { HTMLParser } from '../../src/engine/html/parser';
import { Element } from '../../src/engine/dom/nodes';
import { renderSvgElement, svgNaturalSize } from '../../src/engine/svg/svgrender';

const decodeSvg = (source: string): string => {
  if (source.length > 2 * 1024 * 1024) throw new RangeError('SVG text limit');
  const rootText = source.match(/<svg[\s\S]*<\/svg>/i)?.[0];
  if (!rootText) throw new TypeError('No SVG root');
  const root = HTMLParser.parseFragment(rootText).childNodes.find(n => n.nodeType === 1 && (n as Element).tagName === 'svg') as Element | undefined;
  if (!root) throw new TypeError('No SVG element');
  const nodes = [root, ...Array.from(root.descendants()).filter(n => n.nodeType === 1) as Element[]];
  if (nodes.length > 4096) throw new RangeError('SVG element limit');
  for (const el of nodes) {
    if (['script','foreignobject','image','iframe','object','embed','animate','animatetransform','animatemotion','set'].includes(el.tagName.toLowerCase())) {
      throw new TypeError('Active or externally sourced SVG is outside the native image subset');
    }
    const href = el.getAttribute('href') ?? el.getAttribute('xlink:href');
    if (href && !href.startsWith('#')) throw new TypeError('External SVG reference rejected');
  }
  const size = svgNaturalSize(root);
  const width = Math.ceil(size.width), height = Math.ceil(size.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width<1 || height<1 || width>1024 || height>1024 || width*height>1024*1024) {
    throw new RangeError('Native SVG image dimensions');
  }
  const recorder = new CanvasRecorder(width,height);
  renderSvgElement(root,recorder.context,0,0,width,height);
  return JSON.stringify({width,height,commands:JSON.parse(recorder.toJSON())});
};
Object.defineProperty(globalThis,'__auroraLinuxDecodeSvg',{value:decodeSvg,configurable:true});

// Capture title from the document already parsed by the shared RenderEngine.
// This is a privileged Linux-only host hook; no guest API or second parse.
import { RenderEngine } from '../../src/engine/engine';
import type { NativeFormPostRequest } from '../../src/engine/events/input';
// Owned local timer-layout diagnostic: count real production calls, not
// substitute algorithms. Disabled unless the native diagnostic host provides
// this fixed numeric callback. No unbounded logging or guest bridge export.
import { LayoutEngine } from '../../src/engine/layout/layout';
import { ComputedStyle } from '../../src/engine/css/cascade';
const linuxTimerTrace=(globalThis as any).__auroraNativeTimerTrace as ((...v:number[])=>void)|undefined;
if(typeof linuxTimerTrace==='function'){
    let active=false,started=0,layoutCalls=0,duplicates=0,contains=0,stacking=0,stylePasses=0,layoutPasses=0;
    let identities=new WeakMap<ComputedStyle,number>(),nextIdentity=0,probes=new Set<string>();
    const emit=(phase:number)=>linuxTimerTrace(phase,layoutCalls,duplicates,contains,stacking,stylePasses,layoutPasses,Math.max(0,Date.now()-started));
    Object.defineProperty(globalThis,'__auroraLinuxTimerProfileBegin',{value:()=>{active=true;started=Date.now();layoutCalls=duplicates=contains=stacking=stylePasses=layoutPasses=nextIdentity=0;identities=new WeakMap();probes=new Set();emit(0);}});
    Object.defineProperty(globalThis,'__auroraLinuxTimerProfileEnd',{value:()=>{if(active){emit(2);active=false;}}});
    const savedLayout=LayoutEngine.prototype.layoutElement;
    LayoutEngine.prototype.layoutElement=function(this:LayoutEngine,...args:Parameters<LayoutEngine['layoutElement']>){
        if(active){
            layoutCalls++;
            const [el,style,cb,x,y,opt]=args;
            // Keys contain all fields used by the repeated simple flex probes:
            // identical element, style object, containing size, origin and
            // options. Exclude richer formatting/subgrid/float contexts.
            if(cb.box===null&&!cb.isInitial&&cb.x===0&&cb.y===0&&x===0&&y===0&&!cb.floats&&!cb.subgridColumns&&!cb.subgridRows&&Object.keys(cb).every(k=>['width','height','x','y','box','isInitial'].includes(k))){
                let id=identities.get(style);if(id===undefined){id=++nextIdentity;identities.set(style,id);}
                const key=el.uid+':'+id+':'+cb.width+':'+cb.height+':'+Number(!!opt?.marginTopApplied)+Number(!!opt?.collapsedTopMarginHandled)+Number(!!opt?.isFormattingContextRoot)+Number(!!opt?.xIncludesMargin);
                if(probes.has(key))duplicates++;else if(probes.size<20000)probes.add(key);
            }
            if((layoutCalls&255)===0)emit(1);
        }
        return savedLayout.apply(this,args);
    };
    const savedContainment=ComputedStyle.prototype.hasContainment;
    ComputedStyle.prototype.hasContainment=function(this:ComputedStyle,...args:Parameters<ComputedStyle['hasContainment']>){if(active)contains++;return savedContainment.apply(this,args);};
    const stackingDescriptor=Object.getOwnPropertyDescriptor(ComputedStyle.prototype,'createsStackingContext');
    if(stackingDescriptor?.get)Object.defineProperty(ComputedStyle.prototype,'createsStackingContext',{...stackingDescriptor,get:function(this:ComputedStyle){if(active)stacking++;return stackingDescriptor.get!.call(this);}});
    const savedStyles=RenderEngine.prototype.computeAllStyles;
    RenderEngine.prototype.computeAllStyles=function(this:RenderEngine,...args:Parameters<RenderEngine['computeAllStyles']>){if(active){stylePasses++;emit(1);}return savedStyles.apply(this,args);};
    const savedDocumentLayout=RenderEngine.prototype.layoutDocument;
    RenderEngine.prototype.layoutDocument=function(this:RenderEngine,...args:Parameters<RenderEngine['layoutDocument']>){if(active){layoutPasses++;probes.clear();emit(1);}return savedDocumentLayout.apply(this,args);};
}

let pendingNativePost: NativeFormPostRequest | null = null;
let pageTitle = '';
let pageIconHrefs:string[]=[];
let pageIconBase:string|null=null;
let pageScriptDeclarations:Array<{url:string,language:'js'|'lua'}>=[];
let activeLinuxEngine: RenderEngine|null=null;
import { LinuxInspector } from './devtools';
const inspector = new LinuxInspector(() => activeLinuxEngine);
let nativeColorScheme: 'light'|'dark'='light';
let pendingCut:{token:string,target:Element,value:string,start:number,end:number}|null=null;
let cutSequence=0;
const loadDocument = RenderEngine.prototype.loadDocument;
RenderEngine.prototype.loadDocument = async function (this: RenderEngine, ...args: Parameters<RenderEngine['loadDocument']>) {
  pendingNativePost = null;pendingCut=null;activeLinuxEngine=null;inspector.reset();pageIconHrefs=[];pageIconBase=null;pageScriptDeclarations=[];
  this.setMediaFeatures({colorScheme:nativeColorScheme});
  await loadDocument.apply(this, args);
  activeLinuxEngine=this;
  // The carrier exists only in this script-disabled Linux host. It is drained
  // by C after a real native TAP or KEY action; no guest storage or API.
  if(this.input)this.input.nativeMouseSelection=true;
  if (this.input) this.input.nativeFormPost = request => {
    if (pendingNativePost) throw new Error('Native POST already pending');
    pendingNativePost = request;
  };
  // The current parser may not assign doc.head for an explicit head tag.
  // Read the corresponding HTML title in the already-parsed tree instead;
  // do not use arbitrary body or SVG title elements.
  const doc = this.document;
  const misplacedHead = !doc?.head ? doc?.body?.children[0] : undefined;
  const misplacedTitle = misplacedHead?.tagName === 'head' ? misplacedHead.children.find(child => child.tagName === 'title')?.textContent : '';
  const documentTitle = doc?.title || misplacedTitle || '';
  // Read only the real parsed head or the existing misplaced-head compatibility
  // route. No implicit favicon request, no body scan, no guest execution.
  const head=doc?.head ?? (misplacedHead?.tagName==='head'?misplacedHead:undefined);
  if(head){
    const declaredBase=head.children.find(el=>el.tagName==='base'&&el.getAttribute('href'));
    const rawBase=declaredBase?.getAttribute('href')?.trim();
    if(rawBase&&rawBase.length<=4096)pageIconBase=rawBase;
    const seen=new Set<string>();
    // Preserve raw references: Linux's privileged native URI resolver handles
    // trailing-slash bases; the Android bridge's generic resolver does not.
    for(let i=head.children.length-1;i>=0&&pageIconHrefs.length<2;i--){
      const el=head.children[i];if(el.tagName!=='link'||!el.getAttribute('rel')?.toLowerCase().split(/\s+/).includes('icon'))continue;
      const href=el.getAttribute('href')?.trim(),type=el.getAttribute('type')?.trim().toLowerCase();
      if(!href||href.length>4096||seen.has(href)||(type&&!['image/png','image/svg+xml','image/x-icon','image/vnd.microsoft.icon','image/ico'].includes(type)))continue;
      seen.add(href);pageIconHrefs.push(href);
    }
  }
  // Host-only bounded declaration snapshot used by explicit ordinary local
  // script consent. No guest export or authority inferred from this list:
  // the C owner checks exact document hash, origin, resource kind and MIME.
  for(const script of doc?.getElementsByTagName('script')??[]){
    if(pageScriptDeclarations.length>=16)break;
    const src=script.getAttribute('src')?.trim(),type=(script.getAttribute('type')??'').trim().toLowerCase();
    if(!src||src.length>2048||(!['','text/javascript','application/javascript','text/lua'].includes(type)))continue;
    const url=this.resources.resolveUrl(src,args[1]??'');
    if(url&&url.length<=2048)pageScriptDeclarations.push({url,language:type==='text/lua'?'lua':'js'});
  }
  pageTitle = documentTitle.replace(/[\s\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim().slice(0, 160);
};
Object.defineProperty(globalThis, '__auroraLinuxPageTitle', {value: () => pageTitle, configurable: true});
Object.defineProperty(globalThis, '__auroraLinuxDeclaredScripts', {value: () => JSON.stringify(pageScriptDeclarations), configurable: true});
Object.defineProperty(globalThis, '__auroraLinuxPageIcons', {value: () => JSON.stringify({base:pageIconBase,hrefs:pageIconHrefs}), configurable: true});

Object.defineProperty(globalThis, '__auroraLinuxTakeFormPost', {value: () => {
  const request = pendingNativePost;
  pendingNativePost = null;
  return request ? JSON.stringify(request) : '';
}, configurable: true});

/* Privileged native host input bridge; captured by C and removed from global
 * scope. Page JavaScript remains disabled. No Clipboard API is exposed. */
const hostAction=(action:string,payload=''):string=>{
  const engine=activeLinuxEngine;
  if(action==='color-scheme'){
    if(payload!=='light'&&payload!=='dark')return JSON.stringify({ok:false});
    const changed=nativeColorScheme!==payload;nativeColorScheme=payload;
    if(engine&&changed){engine.setMediaFeatures({colorScheme:nativeColorScheme});engine.requestPaint();}
    return JSON.stringify({ok:true,paint:!!engine&&changed});
  }
  if(action==='devtools') {
    if(payload.startsWith('{')&&payload.length<=8192){
      if(!engine)return 'null';
      try{
        const q=JSON.parse(payload);
        if(q.op==='context'){
          const x=Number(q.x),y=Number(q.y);
          if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>=engine.viewport.width||y>=engine.viewport.height)return 'null';
          const hit=engine.input?.hit({clientX:x,clientY:y,docX:x+engine.rootScroll.x,docY:y+engine.rootScroll.y});
          let el=hit?.element??null,href='';
          for(let i=0;el&&i<64;i++,el=el.parentElement){
            if(el.tagName==='a'){href=el.getAttribute('href')??'';break;}
          }
          const target=engine.focusedElement;
          const same=!!target&&hit?.element===target&&!target.disabled;
          const editable=same&&(target!.tagName==='textarea'||target!.tagName==='input'&&['text','search','url','tel','email','number','password'].includes(target!.type));
          let selected=false,selectedText="";
          const sensitive=!!target&&(target.type==='password'||/(?:password|passcode|secret|token|credential|otp|(?:^|[-_])pin(?:$|[-_])|cvv|cvc|cardnumber|creditcard|authcode)/i.test([target.id,target.getAttribute('name'),target.getAttribute('autocomplete')].join(' '))||/^(?:one-time-code|current-password|new-password|cc-)/i.test(target.getAttribute('autocomplete')??''));
          if(editable&&!sensitive){
            const a=(target as any)._selectionStart,z=(target as any)._selectionEnd;
            selected=Number.isFinite(a)&&Number.isFinite(z)&&a!==z&&Math.abs(a-z)<=4096;
            if(selected)selectedText=String(target!.value??"").slice(Math.min(a,z),Math.max(a,z));
          }
          return JSON.stringify({context:true,generation:inspector.currentGeneration(),href:href.length<=4096?href:'',base:pageIconBase??'',editable,selected,selectedText});
        }
        if(q.op==='at')return JSON.stringify(inspector.at(q.x,q.y));
        if(q.op==='highlight')return JSON.stringify(inspector.highlight(q.generation,q.id));
        if(q.op==='treeToggle')return JSON.stringify(inspector.toggle(q.generation,q.id));
        if(q.op==='treePage')return JSON.stringify(inspector.pageChildren(q.generation,q.id,q.offset));
        if(q.op==='editRule')return JSON.stringify(inspector.editRule(q.generation,q.id,q.ruleId,q.index,q.originalName,q.originalValue,q.originalImportant,q.name,q.value,q.important,q.operation));
        if(q.op==='edit')return JSON.stringify(inspector.edit(q.generation,q.id,q.name,q.value,q.important));
      }catch{return JSON.stringify({editError:'Inspector operation rejected'});}
      return 'null';
    }
    const request = /^(\d+),(\d+),(\d+),([01])$/.exec(payload);
    if (!request || !engine) return 'null';
    const generation = Number(request[1]);
    return JSON.stringify(inspector.snapshot(generation || inspector.currentGeneration(), Number(request[2]), Number(request[3]), request[4]==='1'));
  }
  if(!engine)return JSON.stringify({ok:false});
  if(action==='mouse-cancel'){const changed=engine.input?.cancelNativeMousePress()??false;if(changed)engine.requestPaint();return JSON.stringify({ok:true,paint:changed});}
  if(action==='mouse'||action==='modified-key'){
    const input=engine.input;if(!input)return JSON.stringify({ok:false});
    const canvas=input.canvas;const dispatch=(type:string,init:Record<string,unknown>)=>canvas.dispatchEvent({type,...init} as unknown as Event);
    if(action==='modified-key'){
      if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','Tab'].includes(payload))return JSON.stringify({ok:false});
      dispatch('keydown',{key:payload,code:payload,shiftKey:true,bubbles:true,cancelable:true});dispatch('keyup',{key:payload,code:payload,shiftKey:true,bubbles:true});
      return JSON.stringify({ok:true,paint:true});
    }
    const m=/^(down|move|up),(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),([12]),([01])$/.exec(payload);
    if(!m)return JSON.stringify({ok:false});const x=Number(m[2]),y=Number(m[3]),count=Number(m[4]);
    if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>4096||Math.abs(y)>4096)return JSON.stringify({ok:false});
    const type=m[1]==='down'?'mousedown':m[1]==='move'?'mousemove':'mouseup';
    const args={clientX:x,clientY:y,button:0,buttons:m[1]==='up'?0:1,detail:count,shiftKey:m[5]==='1',cancelable:true,bubbles:true};
    dispatch(type,args);if(type==='mouseup'&&count===2)dispatch('dblclick',args);
    return JSON.stringify({ok:true,paint:true});
  }
  if(action==='cursor') {
    const point = /^([0-9]{1,4}),([0-9]{1,4})$/.exec(payload);
    if (!point) return 'default';
    const x=Number(point[1]),y=Number(point[2]);
    if(x>=engine.viewport.width||y>=engine.viewport.height)return 'default';
    // Read the same existing hit-test and computed cursor as dispatch uses.
    // No event dispatch, style invalidation, layout flush or resource request.
    const hit=engine.input?.hit({clientX:x,clientY:y,docX:x+engine.rootScroll.x,docY:y+engine.rootScroll.y});
    const el=hit?.element;
    if(!el)return 'default';
    const raw=String(el._computedStyle?.get('cursor')??'auto').trim().toLowerCase();
    const value=raw.includes(',')?raw.slice(raw.lastIndexOf(',')+1).trim():raw;
    const allowed = new Set(['default','none','context-menu','help','pointer','progress','wait','cell','crosshair','text','vertical-text','alias','copy','move','no-drop','not-allowed','grab','grabbing','all-scroll','col-resize','row-resize','n-resize','e-resize','s-resize','w-resize','ne-resize','nw-resize','se-resize','sw-resize','ew-resize','ns-resize','nesw-resize','nwse-resize','zoom-in','zoom-out']);
    if(allowed.has(value))return value;
    if(value==='auto') {
      if(el.tagName==='textarea'||(el.tagName==='input'&&['text','search','url','tel','email','number','password'].includes(el.type)))return 'text';
      // Only actual fragment geometry can imply an auto text cursor, not the
      // entire enclosing block. Respect the hit's transformed local point.
      const px=hit?.localX,py=hit?.localY;
      if(Number.isFinite(px)&&Number.isFinite(py)){
        const box=hit!.box;
        for(const frag of box?.fragments??[]){
          if(frag.element!==el)continue;
          let fx=frag.x,fy=frag.y-box.style.fontSizePx;
          if(box.positioned==='fixed'&&!box._topLayerModal){fx+=engine.rootScroll.x;fy+=engine.rootScroll.y;}
          if(px!>=fx&&px!<=fx+frag.width&&py!>=fy&&py!<=fy+box.style.fontSizePx*1.4)return 'text';
        }
      }
    }
    return 'default';
  }
  if(action==='partial')return engine.paintEngine?.stats.partial===true?'1':'0';
  if(action==='caret'){
    const id=(engine as any).caretBlinkTimer;
    const native=id===null?0:(engine as any).timers.get(id);
    return Number.isSafeInteger(native)&&native>0?String(native):'0';
  }
  if(action==='blur'){pendingCut=null;engine.input?.cancelNativeMousePress();const visible=(engine as any).caretBlinkTimer!==null;engine.stopCaretBlink();return visible?'1':'0';}
  if(action==='focus'){engine.resetCaretBlink();return (engine as any).caretBlinkTimer!==null?'1':'0';}
  const input=engine.input;
  const target=engine.focusedElement;
  const supported=!!target&&!target.disabled&&(target.tagName==='textarea'||target.tagName==='input'&&['text','search','url','tel','email','number','password'].includes(target.type));
  if(action==='is-password')return supported&&target!.tagName==='input'&&target!.type==='password'?'1':'0';
  if(!supported||!target||!input)return JSON.stringify({ok:false});
  const value=String(target.value??'');
  const password=target.tagName==='input'&&target.type==='password';
  const caret=Math.max(0,Math.min(value.length,Number.isFinite((target as any)._caret)?(target as any)._caret:value.length));
  const a=(target as any)._selectionStart,z=(target as any)._selectionEnd;
  const start=Number.isFinite(a)&&Number.isFinite(z)?Math.max(0,Math.min(value.length,Math.min(a,z))):caret;
  const end=Number.isFinite(a)&&Number.isFinite(z)?Math.max(start,Math.min(value.length,Math.max(a,z))):caret;
  if(action==='state')return JSON.stringify({editable:!target.readOnly,multiline:target.tagName==='textarea',inputType:target.type,value:password?'':value.slice(0,65536),selectionStart:start,selectionEnd:end,focusedTag:target.tagName,focusedId:target.id||null});
  if(action==='select'){
    pendingCut=null;input.setSelection(0,value.length);engine.requestPaint();return JSON.stringify({ok:true,paint:true});
  }
  if(action==='copy'||action==='cut-query'){
    pendingCut=null;
    if(password||start===end||(action==='cut-query'&&target.readOnly)||end-start>4096)return JSON.stringify({ok:false});
    const text=value.slice(start,end);
    if(action==='cut-query'){
      const token=String(++cutSequence);pendingCut={token,target,value,start,end};return JSON.stringify({ok:true,text,token});
    }
    return JSON.stringify({ok:true,text});
  }
  if(action==='cut-commit'){
    const pending=pendingCut;pendingCut=null;
    if(!pending||payload!==pending.token||target!==pending.target||value!==pending.value||start!==pending.start||end!==pending.end||password||target.readOnly)return JSON.stringify({ok:false});
    const ok=input.applyHostClipboardEdit('',true);return JSON.stringify({ok,paint:ok});
  }
  if(action==='paste'){
    pendingCut=null;if(target.readOnly||payload.length>4096)return JSON.stringify({ok:false});
    const ok=input.applyHostClipboardEdit(payload,false);return JSON.stringify({ok,paint:ok});
  }
  return JSON.stringify({ok:false});
};
Object.defineProperty(globalThis,'__auroraLinuxHostAction',{value:hostAction,configurable:true});
// Captured by the native owner and deleted before any page script is run.
// This lives in the trusted engine context, never in the page guest.
import { createLinuxGuestAdapter } from './guest-pilot-policy';
const sharedGuestDispatch = (globalThis as any).AuroraAndroid.dispatchGuestRpc.bind((globalThis as any).AuroraAndroid);
Object.defineProperty(globalThis,'__auroraLinuxPilotRpc',{
  value:createLinuxGuestAdapter(sharedGuestDispatch),configurable:true
});
