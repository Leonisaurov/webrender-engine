import {graphSatisfied} from './reftest-policy.mjs';
// Reviewed finite static reference graph. Each visited node requires every
// mismatch edge to differ and at least one successful matching path (if any).
// A successful edge also requires the referenced node's own constraints.
// Not a general WPT manifest compiler: no external URLs or per-ref metadata.
export function graphOrder(root,nodes){
 if(!Object.hasOwn(nodes,root))throw Error('missing graph root');
 const active=new Set(),seen=new Set(),order=[];
 const visit=id=>{
  if(active.has(id))throw Error('cyclic reference graph at '+id);
  if(seen.has(id))return;
  if(!Object.hasOwn(nodes,id)||!/^[-a-z0-9]+$/.test(id))throw Error('unresolved reference '+id);
  active.add(id);order.push(id);
  for(const e of nodes[id].links??[]){
   if(!['match','mismatch'].includes(e.rel))throw Error('invalid relation');
   visit(e.to);
  }
  active.delete(id);seen.add(id);
 };
 visit(root);
 if(order.length>12)throw Error('graph too large');
 if(order.length!==Object.keys(nodes).length)throw Error('unreachable graph nodes');
 return order;
}
export function evaluateGraph(root,nodes,edges){
 const order=graphOrder(root,nodes),memo=new Map();
 for(const id of order)for(const e of nodes[id].links??[]){
  const row=edges.find(x=>x.from===id&&x.to===e.to&&x.rel===e.rel);
  if(typeof row?.equal!=='boolean')throw Error('missing comparison '+id+' '+e.to);
 }
 function visit(id){
  if(memo.has(id))return memo.get(id);
  const outgoing=(nodes[id].links??[]).map(e=>{
   const row=edges.find(x=>x.from===id&&x.to===e.to&&x.rel===e.rel);
   return {...e,equal:row.equal,child:visit(e.to)};
  });
  const match=outgoing.filter(e=>e.rel==='match'),mismatch=outgoing.filter(e=>e.rel==='mismatch');
  const passed=(!match.length||match.some(e=>e.equal&&e.child))&&mismatch.every(e=>!e.equal&&e.child);
  memo.set(id,passed);return passed;
 }
 const passed=visit(root);
 return {passed,nodes:Object.fromEntries(memo)};
}
