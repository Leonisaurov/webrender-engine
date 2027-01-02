import { PlatformMicrotaskQueue } from '../src/engine/scheduler';
import { AURORA_WEB_IDL } from '../src/engine/scripting/web-idl';
import { allowsLocalLuaPilotMember as allows } from '../src/engine/lua/local-pilot-policy';
import assert from 'node:assert/strict';

const getters = new Set(AURORA_WEB_IDL.flatMap(i => i.attributes.map(a => a.getter)));
const setters = new Set(AURORA_WEB_IDL.flatMap(i => i.attributes.flatMap(a => a.setter ? [a.setter] : [])));
const calls = new Set(AURORA_WEB_IDL.flatMap(i => i.operations.map(o => o.implementation)));
assert.equal([...getters].filter(n => allows(n,'get')).length + [...setters].filter(n => allows(n,'set')).length + [...calls].filter(n => allows(n,'call')).length, 19);
for (const name of ['Storage.setItem','Window.localStorage','Window.sessionStorage','Location.assign','Element.innerHTML','Node.appendChild','HTMLFormElement.submit','Window.fetch']) {
  for (const mode of ['get','set','call'] as const) assert.equal(allows(name,mode),false,name);
}

const tasks = new Map<number,() => void>();
let seq = 0, canceled = 0;
const queue = new PlatformMicrotaskQueue({
  maxCallbacksPerDrain: 2, maxDrainMs: 100, now: () => 0,
  scheduleTask: fn => { const id = ++seq; tasks.set(id,fn); return id; },
  cancelTask: h => { if (tasks.delete(Number(h))) canceled++; },
});
const ownerA = {}, ownerB = {}, order:string[] = [];
queue.enqueue(() => order.push('A1'),{owner:ownerA});
queue.enqueue(() => order.push('A2'),{owner:ownerA});
queue.enqueue(() => order.push('badB'),{owner:ownerB,onDiscard:()=>order.push('discardB')});
queue.enqueue(() => order.push('A3'),{owner:ownerA});
await Promise.resolve();
assert.deepEqual(order,['A1','A2']);
assert.equal(tasks.size,1);
queue.cancelOwner(ownerB);
const [id,fn] = [...tasks.entries()][0];tasks.delete(id);fn();
assert.deepEqual(order,['A1','A2','discardB','A3']);
assert.equal(queue.pendingCount,0);

queue.enqueue(() => order.push('X1'),{owner:ownerA});
queue.enqueue(() => order.push('X2'),{owner:ownerA});
queue.enqueue(() => order.push('badGeneration'),{owner:ownerA,onDiscard:()=>order.push('discardGeneration')});
await Promise.resolve();
assert.equal(tasks.size,1);
queue.advanceGeneration();
assert.equal(tasks.size,0);
assert.equal(canceled,1);
assert.deepEqual(order,['A1','A2','discardB','A3','X1','X2','discardGeneration']);
queue.dispose();
assert.equal(queue.enqueue(()=>order.push('badDispose'),{onDiscard:()=>order.push('discardDisposed')}),false);
assert.equal(order.at(-1),'discardDisposed');
console.log('PASS shared IDL capability and native task-yield scheduling, owner/generation cancellation');