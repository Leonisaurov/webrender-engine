# JS-0A capability summary

All counts are derived from `docs/js-fidelity/inventory.json` by `scripts/validate-js-fidelity-inventory.mjs`.

| Dimension | Count |
| --- | ---: |
| Parent families | 7 |
| Interface groups | 61 |
| Individual member rows | 1,745 |
| Implemented on both platforms | 977 |
| Web-only implemented | 501 |
| Android-only implemented | 132 |
| Conditional or partial platform rows | 134 |
| Absent on both platforms | 1 |
| Member rows with an existing test reference | 11 |
| Implemented member/platform pairs without dynamic execution evidence | 2,754 |
| Generated binding tables | 7 |

## Per-family counts

| Family | Members | Web implemented | Web conditional | Android implemented | Android conditional | Android absent | Existing-test referenced members |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Runtime and ECMAScript | 61 | 33 | 0 | 59 | 0 | 2 | 1 |
| DOM and document | 182 | 109 | 0 | 177 | 1 | 4 | 4 |
| Events and interaction | 25 | 20 | 0 | 25 | 0 | 0 | 2 |
| CSSOM and geometry | 726 | 726 | 0 | 726 | 0 | 0 | 2 |
| Network, resources and state | 46 | 32 | 0 | 45 | 0 | 1 | 2 |
| Graphics | 567 | 554 | 0 | 72 | 0 | 495 | 0 |
| Media | 138 | 15 | 123 | 5 | 32 | 101 | 0 |

`absent` is a source disposition for the inspected guest path, not a runtime failure. `conditional` means installation depends on a subsystem or host capability. `source-inspected` does not prove descriptor fidelity or standards conformance. The test-reference count includes only rows with a concrete existing test path and assertion locator; it is not an assertion that all semantics of those rows are covered.

## Generated surfaces

- CSSStyleDeclaration camelCase and kebab-case accessors expand from the exact source universe in `cssPropsForBindings()`: `INITIAL_VALUES`, `SHORTHANDS`, explicit additions, and `gapPropertyAliases`. Both platform guest exposure paths are linked.
- CanvasRenderingContext2D members are expanded from the web `METHODS`/`PROPS` sets and reconciled against Android `canvasMethods`/`canvasProperties`.
- WebGL methods and constants are expanded from `GL_METHODS`, the `plain`, `create`, `objectMethods`, `specials`, and `constants` source registries, including `TEXTURE0` through `TEXTURE31`.
- WebGPU wrapper methods and usage constants are individually listed.
- Media rows cover direct media-element fields plus stream, track, audio and capability registrations. Conditional installers and the member-level gap are documented in findings.
- Android DOM presence names are expanded from the `nodeHas` source table. Dynamic `on*` handler properties remain a prefix rule.

## Current universe limits

This inventory captures source-backed public registration/forwarding paths and does not claim exhaustive inherited descriptors, all options/return/error semantics, or runtime verification. Remaining unaudited source surfaces are explicitly listed in `findings.md`; those omissions block JS-0A completion. ECMAScript intrinsic capabilities are kept in the JS-0B execution register rather than fabricated from a spec list.
