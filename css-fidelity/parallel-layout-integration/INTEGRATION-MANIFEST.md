# Parallel layout integration staging record

## Scope and pinned revisions

- Common foundation: `8fcc3f17b4af3e30f375fb623f7a76d5a68f193a`
- Canonical starting checkpoint: `a3f59611e0d62d4d26c481dd7d4ab3c251eccce0`
- Isolated qualified source candidate: `89ed594656ecb4ee64b3bb0b09a5da6b315e13a4`
- Staging branch: `consolidation/css-fidelity-parallel-layout-integration`
- Historical parallel branch remains unchanged at `89ed594656ecb4ee64b3bb0b09a5da6b315e13a4`.

At the canonical starting checkpoint, `src/engine/layout/layout.ts` and `src/engine/layout/table.ts` were byte-identical to the common foundation. The two focused table/float fixtures were absent. The canonical branch had advanced to the requested checkpoint and was pinned here; the staging branch will not chase later canonical commits during this qualification.

## Selective source transfer

The following source commits were selected from the qualified parallel branch. The staging commit hashes are new because they apply to the canonical checkpoint.

| Parallel source commit | Staging commit | Purpose |
|---|---|---|
| `d8de69d4` | `acb7c237` | Establish paired table fixture and anonymous-table references |
| `9929a5ab` | `f0d00423` | Preserve direct table child boxes and anonymous grouping |
| `7549f650` | `b43f13a0` | Keep table-boundary whitespace from creating boxes |
| `3cb09263` | `03202f09` | Cover `display:contents` table text |
| `48c0cc81` | `7b9b1875` | Preserve inherited styles for anonymous table text |
| `7815d0f0` | `4a9f3e0b` | Retarget anonymous text hit testing to author nodes |
| `3787ca02` | `676f6814` | Share float exclusions across normal sibling blocks |
| `a1830157` | `d2cb50f7` | Reuse the existing anonymous layout inheritance policy |
| `6c9c7f80` | `e11da379` | Add production-path float and whitespace assertions |
| `89da112c` | `6d11464b` | Add pinned float normative references |
| `723eadab` | `cdeaede8` | Wrap line regions around every active float band |
| `3fe3e5f7` | `e21e9740` | Assert line-band intersections |
| `89ed5946` | `ba99347d` | Verify anonymous image painting after scroll |

The staging follow-up `13c2dd3d` adds the canonical inherited `text-underline-offset` value to the anonymous layout policy and separates engine document width, CSSOM scroll width, and layout bounds in both paired fixtures. It does not change the float or table sizing algorithms.

Branch-only qualification workflow is `89e2ee1b` and remains separate from canonical workflow files. Old parallel qualification wiring and unrelated CSS declaration, generated inventory, or preview changes were not imported.

## Historical isolated visual measurements

Artifact `18440181184`, SHA-256 `810ddeb2582356c55d22c78d1af6405f2a6dd8365e4c5c72c238966b20a53f79`, contains the completed isolated qualification at candidate `89ed5946…`. Preserve these values as historical results from that isolated run, separate from this canonical integration run:

| Comparison | Desktop baseline | Desktop candidate | Mobile baseline | Mobile candidate |
|---|---:|---:|---:|---:|
| Same-offset viewport pixels differing | 5.00% | 2.81% | 15.68% | 6.55% |
| Element-aligned region pixels differing | 16.61% | 16.79% | 10.39% | 5.80% |

The mobile controlled fixture uses fixed-width 440px sections plus margins. The isolated measurements report Aurora engine width 390px, Aurora CSSOM scroll width 390px, Chromium scrollable width 452px, and Aurora rightmost internal layout bound 452px. This is recorded as a separate CSSOM/layout-bound discrepancy; it is not labeled as 62px of Aurora engine document overflow. The fixed-width fixture sections remain unchanged.

## Canonical inventory and evidence state

Canonical inventory tooling regenerated the source fingerprints and matrix after the layout source changes. Counts remain 538 records and 4,842 matrix rows. The derived evidence currently contains 62 case records and 180 assertion groups. Regeneration moved source-linked findings that no longer match the new source fingerprints into stale evidence; the current derived matrix reports 654 stale subcases. No historical outcomes were promoted back to current status in this staging commit.

Add the exact CI run, checkout, job, artifact, measured candidate results, and any new scoped evidence record here only after the pinned canonical-before and combined-candidate workflow completes successfully.

## Integration boundary

