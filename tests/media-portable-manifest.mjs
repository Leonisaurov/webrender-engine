import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseHlsMaster,parseHlsMedia,parseDashManifest,validateManifestAlignment} from '../src/engine/media/portable-adaptive-manifest.ts';
const read=n=>readFileSync('public/target/media-test/'+n,'utf8'),base='https://example.test/media/',master=read('master.m3u8'),low=read('low.m3u8'),high=read('high.m3u8'),dash=read('adaptive.mpd');
const reps=parseHlsMaster(master,base+'master.m3u8'),hls=validateManifestAlignment([parseHlsMedia(low,reps[0]),parseHlsMedia(high,reps[1])]),mpd=parseDashManifest(dash,base+'adaptive.mpd');
assert.deepEqual(hls.map(({id,...r})=>r),mpd.map(({id,...r})=>r));
const rejects=[
 ()=>parseHlsMaster(master.replace('low.m3u8','https://other.test/low.m3u8'),base+'master.m3u8'),
 ()=>parseHlsMaster(master.replace('low.m3u8','../low.m3u8'),base+'master.m3u8'),
 ()=>parseHlsMaster(master.replace('low.m3u8','%2e%2e/low.m3u8'),base+'master.m3u8'),
 ()=>parseHlsMaster(master.replace('low.m3u8','low.m3u8?secret=x'),base+'master.m3u8'),
 ()=>parseHlsMaster(master.replace('CODECS=','AUDIO="external",CODECS='),base+'master.m3u8'),
 ()=>parseHlsMaster(master.replace('BANDWIDTH=','BANDWIDTH=1,BANDWIDTH='),base+'master.m3u8'),
 ()=>parseHlsMedia(low.replace('#EXT-X-ENDLIST',''),reps[0]),
 ()=>parseHlsMedia(low.replace('#EXT-X-MAP:','#EXT-X-KEY:METHOD=AES-128\n#EXT-X-MAP:'),reps[0]),
 ()=>parseHlsMedia(low.replace('#EXTINF:','#EXT-X-BYTERANGE:100@0\n#EXTINF:'),reps[0]),
 ()=>parseHlsMedia(low.replace('#EXTINF:','#EXT-X-DISCONTINUITY\n#EXTINF:'),reps[0]),
 ()=>parseHlsMedia(low.replace('1.000','9.000'),reps[0]),
 ()=>validateManifestAlignment([hls[0],{...hls[1],segments:hls[1].segments.slice(1)}]),
 ()=>parseDashManifest(dash.replace('<MPD','<!DOCTYPE MPD [<!ENTITY x SYSTEM "file:///etc/passwd">]><MPD'),base+'adaptive.mpd'),
 ()=>parseDashManifest(dash.replace('low-1.m4s','&x;'),base+'adaptive.mpd'),
 ()=>parseDashManifest(dash.replace('type="static"','type="dynamic"'),base+'adaptive.mpd'),
 ()=>parseDashManifest(dash.replace('<SegmentList','<SegmentTemplate'),base+'adaptive.mpd'),
 ()=>parseDashManifest(dash.replace('r="1"','r="-1"'),base+'adaptive.mpd'),
 ()=>parseDashManifest(dash.replace('r="1"','r="99999999"'),base+'adaptive.mpd'),
 ()=>parseDashManifest(dash.replace('low-1.m4s','../low-1.m4s'),base+'adaptive.mpd'),
 ()=>parseDashManifest(dash.replace('d="1032"','d="1033"'),base+'adaptive.mpd'),
 ()=>parseDashManifest(dash.replace('segmentAlignment="true"','segmentAlignment="false"'),base+'adaptive.mpd'),
 ()=>parseDashManifest(dash.replace('<Period','<BaseURL>https://other.test/</BaseURL><Period'),base+'adaptive.mpd'),
];
for(const reject of rejects)assert.throws(reject,RangeError);
console.log('PORTABLE_ADAPTIVE_MANIFEST_PARSE_OK '+JSON.stringify({representations:hls.length,segments:hls[0].segments.length,rejected:rejects.length}));
