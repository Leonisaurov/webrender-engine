// Hoja de estilos del agente de usuario — réplica práctica del html.css de
// Chrome para maximizar la fidelidad con un navegador de referencia.

export const UA_STYLESHEET_CSS = `
html { display: block; color: CanvasText; }
body { display: block; margin: 8px; }
div { display: block; }
span { display: inline; }
figure, figcaption { display: block; }
dl, dt, dd, blockquote, details, summary, fieldset { display: block; }

p { display: block; margin-block-start: 1em; margin-block-end: 1em; }
address { display: block; font-style: italic; }
center { display: block; text-align: center; }

h1, h2, h3, h4, h5, h6 { display: block; font-weight: bold; }
h1 { font-size: 2em; margin-block-start: 0.67em; margin-block-end: 0.67em; }
h2 { font-size: 1.5em; margin-block-start: 0.83em; margin-block-end: 0.83em; }
h3 { font-size: 1.17em; margin-block-start: 1em; margin-block-end: 1em; }
h4 { font-size: 1em; margin-block-start: 1.33em; margin-block-end: 1.33em; }
h5 { font-size: 0.83em; margin-block-start: 1.67em; margin-block-end: 1.67em; }
h6 { font-size: 0.67em; margin-block-start: 2.33em; margin-block-end: 2.33em; }

blockquote { display: block; margin-block-start: 1em; margin-block-end: 1em; margin-inline-start: 40px; margin-inline-end: 40px; }
pre { display: block; font-family: monospace; white-space: pre; margin-block-start: 1em; margin-block-end: 1em; font-size: 13.33px; }
listing, plaintext, xmp { display: block; font-family: monospace; white-space: pre; margin-block-start: 1em; margin-block-end: 1em; font-size: 13.33px; }

article, aside, footer, header, hgroup, main, nav, section, search { display: block; }
figure { display: block; margin-block-start: 1em; margin-block-end: 1em; margin-inline-start: 40px; margin-inline-end: 40px; }
figcaption { display: block; }
dialog { display: none; }
dialog[open] { display: block; }
dialog:modal::backdrop { background-color: rgba(0, 0, 0, 0.1); }

ul, menu, dir { display: block; list-style-type: disc; margin-block-start: 1em; margin-block-end: 1em; padding-inline-start: 40px; }
ol { display: block; list-style-type: decimal; margin-block-start: 1em; margin-block-end: 1em; padding-inline-start: 40px; }
li { display: list-item; text-align: match-parent; }
dd { display: block; margin-inline-start: 40px; }
dl { display: block; margin-block-start: 1em; margin-block-end: 1em; }
dt { display: block; }
ol ul, ul ul { list-style-type: circle; }
ol ol ul, ol ul ul, ul ol ul, ul ul ul { list-style-type: square; }

a { color: rgb(0, 0, 238); text-decoration: underline; cursor: pointer; }
a:visited { color: rgb(85, 26, 139); }
a:active { color: rgb(255, 0, 0); }

b, strong { font-weight: bolder; }
i, cite, em, var, dfn { font-style: italic; }
tt, code, kbd, samp { font-family: monospace; font-size: 13.33px; }
big { font-size: larger; }
small { font-size: smaller; }
strike, del { text-decoration-line: line-through; }
u, ins { text-decoration-line: underline; }
abbr, acronym { }
sub { vertical-align: sub; font-size: smaller; }
sup { vertical-align: super; font-size: smaller; }
mark { display: inline; background-color: Mark; color: MarkText; }
nobr { white-space: nowrap; }

form { display: block; margin-block-start: 0em; margin-block-end: 0em; }

button, input, select, textarea, progress, meter { appearance: auto; }
input[type=hidden i] { appearance: none; display: none !important; }

input:not([type=file i]):not([type=checkbox i]):not([type=radio i]), textarea {
  border: 1px solid ButtonBorder;
  padding: 2px 1px;
  font-family: Arial;
  font-size: 13.33px;
  background-color: Field;
  color: FieldText;
  box-sizing: border-box;
}
input[type=text i], input[type=email i], input[type=search i], input[type=tel i], input[type=url i], input[type=number i], input[type=password i] {
  display: inline-block;
}
textarea { display: inline-block; resize: both; overflow: auto; white-space: pre-wrap; line-height: normal; }
input[type=checkbox i], input[type=radio i] { box-sizing: border-box; }
input[type=checkbox i] { margin: 4px 3px 3px 4px; }
input[type=radio i] { margin: 3px 3px 0 5px; }
input[type=checkbox i] { width: 13px; height: 13px; }
input[type=radio i] { width: 13px; height: 13px; border-radius: 50%; border: 1px solid ButtonBorder; background-color: Field; }
input[type=checkbox i] { border: 1px solid ButtonBorder; background-color: Field; }
input::placeholder, textarea::placeholder { color: GrayText; opacity: 1; }
/* Focus visibility is a UA default, not an overlay painted above author CSS. */
input:not([type=checkbox i]):not([type=radio i]):focus:focus-visible,
textarea:focus:focus-visible { outline: 2px solid Highlight; outline-offset: -2px; }

button, input[type=button i], input[type=submit i], input[type=reset i] {
  display: inline-block;
  align-items: flex-start;
  text-align: center;
  cursor: pointer;
  box-sizing: border-box;
  background-color: ButtonFace;
  color: ButtonText;
  padding: 2px 6px 3px;
  border: 1px solid ButtonBorder;
  border-radius: 2px;
  font: 400 13.33px Arial;
  letter-spacing: normal;
  word-spacing: normal;
  margin: 0em;
}
button, input[type=button i], input[type=submit i], input[type=reset i] { line-height: normal; }
button:active, input[type=button i]:active, input[type=submit i]:active, input[type=reset i]:active {
  background-color: color-mix(in srgb, ButtonFace 85%, ButtonText);
}

input[type=file i] { display: none; }
select { box-sizing: border-box; border: 1px solid ButtonBorder; background-color: Field; color: FieldText; }

img, canvas, video { display: inline; }
audio { display: none; }
audio[controls] { display: inline; }
iframe { display: inline; }

sub { vertical-align: sub; font-size: smaller; line-height: normal; }
sup { vertical-align: super; font-size: smaller; line-height: normal; }

table { display: table; border-collapse: separate; border-spacing: 2px; box-sizing: border-box; text-indent: initial; text-align: start; }
center { display: block; text-align: -aurora-center; text-indent: initial; }
thead { display: table-header-group; vertical-align: middle; }
tbody { display: table-row-group; vertical-align: middle; }
tfoot { display: table-footer-group; vertical-align: middle; }
table > tr { vertical-align: middle; }
tr { display: table-row; vertical-align: inherit; }
col { display: table-column; }
colgroup { display: table-column-group; }
td, th { display: table-cell; vertical-align: inherit; padding: 1px; }
th { font-weight: bold; text-align: match-parent; }
caption { display: table-caption; text-align: center; }

hr { display: block; margin-block-start: 0.5em; margin-block-end: 0.5em; margin-inline-start: auto; margin-inline-end: auto; border-width: 1px; border-style: inset; border-color: rgb(128, 128, 128); overflow: hidden; }

fieldset { display: block; margin-inline-start: 2px; margin-inline-end: 2px; border: 2px groove rgb(128, 128, 128); padding-block-start: 0.35em; padding-inline-start: 0.75em; padding-inline-end: 0.75em; padding-block-end: 0.625em; min-inline-size: min-content; }
legend { display: block; padding-inline-start: 2px; padding-inline-end: 2px; }

[hidden] { display: none; }
head, title, meta, link, style, script, base, template, noscript, datalist, param { display: none; }

svg { display: inline; }

label { cursor: default; }
option { display: none; }
optgroup { display: none; }

button:disabled, input:not([type=file i]):not([type=checkbox i]):not([type=radio i]):disabled,
input[type=checkbox i]:disabled, input[type=radio i]:disabled, select:disabled, textarea:disabled,
optgroup:disabled, option:disabled {
  cursor: default;
  color: GrayText;
}
input:not([type=file i]):not([type=checkbox i]):not([type=radio i]):disabled,
textarea:disabled { background-color: light-dark(color-mix(in srgb, Field 60%, ButtonFace), Field); }
`;

