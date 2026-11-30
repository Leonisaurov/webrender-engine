import { parseSelectorList, splitTopLevel } from '../selectors.js';
import { splitSpaceTopLevel } from './values.js';

export function parseStylesheet(cssText, filename = '<inline>') {
  const source = stripComments(String(cssText));
  const rules = [];
  const imports = [];
  const fontFaces = [];
  const keyframes = new Map();
  parseBlockList(source, { filename, rules, imports, fontFaces, keyframes });
  return { rules, imports, fontFaces, keyframes };
}

function parseBlockList(source, context) {
  let index = 0;
  while (index < source.length) {
    while (index < source.length && /[\s;]/.test(source[index])) index++;
    if (index >= source.length) break;
    const block = readBlock(source, index);
    if (!block) break;
    index = block.end;
    const prelude = block.prelude.trim();
    if (!block.body || block.body.trim() === null) continue;
    if (prelude.startsWith('@media')) {
      context.rules.push({ type: 'media', media: prelude.slice(6).trim(), rules: parseRules(block.body, context.filename) });
    } else if (prelude.startsWith('@supports')) {
      context.rules.push({ type: 'supports', condition: prelude.slice(9).trim(), rules: parseRules(block.body, context.filename) });
    } else if (prelude.startsWith('@layer')) {
      const layerName = prelude.slice(6).trim() || 'anonymous';
      context.rules.push({ type: 'layer', name: layerName, rules: parseRules(block.body, context.filename) });
    } else if (prelude.startsWith('@keyframes') || prelude.startsWith('@-webkit-keyframes')) {
      const name = prelude.replace(/^@(?:-webkit-)?keyframes\s+/, '').trim();
      const frames = parseRules(block.body, context.filename).map((rule) => ({
        selector: rule.selectorText,
        declarations: rule.declarations,
      }));
      context.keyframes.set(name, frames);
    } else if (prelude.startsWith('@font-face')) {
      context.fontFaces.push({ type: 'font-face', declarations: parseDeclarations(block.body), filename: context.filename });
    } else if (prelude.startsWith('@import')) {
      context.imports.push(parseImport(prelude));
    } else if (prelude.startsWith('@')) {
      // Unknown at-rules are retained so the compatibility report can be honest.
      context.rules.push({ type: 'unknown', prelude, rules: parseRules(block.body, context.filename) });
    } else {
      const selectors = parseSelectorList(prelude);
      if (!selectors.length) continue;
      context.rules.push({
        type: 'style',
        selectors,
        selectorText: prelude,
        declarations: parseDeclarations(block.body),
        filename: context.filename,
      });
    }
  }
}

function parseRules(source, filename) {
  const context = { filename, rules: [], imports: [], fontFaces: [], keyframes: new Map() };
  parseBlockList(source, context);
  return context.rules;
}

export function parseDeclarations(source) {
  const declarations = [];
  for (const chunk of splitTopLevel(stripComments(source), ';')) {
    const text = chunk.trim();
    if (!text) continue;
    let depth = 0;
    let quote = null;
    let colon = -1;
    for (let index = 0; index < text.length; index++) {
      const character = text[index];
      if (quote) { if (character === quote && text[index - 1] !== '\\') quote = null; continue; }
      if (character === '"' || character === "'") { quote = character; continue; }
      if (character === '(' || character === '[') depth++;
      else if (character === ')' || character === ']') depth--;
      else if (character === ':' && depth === 0) { colon = index; break; }
    }
    if (colon === -1) continue;
    const property = text.slice(0, colon).trim().toLowerCase();
    let value = text.slice(colon + 1).trim();
    if (!property || !value) continue;
    let important = false;
    if (/!\s*important\s*$/i.test(value)) {
      important = true;
      value = value.replace(/!\s*important\s*$/i, '').trim();
    }
    declarations.push({ property, value, important });
  }
  return declarations;
}

function readBlock(source, start) {
  let quote = null;
  let depth = 0;
  let open = -1;
  let index = start;
  for (; index < source.length; index++) {
    const character = source[index];
    if (quote) { if (character === quote && source[index - 1] !== '\\') quote = null; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '/' && source[index + 1] === '*') { index += 2; while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) index++; continue; }
    if (character === '{') { open = index; depth = 1; break; }
    if (character === ';' && source[start] === '@') return { prelude: source.slice(start, index), body: '', end: index + 1 };
  }
  if (open === -1) return null;
  const bodyStart = open + 1;
  index = bodyStart;
  for (; index < source.length; index++) {
    const character = source[index];
    if (quote) { if (character === quote && source[index - 1] !== '\\') quote = null; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '{') depth++;
    else if (character === '}') {
      depth--;
      if (depth === 0) return { prelude: source.slice(start, open), body: source.slice(bodyStart, index), end: index + 1 };
    }
  }
  return { prelude: source.slice(start, open), body: source.slice(bodyStart), end: source.length };
}

