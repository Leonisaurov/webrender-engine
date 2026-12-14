import {readdirSync,readFileSync} from 'node:fs';
export function treeMembers(root,parents){
 const ids=new Set([root]);
 let changed=true;
 while(changed){changed=false;for(const [pid,ppid] of parents)if(ids.has(ppid)&&!ids.has(pid)){ids.add(pid);changed=true}}
 return [...ids];
}
export function sampleTree(root){
 const parents=new Map();
 for(const n of readdirSync('/proc')){
  if(!/^\d+$/.test(n))continue;
  try{const s=readFileSync('/proc/'+n+'/stat','utf8');const a=s.slice(s.lastIndexOf(')')+2).split(' ');if(a[0]!=='Z')parents.set(+n,+a[1])}catch{}
 }
 const members=treeMembers(root,parents).filter(n=>parents.has(n));
 let rssKiB=0,pssKiB=0,rssRead=0,pssRead=0;
 for(const pid of members){
  try{const s=readFileSync('/proc/'+pid+'/status','utf8').match(/^VmRSS:\s+(\d+)\s+kB/m);if(s){rssKiB+=+s[1];rssRead++}}catch{}
  try{const s=readFileSync('/proc/'+pid+'/smaps_rollup','utf8').match(/^Pss:\s+(\d+)\s+kB/m);if(s){pssKiB+=+s[1];pssRead++}}catch{}
 }
 return {processes:members.length,rssRead,pssRead,rssKiB,pssKiB:pssRead===members.length&&members.length?pssKiB:null};
}
export function summarizeMemory(samples){
 const valid=samples.filter(s=>s.processes>0&&s.rssRead===s.processes);
 const pss=valid.filter(s=>s.pssKiB!==null);
 return {scope:'worker and all sampled descendant processes, including both Chromium targets, shared pages and harness; RSS sum may double count; PSS only when every live member is readable',samples,completeRssSamples:valid.length,completePssSamples:pss.length,peakSampledRssKiB:valid.length?Math.max(...valid.map(s=>s.rssKiB)):null,peakSampledPssKiB:pss.length?Math.max(...pss.map(s=>s.pssKiB)):null,peakProcesses:samples.length?Math.max(...samples.map(s=>s.processes)):null};
}
