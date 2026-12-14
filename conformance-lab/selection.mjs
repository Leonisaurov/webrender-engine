// Deterministic selection; zero-based shard indices, stable case IDs.
export function selectCases(cases,args){
 const opts={};
 for(const arg of args){
  const match=/^--(category|shard|limit|id)=(.+)$/.exec(arg);
  if(!match)throw Error('Unknown selection option: '+arg);
  if(Object.hasOwn(opts,match[1]))throw Error('Duplicate selection option: '+match[1]);
  opts[match[1]]=match[2];
 }
 if(!args.length)return null;
 const eligible=cases.filter(c=>!c.control&&!c.skip);
 if(opts.id&&(opts.category||opts.shard||opts.limit))throw Error('Exact IDs cannot be combined with category, shard or limit');
 const requested=opts.id?.split(',');
 if(requested&&(!requested.length||requested.some(id=>! /^[A-Za-z0-9_.-]+$/.test(id))||new Set(requested).size!==requested.length))throw Error('Invalid or duplicate exact IDs');
 if(requested&&requested.some(id=>!eligible.some(c=>c.id===id)))throw Error('Unknown or inactive exact ID');
 const matches=requested?eligible.filter(c=>requested.includes(c.id)):opts.category?eligible.filter(c=>(c.suite||'local')===opts.category||c.module===opts.category||c.module.startsWith(opts.category+'/')):eligible;
 if(!matches.length)throw Error('No eligible cases for category');
 const sorted=[...matches].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 let index=0,total=1;
 if(opts.shard){const s=/^(\d+)\/(\d+)$/.exec(opts.shard);if(!s)throw Error('Expected zero-based shard index/count');index=Number(s[1]);total=Number(s[2]);if(!Number.isSafeInteger(index)||!Number.isSafeInteger(total)||total<1||total>1024||index>=total)throw Error('Invalid shard');}
 let chosen=sorted.filter((_,i)=>i%total===index);
 if(opts.limit){const n=Number(opts.limit);if(!/^\d+$/.test(opts.limit)||!Number.isSafeInteger(n)||n<1)throw Error('Invalid limit');chosen=chosen.slice(0,n);}
 if(!chosen.length)throw Error('Empty shard');
 const controls=cases.filter(c=>c.control);
 if(controls.length!==1)throw Error('Expected one wrong-oracle control');
 return {...(requested?{exactIds:[...requested].sort()}:{}),category:opts.category??null,shard:{index,total},limit:opts.limit?Number(opts.limit):null,eligible:sorted.length,ids:[controls[0].id,...chosen.map(c=>c.id)]};
}
