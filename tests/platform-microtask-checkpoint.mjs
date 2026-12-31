import assert from 'node:assert/strict';
import test from 'node:test';
import { PlatformMicrotaskQueue } from '../src/engine/scheduler.ts';

// A deterministic slow clock: each check crosses the production 8ms slice.
// No real sleeps or enlarged guard are needed to reproduce the ordering bug.
const slowClock=()=>{let now=0;return ()=>now+=9;};
const hostTurn=fn=>new Promise(resolve=>setTimeout(()=>{fn?.();resolve();},0));
const strict={strictCheckpoint:true};

test('strict finite nested jobs preserve FIFO and finish before an earlier timer after time slicing', async()=>{
  const queue=new PlatformMicrotaskQueue({now:slowClock()});
  const trace=[];
  const timer=hostTurn(()=>trace.push('timer'));
  queue.enqueue(()=>{trace.push('micro');queue.enqueue(()=>trace.push('nested promise'),strict);},strict);
  queue.enqueue(()=>{trace.push('promise');queue.enqueue(()=>trace.push('nested'),strict);},strict);
  await timer;
  assert.deepEqual(trace,['micro','promise','nested promise','nested','timer']);
  assert.equal(queue.pendingCount,0);
});

test('mixed ordinary observer and explicit jobs share a strict checkpoint, including strict work enqueued by an observer',async()=>{
  const queue=new PlatformMicrotaskQueue({now:slowClock()});
  const trace=[];
  const timer=hostTurn(()=>trace.push('timer'));
  queue.enqueue(()=>{trace.push('observer 1');queue.enqueue(()=>{trace.push('explicit');queue.enqueue(()=>trace.push('nested'),strict);},strict);});
  queue.enqueue(()=>trace.push('observer 2'));
  await timer;
  assert.deepEqual(trace,['observer 1','observer 2','explicit','nested','timer']);
});

test('an explicit job promotes an ordinary pending task wakeup back to a microtask',async()=>{
  const queue=new PlatformMicrotaskQueue({now:slowClock()});
  const trace=[];
  const timer=hostTurn(()=>trace.push('timer'));
  queue.enqueue(()=>trace.push('ordinary 1'));
  queue.enqueue(()=>trace.push('ordinary 2'));
  // First ordinary slice yields to a timer. Enqueue strict work before the
  // host task starts; the already-scheduled timer must not overtake it.
  await Promise.resolve();
  assert.deepEqual(trace,['ordinary 1']);
  queue.enqueue(()=>trace.push('explicit'),strict);
  await timer;
  assert.deepEqual(trace,['ordinary 1','ordinary 2','explicit','timer']);
});

test('ordinary self-feeding observer work retains bounded task fairness and completion',async()=>{
  const errors=[];
  const queue=new PlatformMicrotaskQueue({now:slowClock(),maxCallbacksPerDrain:3,onCheckpointError:e=>errors.push(e.message)});
  let calls=0,countAtTimer=-1,finish;
  const done=new Promise(resolve=>finish=resolve);
  const timer=hostTurn(()=>countAtTimer=calls);
  const observer=()=>{if(++calls<7)queue.enqueue(observer);else finish();};
  queue.enqueue(observer);
  await timer;await done;
  assert.ok(countAtTimer>0&&countAtTimer<7);
  assert.equal(calls,7);
  assert.deepEqual(errors,[]);
  assert.equal(queue.pendingCount,0);
});

