import { isValidDeclarationValue } from '../src/engine/css/styledecl';
import { supportsDeclaration, supportsEngineDeclaration } from '../src/engine/css/supports';

const cases = [
  ['font-stretch', 'var(--stretch)', true],
  ['font-stretch', 'var(--stretch, 75%)', true],
  ['font-stretch', 'var(--stretch', false],
  ['text-indent', 'var(--indent)', true],
  ['text-indent', 'var(--indent, calc(10% + 2px) hanging)', true],
  ['text-indent', 'var(--indent', false],
] as const;
const result = cases.map(([property, value, expected]) => ({
  property,
  value,
  expected,
  web: supportsDeclaration(property, value),
  engine: supportsEngineDeclaration(property, value),
  declaration: isValidDeclarationValue(property, value),
}));

console.log('CSS_FONT_STRETCH_SUPPORTS_VAR_PROBE=' + JSON.stringify(result));
if (result.some(row => row.web !== row.expected || row.engine !== row.expected || row.declaration !== row.expected)) {
  throw new Error('CSS property support entry points disagree with balanced var() syntax');
}
console.log('CSS_SUPPORTS_VAR_ASSERTIONS=PASS');