No canonical branch ref or PR #7 was modified. The candidate is bounded to the existing anonymous table box and float exclusion mechanisms, its paired regression assertions, additive normative references, regenerated fingerprints, and staging qualification workflow. It does not establish CSS-2 conformance or CSS-1 closure.

## Current isolated qualification

- Exact executable candidate: `e3363eb18e07d032fa265665c34e1f84089bf6f6`
- Baseline canonical renderer: `a3f59611e0d62d4d26c481dd7d4ab3c251eccce0`
- Final successful workflow: [GitHub Actions run 53246187063](https://github.com/Leonisaurov/webrender-engine/actions/runs/53246187063)
- Job: `164892666762`
- Checkout: `e3363eb18e07d032fa265665c34e1f84089bf6f6`
- Artifact: `18445268541` (`css-parallel-layout-integration-e3363eb18e07d032fa265665c34e1f84089bf6f6`)
- Artifact SHA-256: `3eed7276abcef0f01b2bb85fd27a58874427d0be3449ecc973e9c8cfce338d4c`
- Artifact download from the runner environment returned HTTP 403; its run, job, artifact, and API-reported digest are recorded above.

The successful workflow ran the pinned canonical baseline and combined candidate, the assertion-enabled table and float fixtures, the canonical CSS laboratory controls, the Android guest computed-style adapter (Node test, no emulator), typecheck, the npm regression suite, and the historical Wikipedia comparison. Two earlier staging workflow attempts were setup failures: run `53242328186` used a mismatched expected-failure marker, and run `53243998151` exposed that the historical Wikipedia fixture runner had not yet been added. Both were fixed before run `53246187063`; neither is a semantic candidate failure. No additional workflow run is needed for the evidence-only descendant.

### Paired controlled fixture measurements

The following are local reproductions using matching local fixture resources, viewport, DPR, and Chromium conditions. They are separate from the historical isolated artifact values above and from the CI artifact (which could not be downloaded here).

| Case | Canonical baseline Aurora | Combined candidate Aurora | Chromium reference |
|---|---|---|---|
| Desktop cross-block float: preceding block, then auto table | `(263,353,180,160)`; `(78.27,473,364.73,24)`, overlap | `(263,457.32,180,160)`; `(101,577.32,162,164.32)`, no overlap | `(263,457.3125,180,160)`; `(101,577.3125,162,164.3125)` |
| Mobile cross-block float: preceding block, then auto table | `(181,373,180,160)`; `(21,493,340,42)`, overlap | `(181,457.32,180,160)`; `(199,617.32,162,164.32)`, no overlap | `(181,457.3125,180,160)`; `(199,617.3125,162,164.3125)` |
| Table image layout | Five loaded images had no layout rectangles | All five boxes present, intrinsic and used `250×163` | Image boxes present at intrinsic dimensions |
| Auto floating table | `(369.15,521.5,353.85,24)` | `(191,947,252,209.5)` | `(211,952,252,210)` |
| Explicit floating table | `(473,633.5,250,24)` | `(211,1119,252,191.5)` | `(471,1166,252,192)` |

Float candidate assertions confirm occupied-band avoidance, text wrapping, clearance, and isolation across tested flow-root/overflow formatting-context boundaries. The auto and explicit table dimensions are close to Chromium, but later placement remains different, so this does not establish complete table or float fidelity.

Local controlled BFC pixel differences improved from 4.78% to 2.31% desktop and 16.15% to 4.25% mobile at same offsets; aligned regions changed from 20.01% to 15.40% desktop and 23.01% to 4.59% mobile. These local values are distinct from the historical artifact table above.

Corrected mobile width diagnostic: the candidate engine document width and CSSOM root/body scroll widths are 390px; the fixture's rightmost layout bound is 452px because it intentionally contains 440px sections and margins. Chromium scrollable width is 452px. This is not evidence that Aurora's engine document width itself overflowed by 62px. The sections were preserved unchanged.

### Historical Wikipedia snapshot

This fixture is the repository's simplified, historical local article snapshot, not a complete or current Wikipedia page. Local exact-candidate measurements show no material visual change from canonical baseline:

| Viewport | Reference document | Baseline Aurora | Candidate Aurora | Same-offset regions, baseline → candidate |
|---|---:|---:|---:|---|
| Desktop 1440×900 | `1440×4996` | `1440×4890.76` | `1440×4890.76` | beginning 8.15→8.15%, text 9.81→9.81%, table 4.07→4.07%, figure/list 10.57→10.57%, lower 7.29→7.37%; bottom aligned 11.06→11.06% |
| Mobile 390×844 | `390×11089` | `390×10926.06` | `390×10961.37` | beginning 14.92→14.92%, text 17.61→17.61%, table 11.50→11.50%, figure/list 17.75→17.75%, lower 13.26→13.21%; bottom aligned 7.43→7.31% |

No horizontal overflow was reported in this snapshot. Desktop reference resources: 5 available / 1 unavailable; Aurora: 6 / 0. Mobile reference resources: 4 available / 2 unavailable; Aurora: 6 / 0. Missing reference images are kept distinct from renderer differences. No Wikipedia improvement is claimed.

The historical comparison was repeated locally after the residual correction using separately built `a3f59611` baseline and staging source at `0e32e348` with the same fixture and conditions. It reproduced these same-offset and bottom-aligned values. Desktop document heights were reference `4996px`, Aurora baseline/candidate `4890.76px`; same-offset regions beginning `8.15→8.15%`, text `9.81→9.81%`, table `4.07→4.07%`, figure/list `10.57→10.57%`, lower page `7.29→7.37%`, bottom aligned `11.06→11.06%`. Mobile heights were reference `11089px`, Aurora baseline `10926.06px`, candidate `10961.365px`; regions beginning `14.92→14.92%`, text `17.61→17.61%`, table `11.50→11.50%`, figure/list `17.75→17.75%`, lower page `13.26→13.21%`, bottom aligned `7.43→7.31%`. Reference resource availability was desktop 5/6 and mobile 4/6; Aurora loaded 6/6 at both widths. The snapshot has no horizontal overflow. This establishes no material global Wikipedia-snapshot improvement from the residual fix; it does not describe live Wikipedia.

## Residual same-side float placement pilot

The residual fixture is `tests/css-float-placement-residual.mjs` (SHA-256 `8ef412f8d3df04aa7d9e564601d787b4e8e2cb37fb29c426d7831686f1e94156`). It runs through the production QuickJS renderer alongside independent Chromium with identical local image bytes, Arial, 1280×900 viewport, and DPR 1. It covers isolated and consecutive floats, auto and explicit table widths, naturally wrapping and fixed-height content, mixed sides, margins, clearance, and flow-root / overflow boundaries. The historical fixtures were not changed.

### Confirmed cause and measured correction

The earlier placement routine added the widths of all active same-side float margin boxes. That assumes the floats are contiguous at the containing-block edge. In the reproduced case, a preceding right float occupied a displaced band, so the later explicit table float was placed over an earlier float. CSS 2.2 §9.5 requires a later same-side float to be positioned to the free side of each preceding same-side float or below its bottom margin edge.

The production correction in `src/engine/layout/layout.ts` computes the actual contiguous horizontal interval bounded by active float margin rectangles. If the candidate does not fit, it retries at the next active float bottom. It does not use fixed measured coordinates. The candidate's explicit table float now obeys the placement relation and matches Chromium in this controlled chain.

| Measurement | Pre-fix Aurora | Candidate Aurora | Chromium |
|---|---:|---:|---:|
| Wide fixed right float | `(461,381,262,162)` | `(461,381,262,162)` | `(461,381,262,162)` |
| Auto table float | `(201,381,252,205)` | `(201,381,252,205)` | `(201,381,252,205)` |
| Explicit table float | `(181,547,282,187)` | `(441,590,282,187)` | `(441,590,282,187)` |
| Fixed-height dependent auto table | y `807` | y `787` | y `787` |
| Naturally wrapping dependent auto table | y `1057` | y `1037` | y `1017` |

The explicit table's pre-fix assertion failed with earlier `{x:193,y:381,width:260,height:209}` and later `{x:173,y:547,width:290,height:191}` margin boxes; the assertion passed after correction. Local same-offset pixels differing in the full fixture fell from 7.346% to 6.132%; the localized table-chain region fell from 3.744% to 2.619%. These are local measurements, distinct from CI artifacts. The 20px vertical residual in the naturally wrapping case remains; the line positions also diverge progressively, so it is not attributed to float band selection.

The candidate passes the fixture's same-side non-overlap and mixed-side assertions, but an independent formatting-context geometry difference remains. Before a right-floated outer block, Aurora lays out a following auto-width `flow-root` at `(21,1147,702,76)` while Chromium uses `(21,1147,252,180)`; the inner right float is `(541,1147,182,72)` in Aurora and `(91,1147,182,72)` in Chromium. The subsequent overflow root starts 104px earlier in Aurora. This points to auto block sizing/avoidance around an external float at the formatting-context boundary, not the corrected float-to-float interval. It is left as a separate block sizing investigation. The isolated ordinary float width also remains 20px wider in Aurora (`272` vs Chromium `252`); this is not causal in the corrected table chain, which uses a matched fixed-width preceding float.

### Current qualification state

Run `53253955742` completed successfully on staging checkout `3445bccee54cc62ad56b2417945130ea4b15811a` (job `164917390796`). It built canonical baseline `a3f59611e0d62d4d26c481dd7d4ab3c251eccce0`, pre-fix renderer `310ca2c7bd2469607e9fb5fc53d33c9c7b0030d3`, and the candidate. Baseline CSS-fidelity controls, expected pre-fix assertion failure, assertion-enabled table/BFC/residual regressions, candidate canonical/layout controls, simplified Wikipedia comparison, and artifact upload all passed. Candidate controls explicitly set `CSS_FONT_ASSERT=1` and required the font assertion PASS marker. Artifact `18449150442` (`css-parallel-layout-integration-3445bccee54cc62ad56b2417945130ea4b15811a`) reports SHA-256 `c2ea13a56f95382e1edf4326207510d3660fbd6c133ca537efbc95222e019841`. Artifact download returned HTTP 403 in this environment, so the API identity and digest are retained; detailed CI JSON remains in the artifact.

The full existing `Aurora CSS fidelity baseline` workflow was separately dispatched at the same exact checkout as run `53254460045`, job `164919022789`, and completed successfully. Its inventory/evidence consistency, full declaration/computed-value CSS lab, CSS differential cases, Android guest computed-style adapter, and artifact upload passed. Artifact `18448756433` (`aurora-css-fidelity-3445bccee54cc62ad56b2417945130ea4b15811a`) reports SHA-256 `4335ebd34ba2c1a841f8a167675dc29185c21fb89a95b919a4bc36f0bb8d4045`. This is a separate workflow artifact from the layout qualification artifact above.

The staging evidence adds one scoped `PARTIAL` current record for the residual same-side placement assertion, with the fixture hash and source fingerprint. Derived evidence remains at the frozen 538 inventory records and 4,842 matrix rows; it now contains 65 case records and 186 assertion groups, with 666 unrelated stale subcases. The full canonical CSS workflow passed against the earlier exact executable checkout; this final evidence-only descendant does not change executable inputs.

The pilot references CSSWG revision `af9dbf9145b90082c69d4f2becfdd2a6dda8a59c`, CSS 2.2 §§9.5 and 9.5.2, and the existing pinned WPT reference `css/CSS2/floats/float-avoids-float-with-margin-001.html` at WPT revision `542a238f92a317d1c6bb0e4a172f8d75904b3435`. This is a faithful local adaptation; direct upstream WPT execution was not performed. Chromium is used only as a differential reference.

### Evidence reconciliation and current branch status

The staging evidence files now contain 65 case records and 186 assertion groups. The source-linked derived matrix remains exactly 4,842 rows across nine dimensions, with 666 stale subcases. The residual record is scoped `PARTIAL` evidence whose assertion executed and passed in run `53253955742`; unrelated historical outcomes were not promoted. `npm run check:css-inventory`, `npm run check:css-evidence`, `npm run test:css-evidence` (17 checks), and `npm run test:css-differential-schema` (18 checks) passed after regeneration. The frozen inventory remains 538 records.

At final recheck, canonical remote HEAD had advanced to `54bb8a364696bec93cf296bdd6bfba16dfafb06b`; this staging branch remains pinned to `a3f59611…` per the requested qualification boundary. The parallel visual remote remains `89ed594656ecb4ee64b3bb0b09a5da6b315e13a4`. The staging branch has not changed either remote branch or PR #7.

Normative references remain pinned to CSSWG `af9dbf9145b90082c69d4f2becfdd2a6dda8a59c` and WPT `542a238f92a317d1c6bb0e4a172f8d75904b3435`. Applicable CSS anonymous table object, CSS display table internal box, table formatting/intrinsic sizing, and float placement/BFC references are recorded additively in the canonical normative manifest. These fixture cases are faithful local adaptations; direct upstream WPT execution was not performed.

### Residual pilot integration handoff

- Production correction: `fe6d7573f8d51e48ca05252e566037249d7a5133` (`src/engine/layout/layout.ts`), with the bounded fallback-band reset in `5c0f570309205e31eac8a72850071c86ed367ed7`.
- Paired pre-fix fixture and assertion history: `310ca2c7bd2469607e9fb5fc53d33c9c7b0030d3` and `fe4a2412014ef53c245c99f4fe779dc533e08676` (`tests/css-float-placement-residual.mjs`). The latter also records flow bounds for residual diagnostics.
- Evidence-only commits to retain on staging: `110e3dbb698eb6a3b5d77b1ae179f59f83c90014`, `3445bccee54cc62ad56b2417945130ea4b15811a`, and the final evidence commit containing the run records below. Preserve the prior accepted anonymous-table and cross-block float commits already listed above. A selective transfer should bring those accepted commits plus the residual production and fixture commits, then reconcile additive evidence. Do not transfer the isolated workflow file as canonical workflow wiring.

At remote recheck, canonical CSS HEAD was `54bb8a364696bec93cf296bdd6bfba16dfafb06b`, a descendant of pinned baseline `a3f59611e0d62d4d26c481dd7d4ab3c251eccce0`. It had not changed `src/engine/layout/layout.ts` or `src/engine/layout/table.ts` since that baseline, so there is no production source overlap with these layout corrections. Canonical CSS-1 work advanced cascade, logical shorthand, declaration, supports, runtime, evidence, and workflow files; those remain canonical-only. Shared inventory/evidence files require additive reconciliation during integration. This staging branch was not rebased or merged onto the moving canonical head.

### BFC external-float avoidance increment

- Starting staging evidence checkpoint: `6083e57cd858d63e949bb3565e5f74d370f40aea`.
- Pre-fix measurement checkout: `006cadfc320c9ea5e6f1da6b2692f268468bbba1`; run `53264317163`, job `164950201823`, artifact `18452098807`, API digest `sha256:b7810143c6426c31e34553b2c358b86aac68c128655875c1f76499ca50d9f75c`. Its assertion-enabled expected-failure step demonstrated the prior full-width BFC overlap.
- Production change: commit `250d6414` in `src/engine/layout/layout.ts`. It finds the widest free horizontal band at the child’s block position, measures the candidate root there, and moves the root below active float margin bottoms if its used margin box still cannot fit or overlaps. The BFC’s internal float list remains isolated. Percentage widths retain the original containing-block basis. Vertical writing modes are unchanged.
- Paired regression: commit `0328162a` (`tests/css-bfc-external-float-avoidance.mjs`). It covers flow-root and overflow-established contexts, right/left/two-sided floats, internal float isolation and wrapping, margins, explicit/min/max/percentage/box-sizing widths, clear, ordinary-block control, and repeated viewport/layout recalculation.
- Exact executable source candidate: `402727513224d36d29883edca3a6113219f0f1df`. The successful candidate workflow checkout below is an evidence-only descendant; its layout source is byte-identical to this executable candidate.
- Successful layout workflow: run `53268131629`, job `164962222076`, checkout `86e52ca85fd17761d87e711610ff8872a551d99f`, artifact `18453707966`, SHA-256 `61b7bfc9689168ac2fd2a64705b137a6c972c6e5ff9e5f3373d99ddf3a5808d6`.
- Artifact download returned HTTP 403 from the workspace. The run, job, artifact ID, and API-reported digest are retained. Workflow step outcomes and local paired geometry are recorded separately.

In a matched local production-path pair at 1280×900 and 390×844, the right-flow-root margin box changed from the pre-fix Aurora `(20,21,720,134)` desktop / `(20,21,350,134)` mobile to `(20,21,570,134)` / `(20,21,200,134)`, matching Chromium. Left-float roots were 570px / 200px wide at x=170; roots between simultaneous side floats were 520px / 150px wide at x=120. A 50% width remained 370px desktop / 185px mobile in both renderers. Candidate document heights and scrollable widths matched Chromium at 1964px / 1280px and 2274px / 390px. Repeated layout remained stable. These numeric results are local measurements; the CI run provides assertion qualification, not downloaded artifact measurements.

The historical simplified local Wikipedia snapshot did not materially change. A matched local rerun kept Aurora document heights at 4890.76px desktop and 10961.365px mobile, with no horizontal overflow. The desktop regions were unchanged at article beginning 8.15%, representative text 9.81%, table/infobox 4.07%, figure/list 10.57%, lower page 7.37%, bottom aligned 11.06%. Mobile regions were unchanged except article beginning shifted from 14.92% to 14.83%; representative text remained 17.61%, table/infobox 11.50%, figure/list 17.75%, lower page 13.21%, bottom aligned 7.31%. Chromium reference document heights were 4996px desktop and 11089px mobile. The fixture is a simplified historical snapshot, not a live or complete Wikipedia page. Local resources were identical; Chromium had one unavailable desktop image and two unavailable mobile images, while Aurora loaded all six local images.

The CSSWG references at revision `af9dbf9145b90082c69d4f2becfdd2a6dda8a59c` cover CSS 2.2 §§9.4.1, 9.5, 10.3.3, and 10.4: a BFC root must not overlap same-context float margin boxes, and the specification permits narrowing beside a float or positioning below it. WPT revision `542a238f92a317d1c6bb0e4a172f8d75904b3435` was inspected at `css/CSS2/floats/float-avoider-next-to-float-with-empty-margin-box.html` and `css/CSS2/floats/float-stops-intruding-formatting-context-root-dynamic.html`; the production fixture is an adaptation. Direct upstream WPT execution was not performed. Chromium is used only as a differential renderer.

Current derived evidence after this increment: 538 inventory records (376 property, 162 non-property), 4,842 matrix rows, 66 case records, 188 assertion groups, and 670 stale subcases. The two new BFC assertions are scoped `PARTIAL` geometry evidence. Current evidence commit and the full canonical CSS fidelity workflow identity are recorded in the final integration handoff section below after that workflow completes.

#### Selective transfer for this increment

| Staging commit | Files | Canonical integration treatment |
|---|---|---|
| `250d6414` | `src/engine/layout/layout.ts` | Transfer as the bounded production correction after review. |
| `0328162a` | `tests/css-bfc-external-float-avoidance.mjs` | Transfer the paired production-path fixture and assertions. |
| `40272751`, `c07b8871` | `.github/workflows/css-parallel-layout-integration.yml` | Staging-only qualification and failure diagnostics; do not transfer as canonical workflow wiring. |
| `86e52ca8`, final evidence commit | `css-fidelity/*` | Reconcile additive references, current scoped evidence, and regenerated fingerprints/matrix with canonical CSS-1 evidence; preserve the frozen counts. |

The correction changes `layout.ts` only. At final recheck, canonical CSS HEAD `96882e6a8cd866fee065a1dba662d5d64fc6f76b` remained a descendant of the pinned baseline, and both `src/engine/layout/layout.ts` and `table.ts` remained byte-identical to that baseline. There is no current production-file overlap; shared CSS inventory/evidence files remain an additive reconciliation point.

#### Full canonical CSS qualification and completion

- Full existing CSS fidelity workflow: run `53269980054`, job `164968087151`, checkout `4de242c2c2ece29f2adef1b23b250ea95bf11d04`, completed successfully.
- Full-lab artifact: `18454223775` (`aurora-css-fidelity-4de242c2c2ece29f2adef1b23b250ea95bf11d04`), API SHA-256 `6489bd8d0a2a9ac3fa89db8a62896a5b9a3bdf6f901d7a55d5683a534d6d4eb3`.
- The workflow passed inventory and evidence checks, the CSS production-path and differential controls, and the Android guest computed-style adapter check. It did not run an Android emulator.
- Layout qualification run `53268131629` passed all steps at checkout `86e52ca85fd17761d87e711610ff8872a551d99f`, including expected pre-fix BFC failure capture, candidate BFC assertions, previous table/float/residual assertions, CSS/layout controls, assertion-enabled font shorthand, typecheck, full `npm test`, and the simplified Wikipedia comparison.
- The first candidate attempts `53266210086` and `53267214546` stopped in the pinned CSS differential because the source fingerprint manifest still described the pre-fix `layout.ts`. They did not reach BFC candidate qualification. The manifest and derived matrix were regenerated in `86e52ca8`; the later exact candidate workflow completed successfully. The failure diagnostic preserved the nonzero exit and identified `npm run css:differential` as the invalid-report step.
- Baseline measurement workflow `53264317163` completed successfully on pre-fix checkout `006cadfc320c9ea5e6f1da6b2692f268468bbba1`; it is measurement evidence, not a semantic pass. Candidate and full-lab artifacts have API-reported SHA-256 values recorded above. Artifact download from this workspace returned HTTP 403 for both layout artifacts; their measurements are therefore distinguished from the local paired numeric results in this manifest.

The final evidence-only staging HEAD contains the BFC assertions, additive normative references, regenerated source fingerprint/matrix, and this handoff. The exact executable candidate remains `402727513224d36d29883edca3a6113219f0f1df`; source and test files are unchanged in the evidence-only descendants. No integration into PR #7 was performed.
