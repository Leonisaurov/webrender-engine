import assert from 'node:assert/strict';
import { HTMLParser, serializeNode } from '../src/engine/html/parser';
import { HTMLParser as BaselineParser, serializeNode as baselineSerialize } from '../src/engine/html/parser-baseline-ci';
import { DomNode, Element } from '../src/engine/dom/nodes';
import { createMutationObserver, observeMutations, takeMutationRecords, destroyMutationObserver } from '../src/engine/dom/mutation';

const inputs = [
  '', '<!doctype html><!--before--><html><head><title>Hello &amp; world</title><style>p{color:red}</style><script>plain</script></head><body><p>hi<br>there</p></body></html>',
  '<table>foster<tr>row<td>A<td>B</tr>tail</table><p>a<div>b</div><li>one<li>two',
  '<!doctype nope><div>abc</div><!doctype html><body class="x"><body data-y="1"><html lang="en">',
  '<svg viewBox="0 0 2 2"><defs><linearGradient id="g"><stop offset="0"/></linearGradient></defs><use xlink:href="#g"/></svg><math><mi>x</mi></math>',
  '<template><p>t<script type="text/lua">a</script></p></template><noscript><b>fallback</b></noscript><script src="a.js">ignored</script>',
  '<select><option>first<option selected>second</select><input type="radio" name="a"><input type="checkbox" checked><form><textarea>a&amp;b</textarea></form>',
  '<div id="a">a<b>b</b><!--c-->d</div><span id="b">e</span><footer><a href="#">link</a></footer>',
  '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.0 Transitional//EN"><head><meta charset=utf-8></head><p>x</unknown><h1>a<h2>b</h2>',
];
function snapshot(p:any){
  const doc=p.getDocument(), all=[doc,...doc.descendants()], idx=new Map(all.map((n:any,i:number)=>[n,i]));
  return { compat:doc.compatMode, documentElement:idx.get(doc.documentElement), body:idx.get(doc.body), head:idx.get(doc.head), errors:[...p.errors], scripts:p.scripts.map((n:any)=>idx.get(n)), tree:all.map((n:any)=>({type:n.nodeType,tag:n.tagName??null,namespace:n.namespace??null,value:n.nodeValue,attrs:n._attrs?[...n._attrs]:null,owner:n===doc?n.ownerDocument===null:n.ownerDocument===doc,parent:idx.get(n.parentNode)??null,children:n.childNodes.map((x:any)=>idx.get(x)),previous:idx.get(n.previousSibling)??null,next:idx.get(n.nextSibling)??null,dirty:n._cascadeDirty??null,computed:n._computedStyle??null,boxes:n._boxes??null})) };
}
let checks=0;
for(const html of inputs){
  const old=BaselineParser.parseDocument(html), now=HTMLParser.parseDocument(html);
  assert.deepEqual(snapshot(now),snapshot(old),html);
  assert.equal(serializeNode(now.getDocument().documentElement!),baselineSerialize(old.getDocument().documentElement!));
  checks++;
}
// Active observer on an unrelated old document must not see new parser nodes.
// Observe both candidate and baseline fragment context (normal live mutation path).
for(const Parser of [BaselineParser,HTMLParser]){
  const doc=Parser.parseDocument('<div id="ctx"><span>old</span></div>').getDocument();
  const ctx=doc.getElementById('ctx')!;
  const observer=createMutationObserver(()=>{}, {enqueueMicrotask:()=>{}});
  observeMutations(observer,ctx,{childList:true,subtree:true,attributes:true});
  try{
    Parser.parseDocument('<div>fresh</div>');
    assert.deepEqual(takeMutationRecords(observer),[]);
    const originalCount=ctx.childNodes.length;
    const fragment=Parser.parseFragment('<b id="new">one</b><!--two-->',ctx);
    assert.equal(fragment.childNodes.length,0); // established context-fragment behavior, not changed here.
    assert.equal(ctx.childNodes.length,originalCount+2);
    const records=takeMutationRecords(observer);
    assert.ok(records.some(r=>r.type==='childList'&&r.target===ctx&&r.addedNodes[0]?.nodeType===1));
    assert.ok(records.some(r=>r.type==='childList'&&r.target===ctx&&r.addedNodes[0]?.nodeType===8));
    assert.ok(ctx.childNodes.slice(originalCount).every(n=>n.parentNode===ctx));
    checks++;
  }finally{destroyMutationObserver(observer)}
}
const original=DomNode.prototype._invalidateSubtree;
function bench(Parser:any,count:number){
 const html='<!doctype html><main>'+('<section><span>x</span><span>y</span></section>').repeat(count)+'</main>';
 let calls=0, siblingVisits=0;
 DomNode.prototype._invalidateSubtree=function(node:DomNode){
  calls++;siblingVisits+=(node.parentNode??this).childNodes.length;
  return original.call(this,node);
 };
 try {
  const st=performance.now();const p=Parser.parseDocument(html);const ms=performance.now()-st;
  const nodes=[...p.getDocument().descendants()].length;
  return {ms,calls,siblingVisits,nodes};
 }finally{DomNode.prototype._invalidateSubtree=original}
}
const performanceResults=[];
for(const count of [100,500,1800]){
 const old=bench(BaselineParser,count),now=bench(HTMLParser,count);
 assert.equal(now.nodes,old.nodes);
 assert.ok(old.calls>=count*4);
 assert.equal(now.calls,0);
 assert.ok(old.siblingVisits>count*count/2);
 performanceResults.push({count,old,now});
}
console.log('PARSER_TREE_PARITY',checks, JSON.stringify(performanceResults));
