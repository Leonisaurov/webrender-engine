import assert from 'node:assert/strict';
import {classify} from '../scripts/native-release-overlay.mjs';
const receipt={platform:'linux',versionCode:21,sourceRevision:'1'.repeat(40),packageSha256:'2'.repeat(64),nativeRunId:1,nativeArtifactId:2,nativeArtifactSha256:'3'.repeat(64)};
const append=[{status:'M',path:'public/linux/update.json'},{status:'A',path:'public/linux/aurora-linux-x86_64-21.tar.gz'}];
assert.equal(classify(append,receipt).packageName,'aurora-linux-x86_64-21.tar.gz');
for(const delta of [[...append,{status:'M',path:'src/engine/engine.ts'}],[...append,{status:'M',path:'public/linux/aurora-linux-x86_64-20.tar.gz'}],[{status:'D',path:'public/linux/update.json'},append[1]],[...append,{status:'M',path:'.github/workflows/aurora-pages-preview.yml'}],[]])assert.throws(()=>classify(delta,receipt),/full Pages qualification/);
assert.throws(()=>classify(append,null),/missing reviewed/);
assert.throws(()=>classify(append,{...receipt,platform:'android'}),/missing reviewed signed Android/);
console.log('NATIVE_RELEASE_CLASSIFIER_FAIL_CLOSED_OK');