test('strict self-feeding work exhausts the existing count cap across slices, reports and releases before timer',async()=>{
  const errors=[],trace=[];
  const queue=new PlatformMicrotaskQueue({now:slowClock(),maxCallbacksPerDrain:3,onCheckpointError:e=>{errors.push(e.message);trace.push('error');}});
  let calls=0,discarded=0;
  const pump=()=>{calls++;if(calls<20)queue.enqueue(pump,{...strict,onDiscard:()=>discarded++});};
  const timer=hostTurn(()=>trace.push('timer'));
  queue.enqueue(pump,{...strict,onDiscard:()=>discarded++});
  await timer;
  assert.equal(calls,3);assert.equal(discarded,1);assert.equal(queue.pendingCount,0);
  assert.deepEqual(trace,['error','timer']);
  assert.deepEqual(errors,['Platform microtask checkpoint exceeded 3 callbacks; remaining jobs discarded']);
  // Exhaustion aborts this checkpoint, not future valid work.
  queue.enqueue(()=>trace.push('recovered'),strict);
  await hostTurn();
  assert.equal(trace.at(-1),'recovered');
});

test('exactly the strict count cap is valid if no jobs remain',async()=>{
  const errors=[],trace=[];
  const queue=new PlatformMicrotaskQueue({now:slowClock(),maxCallbacksPerDrain:3,onCheckpointError:e=>errors.push(e.message)});
  for(let i=0;i<3;i++)queue.enqueue(()=>trace.push(i),strict);
  await hostTurn(()=>trace.push('timer'));
  assert.deepEqual(trace,[0,1,2,'timer']);assert.deepEqual(errors,[]);
});

test('generation replacement invalidates old strict handles and preserves new FIFO',async()=>{
  const queue=new PlatformMicrotaskQueue({now:slowClock()});
  const trace=[];
  queue.enqueue(()=>{
    trace.push('old first');
    queue.advanceGeneration();
    queue.enqueue(()=>trace.push('new'),strict);
  },strict);
  queue.enqueue(()=>trace.push('BAD old'),{...strict,onDiscard:()=>trace.push('discard')});
  await hostTurn(()=>trace.push('timer'));
  assert.deepEqual(trace,['old first','discard','new','timer']);
});

test('owner cancellation and dispose release strict handles without executing them',async()=>{
  const queue=new PlatformMicrotaskQueue({now:slowClock()});
  const a={},b={},trace=[];
  queue.enqueue(()=>trace.push('BAD a'),{...strict,owner:a,onDiscard:()=>trace.push('discard a')});
  queue.enqueue(()=>trace.push('b'),{...strict,owner:b});
  queue.cancelOwner(a);
  await hostTurn(()=>trace.push('timer'));
  assert.deepEqual(trace,['discard a','b','timer']);
  queue.enqueue(()=>trace.push('BAD after dispose'),{...strict,onDiscard:()=>trace.push('discard dispose')});
  queue.dispose();
  assert.equal(queue.enqueue(()=>trace.push('BAD new'),{...strict,onDiscard:()=>trace.push('discard new')}),false);
  await hostTurn();
  assert.deepEqual(trace,['discard a','b','timer','discard dispose','discard new']);
});

test('canceling an unexecuted strict owner does not abort retained ordinary observer fairness',async()=>{
  const errors=[];
  const queue=new PlatformMicrotaskQueue({now:slowClock(),maxCallbacksPerDrain:3,onCheckpointError:e=>errors.push(e.message)});
  const owner={};
  let calls=0,countAtTimer=-1,discarded=0,finish;
  const done=new Promise(resolve=>finish=resolve);
  const timer=hostTurn(()=>countAtTimer=calls);
  const observer=()=>{if(++calls<7)queue.enqueue(observer);else finish();};
  queue.enqueue(observer);
  queue.enqueue(()=>assert.fail('cancelled strict callback executed'),{...strict,owner,onDiscard:()=>discarded++});
  queue.cancelOwner(owner);
  await timer;
  // Ensure a regression does not hang the test process if the observer was
  // dropped instead of completing.
  await Promise.race([done,new Promise(resolve=>setTimeout(resolve,50))]);
  assert.ok(countAtTimer>0&&countAtTimer<7);
  assert.equal(calls,7);assert.equal(discarded,1);
  assert.deepEqual(errors,[]);
});
