import assert from 'node:assert/strict';
import pw from './cdp.mjs';
const base=process.env.BASE_URL||'http://127.0.0.1:3000';
const filler=Array.from({length:50},(_,i)=>`[data-no-${i}="x"]{margin-left:${i%5}px}`).join('');
const html=`<!doctype html><style>html,body{margin:0}.outer{width:240px;container-type:inline-size}.target{display:block;width:20px;height:10px;background-color:red;border-left:0 solid black;padding:0}${filler}
[data-kind="k1"],[data-kind="k1"]{width:31px;background-color:green}
[data-kind="K1" i]{height:17px}
[data-index="\\37"]{padding-left:4px}
[data-empty=""]{border-left-width:2px}
[data-kind^="k"]{padding-right:3px}
@container (width > 200px){[data-kind="k1"]{width:41px}}
</style><main id="outer" class="outer"><div id="target" class="target" data-kind="k1" data-index="7" data-empty=""></div></main><script>void 0</script>`;
const collect=`(()=>{const target=document.getElementById('target'),cs=getComputedStyle(target),r=target.getBoundingClientRect();return {rect:[r.x,r.y,r.width,r.height],width:cs.width,height:cs.height,color:cs.backgroundColor,border:cs.borderLeftWidth,padding:[cs.paddingLeft,cs.paddingRight]}})()`;
const mutations=[
 `document.getElementById('target').setAttribute('data-kind','K1');document.getElementById('target').setAttribute('data-index','9');document.getElementById('target').removeAttribute('data-empty');`,
 `document.getElementById('outer').style.setProperty('width','80px');document.getElementById('target').setAttribute('data-kind','k1');document.getElementById('target').setAttribute('data-index','7');document.getElementById('target').setAttribute('data-empty','');`,
 `document.getElementById('outer').style.setProperty('width','260px');`,
];
const browser=await pw.chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:640,height:400}}),ref=await browser.newPage({viewport:{width:640,height:400}});
 const fixture=base+'/generic-data-fixture.html';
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
  assert.deepEqual(actual,expected,JSON.stringify({step,actual,expected}));results.push({step,actual});
 }
 assert.deepEqual(results.map(r=>r.actual.rect[2]),[50,20,40,50]);
 console.log('GENERIC_DATA_CHROMIUM_GEOMETRY',JSON.stringify(results));
}finally{await browser.close();}