function stripComments(source) {
  let output = '';
  let quote = null;
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (quote) {
      output += character;
      if (character === quote && source[index - 1] !== '\\') quote = null;
    } else if (character === '"' || character === "'") {
      quote = character;
      output += character;
    } else if (character === '/' && source[index + 1] === '*') {
      index += 2;
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) index++;
      index++;
    } else output += character;
  }
  return output;
}

function parseImport(prelude) {
  const urlMatch = /url\(\s*(['"]?)(.*?)\1\s*\)/i.exec(prelude);
  const stringMatch = /^@import\s+(['"])(.*?)\1/i.exec(prelude);
  return { url: urlMatch?.[2] || stringMatch?.[2] || '', media: prelude.match(/\b(print|screen|all)\b/i)?.[1] || 'all' };
}

export function expandDeclarations(declarations) {
  const output = [];
  for (const declaration of declarations) {
    if (declaration.property === 'font') {
      const font = parseFontShorthand(declaration.value);
      for (const [property, value] of Object.entries(font)) output.push({ ...declaration, property, value });
    } else if (declaration.property === 'border-radius') {
      const values = splitSpaceTopLevel(declaration.value.replace(/\//g, ' / '));
      const slash = values.indexOf('/');
      const horizontal = slash === -1 ? values : values.slice(0, slash);
      const vertical = slash === -1 ? horizontal : values.slice(slash + 1);
      const corners = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
      const h = [horizontal[0], horizontal[1] ?? horizontal[0], horizontal[2] ?? horizontal[0], horizontal[3] ?? horizontal[1] ?? horizontal[0]];
      const v = [vertical[0], vertical[1] ?? vertical[0], vertical[2] ?? vertical[0], vertical[3] ?? vertical[1] ?? vertical[0]];
      corners.forEach((corner, index) => output.push({ ...declaration, property: `border-${corner}-radius`, value: h[index] === v[index] ? h[index] : `${h[index]} ${v[index]}` }));
    } else if (declaration.property.startsWith('border') && !declaration.property.includes('radius')) {
      const parts = declaration.value.split(/\s+/);
      const width = parts.find((part) => /^(thin|medium|thick|(?:\d*\.?\d+)(?:px|em|rem|%)?)$/.test(part)) || 'medium';
      const style = parts.find((part) => ['none', 'hidden', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset'].includes(part)) || 'none';
      const color = parts.find((part) => part !== width && part !== style) || 'currentcolor';
      const sideMatch = /^border-(top|right|bottom|left)$/.exec(declaration.property);
      const sides = sideMatch ? [sideMatch[1]] : ['top', 'right', 'bottom', 'left'];
      for (const side of sides) {
        for (const suffix of ['width', 'style', 'color']) output.push({ ...declaration, property: `border-${side}-${suffix}`, value: { width, style, color }[suffix] });
      }
    } else if (declaration.property === 'background') {
      for (const expanded of expandBackground(declaration.value)) output.push({ ...declaration, property: expanded.property, value: expanded.value });
    } else if (declaration.property === 'margin' || declaration.property === 'padding') {
      const values = splitTopLevel(declaration.value, /\s+/).filter(Boolean);
      const sides = ['top', 'right', 'bottom', 'left'];
      const normalized = [values[0], values[1] ?? values[0], values[2] ?? values[0], values[3] ?? values[1] ?? values[0]];
      normalized.forEach((value, index) => output.push({ ...declaration, property: `${declaration.property}-${sides[index]}`, value }));
    } else if (declaration.property === 'margin-inline' || declaration.property === 'padding-inline' || declaration.property === 'inset-inline') {
      const values = splitSpaceTopLevel(declaration.value);
      const prefix = declaration.property.replace('-inline', '');
      const sides = prefix === 'inset' ? ['left', 'right'] : ['left', 'right'];
      output.push({ ...declaration, property: `${prefix}-${sides[0]}`, value: values[0] });
      output.push({ ...declaration, property: `${prefix}-${sides[1]}`, value: values[1] || values[0] });
    } else if (declaration.property === 'margin-block' || declaration.property === 'padding-block' || declaration.property === 'inset-block') {
      const values = splitSpaceTopLevel(declaration.value);
      const prefix = declaration.property.replace('-block', '');
      const sides = prefix === 'inset' ? ['top', 'bottom'] : ['top', 'bottom'];
      output.push({ ...declaration, property: `${prefix}-${sides[0]}`, value: values[0] });
      output.push({ ...declaration, property: `${prefix}-${sides[1]}`, value: values[1] || values[0] });
    } else if (declaration.property === 'list-style') {
      const type = splitSpaceTopLevel(declaration.value).find((value) => !value.startsWith('url(') && !['inside', 'outside'].includes(value)) || 'disc';
      const position = splitSpaceTopLevel(declaration.value).find((value) => ['inside', 'outside'].includes(value)) || 'outside';
      const image = splitSpaceTopLevel(declaration.value).find((value) => value.startsWith('url(')) || 'none';
      output.push({ ...declaration, property: 'list-style-type', value: type });
      output.push({ ...declaration, property: 'list-style-position', value: position });
      output.push({ ...declaration, property: 'list-style-image', value: image });
    } else if (declaration.property === 'transition') {
      const parts = splitTopLevel(declaration.value).map((part) => part.trim()).filter(Boolean);
      const properties = [];
      const durations = [];
      const delays = [];
      const timings = [];
      for (const part of parts) {
        const tokens = splitSpaceTopLevel(part);
        const times = tokens.filter((token) => /^[\d.]+m?s$/.test(token));
        const property = tokens.find((token) => !/^[\d.]+m?s$/.test(token) && !/^(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end)$/.test(token)) || 'all';
        const timing = tokens.find((token) => /^(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end)$/.test(token)) || 'ease';
        properties.push(property);
        durations.push(times[0] || '0s');
        delays.push(times[1] || '0s');
        timings.push(timing);
      }
      output.push({ ...declaration, property: 'transition-property', value: properties.join(', ') });
      output.push({ ...declaration, property: 'transition-duration', value: durations.join(', ') });
      output.push({ ...declaration, property: 'transition-delay', value: delays.join(', ') });
      output.push({ ...declaration, property: 'transition-timing-function', value: timings.join(', ') });
    } else if (declaration.property === 'inset') {
      const values = splitSpaceTopLevel(declaration.value);
      const sides = ['top', 'right', 'bottom', 'left'];
      const normalized = [values[0], values[1] ?? values[0], values[2] ?? values[0], values[3] ?? values[1] ?? values[0]];
      normalized.forEach((value, index) => output.push({ ...declaration, property: sides[index], value }));
    } else if (declaration.property === 'overflow') {
      const values = splitSpaceTopLevel(declaration.value);
      output.push({ ...declaration, property: 'overflow-x', value: values[0] || 'visible' });
      output.push({ ...declaration, property: 'overflow-y', value: values[1] || values[0] || 'visible' });
    } else if (declaration.property === 'gap') {
      const values = splitSpaceTopLevel(declaration.value);
      output.push({ ...declaration, property: 'row-gap', value: values[0] || 'normal' });
      output.push({ ...declaration, property: 'column-gap', value: values[1] || values[0] || 'normal' });
    } else if (declaration.property === 'place-items' || declaration.property === 'place-content' || declaration.property === 'place-self') {
      const values = splitTopLevel(declaration.value, /\s+/).filter(Boolean);
      const prefix = declaration.property.slice(0, 'place-'.length);
      output.push({ ...declaration, property: `align-${prefix}`, value: values[0] || 'center' });
      output.push({ ...declaration, property: `justify-${prefix}`, value: values[1] || values[0] || 'center' });
    } else output.push(declaration);
  }
  return output;
}

function parseFontShorthand(value) {
  const sizeMatch = /((?:\d*\.?\d+)(?:px|rem|em|%|pt))\s*\/\s*([^\s]+)\s+(.+)$/.exec(value) || /((?:\d*\.?\d+)(?:px|rem|em|%|pt))\s+(.+)$/.exec(value);
  if (!sizeMatch) return { font: value };
  const result = { 'font-size': sizeMatch[1] };
  if (sizeMatch[2] && /^\d/.test(sizeMatch[2])) result['line-height'] = sizeMatch[2];
  const family = sizeMatch.at(-1);
  result['font-family'] = family;
  const style = /italic|oblique/i.test(value) ? 'italic' : null;
  const weight = /\b(?:100|200|300|400|500|600|700|800|900|bold|normal)\b/i.exec(value)?.[0];
  if (style) result['font-style'] = style;
  if (weight) result['font-weight'] = weight;
  return result;
}

function expandBackground(value) {
  if (/gradient\(/.test(value)) return [{ property: 'background-image', value }];
  if (/url\(/.test(value)) return [{ property: 'background-image', value }];
  return [{ property: 'background-color', value }];
}
