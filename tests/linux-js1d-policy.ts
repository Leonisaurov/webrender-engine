import {strict as assert} from 'node:assert';
import {createLinuxGuestAdapter} from '../linux/native/guest-pilot-policy';
let calls=0;
const dispatch=(raw:string)=>{calls++;return JSON.stringify({accepted:JSON.parse(raw)})};
const adapter=createLinuxGuestAdapter(dispatch);
const isolatedAdapter=createLinuxGuestAdapter(()=>'{"isolated":true}');
let allowed=0,denied=0;
const yes=(record:unknown)=>{
  allowed++;
  const before=calls;
  const result=JSON.parse(adapter(JSON.stringify(record)));
  assert.equal(calls,before+1);assert.deepEqual(result.accepted,record);
};
const no=(record:unknown)=>{
  denied++;
  const before=calls;
  const result=JSON.parse(adapter(JSON.stringify(record)));
  assert.equal(calls,before);assert.equal(result.__auroraErrorName,'NotSupportedError');
};
yes({op:'document.call',method:'getElementById',args:['target']});
yes({op:'classList.call',id:2,method:'toggle',args:['active',true]});
yes({op:'event.add',id:2,target:'node',listenerId:1,type:'click',capture:false,once:false});
yes({op:'timer.set',delay:1500,repeat:false});
yes({op:'node.call',id:2,method:'getBoundingClientRect',args:[]});
for(const key of ['firstChild','lastChild','nextSibling','previousSibling','firstElementChild','lastElementChild','nextElementSibling','previousElementSibling','childNodes','children']){
  yes({op:'node.get',id:2,key});
  yes({op:'node.has',id:2,key});
}
for(const key of ['firstChild','lastChild','childNodes'])yes({op:'document.get',key});
for(const method of ['querySelector','querySelectorAll','matches','closest'])yes({op:'node.call',id:2,method,args:['.sample']});
for(const method of ['hasChildNodes','getRootNode'])yes({op:'node.call',id:2,method,args:[]});
for(const method of ['getAttribute','hasAttribute'])yes({op:'node.call',id:2,method,args:['class']});
for(const key of ['childNodes','children']) {
  yes({op:'collection.get',id:2,key});
  yes({op:'collection.get',id:2,key,query:null});
}
yes({op:'classList.set',id:2,value:'tile enabled'});
yes({op:'location.get',key:'href'});
yes({op:'performance.now'});
yes({op:'timer.clear',id:1});
yes({op:'event.remove',listenerId:1});
yes({op:'event.control',eventId:2,action:'stopPropagation'});
const beforeIsolated=calls;
assert.deepEqual(JSON.parse(isolatedAdapter('{"op":"node.call","id":2,"method":"hasChildNodes","args":[]}')),{isolated:true});
assert.equal(calls,beforeIsolated);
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
  // Names known to Web IDL are not automatically admitted.
  {op:'document.call',method:'createElement',args:['div']},
  {op:'document.get',key:'forms'},
  {op:'document.get',key:'children'},
  {op:'node.call',id:2,method:'setAttribute',args:['class','unsafe']},
  {op:'node.call',id:2,method:'cloneNode',args:[]},
  {op:'node.call',id:2,method:'appendChild',args:[{__auroraNode:3}]},
  {op:'node.get',id:2,key:'innerHTML'},
  {op:'node.call',id:2,method:'querySelector',args:['.sample',2]},
  {op:'node.call',id:2,method:'querySelector',args:['x'.repeat(8193)]},
  {op:'node.call',id:2,method:'getRootNode',args:[{}]},
  {op:'node.call',id:2,method:'hasAttribute',args:['href']},
  {op:'collection.get',id:2,key:'forms'},
  {op:'collection.get',id:2,key:'children',query:'*'},
  {op:'collection.get',id:2,key:'children',query:''},
  {op:'collection.get',id:2,key:'children',query:0},
  {op:'collection.get',id:2,key:'children',query:[]},
  {op:'collection.get',id:0,key:'childNodes'},
  {op:'collection.get',id:'2',key:'children'},
  {op:'node.get',id:2,key:'value'},
  {op:'location.get',key:'search'},
  {op:'location.set',key:'href',value:'https://example.invalid/'},
]) no(row);
const beforeMalformed=calls;
for (const raw of ['{"op":"classList.get","op":"storage.get","id":2,"key":"value"}','null','[]','{','x'.repeat(16385)]) {
  assert.equal(JSON.parse(adapter(raw)).__auroraErrorName,'NotSupportedError');
  denied++;
}
assert.equal(calls,beforeMalformed);
console.log('PASS Linux JS-1D IDL adapter policy: '+allowed+' allowed, '+denied+' denied; adapters use their own dispatcher');
