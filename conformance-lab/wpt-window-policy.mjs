// Conservative adapter for individually reviewed WPT single-window sources.
// This is not a general WPT parser or a safety boundary. No arbitrary discovery execution.
const harness=['/resources/testharness.js','/resources/testharnessreport.js'];
const escapeHTML=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function reviewedWindowCase([id,path,count,module],source){
 if(!/^[A-Za-z0-9_./-]+$/.test(path)||path.split('/').some(x=>!x||x==='.'||x==='..')||!Number.isSafeInteger(count)||count<1)throw Error('Invalid reviewed WPT case '+path);
 const common={id,spec:'WPT',module,suite:'wpt',kind:'testharness',source:source.entry,expectedSubtests:count};
 const fixture='upstream/wpt/'+path;
 if(path.endsWith('.html')){
  const scripts=[...source.text.matchAll(/<script\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>/gi)].map(m=>m[1]??m[2]??m[3]);
  if(JSON.stringify(scripts)!==JSON.stringify(harness))throw Error('Unreviewed WPT script dependencies '+path);
  return {...common,html:source.text,fixture};
 }
 if(!/\.(window|any)\.js$/.test(path))throw Error('Unsupported WPT variant '+path);
 let title=path;
 const seen=new Set();
 for(const match of source.text.matchAll(/^\s*\/\/\s*META:\s*([^=\r\n]+)=(.*)$/gm)){
  const key=match[1].trim(),value=match[2].trim();
  if(key==='global'&&path==='html/webappapis/microtask-queuing/queue-microtask.any.js'&&value==='window,worker'&&!seen.has(key)){seen.add(key);continue;}
  if(key!=='title'||seen.has(key)||!value)throw Error('Unreviewed WPT META '+key+' '+path);
  seen.add(key);title=value;
 }
 const html='<!doctype html><meta charset="utf-8"><title>'+escapeHTML(title)+'</title>'+harness.map(p=>'<script src="'+p+'"></script>').join('')+'<script src="'+path.split('/').pop()+'"></script>';
 return {...common,variant:'window',html,fixture:fixture+'.html',resources:{[fixture]:source.text}};
}
