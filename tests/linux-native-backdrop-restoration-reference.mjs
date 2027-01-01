import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {PNG} from 'pngjs';
const [prior,candidate,out]=process.argv.slice(2);
const a=path.join(out,'prior'),b=path.join(out,'candidate');
assert(fs.readFileSync(path.join(a,'success.json')).equals(fs.readFileSync(path.join(b,'success.json'))),'successful backdrop command list drift');
function run(binary,dir,name){const png=path.join(dir,name+'.png');const r=spawnSync(binary,[path.join(dir,name+'.json'),png,'160','120'],{encoding:'utf8',timeout:30000});assert(!r.error,String(r.error));return {...r,png};}
let old=run(prior,a,'draw-throw'),next=run(candidate,b,'draw-throw');assert.equal(old.status,1,old.stderr);assert.match(old.stderr,/Replay unbalanced save depth level=0/);
assert.equal(next.status,0,next.stderr);assert.match(next.stdout,/GTK_DRAW_CALLBACK_OK/);
let p=PNG.sync.read(fs.readFileSync(next.png));assert.deepEqual([...p.data.subarray((5*160+5)*4,(5*160+5)*4+4)],[0,255,0,255],'subsequent paint beyond failed backdrop clip visible');
old=run(prior,a,'success');next=run(candidate,b,'success');assert.equal(old.status,0,old.stderr);assert.equal(next.status,0,next.stderr);
assert(PNG.sync.read(fs.readFileSync(old.png)).data.equals(PNG.sync.read(fs.readFileSync(next.png)).data),'successful backdrop native pixels changed');
console.log('NATIVE_BACKDROP_RESTORE_BEFORE_AFTER_PASS');
