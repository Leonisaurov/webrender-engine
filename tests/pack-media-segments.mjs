import {readFile,writeFile} from 'node:fs/promises';
const dir='public/target/media-test/';
const data=await readFile(dir+'fragmented.mp4');
let pos=0,init=[],parts=[],fragment=[];
while(pos<data.length){
 if(pos+8>data.length)throw new Error('Truncated MP4 box');
 let size=data.readUInt32BE(pos),header=8;
 const type=data.toString('ascii',pos+4,pos+8);
 if(size===1){size=Number(data.readBigUInt64BE(pos+8));header=16;}
 if(size===0)size=data.length-pos;
 if(size<header||pos+size>data.length)throw new Error('Invalid MP4 box size');
 const box=data.subarray(pos,pos+size);
 if(type==='ftyp'||type==='moov')init.push(box);
 if(type==='moof'){if(fragment.length)parts.push(Buffer.concat(fragment));fragment=[box];}
 if(type==='mdat'){if(!fragment.length)throw new Error('mdat before moof');fragment.push(box);}
 pos+=size;
}
if(fragment.length)parts.push(Buffer.concat(fragment));
if(init.length!==2||parts.length<3)throw new Error('Expected init and at least 3 media segments');
const avcc=data.indexOf(Buffer.from('avcC'));
if(avcc<0)throw new Error('No avcC in fixture');
const codec='video/mp4; codecs="avc1.'+data.subarray(avcc+5,avcc+8).toString('hex')+', mp4a.40.2"';
const segments=[Buffer.concat(init),...parts].map(b=>b.toString('base64'));
await writeFile(dir+'mse-fixture.js','var streamFixture='+JSON.stringify({codec,segments})+';\n');
console.log({codec,segments:segments.length,bytes:data.length});
await writeFile(dir+'audio-fixture.js','var audioFixture='+JSON.stringify((await readFile(dir+'tone.wav')).toString('base64'))+';\n');
