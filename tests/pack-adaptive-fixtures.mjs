import {readFile,writeFile} from 'node:fs/promises';
const dir='public/target/media-test/';
function split(data){let pos=0,init=[],parts=[],fragment=[];while(pos<data.length){if(pos+8>data.length)throw Error('truncated box');let size=data.readUInt32BE(pos),header=8;const type=data.toString('ascii',pos+4,pos+8);if(size===1){size=Number(data.readBigUInt64BE(pos+8));header=16}if(size===0)size=data.length-pos;if(size<header||pos+size>data.length)throw Error('bad box');const box=data.subarray(pos,pos+size);if(type==='ftyp'||type==='moov')init.push(box);if(type==='moof'){if(fragment.length)parts.push(Buffer.concat(fragment));fragment=[box]}if(type==='mdat')fragment.push(box);pos+=size;}if(fragment.length)parts.push(Buffer.concat(fragment));const avcc=data.indexOf(Buffer.from('avcC'));if(init.length!==2||parts.length!==3||avcc<0)throw Error('Unexpected fixture');return {init:Buffer.concat(init),parts,codec:'avc1.'+data.subarray(avcc+5,avcc+8).toString('hex')+', mp4a.40.2'}}
const reps=[];
for(const [id,file,width,height,bandwidth] of [['low','fragmented.mp4',160,90,64000],['high','fragmented-high.mp4',320,180,192000]]){
 const p=split(await readFile(dir+file));
 await writeFile(dir+id+'-init.mp4',p.init);let segments=[];
 for(let i=0;i<p.parts.length;i++){const path=id+'-'+(i+1)+'.m4s';await writeFile(dir+path,p.parts[i]);segments.push(path)}
 const playlist=['#EXTM3U','#EXT-X-VERSION:7','#EXT-X-TARGETDURATION:2','#EXT-X-MEDIA-SEQUENCE:0','#EXT-X-PLAYLIST-TYPE:VOD','#EXT-X-INDEPENDENT-SEGMENTS','#EXT-X-MAP:URI="'+id+'-init.mp4"',...segments.flatMap((s,i)=>['#EXTINF:'+(i===2?'1.032':'1.000')+',',s]),'#EXT-X-ENDLIST'].join('\n')+'\n';
 await writeFile(dir+id+'.m3u8',playlist);
 reps.push({id,width,height,bandwidth,codec:p.codec,segments,bytes:p.init.length+p.parts.reduce((n,x)=>n+x.length,0)});
}
if(reps[0].codec!==reps[1].codec)throw Error('Codec mismatch across representations');
const mpd='<?xml version="1.0" encoding="UTF-8"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT3.032S" minBufferTime="PT1S" profiles="urn:mpeg:dash:profile:isoff-main:2011">\n<Period start="PT0S"><AdaptationSet mimeType="video/mp4" segmentAlignment="true" codecs="'+reps[0].codec+'">\n'+reps.map(r=>'<Representation id="'+r.id+'" bandwidth="'+r.bandwidth+'" width="'+r.width+'" height="'+r.height+'"><SegmentList timescale="1000"><SegmentTimeline><S d="1000" r="1"/><S d="1032"/></SegmentTimeline><Initialization sourceURL="'+r.id+'-init.mp4"/>'+r.segments.map(s=>'<SegmentURL media="'+s+'"/>').join('')+'</SegmentList></Representation>').join('\n')+'\n</AdaptationSet></Period></MPD>\n';
await writeFile(dir+'adaptive.mpd',mpd);
await writeFile(dir+'master.m3u8',['#EXTM3U','#EXT-X-VERSION:7','#EXT-X-INDEPENDENT-SEGMENTS',...reps.flatMap(r=>['#EXT-X-STREAM-INF:BANDWIDTH='+r.bandwidth+',RESOLUTION='+r.width+'x'+r.height+',CODECS="'+r.codec+'"',r.id+'.m3u8'])].join('\n')+'\n');
await writeFile(dir+'adaptive-info.json',JSON.stringify({reps},null,2));console.log(reps);
