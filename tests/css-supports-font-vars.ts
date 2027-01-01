import { isValidDeclarationValue } from '../src/engine/css/styledecl';
import { supportsDeclaration, supportsEngineDeclaration } from '../src/engine/css/supports';

const values = ['var(--stretch)', 'var(--stretch, 75%)', 'var(--stretch'];
const result = values.map(value => ({
  value,
  web: supportsDeclaration('font-stretch', value),
  engine: supportsEngineDeclaration('font-stretch', value),
  declaration: isValidDeclarationValue('font-stretch', value),
}));

console.log('CSS_FONT_STRETCH_SUPPORTS_VAR_PROBE=' + JSON.stringify(result));
