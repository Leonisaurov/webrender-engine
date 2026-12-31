import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir,writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
const pw=createRequire(import.meta.url)(process.env.PW_DIR);
const dir='artifacts/portable-graphics-g1-surfaces';await mkdir(dir,{recursive:true});
const bundle=await build({entryPoints:['tests/portable-g1-surfaces-entry.ts'],bundle:true,format:'iife',platform:'browser',write:false});
let failures=0;
for(const browserName of ['chromium','firefox']){
 const browser=await pw[browserName].launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1366,height:900}});
  await page.route('http://127.0.0.1:18399/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><body></body></html>'}));
  await page.goto('http://127.0.0.1:18399/');
  const result=await page.evaluate(source=>{(0,eval)(source);return globalThis.__runG0MatchedPlanner();},bundle.outputFiles[0].text);
  result.exactSha=process.env.GITHUB_SHA;result.browserName=browserName;result.browserVersion=browser.version();
  await writeFile(dir+'/'+browserName+'.json',JSON.stringify(result,null,2));
  if(result.snapshotProof.changed!==0){failures++;console.error('AGDL_G1_SNAPSHOT_FAIL',browserName,result.snapshotProof);}
  console.log('AGDL_G1_SNAPSHOT',JSON.stringify({browserName,...result.snapshotProof}));
  for(const f of result.fixtures){
    const bad=f.parity.filter(p=>p.admitted&&p.changed!==0);
    const refusal=p=>!p.admitted&&/unrepresented (operation|field)|unsupported paint state|unsupported gradient geometry|color outside opaque RGB pilot/.test(p.reason??'');
    const okay=f.parity.length===4&&(f.kind==='unsupported'?f.admitted===0&&f.parity.every(refusal):f.admitted===24&&f.parity.every(p=>p.admitted&&p.changed===0));
    if(!okay){failures++;console.error('AGDL_G1_SURFACES_FIXTURE_FAIL',browserName,JSON.stringify({kind:f.kind,count:f.count,dpr:f.dpr,admitted:f.admitted,parity:f.parity,sample:f.samples[0]}));}
    console.log('AGDL_G0_MATCHED_FIXTURE',JSON.stringify({browserName,kind:f.kind,count:f.count,dpr:f.dpr,admitted:f.admitted,summary:f.summary,parity:f.parity,sample:f.samples[0]}));
  }
 }catch(error){failures++;console.error('AGDL_G0_MATCHED_BROWSER_FAIL',browserName,error);}
 finally{await browser.close();}
}
console.log('AGDL_G0_MATCHED_DONE failures='+failures);if(failures)process.exitCode=1;
