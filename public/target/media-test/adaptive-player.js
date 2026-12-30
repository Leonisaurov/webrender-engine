// Deliberately small fixture players for static DASH SegmentList and HLS fMP4
// VOD. They exercise real network bodies and MSE, not general manifest parsers.
var root='/target/media-test/',mode=document.body.getAttribute('data-mode'),v=document.getElementById('adaptive-video'),stream=null,sb=null,reps=[],adaptiveReady=false,adaptiveDone=false,adaptiveFault='',adaptiveEvents=[],bytesFetched=0,binaryChecks=null;
function mark(t){adaptiveEvents.push(t);document.getElementById('adaptive-log').textContent=adaptiveEvents.slice(-5).join(' | ')}
function attr(text,name){var m=text.match(new RegExp('(?:^|\\s)'+name+'="([^"]+)"'));return m?m[1]:''}
async function textFile(name){var r=await fetch(root+name);if(!r.ok)throw Error('Manifest HTTP '+r.status);return r.text()}
async function binary(name){var r=await fetch(root+name);if(!r.ok)throw Error('Segment HTTP '+r.status);var b=await r.arrayBuffer();bytesFetched+=b.byteLength;return b}
function fourcc(b){return String.fromCharCode.apply(null,new Uint8Array(b,4,4))}
async function parseDASH(){
 var text=await textFile('adaptive.mpd'),codec=attr(text.match(/<AdaptationSet([^>]*)>/)[1],'codecs'),out=[];
 for(var m of text.matchAll(/<Representation([^>]*)>([\s\S]*?)<\/Representation>/g)){
  var init=attr(m[2].match(/<Initialization([^>]*)\/>/)[1],'sourceURL'),segments=Array.from(m[2].matchAll(/<SegmentURL([^>]*)\/>/g),x=>attr(x[1],'media'));
  out.push({id:attr(m[1],'id'),width:Number(attr(m[1],'width')),codec:'video/mp4; codecs="'+codec+'"',init,segments});
 }
 return out;
}
async function parseHLS(){
 var master=(await textFile('master.m3u8')).trim().split(/\r?\n/),out=[];
 for(var i=0;i<master.length;i++)if(master[i].startsWith('#EXT-X-STREAM-INF:')){
  var tag=master[i],uri=master[++i],codec=tag.match(/CODECS="([^"]+)"/)[1],width=Number(tag.match(/RESOLUTION=(\d+)x/)[1]),media=(await textFile(uri)).trim().split(/\r?\n/),map=media.find(l=>l.startsWith('#EXT-X-MAP:')).match(/URI="([^"]+)"/)[1];
  out.push({id:uri.split('.')[0],width,codec:'video/mp4; codecs="'+codec+'"',init:map,segments:media.filter(l=>l&&!l.startsWith('#'))});
 }
 return out;
}
function once(target,name){return new Promise(resolve=>target.addEventListener(name,resolve,{once:true}))}
function append(data){return new Promise((resolve,reject)=>{
 var end=()=>{sb.removeEventListener('error',fail);resolve()},fail=()=>{sb.removeEventListener('updateend',end);mark('buffer-error:'+stream.readyState+':'+(v.error?v.error.code+':'+v.error.message:'none'));reject(Error('SourceBuffer failed'))};
 sb.addEventListener('updateend',end,{once:true});sb.addEventListener('error',fail,{once:true});
 try{sb.appendBuffer(data)}catch(e){sb.removeEventListener('updateend',end);sb.removeEventListener('error',fail);reject(e)}
})}
function xhr(name){return new Promise((resolve,reject)=>{var x=new XMLHttpRequest();x.open('GET',root+name);x.responseType='arraybuffer';x.onload=()=>x.status===200?resolve(x.response):reject(Error('XHR '+x.status));x.onerror=reject;x.send()})}
async function prepare(){
 reps=mode==='dash'?await parseDASH():await parseHLS();reps.sort((a,b)=>a.width-b.width);
 if(reps.length!==2||reps[0].segments.length!==3||reps[1].segments.length!==3)throw Error('Unexpected representation list');
 var r=await fetch(root+reps[0].init),clone=r.clone(),first=await r.arrayBuffer(),other=await clone.arrayBuffer(),viaXHR=await xhr(reps[0].init),used=false;
 try{await r.text()}catch(e){used=e.name==='TypeError'}
 var equal=(a,b)=>{if(a.byteLength!==b.byteLength)return false;var x=new Uint8Array(a),y=new Uint8Array(b);for(var i=0;i<x.length;i++)if(x[i]!==y[i])return false;return true};
 binaryChecks={magic:fourcc(first),size:first.byteLength,clone:equal(first,other),xhr:equal(first,viaXHR),used};
 bytesFetched+=first.byteLength;
 if(!MediaSource.isTypeSupported(reps[0].codec))throw Error('Codec unsupported');
 stream=new MediaSource();var opened=once(stream,'sourceopen');v.src=URL.createObjectURL(stream);await opened;mark('sourceopen');sb=stream.addSourceBuffer(reps[0].codec);
 sb.addEventListener('updateend',()=>mark('updateend'));
 await append(first);var firstSegment=await binary(reps[0].segments[0]);binaryChecks.segmentMagic=fourcc(firstSegment);await append(firstSegment);mark('low ready');adaptiveReady=true;
}
async function switchHigh(){
 await append(await binary(reps[1].init));mark('high init');
 for(var name of reps[1].segments.slice(1)){await append(await binary(name));mark(name)}
 stream.endOfStream();adaptiveDone=true;mark('ended');
}
void prepare().catch(e=>{adaptiveFault=e.name+': '+e.message;mark(adaptiveFault)});
