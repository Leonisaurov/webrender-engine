# Surface: Renderer workstation

Mode: Operate.

Audience: developers and researchers comparing a custom document engine against Chromium.

Job: load a document, inspect its DOM/styles, operate its JavaScript interactions, change viewport/scroll, read errors and measure visual differences.

Success: the working engine is always visible and its actual state is legible; no decorative control implies unsupported behavior.

Constraints: Canvas is the rendered document surface, never an iframe. The host UI remains semantic HTML. Keyboard access must reach document controls. Synthetic target data must be labelled as demonstration content.

## Direction contract

THESIS: A darkroom exposure record translated into a precise engineering workstation: layered viewport, console and inspector sheets over an eleven-step neutral ramp, with magenta reserved for active measurement. It refuses the generic black-terminal dashboard and the generic grey editor shell.

OWN-WORLD: Backlit charcoal grounds, warm-grey hairlines, ivory text and one dichroic magenta accent. Condensed tracked labels, tabular quantities and dense ruled panels. The signature is an eleven-step exposure/status ramp plus cross-hatched conflict markers in comparison reports.

STORY: The operator loads the shared target, sees it render immediately, inspects a selected node, drives interactions, resizes responsively and reads measured differences against the reference browser.

FIRST VIEWPORT: A compact top bar owns document loading and viewport controls; the canvas work area dominates the center; a right inspector and bottom console remain docked. The active viewport dimensions and render timestamp sit beside the canvas like exposure quantities.

FORM: Assigned grounded candidate 6, seed:acbf0f08103dc36b. Layered translucent work sheets over a backlit neutral zone ramp; hatching is used only where measured regions conflict, never as decoration.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
