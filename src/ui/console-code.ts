// Host-only lexical presentation. No guest code is evaluated or reflected here.
export type ConsoleLanguage = 'javascript'|'lua';
type Kind='plain'|'keyword'|'literal'|'string'|'comment'|'number'|'call'|'punctuation';
type Segment={start:number;end:number;kind:Kind;unfinished?:boolean};
const luaKeywords=new Set('and break do else elseif end for function goto if in local not or repeat return then until while'.split(' '));
const jsKeywords=new Set('as async await break case catch class const continue debugger default delete do else export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield'.split(' '));
const luaLiterals=new Set(['true','false','nil']);
const jsLiterals=new Set(['true','false','null','undefined','NaN','Infinity']);
function longLuaOpen(code:string,start:number):{end:number;close:string}|null {
  if(code[start]!=='[')return null;
  let i=start+1;
  while(code[i]==='=')i++;
  return code[i]==='['?{end:i+1,close:']'+'='.repeat(i-start-1)+']'}:null;
}
function scan(code:string,lang:ConsoleLanguage):Segment[] {
  const out:Segment[]=[];
  const ident=lang==='lua'?/[a-zA-Z_][\w]*/y:/[$a-zA-Z_][\w$]*/y;
  const number=/(?:0[xX][\da-fA-F]+(?:\.[\da-fA-F]*)?(?:[pP][+-]?\d+)?|0[bB][01]+|0[oO][0-7]+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/y;
  let i=0;
  const add=(start:number,end:number,kind:Kind,unfinished=false)=>{out.push({start,end,kind,unfinished});i=end;};
  while(i<code.length){
    const start=i,ch=code[i];
    const luaComment=lang==='lua'&&code.startsWith('--',i),jsLine=lang==='javascript'&&code.startsWith('//',i);
    if(luaComment||jsLine){
      const long=luaComment?longLuaOpen(code,i+2):null;
      if(long){const end=code.indexOf(long.close,long.end);add(start,end<0?code.length:end+long.close.length,'comment',end<0);}
      else{const end=code.indexOf('\n',i+2);add(start,end<0?code.length:end,'comment',end<0);}
      continue;
    }
    if(lang==='javascript'&&code.startsWith('/*',i)){
      const end=code.indexOf('*/',i+2);add(start,end<0?code.length:end+2,'comment',end<0);continue;
    }
    const long=lang==='lua'?longLuaOpen(code,i):null;
    if(long){const end=code.indexOf(long.close,long.end);add(start,end<0?code.length:end+long.close.length,'string',end<0);continue;}
    if(ch==='"'||ch==="'"||(lang==='javascript'&&ch==='\x60')){
      let end=i+1,closed=false;
      while(end<code.length){
        if(code[end]==='\\'){end=Math.min(code.length,end+2);continue;}
        if(code[end++]===ch){closed=true;break;}
      }
      add(start,end,'string',!closed);continue;
    }
    ident.lastIndex=i;const word=ident.exec(code);
    if(word){
      const name=word[0],end=ident.lastIndex;
      const keywords=lang==='lua'?luaKeywords:jsKeywords,literals=lang==='lua'?luaLiterals:jsLiterals;
      let next=end;while(/\s/.test(code[next]??'')&&next<code.length)next++;
      add(start,end,keywords.has(name)?'keyword':literals.has(name)?'literal':code[next]==='('?'call':'plain');
      continue;
    }
    number.lastIndex=i;const numeric=number.exec(code);
    if(numeric){add(start,number.lastIndex,'number');continue;}
    if(/\s/.test(ch)){
      let end=i+1;while(end<code.length&&/\s/.test(code[end]))end++;
      add(start,end,'plain');continue;
    }
    add(start,start+1,'punctuation');
  }
  return out;
}
export function completionInCode(source:string,caret:number,lang:ConsoleLanguage):boolean {
  if(caret>100000)return false;
  const last=scan(source.slice(0,caret),lang).at(-1);
  return !last?.unfinished;
}
export function highlightConsoleCode(target:HTMLElement,source:string,lang:ConsoleLanguage,keepTrailingLine=false) {
  if(source.length>50000){target.textContent=source;return;}
  const fragment=document.createDocumentFragment();
  for(const token of scan(source,lang)){
    const value=source.slice(token.start,token.end);
    if(token.kind==='plain')fragment.append(document.createTextNode(value));
    else {const span=document.createElement('span');span.className='console-syntax-'+token.kind;span.textContent=value;fragment.append(span);}
  }
  if(keepTrailingLine&&source.endsWith('\n'))fragment.append(document.createTextNode('\u200b'));
  target.replaceChildren(fragment);
}
