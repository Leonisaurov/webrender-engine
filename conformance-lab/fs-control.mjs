import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const [outside,readOnly,output]=process.argv.slice(2);
function denied(fn){assert.throws(fn,e=>['EACCES','EPERM'].includes(e.code))}
denied(()=>readFileSync(outside));
denied(()=>writeFileSync(outside,'changed'));
denied(()=>writeFileSync(readOnly,'changed'));
writeFileSync(output,'sandbox output permitted');
assert.equal(readFileSync(output,'utf8'),'sandbox output permitted');
console.log('Landlock control: outside read/write denied; workspace write denied; designated output read/write permitted');
