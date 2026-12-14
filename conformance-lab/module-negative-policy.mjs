// A matching exception type is not enough if the frontend rejects the grammar.
export function moduleNegativeVerdict(reference,actual,negative){
 const native=reference?.value,guest=actual?.value;
 const oracle=!!native?.control?.completed&&native.controlMarker===true&&native.test?.error?.name===negative.type;
 const moduleReady=!!guest?.controlMarker&&guest.control?.errors?.length===0;
 const errors=guest?.test?.errors;
 const exact=Array.isArray(errors)&&errors.length===1&&errors[0].name===negative.type;
 const unsupported=Array.isArray(errors)&&errors.some(e=>/unsupported keyword|not implemented|not supported/i.test(e.message??''));
 if(!oracle||!guest)return {moduleReady,status:'blocked',blockKind:'infrastructure',reason:!oracle?'native module oracle invalid':'guest invocation unavailable'};
 if(!moduleReady||unsupported)return {moduleReady,status:'blocked',blockKind:'capability',reason:!moduleReady?'positive control for the corresponding module grammar failed':'frontend rejected unsupported module grammar; expected early error cannot be attributed'};
 return {moduleReady,status:exact?'passed':'failed'};
}
