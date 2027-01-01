import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
import pw from './cdp.mjs';
import {parseFragmentedInit,parseFragmentedMedia} from '../src/engine/media/fragmented-iso-bmff.ts';
import {mediaTimeUs} from '../src/engine/media/fragmented-avc-decode.ts';
import {validatePortableStreamIndex,streamEndTick} from '../src/engine/media/portable-stream-index.ts';
const dir='public/target/media-test/',out='artifacts/portable-fmp4',rangeMode=process.argv.includes('--byte-range'),artifactSuffix=rangeMode?'-byte-range':'';
const byteRange=(start,length)=>({start,end:start+length-1});
const rangeString=r=>'bytes='+r.start+'-'+r.end;
mkdirSync(out,{recursive:true});
const bundle=(await build({entryPoints:['tests/media-portable-manifest-seek-browser-entry.ts'],bundle:true,write:false,format:'esm',target:'es2020'})).outputFiles[0].contents;
function split(bytes){const starts=[];for(let p=0;p<bytes.length;){const n=bytes.readUInt32BE(p);assert.ok(n>=8&&p+n<=bytes.length);if(bytes.toString('ascii',p+4,p+8)==='moof')starts.push(p);p+=n;}return {init:bytes.subarray(0,starts[0]),segments:starts.map((p,i)=>bytes.subarray(p,starts[i+1]??bytes.length))};}
const paths=['portable-long-low.mp4','portable-long-high.mp4'],files=paths.map(p=>split(readFileSync(dir+p))),inits=files.map(f=>parseFragmentedInit(f.init));
assert.ok(files[0].segments.length>=12);assert.equal(files[0].segments.length,files[1].segments.length);
const segments=[],frameIndex=new Map();let frameOrdinal=0;
for(let i=0;i<files[0].segments.length;i++){
 const variant=i%2,bytes=files[variant].segments[i],samples=parseFragmentedMedia(bytes,inits[variant]);
 const v=samples.filter(s=>s.trackId===1),a=samples.filter(s=>s.trackId===2),vscale=inits[variant].tracks.get(1).timescale;
 assert.ok(v.length&&a.length&&v[0].keyframe);
 const low=parseFragmentedMedia(files[0].segments[i],inits[0]).filter(s=>s.trackId===2),lowBytes=files[0].segments[i];
 assert.equal(a.length,low.length);
 for(const [j,s] of a.entries()){const t=low[j];assert.deepEqual([s.pts,s.dts,s.duration,s.size],[t.pts,t.dts,t.duration,t.size]);assert.deepEqual(bytes.subarray(s.offset,s.offset+s.size),lowBytes.subarray(t.offset,t.offset+t.size));}
 const timestamps=v.map(s=>mediaTimeUs(s.pts,vscale)).sort((a,b)=>a-b);
 for(const t of timestamps){assert.ok(!frameIndex.has(t));frameIndex.set(t,{ordinal:frameOrdinal++,variant});}
 segments.push({init:'/init-'+variant+'.mp4',uri:'/segment-'+variant+'-'+i+'.m4s',videoStartUs:timestamps[0],videoEndUs:Math.max(...v.map(s=>mediaTimeUs(s.pts+s.duration,vscale))),audioStartTick:a[0].dts,audioEndTick:a.at(-1).dts+a.at(-1).duration});
}
const ranges=files.map(f=>{let offset=f.init.length;return {init:byteRange(0,f.init.length),media:f.segments.map(b=>{const r=byteRange(offset,b.length);offset+=b.length;return r;})};});
const resource=i=>'/single-'+i+'.mp4';
const index=validatePortableStreamIndex({sampleRate:44100,segments:rangeMode?segments.map((s,j)=>{const i=j%2;return {...s,init:resource(i),uri:resource(i),initRange:ranges[i].init,range:ranges[i].media[j]};}):segments}),programEndTick=streamEndTick(index);assert.ok(programEndTick>=44100*11.9);
const pcm=execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-i',dir+paths[0],'-vn','-acodec','pcm_f32le','-f','f32le','-'],{maxBuffer:8*1024*1024});
const routes=new Map([['/',['text/html',Buffer.from('<!doctype html><meta charset="utf-8"><script type="module" src="/test.js"></script>')]],['/test.js',['text/javascript',bundle]],['/audio-reference.pcm',['application/octet-stream',pcm]]]);
const rangeRoutes=new Map();const codecs=inits.map(info=>'avc1.'+Buffer.from(info.tracks.get(1).configuration.subarray(1,4)).toString('hex')+', mp4a.40.2');
assert.equal(codecs[0],codecs[1]);
const n=segments.length,duration=(n-1)+1.024;
const reps=[0,1].map(i=>({id:i,bandwidth:i?192000:64000,width:i?320:160,height:i?180:90,codec:codecs[i]}));
const master=['#EXTM3U','#EXT-X-VERSION:7','#EXT-X-INDEPENDENT-SEGMENTS',...reps.flatMap(r=>['#EXT-X-STREAM-INF:BANDWIDTH='+r.bandwidth+',RESOLUTION='+r.width+'x'+r.height+',CODECS="'+r.codec+'"','variant-'+r.id+'.m3u8'])].join('\n')+'\n';
routes.set('/master.m3u8',['application/vnd.apple.mpegurl',Buffer.from(master)]);
for(const r of reps){const i=r.id;routes.set('/init-'+i+'.mp4',['video/mp4',files[i].init]);
 if(rangeMode){const blob=readFileSync(dir+paths[i]),entries=new Map();entries.set(rangeString(ranges[i].init),{label:'/init-'+i+'.mp4',range:ranges[i].init});for(const [j,br] of ranges[i].media.entries())entries.set(rangeString(br),{label:'/segment-'+i+'-'+j+'.m4s',range:br});rangeRoutes.set(resource(i),{blob,entries});}
 const playlist=['#EXTM3U','#EXT-X-VERSION:7','#EXT-X-TARGETDURATION:2','#EXT-X-MEDIA-SEQUENCE:0','#EXT-X-PLAYLIST-TYPE:VOD','#EXT-X-INDEPENDENT-SEGMENTS',(rangeMode?'#EXT-X-MAP:URI="'+resource(i).slice(1)+'",BYTERANGE="'+files[i].init.length+'@0"':'#EXT-X-MAP:URI="init-'+i+'.mp4"'),...files[i].segments.flatMap((b,j)=>{const name='segment-'+i+'-'+j+'.m4s';routes.set('/'+name,['video/mp4',b]);return ['#EXTINF:'+(j===n-1?'1.024':'1.000')+',',...(rangeMode?['#EXT-X-BYTERANGE:'+b.length+'@'+ranges[i].media[j].start,resource(i).slice(1)]:[name])]}),'#EXT-X-ENDLIST'].join('\n')+'\n';
 routes.set('/variant-'+i+'.m3u8',['application/vnd.apple.mpegurl',Buffer.from(playlist)]);
}
const mpd='<?xml version="1.0" encoding="UTF-8"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT'+duration.toFixed(3)+'S" minBufferTime="PT1S" profiles="urn:mpeg:dash:profile:isoff-main:2011"><Period start="PT0S"><AdaptationSet mimeType="video/mp4" segmentAlignment="true" codecs="'+codecs[0]+'">'+reps.map(r=>'<Representation id="'+r.id+'" bandwidth="'+r.bandwidth+'" width="'+r.width+'" height="'+r.height+'"><SegmentList timescale="1000"><SegmentTimeline><S d="1000" r="'+(n-2)+'"/><S d="1024"/></SegmentTimeline><Initialization sourceURL="'+(rangeMode?resource(r.id).slice(1)+'" range="'+ranges[r.id].init.start+'-'+ranges[r.id].init.end:'init-'+r.id+'.mp4')+'"/>'+Array.from({length:n},(_,j)=>rangeMode?'<SegmentURL media="'+resource(r.id).slice(1)+'" mediaRange="'+ranges[r.id].media[j].start+'-'+ranges[r.id].media[j].end+'"/>':'<SegmentURL media="segment-'+r.id+'-'+j+'.m4s"/>').join('')+'</SegmentList></Representation>').join('')+'</AdaptationSet></Period></MPD>';
routes.set('/adaptive.mpd',['application/dash+xml',Buffer.from(mpd)]);
const requestLog=[],counts=new Map();let early=false;
const server=createServer((req,res)=>{
 if(req.url.startsWith('/retry-proof-')){
  const kind=req.url.slice(13),status=kind==='not-found'?404:503;
  requestLog.push({url:req.url,status,requestMs:Date.now()});
  res.writeHead(status,{'Cache-Control':'no-store',...(kind==='retry-after'?{'Retry-After':'120'}:{})}).end('temporary fixture response');return;
 }

 if(rangeMode&&req.url.startsWith('/range-proof-')){
  const kind=req.url.slice(13),headers={'Cache-Control':'no-store','Content-Type':'application/octet-stream'};
  if(kind==='ignored'){res.writeHead(200,headers).end(Buffer.alloc(16));return;}
  const header=kind==='wrong-start'?'bytes 1-4/16':kind==='unknown-total'?'bytes 2-5/*':'bytes 2-5/16';
  const body=kind==='short'?Buffer.from([2,3]):kind==='long'?Buffer.from([2,3,4,5,6]):Buffer.from([2,3,4,5]);
  if(kind==='short'||kind==='long')headers['Transfer-Encoding']='chunked';
  if(kind==='wrong-length')headers['Content-Length']=String(5);
  if(kind==='encoded')headers['Content-Encoding']='gzip';
  res.writeHead(206,{...headers,'Content-Range':header});res.end(kind==='encoded'?gzipSync(body):body);return;
 }
 let label=req.url,item=routes.get(label),br,blobLength;
 if(rangeMode&&rangeRoutes.has(req.url)){const {blob,entries}=rangeRoutes.get(req.url),entry=entries.get(req.headers.range);if(!entry){requestLog.push({resource:req.url,range:req.headers.range??null,invalid:true});res.writeHead(416).end();return;}label=entry.label;br=entry.range;blobLength=blob.length;item=['video/mp4',blob.subarray(br.start,br.end+1)];}
 if(!item||rangeMode&&(label.startsWith('/segment-')||label.startsWith('/init-'))&&!br){res.writeHead(404).end();return;}
 const ordinal=(counts.get(label)??0)+1;counts.set(label,ordinal);
 const event={url:label,resource:req.url,range:req.headers.range??null,ordinal,requestMs:Date.now(),sentMs:0,bytes:item[1].length,aborted:false};requestLog.push(event);
 res.on('close',()=>{if(!res.writableEnded)event.aborted=true;});
 const recoverySegment=!early&&(label===segments[2].uri||label===segments[7].uri);
 if(recoverySegment&&ordinal<=2){
  event.status=ordinal===1?503:label===segments[2].uri?502:504;event.sentMs=Date.now();res.writeHead(event.status,{'Cache-Control':'no-store'}).end('temporary fixture response');return;
 }
 const send=()=>{if(res.destroyed){event.aborted=true;return;}event.sentMs=Date.now();const payload=!early&&ordinal===3&&label===segments[3].uri?Buffer.from(item[1]):item[1];if(payload!==item[1]){payload[payload.length-1]^=1;event.mutated=true;}res.writeHead(br?206:200,{'Content-Type':item[0],'Cache-Control':'no-store',...(br?{'Content-Range':'bytes '+br.start+'-'+br.end+'/'+blobLength,'Content-Length':payload.length}: {})}).end(payload);};
 if(early&&ordinal===1&&label==='/segment-0-3.m4s')setTimeout(send,900);
 else if(recoverySegment&&ordinal===3)setTimeout(send,1450);
 else if(!early&&ordinal===2&&label===segments[5].uri)setTimeout(send,900);
 else send();
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
 browser=await pw.chromium.launch({args:['--no-proxy-server','--autoplay-policy=no-user-gesture-required']});
 for(const kind of ['hls','dash']){early=false;requestLog.length=0;counts.clear();
 const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/');await page.waitForFunction(()=>typeof window.runManifestLongSeek==='function');
 const r=await page.evaluate(kind=>window.runManifestLongSeek(kind),kind);
 writeFileSync(out+'/portable-manifest-'+kind+artifactSuffix+'-seek-mosaic.png',Buffer.from(r.mosaic.split(',')[1],'base64'));delete r.mosaic;
 r.requestLog=requestLog;r.oracleIndex=index;writeFileSync(out+'/portable-manifest-'+kind+artifactSuffix+'-seek.json',JSON.stringify(r,null,2));
 console.log('PORTABLE_LONG_OBSERVED '+JSON.stringify({ended:r.ended,evicted:r.evicted,retained:r.retained,again:r.again,stats:r.stats,staleRejected:r.staleRejected,staleCallbacks:r.staleCallbacks,requests:requestLog.filter(x=>x.url.startsWith('/segment-'))}));
 assert.ok(r.undiscoveredRejected);assert.ok(r.changedRejected);assert.ok(requestLog.some(q=>q.mutated));assert.deepEqual(r.index.segments.map(s=>({...s,init:new URL(s.init).pathname,uri:new URL(s.uri).pathname})),index.segments);assert.equal(r.index.sampleRate,index.sampleRate);
 assert.equal(r.ended.state,'ended');assert.equal(r.ended.positionTick,programEndTick);assert.equal(r.ended.totalScheduledTicks,programEndTick);
 assert.equal(r.ended.decoderEpochs,1);assert.equal(r.ended.generations,segments.length);assert.equal(r.ended.totalVideoFrames,frameOrdinal);
 assert.equal(r.ended.waits,2);assert.equal(r.ended.resumes,2);assert.equal(r.ended.sources,0);
 assert.ok(r.ended.highFrames<frameOrdinal/3&&r.ended.highFrames<=45);
 assert.ok(r.ended.highPcmTicks<=44100*3&&r.ended.highPcmTicks<r.referenceSamples/3);
 assert.ok(r.ended.evictedFrames>=frameOrdinal-2&&r.ended.evictedPcmTicks>=programEndTick-2048);
 const event=label=>r.events.find(e=>e.label===label);
 for(const label of ['first live','midstream','long ended','evicted seek ready','retained seek ready','seek playing','second evicted seek ready','second seek playing'])assert.ok(event(label).exactDisplay,label+' actual Canvas matches selected decoded frame');
 for(const label of ['first live','seek playing','second seek playing']){const o=event(label);assert.ok(o.rms>.01,label+' live audio');const age=o.positionUs-o.frame.timestampUs;assert.ok(age>=0&&age<=125000,label+' frame age '+age);}
 for(const i of [2,7]){const w=event('waiting '+i),h=event('held '+i);assert.equal(w.positionTick,h.positionTick);assert.equal(h.state,'waiting');assert.ok(h.rms<.001);}
 assert.ok(event('long quiet').rms<.001);
 const s1=r.stats.find(([e])=>e===1)[1],s2=r.stats.find(([e])=>e===2)[1],s3=r.stats.find(([e])=>e===3)[1];
 assert.equal(s1.first,0);assert.equal(s1.count,r.referenceSamples);assert.equal(s1.maxError,0);
 assert.equal(r.evictedResult.kind,'refetched');assert.equal(r.evicted.positionTick,r.seekPos.targetTick);assert.equal(r.evicted.epoch,2);
 assert.equal(s2.first,index.segments[r.seekPos.first].audioStartTick);assert.ok(s2.first<r.seekPos.targetTick);assert.ok(s2.checked>1000);assert.equal(s2.maxError,0,'AAC PCM after preroll seek matches independent FFmpeg');
 assert.equal(r.retainedResult.kind,'retained');assert.equal(r.retained.positionTick,r.retainedPos.targetTick);assert.equal(r.retained.epoch,2);assert.equal(r.retained.generations,r.evicted.generations);
 assert.equal(r.again.kind,'refetched');assert.equal(r.again.epoch,3);assert.equal(r.again.positionTick,r.againPos.targetTick);
 assert.equal(s3.first,index.segments[r.againPos.first].audioStartTick);assert.ok(s3.checked>1000);assert.equal(s3.maxError,0);
 assert.ok(r.staleRejected);assert.equal(r.staleCallbacks,0);assert.equal(r.again.staleLoads,1);assert.equal(r.again.refetches,2);assert.equal(r.again.retainedSeeks,1);
 // The intentionally corrupted refetch is refused before a new audio/decoder context is allocated.
 assert.equal(r.disposed.state,'disposed');assert.equal(r.disposed.audioState,'absent');assert.equal(r.disposed.decoderState,'absent');assert.equal(r.disposed.framesHeld,0);assert.equal(r.disposed.pcmTicksHeld,0);assert.equal(r.disposed.sources,0);
 const refs=paths.map((p,i)=>({w:i?320:160,h:i?180:90,bytes:execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-i',dir+p,'-an','-fps_mode','passthrough','-pix_fmt','yuv420p','-f','rawvideo','-'],{maxBuffer:64*1024*1024})}));
 let exactBytes=0;const original=r.frames.filter(f=>f.epoch===1);assert.equal(original.length,frameOrdinal);
 for(const f of r.frames){const idx=frameIndex.get(f.timestamp);assert.ok(idx,'indexed video timestamp');const ref=refs[idx.variant],size=ref.w*ref.h*3/2;assert.equal(f.w,ref.w);assert.equal(f.h,ref.h);assert.equal(f.digest,createHash('sha256').update(ref.bytes.subarray(idx.ordinal*size,(idx.ordinal+1)*size)).digest('hex'));exactBytes+=size;}
 const req=requestLog.filter(x=>x.url.startsWith('/segment-')&&!x.status);assert.deepEqual(req.slice(0,segments.length).map(x=>x.url),segments.map(s=>s.uri));
 for(const i of [2,7]){
  const recovered=requestLog.filter(x=>x.url===segments[i].uri).slice(0,3);
  assert.deepEqual(recovered.map(x=>x.status??200),[503,i===2?502:504,200]);
  assert.ok(recovered[1].requestMs-recovered[0].sentMs>=200&&recovered[2].requestMs-recovered[1].sentMs>=450,'bounded retry spacing');
  assert.ok(recovered[2].sentMs-recovered[2].requestMs>=1350,'original network stall still exercised');
  assert.ok(recovered.every(q=>q.range===recovered[0].range),'identical range preserved across retry');
 }
 assert.equal(r.ended.admitted,segments.length,'temporary failures never admit a fragment twice');
 console.log('PORTABLE_HTTP_TRANSIENT_RECOVERY_OK '+JSON.stringify({kind,rangeMode,retryStatuses:requestLog.filter(x=>x.status).map(x=>x.status),epoch:r.ended.decoderEpochs,admitted:r.ended.admitted,waits:r.ended.waits,resumes:r.ended.resumes}));assert.ok(req[1].requestMs-req[0].sentMs>=200);
 assert.ok(req.some(q=>q.url===segments[5].uri&&q.ordinal===2&&q.aborted),'stale delayed request actually aborted');
 assert.ok(req.some(q=>q.url===segments[r.seekPos.first].uri&&q.ordinal===2),'evicted seek refetched preroll');
 assert.ok(req.some(q=>q.url===segments[r.againPos.first].uri&&q.ordinal===4),'second evicted seek refetched preroll');
 console.log('PORTABLE_MANIFEST_'+kind.toUpperCase()+(rangeMode?'_BYTE_RANGE':'')+'_INDEXED_SEEK_OK '+JSON.stringify({seconds:programEndTick/44100,fragments:segments.length,fullFrames:frameOrdinal,exactFrames:r.frames.length,exactBytes,pcmFull:s1.count,pcmMaxError:s1.maxError,seekPCMChecked:[s2.checked,s3.checked],seekPCMMaxError:[s2.maxError,s3.maxError],prerollMaxError:[s2.prerollMaxError,s3.prerollMaxError],peakFrames:r.ended.highFrames,peakPCM:r.ended.highPcmTicks,evictedFrames:r.ended.evictedFrames,waits:r.ended.waits,resumes:r.ended.resumes,refetches:r.again.refetches,retainedSeeks:r.again.retainedSeeks,staleRejected:r.staleRejected,maxFrameAgeUs:r.ended.maxFrameAgeUs}));
 if(rangeMode){assert.ok(requestLog.every(q=>!q.invalid));assert.ok(requestLog.filter(q=>q.resource?.startsWith('/single-')).every(q=>q.range&&q.bytes<=4*1024*1024));}
 await page.close();
 early=true;requestLog.length=0;counts.clear();
 const ep=await browser.newPage();await ep.goto('http://127.0.0.1:'+server.address().port+'/');await ep.waitForFunction(()=>typeof window.runEarlyManifestSeek==='function');
 const er=await ep.evaluate(kind=>window.runEarlyManifestSeek(kind),kind);
 er.requestLog=requestLog;writeFileSync(out+'/portable-manifest-'+kind+artifactSuffix+'-early-seek.json',JSON.stringify(er,null,2));
 const ee=label=>er.events.find(e=>e.label===label);
 for(const [label,us,epoch] of [['early forward',8400000,2],['superseding forward',10400000,4],['backward',4400000,5]]){assert.equal(ee(label).positionUs,us);assert.equal(ee(label).epoch,epoch);assert.ok(ee(label).exactDisplay);}
 for(const label of ['initial live','early forward live','superseding live','backward live'])assert.ok(ee(label).rms>.01&&ee(label).exactDisplay,label);
 assert.ok(er.staleRejected);assert.equal(er.staleCallbacks,0);assert.equal(er.index,null);assert.equal(er.disposed.state,'disposed');assert.equal(er.disposed.audioState,'closed');assert.equal(er.disposed.decoderState,'closed');assert.equal(er.disposed.framesHeld,0);assert.equal(er.disposed.pcmTicksHeld,0);assert.equal(er.disposed.sources,0);
 assert.deepEqual(er.stats.map(([epoch])=>epoch),[1,2,4,5]);for(const [epoch,s] of er.stats){assert.equal(s.maxError,0,'exact PCM after seek '+epoch);assert.ok(s.checked>1000);}
 assert.equal(ee('adaptive continuation').generations,3);assert.equal(ee('adaptive continuation').decoderEpochs,1);
 assert.ok(er.events.every(e=>e.highFrames<=45&&e.highPcmTicks<=44100*3));
 let earlyBytes=0;for(const f of er.frames){const idx=frameIndex.get(f.timestamp);assert.ok(idx);const ref=refs[f.w===320?1:0],size=ref.w*ref.h*3/2;assert.equal(f.digest,createHash('sha256').update(ref.bytes.subarray(idx.ordinal*size,(idx.ordinal+1)*size)).digest('hex'));earlyBytes+=size;}
 const earlyRequests=requestLog.filter(x=>x.url.startsWith('/segment-'));
 assert.deepEqual(earlyRequests.map(x=>x.url),['/segment-0-0.m4s','/segment-1-7.m4s','/segment-1-8.m4s','/segment-0-3.m4s','/segment-1-9.m4s','/segment-1-10.m4s','/segment-0-3.m4s','/segment-0-4.m4s','/segment-1-5.m4s']);
 if(rangeMode){assert.ok(requestLog.every(q=>!q.invalid));assert.ok(earlyRequests.every(q=>q.range&&q.resource.startsWith('/single-')));const bytes=earlyRequests.filter(q=>q.sentMs).reduce((n,q)=>n+q.bytes,0);assert.ok(bytes<rangeRoutes.get(resource(0)).blob.length+rangeRoutes.get(resource(1)).blob.length);}
 assert.ok(earlyRequests[3].aborted);assert.ok(earlyRequests[1].requestMs-earlyRequests[0].sentMs>=200);
 console.log('PORTABLE_MANIFEST_'+kind.toUpperCase()+(rangeMode?'_BYTE_RANGE':'')+'_EARLY_SPARSE_SEEK_OK '+JSON.stringify({frames:er.frames.length,bytes:earlyBytes,epochs:er.stats.map(([e,s])=>({epoch:e,checked:s.checked,maxError:s.maxError,prerollMaxError:s.prerollMaxError})),staleRejected:er.staleRejected,staleCallbacks:er.staleCallbacks,knownSegments:er.disposed.knownSegments,peakFrames:Math.max(...er.events.map(e=>e.highFrames)),peakPCM:Math.max(...er.events.map(e=>e.highPcmTicks)),requestLog:earlyRequests}));
 if(rangeMode&&kind==='dash'){const proof=await ep.evaluate(()=>window.runPortableRangeRefusals());writeFileSync(out+'/portable-range-http-refusals.json',JSON.stringify(proof,null,2));console.log('PORTABLE_BYTE_RANGE_HTTP_OBSERVED '+JSON.stringify(proof));assert.deepEqual(proof.valid,[2,3,4,5]);assert.equal(Object.keys(proof.errors).length,8);assert.match(proof.errors.ignored,/expected 206/);assert.match(proof.errors['wrong-start'],/Content-Range/);assert.match(proof.errors['unknown-total'],/Content-Range/);assert.match(proof.errors.short,/Truncated|byte-range body read failed/);assert.match(proof.errors.long,/too large|byte-range body read failed/);assert.match(proof.errors['wrong-length'],/length mismatch/);assert.match(proof.errors.encoded,/Encoded range|byte-range request failed before response/);assert.match(proof.errors['unexpected-partial'],/expected 200/);writeFileSync(out+'/portable-range-http-refusals.json',JSON.stringify(proof,null,2));console.log('PORTABLE_BYTE_RANGE_HTTP_REFUSALS_OK '+JSON.stringify(proof));}
 if(kind==='dash'){
  const proof=await ep.evaluate(()=>window.runPortableRetryRefusals());const calls=requestLog.filter(q=>q.url.startsWith('/retry-proof-'));
  assert.match(proof.errors.exhausted,/got 503/);assert.match(proof.errors['retry-after'],/got 503/);assert.match(proof.errors['not-found'],/got 404/);assert.equal(proof.errors.abort,'AbortError');assert.equal(proof.responses,1);
  for(const [name,n] of [['exhausted',3],['retry-after',1],['not-found',1],['abort',1]])assert.equal(calls.filter(q=>q.url==='/retry-proof-'+name).length,n,'exact bounded attempts '+name);
  writeFileSync(out+'/portable-http-retry'+artifactSuffix+'.json',JSON.stringify({proof,calls},null,2));console.log('PORTABLE_HTTP_RETRY_REFUSALS_OK '+JSON.stringify({proof,calls}));
 }
 await ep.close();}
}finally{try{if(browser)await browser.close();}finally{server.close();}}
