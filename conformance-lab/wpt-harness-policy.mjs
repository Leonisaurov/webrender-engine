// Keep official subtest assertions and reference agreement separate.
// A reference disagreement is not a guest pass or a lab transport failure.
const valid=(v,count)=>v?.status===0&&Array.isArray(v.tests)&&v.tests.length===count&&v.tests.every(t=>typeof t.name==='string'&&Number.isInteger(t.status)&&t.status>=0&&t.status<=4)&&new Set(v.tests.map(t=>t.name)).size===v.tests.length;
export function harnessVerdict(reference,actual,count){
 const rv=reference?.value,av=actual?.value;
 const referenceValid=valid(rv,count),actualValid=valid(av,count);
 const identity=referenceValid&&actualValid&&JSON.stringify(rv.tests.map(t=>t.name))===JSON.stringify(av.tests.map(t=>t.name));
 const subtestComparisons=identity?rv.tests.map((t,i)=>({name:t.name,referenceStatus:t.status,actualStatus:av.tests[i].status,category:t.status!==0?'reference-disagreement':av.tests[i].status===0?'agreed-pass':'aurora-nonpass'})):[];
 let status,blockKind,reason;
 if(!referenceValid){status='blocked';blockKind='infrastructure';reason='reference harness invalid or incomplete';}
 else if(!identity){status='blocked';blockKind='infrastructure';reason='guest harness invalid, incomplete or different subtest identity';}
 else if(rv.tests.some(t=>t.status!==0)){status='blocked';blockKind='reference';reason='reference completed but failed official WPT assertions';}
 else status=av.tests.every(t=>t.status===0)?'passed':'failed';
 return {status,blockKind,reason,subtestComparisons};
}
