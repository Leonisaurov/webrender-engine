/** Standalone preview build, deliberately not wired into production Pages.
 * First generate synthetic 12-second fixtures:
 *   bash tests/generate-portable-long-stream-fixtures.sh
 * Then: node scripts/build-portable-media-demo.mjs [output-dir]
 */
import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {build} from 'esbuild';
import {parseFragmentedInit} from '../src/engine/media/fragmented-iso-bmff.ts';
import {avcCodecString} from '../src/engine/media/fragmented-avc-decode.ts';
const out=resolve(process.argv[2]??'dist/portable-media-demo'),dir=join(out,'fixtures');
await mkdir(dir,{recursive:true});
await copyFile('src/portable-media-demo/index.html',join(out,'index.html'));
await build({entryPoints:['src/portable-media-demo/portable-media-demo.ts'],outfile:join(out,'portable-media-demo.js'),bundle:true,format:'esm',target:'es2020'});
function split(bytes){const starts=[];for(let p=0;p<bytes.length;){if(p+8>bytes.length)throw Error('Truncated fixture');const n=bytes.readUInt32BE(p);if(n<8||p+n>bytes.length)throw Error('Invalid fixture box');if(bytes.toString('ascii',p+4,p+8)==='moof')starts.push(p);p+=n;}if(starts.length!==12)throw Error('Expected 12 independent fragments');return {init:bytes.subarray(0,starts[0]),segments:starts.map((p,i)=>bytes.subarray(p,starts[i+1]??bytes.length))};}
const reps=[];
for(const [id,width,height,bandwidth] of [['low',160,90,64000],['high',320,180,192000]]){
 const {init,segments}=split(await readFile('public/target/media-test/portable-long-'+id+'.mp4'));
 const codec=avcCodecString(parseFragmentedInit(init).tracks.get(1).configuration)+', mp4a.40.2';
 await writeFile(join(dir,id+'-init.mp4'),init);
 const names=[];for(const [i,bytes] of segments.entries()){const name=id+'-'+(i+1)+'.m4s';names.push(name);await writeFile(join(dir,name),bytes);}
 const playlist=['#EXTM3U','#EXT-X-VERSION:7','#EXT-X-TARGETDURATION:2','#EXT-X-MEDIA-SEQUENCE:0','#EXT-X-PLAYLIST-TYPE:VOD','#EXT-X-INDEPENDENT-SEGMENTS','#EXT-X-MAP:URI="'+id+'-init.mp4"',...names.flatMap((name,i)=>['#EXTINF:'+(i===11?'1.024':'1.000')+',',name]),'#EXT-X-ENDLIST'].join('\n')+'\n';
 await writeFile(join(dir,id+'.m3u8'),playlist);reps.push({id,width,height,bandwidth,codec,names});
}
if(reps[0].codec!==reps[1].codec)throw Error('Rendition codec mismatch');
await writeFile(join(dir,'master.m3u8'),['#EXTM3U','#EXT-X-VERSION:7','#EXT-X-INDEPENDENT-SEGMENTS',...reps.flatMap(r=>['#EXT-X-STREAM-INF:BANDWIDTH='+r.bandwidth+',RESOLUTION='+r.width+'x'+r.height+',CODECS="'+r.codec+'"',r.id+'.m3u8'])].join('\n')+'\n');
const mpd='<?xml version="1.0" encoding="UTF-8"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT12.024S" minBufferTime="PT1S" profiles="urn:mpeg:dash:profile:isoff-main:2011"><Period start="PT0S"><AdaptationSet mimeType="video/mp4" segmentAlignment="true" codecs="'+reps[0].codec+'">'+reps.map(r=>'<Representation id="'+r.id+'" bandwidth="'+r.bandwidth+'" width="'+r.width+'" height="'+r.height+'"><SegmentList timescale="1000"><SegmentTimeline><S d="1000" r="10"/><S d="1024"/></SegmentTimeline><Initialization sourceURL="'+r.id+'-init.mp4"/>'+r.names.map(name=>'<SegmentURL media="'+name+'"/>').join('')+'</SegmentList></Representation>').join('')+'</AdaptationSet></Period></MPD>\n';
await writeFile(join(dir,'adaptive.mpd'),mpd);
console.log('Portable media standalone demo: '+out);
