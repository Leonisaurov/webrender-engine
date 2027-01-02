import {strict as assert} from 'node:assert';
import {linuxPilotPolicy} from '../linux/native/guest-pilot-policy';
let calls=0;
const dispatch=(raw:string)=>{calls++;return JSON.stringify({accepted:JSON.parse(raw)})};
const yes=(record:unknown)=>{
  const before=calls;
  const result=JSON.parse(linuxPilotPolicy(JSON.stringify(record),dispatch));
  assert.equal(calls,before+1);assert.deepEqual(result.accepted,record);
};
const no=(record:unknown)=>{
  const before=calls;
  const result=JSON.parse(linuxPilotPolicy(JSON.stringify(record),dispatch));
  assert.equal(calls,before);assert.equal(result.__auroraErrorName,'NotSupportedError');
};
yes({op:'document.call',method:'getElementById',args:['target']});
yes({op:'classList.call',id:2,method:'toggle',args:['active',true]});
yes({op:'event.add',id:2,target:'node',listenerId:1,type:'click',capture:false,once:false});
yes({op:'timer.set',delay:1500,repeat:false});
yes({op:'node.call',id:2,method:'getBoundingClientRect',args:[]});
for(const row of [
  {op:'fetch.start',url:'https://example.invalid/'},
  {op:'navigate',url:'https://example.invalid/'},
  {op:'storage.set',kind:'local',key:'x',value:'y'},
  {op:'storage.get',kind:'session',key:'x'},
  {op:'document.call',method:'write',args:['<script>not supported</script>']},
  {op:'node.set',id:2,key:'src',value:'https://example.invalid/'},
  {op:'node.call',id:2,method:'submit',args:[]},
  {op:'event.dispatch',target:'window',type:'click'},
  {op:'event.add',target:'window',listenerId:2,type:'click',capture:false,once:false},
  {op:'timer.set',delay:0,repeat:true},
  {op:'timer.set',delay:10001,repeat:false},
  {op:'frame.set'},
  {op:'style.set',id:2,key:'background',value:'red'},
  {op:'classList.call',id:2,method:'toggle',args:[{__auroraNode:2}]},
  {op:'node.get',id:2,key:'constructor'},
]) no(row);
assert.equal(JSON.parse(linuxPilotPolicy('{"op":"classList.get","op":"storage.get","id":2,"key":"value"}',dispatch)).__auroraErrorName,'NotSupportedError');
console.log('PASS Linux JS-1D bounded RPC policy, 5 allowed and 16 denied operations');
