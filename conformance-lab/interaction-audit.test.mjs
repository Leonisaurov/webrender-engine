import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {commands} from './interaction-policy.mjs';
import {replay,auditInteractions} from './interaction-audit.mjs';
const t={id:'input-test',suite:'local-interaction',actions:[{type:'key',key:'a'}],expected:['a']};
const fingerprint=createHash('sha256').update(JSON.stringify(t)).digest('hex');
const side={mapping:{left:0,top:0,width:320,height:200,canvasWidth:320,canvasHeight:200,dpr:1},sent:commands(t.actions[0]),trace:['keydown','keyup'].map(type=>({type,key:'a',trusted:true,targetOK:true,pointOK:true,x:null,y:null})),value:t.expected,transportComplete:true,error:null};
const row={id:t.id,suite:t.suite,executed:true,networkIsolation:true,process:{profileRootRemoved:true},fingerprint,chrome:'chrome',expected:t.expected,status:'passed',reference:side,actual:side,referenceValid:true,transportValid:true,actualValid:true};
const ctrl={id:'control-wrong-oracle',executed:true,status:'failed',actual:{value:2},reference:{value:2},expected:3,process:{profileRootRemoved:true}};
const meta={commit:'commit',ci:'run',dirty:'',node:'node',externalRevisions:{},network:{loopbackOnly:true},watchdog:{timedOut:true,signal:'SIGKILL',profileRootRemoved:true}};
const full={meta,results:[ctrl,row]},selected={meta:{...meta,selection:{category:'local-interaction',ids:[ctrl.id,t.id]}},results:[ctrl,row],selectedExecution:{planned:1,fresh:1,executed:1,recovered:0}};
const baseline={schema:1,provenance:{node:'node',chrome:'chrome',externalRevisions:{}},rows:[{id:t.id,status:'passed',fingerprint}]};
test('interaction replay detects altered CDP commands and forged trusted flags',()=>{
 assert.equal(replay(t,row).status,'passed');
 assert.throws(()=>replay(t,{...row,actual:{...side,sent:[]}}),/command plan/);
 assert.throws(()=>replay(t,{...row,actual:{...side,trace:side.trace.map(e=>({...e,trusted:false}))}}),/trusted delivery/);
});
test('interaction audit detects missing fresh execution and a real regression across two reports',()=>{
 assert.equal(auditInteractions(baseline,full,selected,[t]).passed,true);
 const bad={...row,status:'failed',actualValid:false,actual:{...side,value:['wrong']}};
 const a=auditInteractions(baseline,{...full,results:[ctrl,bad]},{...selected,results:[ctrl,bad]},[t]);
 assert.ok(a.issues.some(i=>i.category==='regression'));
 const b=auditInteractions(baseline,full,{...selected,results:[ctrl,bad]},[t]);
 assert.ok(b.issues.some(i=>i.category==='repeat-disagreement'));
 const c=auditInteractions(baseline,full,{...selected,selectedExecution:{...selected.selectedExecution,fresh:0}},[t]);
 assert.ok(c.issues.some(i=>i.category==='selection'));
});
