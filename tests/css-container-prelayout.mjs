import assert from 'node:assert/strict';
import pw from './cdp.mjs';
const base=process.env.BASE_URL||'http://127.0.0.1:3000';
const html=`<!doctype html><style>
html,body{margin:0}.outer{width:240px;height:160px;container-type:size;container-name:outer;--token:yes}
.inner{width:180px;container-type:inline-size;container-name:inner}
.target{display:block;width:20px;height:10px;background-color:red;border-left:0 solid black;padding-left:0}
@container outer (width > 200px){.target{width:40px;background-color:green}}
@container outer not (width > 200px){.target{width:15px;background-color:blue}}
@container outer style(--token: yes){.target{border-left-width:2px}}
@container outer (width > 200px) and style(--token: yes){.target{height:20px}}
@container inner (inline-size > 100px){.target{padding-left:4px}}
@container missing not (width > 0px){.target{border-left-width:99px}}
</style><main id="outer" class="outer"><div id="inner" class="inner"><div id="target" class="target"></div></div></main><script>void 0</script>`;
const collect=`(()=>{const target=document.getElementById('target'),cs=getComputedStyle(target),r=target.getBoundingClientRect();return {rect:[r.x,r.y,r.width,r.height],width:cs.width,height:cs.height,color:cs.backgroundColor,border:cs.borderLeftWidth,padding:cs.paddingLeft}})()`;
const mutations=[
 `document.getElementById('outer').style.setProperty('width','80px');document.getElementById('outer').style.setProperty('--token','no');`,
 `document.getElementById('inner').style.setProperty('width','70px');`,
 `document.getElementById('outer').style.setProperty('width','260px');document.getElementById('outer').style.setProperty('--token','yes');document.getElementById('inner').style.setProperty('width','190px');`,
];
const browser=await pw.chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:640,height:400}}),ref=await browser.newPage({viewport:{width:640,height:400}});
 const fixture=base+'/prelayout-query-fixture.html';
 await page.send('Fetch.enable',{patterns:[{urlPattern:fixture}]});
 const fulfilled=new Promise(resolve=>page.on('Fetch.requestPaused',event=>resolve(page.send('Fetch.fulfillRequest',{requestId:event.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],body:Buffer.from(html).toString('base64')}))));
 await page.goto(base+'/?doc='+encodeURIComponent(fixture)+'&vw=640&vh=400',{waitUntil:'domcontentloaded',timeout:30000});
 await fulfilled;await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:30000});
 await ref.goto('about:blank');await ref.evaluate(text=>{document.open();document.write(text);document.close();},html);
 const results=[];
 for(let step=0;step<=mutations.length;step++){
  if(step){const mutation=mutations[step-1];await ref.evaluate(mutation);await page.evaluate(code=>{const engine=window.__ENGINE__;engine.scriptRuntime.evalScript(code);engine.flushLayout();},mutation);}
  const actual=await page.evaluate(expression=>JSON.parse(window.__ENGINE__.scriptRuntime.evalScript('JSON.stringify('+expression+')')),collect);
  const expected=await ref.evaluate(collect);
  assert.deepEqual(actual,expected,JSON.stringify({step,actual,expected}));
  results.push({step,actual});
 }
 assert.deepEqual(results.map(r=>r.actual.rect[2]),[46,19,15,46]);
 console.log('PRELAYOUT_CHROMIUM_GEOMETRY',JSON.stringify(results));
}finally{await browser.close();}
