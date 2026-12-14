# D16 interaction defects — runtime/input owner handoff

Engine base a08db2cf246e96a9b46f7dce81d098df64317be2. Laboratory only; do not fix the motor in this branch.
D16a full CI 49290682207 (23/23) and original artifacts 16751513961 / 16751622942: all 19 trusted-CDP interaction cases executed twice, nine pass, ten fail, zero infrastructure blocks. D16c targeted artifact 16754110209 (CI 49291718845): 22/22, ten pass, twelve fail. All delivered host events verified; native reference satisfied independent assertions.

| Test ID | Expected native behavior | Actual Aurora |
|---|---|---|
| input-cancel-keydown | y after cancelled x | xy |
| input-keyboard-button-space | click after keyup | click before keyup |
| input-wheel-cancel | [scrollY=0, wheel delta 120] | [120, no guest wheel event] |
| input-submit-cancel | submitter go, tea, true, true | submitter null; other fields correct |
| input-submit-invalid | invalid event, focus field | submit event, focus go |
| input-tab-skip-disabled | focus one → three → four | stays one |
| input-tab-reverse | focus three → two | stays three |
| input-text-selection-replace | x, selection 1..1 | abcx, selection null/null |
| input-text-caret-left | axb, selection 2..2 | axb, selection null/null |
| input-beforeinput-cancel | y, before x, before y, input y | xy, only input x/y |
| input-drag-cross-targets | down a, move outer, move b, up b, click outer | no final click |
| input-drag-pointer-capture | pointerdown a, held moves and pointerup targeted a | no guest pointer events |

Source inspection (not a substitute for browser evidence): src/engine/events/input.ts InputController.bind() forwards mouse input, restricts click to dist<6, does not forward guest wheel before scrollAt, dispatches Space click in keydown. handleTextInput ignores keyNotPrevented (void), stores only private _caret, uses EngineEvent('input') but no cancelable beforeinput. Canvas focus bridge uses tabIndex=0, not an editable text host. These observations explain several but not necessarily all failures; implement actual DOM/event/default-action semantics in the appropriate engine branch. Do not remove independent oracle or use synthetic event injection to make tests pass.

Reproduction: use workflow mode interaction or node conformance-lab/run.mjs --id=<case> under the existing isolated CI runner with built dist, local static server and fresh browser profiles. Compare full and targeted reports with interaction-audit.mjs, retaining native reference and trusted host traces. No arbitrary external sites until D12 isolation bugs are fixed.