// margin-block-start ≈ margin-top para nuestro motor LTR/TTB.
// Se normalizan aquí para simplificar: el parser expande margin-block-* vía
// los alias siguientes.
export function normalizeUaAliases(css: string): string {
  return css
    .replace(/margin-block-start/g, 'margin-top')
    .replace(/margin-block-end/g, 'margin-bottom')
    .replace(/margin-inline-start/g, 'margin-left')
    .replace(/margin-inline-end/g, 'margin-right')
    .replace(/padding-inline-start/g, 'padding-left')
    .replace(/padding-inline-end/g, 'padding-right')
    .replace(/padding-block-start/g, 'padding-top')
    .replace(/padding-block-end/g, 'padding-bottom')
    .replace(/text-align:\s*match-parent/g, 'text-align: start')
    .replace(/vertical-align:\s*inherit/g, 'vertical-align: middle')
    .replace(/min-inline-size:\s*min-content/g, 'min-width: min-content')
    .replace(/font:\s*400 13.33px Arial/g, 'font-size: 13.33px; font-weight: 400; font-family: Arial')
    .replace(/box-sizing:\s*border-box/g, 'box-sizing: border-box');
}

export const UA_CSS_NORMALIZED = normalizeUaAliases(UA_STYLESHEET_CSS);
