#!/usr/bin/env node
import ts from 'typescript';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = path.join(root, 'docs/js-fidelity/core-bootstrap-census.json');
const rel = file => path.relative(root, file).replaceAll(path.sep, '/');
const parse = (file, text) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const lineAt = (sf, node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
const sourceText = async file => readFile(path.join(root, file), 'utf8');
const outsideCoreGuestScope = /^(?:Canvas|OffscreenCanvas|Image|ImageBitmap|Path2D|Audio|Analyser|Gain|Oscillator|OfflineAudio|MediaSource|SourceBuffer|TextTrack|FontFace|WebGL|WebGPU)/;

function findVariableArray(sf, name) {
  let result;
  const visit = node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) {
      let value = node.initializer;
      while (value && (ts.isAsExpression(value) || ts.isParenthesizedExpression(value))) value = value.expression;
      if (value && ts.isCallExpression(value) && ts.isPropertyAccessExpression(value.expression)) value = value.expression.expression;
      if (value && ts.isArrayLiteralExpression(value)) result = value;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return result;
}

function findMethod(sf, name) {
  let result;
  const visit = node => {
    if (ts.isMethodDeclaration(node) && node.name?.getText(sf) === name) result = node;
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return result;
}

function findNode(rootNode, predicate) {
  let found = null;
  const visit = node => {
    if (!found && predicate(node)) { found = node; return; }
    if (!found) ts.forEachChild(node, visit);
  };
  visit(rootNode);
  return found;
}

function findVariable(sf, name) {
  let result;
  const visit = node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) result = node;
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return result;
}

function ownerRange(sf, file, node, owner) {
  return { path: file, startLine: lineAt(sf, node), endLine: sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1, owner };
}

function guestSourceRange(sf, file, node, owner) {
  const range = ownerRange(sf, file, node, owner);
  range.guestContentStartLine = sf.getLineAndCharacterOfPosition(Math.min(node.getEnd(), node.getStart(sf) + 1)).line + 1;
  range.mapping = ts.isTemplateExpression(node) || ts.isNoSubstitutionTemplateLiteral(node) ? 'template-literal-physical-lines' : 'string-literal-owner-range';
  return range;
}

function staticText(node, sf) {
  if (!node) return undefined;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return undefined;
}

function arrayLiteralValues(node, sf) {
  let current = node;
  while (current && (ts.isAsExpression(current) || ts.isParenthesizedExpression(current) || ts.isTypeAssertionExpression(current))) current = current.expression;
  if (!current || !ts.isArrayLiteralExpression(current)) return [];
  return current.elements.map(item => staticText(item, sf)).filter(value => value !== undefined);
}

function finiteMemberNamesForLoop(node, sf) {
  let expression = node;
  while (expression && (ts.isAsExpression(expression) || ts.isParenthesizedExpression(expression) || ts.isTypeAssertionExpression(expression))) expression = expression.expression;
  if (expression && ts.isCallExpression(expression) && ts.isPropertyAccessExpression(expression.expression) && expression.expression.name.text === 'entries' && expression.arguments[0] && ts.isObjectLiteralExpression(expression.arguments[0])) {
    return expression.arguments[0].properties.map(property => property.name ? staticText(property.name, sf) ?? property.name.getText(sf).replace(/^['"]|['"]$/g, '') : null).filter(Boolean);
  }
  if (expression && ts.isArrayLiteralExpression(expression)) {
    return expression.elements.map(item => {
      if (ts.isStringLiteral(item) || ts.isNoSubstitutionTemplateLiteral(item)) return item.text;
      if (ts.isArrayLiteralExpression(item) && item.elements[0] && (ts.isStringLiteral(item.elements[0]) || ts.isNoSubstitutionTemplateLiteral(item.elements[0]))) return item.elements[0].text;
      return null;
    }).filter(Boolean);
  }
  return [];
}

function propertyChain(node, sf) {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return `${propertyChain(node.expression, sf)}.${node.name.text}`;
  if (ts.isCallExpression(node)) return `${propertyChain(node.expression, sf)}()`;
  if (ts.isElementAccessExpression(node) && node.argumentExpression) return `${propertyChain(node.expression, sf)}[${node.argumentExpression.getText(sf)}]`;
  return node.getText(sf);
}

function enclosingMethod(node, sf) {
  for (let current = node.parent; current; current = current.parent) {
    if ((ts.isMethodDeclaration(current) || ts.isFunctionDeclaration(current)) && current.name) return current.name.getText(sf);
  }
  return '<module>';
}

function branchConditions(node, sf) {
  const conditions = [];
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isIfStatement(current)) {
      let expression = current.expression;
      let polarity = true;
      if (ts.isPrefixUnaryExpression(expression) && expression.operator === ts.SyntaxKind.ExclamationToken) {
        expression = expression.operand;
        polarity = false;
      }
      if (current.elseStatement && node.getStart(sf) >= current.elseStatement.getStart(sf)) polarity = !polarity;
      conditions.unshift({ expression: expression.getText(sf), polarity, kind: 'if' });
    }
    if (ts.isConditionalExpression(current)) {
      const inFalse = node.getStart(sf) >= current.whenFalse.getStart(sf);
      conditions.unshift({ expression: current.condition.getText(sf), polarity: !inFalse, kind: 'conditional' });
    }
  }
  return conditions;
}

function hasCondition(conditions, needle, polarity = true) {
  return conditions.some(condition => condition.polarity === polarity && condition.expression.includes(needle));
}

function callbackConversions(callback, sf) {
  if (!callback || (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback))) return { argumentConversions: [], returnConversions: [], throws: false, catches: false, hostCalls: [] };
  const argumentConversions = new Set();
  const returnConversions = new Set();
  const hostCalls = new Set();
  let throws = false;
  let catches = false;
  const visit = node => {
    if (ts.isThrowStatement(node)) throws = true;
    if (ts.isTryStatement(node) && node.catchClause) catches = true;
    if (ts.isCallExpression(node)) {
      const chain = propertyChain(node.expression, sf);
      if (/^(?:ctx|this|node|document|storage|backend|this\.engine)(?:\.|\[)/.test(chain)) hostCalls.add(chain);
      if (/^(?:ctx|this)\.(?:getString|getNumber|getArrayBuffer|getProp|typeof|newString|newNumber|newArrayBuffer|newObject|newArray|unwrapResult|callFunction|setProp|defineProp)$/.test(chain)
          || /^this\.(?:nodeFromWrapper|wrapNode|wrapNodeList|formatValue|toBoolean|onError|engine\.[\w$]+)$/.test(chain)) {
        if (node.getStart(sf) < callback.body.getStart(sf)) return;
        if (node.parent && ts.isReturnStatement(node.parent)) returnConversions.add(chain);
        else argumentConversions.add(chain);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(callback.body);
  return { argumentConversions: [...argumentConversions].sort(), returnConversions: [...returnConversions].sort(), throws, catches, hostCalls: [...hostCalls].sort() };
}

function extractWebCallbackRoutes(sf, file) {
  const calls = [];
  const registrations = [];
  const visit = node => {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      const callName = ts.isPropertyAccessExpression(expr) ? expr.name.text : ts.isIdentifier(expr) ? expr.text : '';
      if (['setProp', 'setPropD', 'defineProp'].includes(callName) && node.arguments.length >= 2) {
        const target = node.arguments[0].getText(sf);
        const key = staticText(node.arguments[1], sf) ?? node.arguments[1].getText(sf);
        registrations.push({ node, callName, target, key, method: enclosingMethod(node, sf), conditions: branchConditions(node, sf) });
      }
      if (callName === 'newFunction' && node.arguments.length >= 2) {
        const name = staticText(node.arguments[0], sf) ?? node.arguments[0].getText(sf);
        const callback = node.arguments[1];
        calls.push({ node, name, callback, method: enclosingMethod(node, sf), conditions: branchConditions(node, sf) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return calls.map((entry, index) => {
    let parentRegistration;
    for (let current = entry.node.parent; current; current = current.parent) {
      const found = registrations.find(item => item.node === current);
      if (found) { parentRegistration = found; break; }
      if (current === entry.node.parent?.parent && ts.isVariableDeclaration(current)) break;
      if (current === entry.node.parent?.parent && ts.isExpressionStatement(current)) break;
    }
    let alias;
    if (!parentRegistration && ts.isVariableDeclaration(entry.node.parent) && ts.isIdentifier(entry.node.parent.name)) {
      alias = entry.node.parent.name.text;
      const aliasUse = registrations.find(item => item.method === entry.method && item.node.arguments.slice(2).some(arg => {
        let has = false;
        const scan = n => { if (ts.isIdentifier(n) && n.text === alias) has = true; ts.forEachChild(n, scan); };
        scan(arg); return has;
      }));
      if (aliasUse) parentRegistration = aliasUse;
    }
    const callbackText = entry.callback.getText(sf);
    const callbackNameLiteral = ts.isStringLiteral(entry.node.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(entry.node.arguments[0]);
    const helperName = !callbackNameLiteral && ts.isIdentifier(entry.node.arguments[0]) ? entry.node.arguments[0].text : null;
    const registration = parentRegistration ? {
      mechanism: parentRegistration.callName,
      target: parentRegistration.target,
      property: parentRegistration.key,
      sourceLine: lineAt(sf, parentRegistration.node),
      ownerMethod: parentRegistration.method,
      conditions: parentRegistration.conditions,
    } : {
      mechanism: alias ? 'callback-variable-no-property-registration-found' : 'callback-registration-not-statically-linked',
      target: null,
      property: alias ?? null,
      sourceLine: lineAt(sf, entry.node),
      ownerMethod: entry.method,
      conditions: entry.conditions,
    };
    return {
      id: `${file}:${lineAt(sf, entry.node)}:${entry.method}:${index + 1}`,
      callbackName: entry.name,
      callbackNameLiteral,
      callbackFactoryParameter: helperName,
      ownerMethod: entry.method,
      source: ownerRange(sf, file, entry.node, `${entry.method} QuickJS callback registration`),
      callbackRange: ownerRange(sf, file, entry.callback, `${entry.name} callback body`),
      callbackBody: callbackText,
      registration,
      classification: String(entry.name).startsWith('__') || String(registration.property ?? '').startsWith('__') || helperName ? 'internal-only' : 'guest-visible-callback',
      consumerContract: entry.name === '__auroraReportQueueMicrotaskError'
        ? { resolutionStatus: 'resolved-local', consumer: 'ScriptRuntime.onError', argumentConversion: 'ctx.dump(error)', returnConversion: 'ctx.undefined', errorPath: 'Aurora error reporting receives the dumped guest error with source queueMicrotask', lifecycle: 'Callback is retained by the guest closure in the active QuickJS context and runs only while that context pumps Promise jobs.' }
        : { resolutionStatus: 'unresolved', reason: 'Host-call chains are identified, but terminal engine/service consumer contracts, conversion boundaries, and error/lifecycle behavior have not been source-linked end-to-end.' },
      ...callbackConversions(entry.callback, sf),
    };
  });
}

function sourceMemberKind(member) {
  if (ts.isConstructorDeclaration(member)) return 'constructor';
  if (ts.isGetAccessor(member)) return 'accessor-get';
  if (ts.isSetAccessor(member)) return 'accessor-set';
  if (ts.isMethodDeclaration(member)) return 'method';
  if (ts.isPropertyDeclaration(member)) return 'property';
  return 'other';
}

function extractGuestClassDeclarations(code, file, sourceRange, sourceLabel) {
  const guest = ts.createSourceFile(`${file}.guest.js`, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (guest.parseDiagnostics.length) return { source: sourceLabel, sourceRange, parseDiagnostics: guest.parseDiagnostics.map(item => ts.flattenDiagnosticMessageText(item.messageText, '\n')), classes: [], globals: [], objectPrototypeMembers: [] };
  const classes = [];
  const globals = [];
  const objectPrototypeMembers = [];
  const descriptorTables = [];
  const objectFactoryMethods = [];
  const proxyRules = [];
  const exposedLocalAliases = new Map();
  const collectAliases = node => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(node.left) && node.left.expression.getText(guest) === 'globalThis' && ts.isIdentifier(node.right)) exposedLocalAliases.set(node.right.text, node.left.name.text);
    ts.forEachChild(node, collectAliases);
  };
  collectAliases(guest);
  const visit = node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && exposedLocalAliases.has(node.name.text) && node.initializer && ts.isCallExpression(node.initializer) && ts.isPropertyAccessExpression(node.initializer.expression) && node.initializer.expression.name.text === 'freeze' && node.initializer.arguments[0] && ts.isObjectLiteralExpression(node.initializer.arguments[0])) {
      for (const property of node.initializer.arguments[0].properties) {
        const name = property.name ? staticText(property.name, guest) ?? property.name.getText(guest).replace(/^['"]|['"]$/g, '') : null;
        if (name) objectPrototypeMembers.push({ owner: exposedLocalAliases.get(node.name.text), member: name, mechanism: 'Object.freeze global constant table', line: guest.getLineAndCharacterOfPosition(property.getStart(guest)).line + 1, constant: true });
      }
    }
    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      const name = node.name?.text ?? '<anonymous>';
      const extendsClause = node.heritageClauses?.find(item => item.token === ts.SyntaxKind.ExtendsKeyword)?.types?.[0]?.getText(guest) ?? null;
      const members = node.members.map(member => ({
        name: member.name ? member.name.getText(guest).replace(/^['"]|['"]$/g, '') : (ts.isConstructorDeclaration(member) ? 'constructor' : '<computed>'),
        kind: sourceMemberKind(member),
        static: !!member.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.StaticKeyword),
        visibility: member.name?.getText(guest).replace(/^['"]|['"]$/g, '').startsWith('#') ? 'private-field' : 'guest-public-candidate',
        range: [guest.getLineAndCharacterOfPosition(member.getStart(guest)).line + 1, guest.getLineAndCharacterOfPosition(member.getEnd()).line + 1],
      }));
      const constructor = node.members.find(ts.isConstructorDeclaration);
      const instanceAssignments = [];
      const dynamicRules = [];
      if (constructor?.body) {
        const scanConstructor = current => {
          if (ts.isBinaryExpression(current) && current.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(current.left) && current.left.expression.getText(guest) === 'this') {
            instanceAssignments.push({ name: current.left.name.text, line: guest.getLineAndCharacterOfPosition(current.getStart(guest)).line + 1, visibility: current.left.name.text.startsWith('#') ? 'private-field' : 'guest-public-candidate' });
          }
          if (ts.isElementAccessExpression(current) && ts.isIdentifier(current.expression) && current.expression.text === 'this' && current.argumentExpression) {
            const loop = findAncestor(current, ts.isForOfStatement);
            const values = loop ? arrayLiteralValues(loop.expression, guest) : [];
            dynamicRules.push({ target: 'this[index]', expression: current.argumentExpression.getText(guest), finiteNames: values, sourceLine: guest.getLineAndCharacterOfPosition(current.getStart(guest)).line + 1, disposition: values.length ? 'finite-source-table' : 'dynamic-rule' });
          }
          ts.forEachChild(current, scanConstructor);
        };
        scanConstructor(constructor.body);
      }
      classes.push({ name, extends: extendsClause, range: [guest.getLineAndCharacterOfPosition(node.getStart(guest)).line + 1, guest.getLineAndCharacterOfPosition(node.getEnd()).line + 1], members, instanceAssignments, dynamicRules });
    }
    if (ts.isMethodDeclaration(node) && node.name && !findAncestor(node, n => ts.isClassDeclaration(n) || ts.isClassExpression(n))) {
      objectFactoryMethods.push({ name: node.name.getText(guest).replace(/^['"]|['"]$/g, ''), range: [guest.getLineAndCharacterOfPosition(node.getStart(guest)).line + 1, guest.getLineAndCharacterOfPosition(node.getEnd()).line + 1], owner: findAncestor(node, ts.isObjectLiteralExpression)?.getText(guest).slice(0, 80) ?? 'object literal' });
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = node.left;
      if (ts.isPropertyAccessExpression(left) && left.expression.getText(guest) === 'globalThis') globals.push({ name: left.name.text, value: node.right.getText(guest), line: guest.getLineAndCharacterOfPosition(node.getStart(guest)).line + 1 });
      if (ts.isPropertyAccessExpression(left) && left.name.text === 'prototype' && ts.isPropertyAccessExpression(node.left)) objectPrototypeMembers.push({ owner: left.expression.getText(guest), member: '<prototype-object>', line: guest.getLineAndCharacterOfPosition(node.getStart(guest)).line + 1 });
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'defineProperty' && node.arguments.length >= 3) {
      const targetExpression = node.arguments[0].getText(guest);
      const targetClass = findAncestor(node, item => ts.isClassDeclaration(item) || ts.isClassExpression(item));
      const target = targetExpression === 'this' && targetClass ? targetClass.name?.text ?? '<anonymous>' : targetExpression;
      const key = staticText(node.arguments[1], guest);
      if (key) objectPrototypeMembers.push({ owner: target, member: key, mechanism: 'Object.defineProperty', line: guest.getLineAndCharacterOfPosition(node.getStart(guest)).line + 1 });
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'defineProperties' && node.arguments.length >= 2 && ts.isObjectLiteralExpression(node.arguments[1])) {
      const targetExpression = node.arguments[0].getText(guest);
      const targetClass = findAncestor(node, item => ts.isClassDeclaration(item) || ts.isClassExpression(item));
      const target = targetExpression === 'this' && targetClass ? targetClass.name?.text ?? '<anonymous>' : targetExpression;
      for (const property of node.arguments[1].properties) {
        const key = property.name ? staticText(property.name, guest) ?? property.name.getText(guest).replace(/^['"]|['"]$/g, '') : null;
        if (!key) continue;
        descriptorTables.push({ owner: target, member: key, mechanism: 'Object.defineProperties', line: guest.getLineAndCharacterOfPosition(property.getStart(guest)).line + 1, descriptor: property.initializer?.getText(guest) ?? property.getText(guest) });
      }
    }
    if (ts.isNewExpression(node) && node.expression.getText(guest) === 'Proxy' && node.arguments?.[1] && ts.isObjectLiteralExpression(node.arguments[1])) {
      proxyRules.push({ owner: findAncestor(node, ts.isMethodDeclaration)?.name?.getText(guest) ?? findAncestor(node, ts.isArrowFunction)?.getText(guest).slice(0, 50) ?? sourceLabel, traps: node.arguments[1].properties.map(item => item.name ? staticText(item.name, guest) ?? item.name.getText(guest) : '<computed>'), sourceLine: guest.getLineAndCharacterOfPosition(node.getStart(guest)).line + 1, target: node.arguments[0]?.getText(guest) ?? null });
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'assign' && node.arguments[0]?.getText(guest) === 'globalThis' && node.arguments[1] && ts.isObjectLiteralExpression(node.arguments[1])) {
      for (const property of node.arguments[1].properties) {
        const name = property.name ? staticText(property.name, guest) ?? property.name.getText(guest).replace(/^['"]|['"]$/g, '') : null;
        if (name) globals.push({ name, value: property.initializer?.getText(guest) ?? property.getText(guest), line: guest.getLineAndCharacterOfPosition(property.getStart(guest)).line + 1, mechanism: 'Object.assign(globalThis)' });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(guest);
  return { source: sourceLabel, sourceRange, parseDiagnostics: [], classes, globals, objectPrototypeMembers, descriptorTables, objectFactoryMethods, proxyRules };
}

function templateSource(node) {
  return node?.rawText ?? node?.text ?? '';
}

function findAncestor(node, predicate) {
  for (let current = node.parent; current; current = current.parent) if (predicate(current)) return current;
  return null;
}

function extractRuntimeGuestSources(sf, file) {
  const sources = [];
  const add = (node, label, kind) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      sources.push(extractGuestClassDeclarations(templateSource(node), file, guestSourceRange(sf, file, node, label), label));
    } else if (ts.isTemplateExpression(node) && node.templateSpans.length === 0) {
    sources.push(extractGuestClassDeclarations(templateSource(node.head), file, guestSourceRange(sf, file, node, label), label));
    }
  };
  const directVariables = new Set();
  const visit = node => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ['evalScript', 'evalCode'].includes(node.expression.name.text) && node.arguments[0]) {
      add(node.arguments[0], `${enclosingMethod(node, sf)} embedded guest source`, node.expression.name.text);
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'guestSource' && node.initializer) {
      directVariables.add(node.name.text);
      add(node.initializer, 'installGlobals guestSource assembled template', 'assembled-template');
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return sources;
}

function extractWebMemberRegistrations(sf, file) {
  const ownerMethods = new Set(['wrapNodeList', 'wrapNode', 'defineNodeProperties', 'rectToJs', 'defineEventMethods', 'engineEventToJs', 'installGlobals', 'fireMediaQueryChanges', 'dispatchWindowEvent', 'wrapComputedStyle']);
  const result = [];
  const add = (node, owner, memberNode, kind, mechanism, ownerExpression, extra = {}) => {
    const member = staticText(memberNode, sf);
    const dynamicMember = member ?? memberNode?.getText(sf) ?? null;
    if (!dynamicMember || String(dynamicMember).startsWith('__')) return;
    const conditions = branchConditions(node, sf);
    let apiInterface = 'UnknownGuestOwner';
    if (extra.helper === 'clMethod' || ownerExpression === 'classListTarget') apiInterface = 'DOMTokenList';
    else if (extra.helper === 'styleMethod' || ownerExpression === 'styleObj') apiInterface = 'CSSStyleDeclaration';
    else if (owner === 'defineNodeProperties') {
      apiInterface = hasCondition(conditions, "node.tagName === 'video'") || hasCondition(conditions, "node.tagName === 'audio'") ? 'HTMLMediaElement'
        : hasCondition(conditions, "node.tagName === 'track'") ? 'HTMLTrackElement'
        : hasCondition(conditions, "['input', 'textarea', 'select', 'option', 'button']") ? 'HTMLFormControlElement'
        : hasCondition(conditions, "['input', 'option']") ? 'HTMLFormControlElement'
        : hasCondition(conditions, "node.tagName === 'img'") ? 'HTMLImageElement'
        : hasCondition(conditions, 'isDocument') ? 'Document'
        : hasCondition(conditions, 'isDocument', false) ? 'Node'
        : hasCondition(conditions, 'isElement') || hasCondition(conditions, 'nodeType === 1') ? 'Element' : 'Node';
    } else if (owner === 'defineEventMethods') apiInterface = 'EventTarget';
    else if (owner === 'engineEventToJs') apiInterface = 'Event';
    else if (owner === 'wrapNodeList') apiInterface = 'NodeList';
    else if (owner === 'rectToJs') apiInterface = 'DOMRect';
    else if (extra.helper === 'styleMethod' || owner === 'wrapComputedStyle') apiInterface = 'CSSStyleDeclaration';
    else if (owner === 'installGlobals') {
      apiInterface = ({ global: 'GlobalThis', globalThis: 'GlobalThis', loc: 'Location', nav: 'Navigator', consoleObj: 'Console', storage: 'Storage', mq: 'MediaQueryList', perf: 'Performance', h: 'History', doc: 'Document' })[ownerExpression] ?? (ownerExpression.includes('wrapNode') ? 'Document' : ownerExpression === 'css' ? 'CSS' : 'UnknownGuestOwner');
    } else if (owner === 'fireMediaQueryChanges') apiInterface = 'MediaQueryList';
    const installationOwner = owner === 'defineNodeProperties' && ['querySelector', 'querySelectorAll'].includes(dynamicMember)
      ? hasCondition(conditions, 'isDocument') ? 'Document' : hasCondition(conditions, 'isElement') ? 'Element' : null
      : null;
    if (installationOwner) apiInterface = 'ParentNode';
    result.push({
      sourceId: `${file}:${lineAt(sf, node)}:${owner}:${mechanism}:${String(dynamicMember)}`,
      owner,
      apiInterface,
      ...(installationOwner ? { installationOwner, contractKind: 'shared-mixin-member' } : {}),
      member: dynamicMember,
      kind,
      mechanism,
      ownerExpression,
      path: file,
      sourceRange: [lineAt(sf, node), sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1],
      conditions,
      publicClassification: String(dynamicMember).startsWith('__') || String(dynamicMember).startsWith('#') ? 'internal-only' : 'public-member-candidate',
      ...extra,
    });
  };
  const visit = node => {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      const callName = ts.isPropertyAccessExpression(expr) ? expr.name.text : ts.isIdentifier(expr) ? expr.text : '';
      const methodOwner = enclosingMethod(node, sf);
      if (ownerMethods.has(methodOwner)) {
        if (['method', 'def', 'refProp', 'clMethod', 'styleMethod'].includes(callName) && node.arguments.length) {
          const kind = callName === 'method' || callName === 'clMethod' || callName === 'styleMethod' ? 'method' : 'accessor';
          const table = node.arguments[0] && ts.isIdentifier(node.arguments[0]) ? node.arguments[0].text : null;
          const loop = findAncestor(node, ts.isForOfStatement);
          const finiteNames = loop ? finiteMemberNamesForLoop(loop.expression, sf) : [];
          const helperTarget = callName === 'clMethod' ? 'classListTarget' : callName === 'styleMethod' ? 'styleObj' : 'obj';
          add(node, methodOwner, node.arguments[0], kind, `${callName}-helper`, helperTarget, { dynamic: !ts.isStringLiteral(node.arguments[0]) && !ts.isNoSubstitutionTemplateLiteral(node.arguments[0]), dynamicTableVariable: table, finiteNames, helper: callName });
        }
        if (['setProp', 'setPropD', 'defineProp'].includes(callName) && node.arguments.length >= 2) {
          const ownerExpression = node.arguments[0].getText(sf);
          const memberNode = node.arguments[1];
          if (ownerExpression === 'obj' || ownerExpression === 'global' || ownerExpression === 'loc' || ownerExpression === 'nav' || ownerExpression === 'storage' || ownerExpression === 'perf' || ownerExpression === 'mq' || ownerExpression === 'h' || ownerExpression === 'this.wrapNode(this.engine.document)') {
            let descriptor = null;
            if (callName === 'defineProp' && node.arguments[2] && ts.isObjectLiteralExpression(node.arguments[2])) descriptor = node.arguments[2].properties.map(prop => ts.isPropertyAssignment(prop) || ts.isMethodDeclaration(prop) ? staticText(prop.name, sf) ?? prop.name.getText(sf) : prop.getText(sf));
            const innerFunction = node.arguments.slice(2).some(arg => arg.getText(sf).includes('newFunction'));
            const dynamic = !staticText(memberNode, sf);
            const loop = findAncestor(node, ts.isForOfStatement);
            const finiteNames = loop ? finiteMemberNamesForLoop(loop.expression, sf) : [];
            if (!dynamic || finiteNames.length) add(node, methodOwner, memberNode, callName === 'defineProp' ? 'accessor-or-property' : innerFunction ? 'method' : 'property', callName, ownerExpression, { dynamic, finiteNames, descriptorKeys: descriptor });
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return result;
}

function sourceMemberInventoryKey(owner, member, kind) {
  const normalized = owner.toLowerCase();
  if (owner === 'GlobalThis') return `global.${member}`;
  const aliases = {
    EventTarget: 'events.eventtarget', Event: 'events.event',
    Node: 'dom.node', Element: 'dom.element', Document: 'dom.document',
    NodeIterator: 'dom.nodeiterator', TreeWalker: 'dom.treewalker',
    Range: 'cssom.range', Selection: 'cssom.selection',
    CSSStyleDeclaration: 'cssom.cssstyledeclaration', Storage: 'network.storage',
  };
  const prefix = aliases[owner] ?? null;
  return prefix ? `${prefix}.${member}` : `${normalized}.${member}`;
}

function extractWebGuestBindings(sources) {
  const bindings = [];
  const inheritance = [];
  const dynamicRules = [];
  const globalRegistrations = [];
  const objectFactoryMethods = [];
  const proxyRules = [];
  for (const source of sources) {
    const sourceLocator = guestRange => {
      const range = Array.isArray(guestRange) ? guestRange : null;
      const contentStart = source.sourceRange.guestContentStartLine;
      return { path: source.sourceRange.path, owner: source.sourceRange.owner, ownerRange: [source.sourceRange.startLine, source.sourceRange.endLine], guestRange: range, ...(range && Number.isInteger(contentStart) ? { repositoryRange: [contentStart + range[0] - 1, contentStart + range[1] - 1] } : {}), mapping: source.sourceRange.mapping ?? 'owner-qualified-source-scope' };
    };
    objectFactoryMethods.push(...(source.objectFactoryMethods ?? []).map(item => ({ ...item, source: source.source })));
    proxyRules.push(...(source.proxyRules ?? []).map(item => ({ ...item, source: source.source })));
    for (const cls of source.classes ?? []) {
      inheritance.push({ interface: cls.name, extends: cls.extends, source: source.source, range: cls.range });
      if (cls.name !== '<anonymous>') globalRegistrations.push(...(source.globals ?? []).filter(item => item.value === cls.name).map(item => ({ name: item.name, source: source.source, guestLine: item.line, sourceLocator: sourceLocator([item.line, item.line]), kind: item.mechanism ?? 'globalThis-assignment', visibility: item.name.startsWith('__aurora') ? 'internal-temporary-bootstrap-helper' : 'public-global-candidate' })));
      for (const member of cls.members ?? []) {
        if (member.kind === 'constructor' || member.name === '<computed>') continue;
        bindings.push({ interface: cls.name, member: member.name, kind: member.kind, static: member.static, visibility: member.visibility, source: source.source, sourceLocator: sourceLocator(member.range), guestRange: member.range, installation: 'class declaration / prototype installation' });
      }
      for (const field of cls.instanceAssignments ?? []) bindings.push({ interface: cls.name, member: field.name, kind: 'property', static: false, visibility: field.visibility, source: source.source, sourceLocator: sourceLocator([field.line, field.line]), guestRange: [field.line, field.line], installation: 'constructor instance assignment' });
      for (const rule of cls.dynamicRules ?? []) dynamicRules.push({ interface: cls.name, source: source.source, ...rule });
    }
    for (const descriptor of source.descriptorTables ?? []) {
      const ownerRaw = descriptor.owner.replace(/\.prototype$/, '').replace(/^.*\./, '');
      const owner = ({ doc: 'Document', globalThis: 'GlobalThis' })[ownerRaw] ?? ownerRaw;
      bindings.push({ interface: owner, member: descriptor.member, kind: /get\s*:/.test(descriptor.descriptor) || /set\s*:/.test(descriptor.descriptor) ? 'accessor' : 'property', static: !descriptor.owner.endsWith('.prototype'), visibility: descriptor.member.startsWith('#') ? 'private-field' : 'guest-public-candidate', source: source.source, sourceLocator: sourceLocator([descriptor.line, descriptor.line]), guestRange: [descriptor.line, descriptor.line], installation: descriptor.mechanism });
    }
    for (const member of source.objectPrototypeMembers ?? []) {
      const ownerRaw = member.owner.replace(/\.prototype$/, '').replace(/^.*\./, '');
      const owner = ({ doc: 'Document', globalThis: 'GlobalThis' })[ownerRaw] ?? ownerRaw;
      if (member.member === '<prototype-object>') continue;
      bindings.push({ interface: owner, member: member.member, kind: member.constant ? 'constant' : 'property', static: !member.owner.endsWith('.prototype'), visibility: member.member.startsWith('#') ? 'private-field' : 'guest-public-candidate', source: source.source, sourceLocator: sourceLocator([member.line, member.line]), guestRange: [member.line, member.line], installation: member.mechanism });
    }
    for (const global of source.globals ?? []) if (!globalRegistrations.some(item => item.name === global.name && item.source === source.source && item.guestLine === global.line)) globalRegistrations.push({ name: global.name, source: source.source, guestLine: global.line, kind: global.mechanism ?? 'globalThis-assignment', visibility: global.name.startsWith('__aurora') ? 'internal-temporary-bootstrap-helper' : 'public-global-candidate' });
  }
  return { bindings, inheritance, dynamicRules, globalRegistrations, objectFactoryMethods, proxyRules };
}

function reconcileWebInventory(evidence, inventory) {
  if (!inventory?.members) return { candidateMembers: 0, missingInventoryRows: [], sourcePresentButWebAbsent: [], ownerAmbiguities: [], unexpectedInventoryRows: [] };
  const guest = extractWebGuestBindings(evidence.webGuestSources);
  const candidates = [];
  const internalMemberRationales = new Map([
    ['Event.__auroraStopped', 'Internal event-dispatch flag read and written by the host event bridge.'],
    ['Event.__auroraImmediateStopped', 'Internal event-dispatch flag read and written by the host event bridge.'],
    ['MutationObserver._auroraId', 'Private observer handle used only to address the native observer registry.'],
    ['Headers._map', 'Private backing map used by the Headers wrapper implementation.'],
    ['Response._bytes', 'Private response byte backing storage used by Response methods.'],
    ['Response._body', 'Private response body bookkeeping used by Response methods.'],
    ['XMLHttpRequest._fire', 'Private event dispatch helper used by XMLHttpRequest methods.'],
    ['XMLHttpRequest._setState', 'Private ready-state transition helper used by XMLHttpRequest methods.'],
    ...['_method','_url','_async','_sendFlag','_generation','_requestHeaders','_responseHeaders','_listeners','_timeoutTimer','_overrideMime'].map(member => [`XMLHttpRequest.${member}`, 'Private XMLHttpRequest transport and lifecycle state.']),
    ['Range._validate', 'Private validation helper called by public Range operations.'],
    ['Range._fullyContains', 'Private range containment helper called by public Range operations.'],
    ['Range._intersectsNode', 'Private range intersection helper called by public Range operations.'],
    ['TreeWalker._child', 'Guest-visible internal traversal helper; retained as an explicit nonstandard inventory row.'],
    ['TreeWalker._sibling', 'Guest-visible internal traversal helper; retained as an explicit nonstandard inventory row.'],
  ]);
  const internalDispositions = [];
  const inheritedContractOwner = (owner, member) => {
    if (owner === 'Element' && ['cloneNode', 'getRootNode'].includes(member)) return 'Node';
    if (owner === 'Element' && ['append', 'prepend', 'replaceChildren', 'querySelector', 'querySelectorAll'].includes(member)) return 'ParentNode';
    if (owner === 'Element' && ['remove', 'replaceWith'].includes(member)) return 'ChildNode';
    if (owner === 'Document' && member === 'nodeName') return 'Node';
    if (owner === 'Element' && member === 'nodeName') return 'Node';
    if (owner === 'XMLHttpRequest' && ['addEventListener', 'removeEventListener'].includes(member)) return 'EventTarget';
    if (owner === 'MediaQueryList' && ['addEventListener', 'removeEventListener'].includes(member)) return 'EventTarget';
    return owner;
  };
  for (const binding of [...evidence.webMemberRegistrations, ...guest.bindings]) {
    if (binding.publicClassification === 'internal-only' || binding.visibility === 'internal-helper' || binding.visibility === 'private-field') continue;
    const names = binding.finiteNames?.length ? binding.finiteNames : [binding.member];
    for (const member of names) {
      const sourceOwner = binding.apiInterface ?? binding.interface;
      const owner = inheritedContractOwner(sourceOwner, member);
    if (!owner || owner === 'UnknownGuestOwner' || owner === '<anonymous>') continue;
      const internalRationale = internalMemberRationales.get(`${sourceOwner}.${member}`) ?? internalMemberRationales.get(`${owner}.${member}`);
      const classification = internalRationale ? 'internal-only' : 'public-candidate';
      candidates.push({ owner, member, sourceOwner, kind: binding.kind, static: binding.static ?? false, classification, ...(internalRationale ? { dispositionRationale: internalRationale } : {}), source: binding.path ?? binding.sourceLocator ?? binding.source, sourceRange: binding.sourceRange ?? binding.guestRange, installation: binding.mechanism ?? binding.installation, ...(binding.installationOwner ? { installationOwner: binding.installationOwner } : sourceOwner !== owner ? { installationOwner: sourceOwner } : {}), ...(binding.contractKind ? { contractKind: binding.contractKind } : {}), conditions: binding.conditions ?? [] });
    }
  }
  for (const registration of evidence.webGlobals) {
    if (registration.name === 'globalThis' || registration.name.startsWith('__')) continue;
    candidates.push({ owner: 'GlobalThis', member: registration.name, kind: 'constructor-or-global', classification: 'public-candidate', source: registration.path, sourceRange: [registration.line, registration.line], installation: registration.mechanism, conditions: [] });
  }
  for (const item of guest.globalRegistrations) if (item.visibility !== 'internal-temporary-bootstrap-helper') candidates.push({ owner: 'GlobalThis', member: item.name, kind: 'constructor-or-global', classification: 'public-candidate', source: item.sourceLocator ?? item.source, sourceRange: [item.guestLine, item.guestLine], installation: item.kind, conditions: [] });
  const unique = new Map();
  for (const candidate of candidates) {
    const key = `${candidate.owner}\0${candidate.member}`;
    const prior = unique.get(key);
    if (prior) prior.sourceOccurrences.push(candidate);
    else unique.set(key, { ...candidate, sourceOccurrences: [candidate] });
  }
  const reconciled = [];
  const missingInventoryRows = [];
  const sourcePresentButWebAbsent = [];
  const ownerAmbiguities = [];
  for (const candidate of unique.values()) {
    const rows = inventory.members.filter(row => row.interface === candidate.owner && row.member === candidate.member);
    if (rows.length > 1) ownerAmbiguities.push({ owner: candidate.owner, member: candidate.member, ids: rows.map(row => row.id) });
    const row = rows[0];
    if (candidate.classification === 'internal-only') internalDispositions.push({ owner: candidate.owner, member: candidate.member, rationale: candidate.dispositionRationale, inventoryId: row?.id ?? null, sourceOccurrences: candidate.sourceOccurrences });
    if (!row) {
      if (candidate.classification !== 'internal-only') missingInventoryRows.push({ owner: candidate.owner, member: candidate.member, sourceOwner: candidate.sourceOwner, kind: candidate.kind, source: candidate.source, sourceRange: candidate.sourceRange, installation: candidate.installation, installationOwner: candidate.installationOwner ?? null, contractKind: candidate.contractKind ?? null });
    } else {
      reconciled.push({ owner: candidate.owner, member: candidate.member, id: row.id, webImplementation: row.web.implementation, occurrenceCount: candidate.sourceOccurrences.length });
      if (row.web.implementation === 'absent') sourcePresentButWebAbsent.push({ owner: candidate.owner, member: candidate.member, id: row.id, sourceOccurrences: candidate.sourceOccurrences });
    }
  }
  const auditedRanges = evidence.webOwnerScopes.filter(scope => scope.path === 'src/engine/js/runtime.ts').map(scope => scope);
  const webRowsInOwnedRanges = inventory.members.filter(row => {
    // CSSStyleDeclaration's finite CSS property universe is reconciled by the
    // dedicated generated-table audit, not by the wrapper-member census here.
    if (row.interface === 'CSSStyleDeclaration' && row.kind === 'accessor') return false;
    return (row.web.source ?? []).some(ref => ref.evidenceType !== 'absence-proof' && ref.path === 'src/engine/js/runtime.ts' && auditedRanges.some(scope => ref.line >= scope.startLine && ref.line <= scope.endLine));
  });
  const candidateKeys = new Set([...unique.values()].map(item => `${item.owner}\0${item.member}`));
  const unexpectedInventoryRows = webRowsInOwnedRanges.filter(row => !candidateKeys.has(`${row.interface}\0${row.member}`)).map(row => ({ id: row.id, owner: row.interface, member: row.member, source: row.web.source.filter(ref => ref.path === 'src/engine/js/runtime.ts') }));
  return {
    candidateMembers: unique.size,
    publicCandidateMembers: [...unique.values()].filter(item => item.classification !== 'internal-only').length,
    internalOnlyMemberDispositions: internalDispositions,
    sourceOccurrences: candidates.length,
    reconciledInventoryMembers: reconciled.length,
    missingInventoryRows,
    sourcePresentButWebAbsent,
    ownerAmbiguities,
    unexpectedInventoryRows,
    reconciled,
    inheritedInterfaces: guest.inheritance,
    dynamicRules: guest.dynamicRules,
    publicGlobalRegistrations: guest.globalRegistrations,
  };
}

function findRawTemplate(sf, name) {
  let result;
  const visit = node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer && ts.isTaggedTemplateExpression(node.initializer) && ts.isNoSubstitutionTemplateLiteral(node.initializer.template)) result = node.initializer.template;
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return result;
}

function extractGlobalRegistrations(text, file, sf, startLine = 1) {
  const registrations = [];
  const add = (name, mechanism, line, owner) => registrations.push({ name, mechanism, path: file, line: startLine + line - 1, owner });
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const match of line.matchAll(/\bglobalThis\.([A-Za-z_$][\w$]*)\s*=/g)) add(match[1], 'globalThis-assignment', i + 1, 'globalThis');
    for (const match of line.matchAll(/Object\.defineProperty\(\s*globalThis\s*,\s*['"]([^'"]+)['"]/g)) add(match[1], 'defineProperty', i + 1, 'globalThis');
    for (const match of line.matchAll(/Object\.assign\(\s*globalThis\s*,\s*\{([^}]*)\}/g)) {
      for (const key of match[1].trim().matchAll(/(?:^|,)\s*([A-Za-z_$][\w$]*)\s*(?=[:,}]|$)/g)) add(key[1], 'Object.assign', i + 1, 'globalThis');
    }
    // This HTML interface map is generated from an explicit, finite source table.
    if (line.includes('const htmlInterfaceTags = Object.freeze({')) {
      for (const key of line.matchAll(/\b(HTML[A-Za-z0-9_$]+)\s*:/g)) add(key[1], 'htmlInterfaceTags/Object.assign', i + 1, 'htmlInterfaceGlobals');
    }
  }
  return registrations;
}

export async function extractCoreSourceEvidence() {
  const androidFile = 'android/engine/guest-runtime.ts';
  const androidText = await sourceText(androidFile);
  const androidSf = parse(androidFile, androidText);
  const bootstrap = findVariableArray(androidSf, 'BOOTSTRAP');
  const intersectionSource = findRawTemplate(androidSf, 'INTERSECTION_OBSERVER_SOURCE');
  const dispatch = findMethod(androidSf, 'dispatch');
  if (!bootstrap || !dispatch?.body) throw new Error('Could not locate Android BOOTSTRAP or dispatch owner');

  const guestOps = new Map();
  const androidRpcOccurrences = [];
  const androidGlobals = [];
  for (const element of bootstrap.elements) {
    if (!ts.isStringLiteral(element) && !ts.isNoSubstitutionTemplateLiteral(element)) continue;
    const code = element.text;
    const sourceLine = lineAt(androidSf, element);
    for (const match of code.matchAll(/\bop\s*:\s*['"]([^'"]+)['"]/g)) {
      const op = match[1];
      const prior = guestOps.get(op);
      const entry = { operation: op, path: androidFile, sourceLine, sourceOwner: 'BOOTSTRAP embedded guest source', occurrence: match.index };
      androidRpcOccurrences.push(entry);
      if (prior) prior.occurrences.push({ path: androidFile, sourceLine, sourceOwner: 'BOOTSTRAP embedded guest source', occurrence: match.index });
      else guestOps.set(op, { ...entry, occurrences: [] });
    }
    androidGlobals.push(...extractGlobalRegistrations(code, androidFile, androidSf, sourceLine));
  }
  if (intersectionSource) {
    const sourceLine = lineAt(androidSf, intersectionSource);
    const code = intersectionSource.text;
    for (const match of code.matchAll(/\bop\s*:\s*['"]([^'"]+)['"]/g)) {
      const operation = match[1];
      const existing = guestOps.get(operation);
      const occurrence = { path: androidFile, sourceLine, sourceOwner: 'INTERSECTION_OBSERVER_SOURCE embedded guest source', occurrence: match.index };
      androidRpcOccurrences.push({ operation, ...occurrence });
      if (existing) { existing.occurrences.push(occurrence); }
      else guestOps.set(operation, { operation, path: androidFile, sourceLine, sourceOwner: occurrence.sourceOwner, occurrences: [] });
    }
    androidGlobals.push(...extractGlobalRegistrations(code, androidFile, androidSf, sourceLine));
  }
  const handlers = new Map();
  for (const statement of dispatch.body.statements) {
    if (!ts.isSwitchStatement(statement)) continue;
    for (const clause of statement.caseBlock.clauses) {
      if (!ts.isCaseClause(clause) || !ts.isStringLiteral(clause.expression)) continue;
      const operation = clause.expression.text;
      const body = clause.statements.map(item => item.getText(androidSf)).join('\n');
      const route = body.match(/(?:return\s+)?this\.([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/)?.[1]
        ?? body.match(/this\.([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\.(?:delete|set|add)\(/)?.[1]
        ?? body.match(/this\.([A-Za-z_$][\w$]*)\s*[+]?=/)?.[1]
        ?? 'inline-dispatch';
      handlers.set(operation, { operation, path: androidFile, sourceLine: lineAt(androidSf, clause), sourceOwner: 'AndroidGuestScriptRuntime.dispatch', hostConsumer: route, handler: body.trim() });
    }
  }
  const androidRpc = [...guestOps.keys()].sort().map(operation => {
    const handler = handlers.get(operation);
    if (!handler) throw new Error(`Android guest RPC operation has no dispatch handler: ${operation}`);
    const guest = guestOps.get(operation);
    return {
      operation,
      classification: 'internal-transport',
      guestRegistration: { path: guest.path, line: guest.sourceLine, owner: guest.sourceOwner, occurrenceCount: 1 + guest.occurrences.length, occurrences: [ { path: guest.path, line: guest.sourceLine, owner: guest.sourceOwner }, ...guest.occurrences.map(item => ({ path: item.path, line: item.sourceLine, owner: item.sourceOwner })) ] },
      hostDispatch: { path: handler.path, line: handler.sourceLine, owner: handler.sourceOwner, consumer: handler.hostConsumer },
    };
  });
  const handlerOnly = [...handlers.keys()].filter(operation => !guestOps.has(operation)).sort().map(operation => handlers.get(operation));

  const sharedSources = ['src/engine/js/traversal.ts', 'src/engine/js/geometry.ts', 'src/engine/js/selection.ts'];
  for (const file of sharedSources) {
    const text = await sourceText(file);
    const sf = parse(file, text);
    androidGlobals.push(...extractGlobalRegistrations(text, file, sf));
  }
  const uniqueGlobals = new Map();
  for (const item of androidGlobals) {
    if (item.name.startsWith('__aurora')) continue;
    const key = `${item.name}\0${item.path}\0${item.line}\0${item.mechanism}`;
    uniqueGlobals.set(key, item);
  }

  const webFile = 'src/engine/js/runtime.ts';
  const webText = await sourceText(webFile);
  const webSf = parse(webFile, webText);
  const install = findMethod(webSf, 'installGlobals');
  if (!install?.body) throw new Error('Could not locate ScriptRuntime.installGlobals owner');
  const webCallbackRoutes = extractWebCallbackRoutes(webSf, webFile);
  const timerEvidence = JSON.parse(await readFile(path.join(root, 'docs/js-fidelity/js1b-timer-lifecycle-evidence.json'), 'utf8'));
  const timerAssertionPath = 'tests/js1b-timer-lifecycle.mjs';
  const timerAssertionText = await sourceText(timerAssertionPath);
  const engineFile = 'src/engine/engine.ts';
  const engineSf = parse(engineFile, await sourceText(engineFile));
  const timerRouteSpecs = {
    setTimeout: { inventoryId: 'global.setTimeout', runtimeMethods: ['deliverGuestTimer', 'releaseTimerRecord'], engineMethods: ['scheduleTimeout'], assertionIds: ['js1b.timer.timeout-once-arguments-window-receiver', 'js1b.timer.timeout-handle-release'] },
    clearTimeout: { inventoryId: 'global.clearTimeout', runtimeMethods: ['cancelGuestTimer', 'releaseTimerRecord'], engineMethods: ['clearTimer'], assertionIds: ['js1b.timer.cancel-guest-by-id', 'js1b.timer.timeout-interval-shared-cancel'] },
    setInterval: { inventoryId: 'global.setInterval', runtimeMethods: ['deliverGuestTimer', 'releaseTimerRecord'], engineMethods: ['scheduleInterval'], assertionIds: ['js1b.timer.interval-self-cancel', 'js1b.timer.timeout-interval-shared-cancel'] },
    clearInterval: { inventoryId: 'global.clearInterval', runtimeMethods: ['cancelGuestTimer', 'releaseTimerRecord'], engineMethods: ['clearTimer'], assertionIds: ['js1b.timer.cancel-guest-by-id', 'js1b.timer.interval-self-cancel'] },
    requestAnimationFrame: { inventoryId: 'global.requestAnimationFrame', runtimeMethods: ['deliverGuestTimer', 'releaseTimerRecord'], engineMethods: ['scheduleRaf'], assertionIds: ['js1b.raf.host-guest-id-divergence', 'js1b.raf.next-frame-order-timestamp'] },
    cancelAnimationFrame: { inventoryId: 'global.cancelAnimationFrame', runtimeMethods: ['cancelGuestTimer', 'releaseTimerRecord'], engineMethods: ['cancelRaf'], assertionIds: ['js1b.raf.cancel-independent', 'js1b.raf.cancel-during-delivery'] },
  };
  const evidenceById = new Map((timerEvidence.assertions ?? []).map(assertion => [assertion.id, assertion]));
  for (const route of webCallbackRoutes) {
    const spec = timerRouteSpecs[route.registration.property];
    if (!spec || route.registration.target !== 'global' || route.ownerMethod !== 'installGlobals' || !route.callbackNameLiteral) continue;
    const runtimeConsumers = spec.runtimeMethods.map(name => {
      const method = findMethod(webSf, name);
      if (!method) throw new Error(`Timer contract ${route.registration.property} cannot resolve ScriptRuntime.${name}`);
      return ownerRange(webSf, webFile, method, `ScriptRuntime.${name}`);
    });
    const engineConsumers = spec.engineMethods.map(name => {
      const method = findMethod(engineSf, name);
      if (!method) throw new Error(`Timer contract ${route.registration.property} cannot resolve RenderEngine.${name}`);
      return ownerRange(engineSf, engineFile, method, `RenderEngine.${name}`);
    });
    const evidence = spec.assertionIds.map(id => evidenceById.get(id));
    if (evidence.some(item => !item || item.candidateSha !== timerEvidence.afterFixRuns.at(-1)?.checkedOutSha || item.outcome !== 'passed')) {
      throw new Error(`Timer contract ${route.registration.property} lacks passing exact-candidate JS-1B assertions`);
    }
    route.consumerContract = {
      resolutionStatus: 'resolved-local',
      inventoryId: spec.inventoryId,
      guestRegistration: { path: route.source.path, startLine: route.source.startLine, endLine: route.source.endLine, owner: 'ScriptRuntime.installGlobals', property: route.registration.property },
      callbackBody: { path: route.callbackRange.path, startLine: route.callbackRange.startLine, endLine: route.callbackRange.endLine, owner: route.callbackRange.owner },
      hostConsumers: [...runtimeConsumers, ...engineConsumers],
      argumentConversion: route.registration.property === 'setTimeout' || route.registration.property === 'setInterval'
        ? 'callback and extra QuickJS handles are duplicated and retained; numeric delay is read with ctx.getNumber, otherwise zero; interval delay is clamped by RenderEngine scheduleInterval'
        : 'guest numeric identifier is converted with Number(ctx.getNumber(...)); timeout/interval cancellation shares the timer namespace; rAF cancellation uses the independent frame namespace',
      returnConversion: ['setTimeout', 'setInterval', 'requestAnimationFrame'].includes(route.registration.property)
        ? 'guest-visible monotonically allocated ID; distinct from the host scheduler ID'
        : 'ctx.undefined',
      delivery: 'RenderEngine scheduler callback enters ScriptRuntime.deliverGuestTimer, invokes the retained guest callback with extra args or the frame timestamp, and uses the bounded callFunction/microtask task path',
      errorPath: 'guest callback exceptions are reported through ScriptRuntime.onError; scheduling failures release the acquired guest handles and rethrow; callback completion/cancellation/disposal release handles exactly once',
      lifecycle: 'registration is owned by one ScriptRuntime/document generation; cancellation detaches the actual host scheduler registration; disposal prevents stale delivery and releases pending handles',
      dynamicEvidence: evidence.map(item => {
        if (item.testPath !== timerAssertionPath) throw new Error(`Timer contract ${route.registration.property} assertion ${item.id} references an unexpected test path`);
        const assertionOffset = timerAssertionText.indexOf(item.test);
        if (assertionOffset < 0) throw new Error(`Timer contract ${route.registration.property} cannot locate dynamic assertion ${item.id}`);
        return { id: item.id, test: item.test, assertionSource: { path: timerAssertionPath, line: timerAssertionText.slice(0, assertionOffset).split(/\r?\n/).length }, candidateSha: item.candidateSha, runId: item.runId, jobId: item.jobId, artifactId: item.artifactId, outcome: item.outcome };
      }),
    };
  }
  const webCallbacks = webCallbackRoutes.filter(item => item.ownerMethod === 'installGlobals' && item.callbackNameLiteral).map(item => ({
    name: item.callbackName,
    path: webFile,
    line: item.source.startLine,
    owner: 'ScriptRuntime.installGlobals',
    classification: item.classification === 'internal-only' ? 'internal-helper' : 'host-callback',
  }));
  const webGuestSources = extractRuntimeGuestSources(webSf, webFile);
  const webSourceFiles = ['src/engine/js/traversal.ts', 'src/engine/js/geometry.ts', 'src/engine/js/selection.ts'];
  for (const file of webSourceFiles) {
    const text = await sourceText(file);
    const sf = parse(file, text);
    const name = file.endsWith('/traversal.ts') ? 'NODE_TRAVERSAL_API_SOURCE' : file.endsWith('/geometry.ts') ? 'DOM_MATRIX_API_SOURCE' : 'SELECTION_API_SOURCE';
    const declaration = findRawTemplate(sf, name);
    if (!declaration) throw new Error(`Could not locate guest bootstrap source ${name} in ${file}`);
    webGuestSources.push(extractGuestClassDeclarations(templateSource(declaration), file, guestSourceRange(sf, file, declaration, name), name));
  }
  const webMemberRegistrations = extractWebMemberRegistrations(webSf, webFile);
  const webOwnerScopes = [];
  for (const name of ['wrapNodeList', 'wrapNode', 'defineNodeProperties', 'rectToJs', 'defineEventMethods', 'engineEventToJs', 'installGlobals', 'fireMediaQueryChanges', 'dispatchWindowEvent', 'wrapComputedStyle']) {
    const method = findMethod(webSf, name);
    if (method?.body) webOwnerScopes.push(ownerRange(webSf, webFile, method, `ScriptRuntime.${name}`));
  }
  const webGlobals = [];
  const webLines = webText.split(/\r?\n/);
  const queueInstallIndex = webLines.findIndex(line => line.includes('globalThis.queueMicrotask ='));
  const queueInstallLine = queueInstallIndex + 1;
  const queueJobRelative = webLines.slice(Math.max(0, queueInstallIndex), queueInstallIndex + 12).findIndex(line => line.includes('Promise.resolve().then(() => {'));
  const queueJobLine = queueJobRelative < 0 ? 0 : Math.max(0, queueInstallIndex) + queueJobRelative + 1;
  const pumpJobsMethod = findMethod(webSf, 'pumpJobs');
  const pendingJobsCall = pumpJobsMethod?.body && findNode(pumpJobsMethod.body, node => ts.isCallExpression(node) && node.expression.getText(webSf).endsWith('executePendingJobs'));
  if (!queueInstallLine || !queueJobLine || !pendingJobsCall) throw new Error('Could not structurally resolve the guest queueMicrotask to the QuickJS pending-job pump');
  const webGuestOperationContracts = [{
    id: 'global.queueMicrotask', inventoryId: 'global.queueMicrotask', owner: 'GlobalThis', member: 'queueMicrotask',
    installation: { path: webFile, line: queueInstallLine, owner: 'installGlobals embedded guest bootstrap', behavior: 'validates a callable and enqueues callback through guest Promise.resolve().then', guestJobLine: queueJobLine },
    terminalConsumer: { path: webFile, line: lineAt(webSf, pendingJobsCall), owner: 'ScriptRuntime.pumpJobs', symbol: 'executePendingJobs', resultContract: 'DisposableResult<number, QuickJSHandle>; dispose every result and report failures' },
    argumentConversion: 'Guest callable remains in QuickJS; no host-function argument conversion.',
    returnConversion: 'undefined', exceptionPath: 'Callback exception is caught in the guest reaction and forwarded to ScriptRuntime.onError through ctx.dump.',
    taskBoundary: 'Drained after the outer evalScript/callFunction task; nested guest calls do not pump recursively.',
    platform: 'web', resolutionStatus: 'source-inspected',
  }];
  const webFiles = [webFile, 'src/engine/js/traversal.ts', 'src/engine/js/geometry.ts', 'src/engine/js/selection.ts'];
  const sharedGuestSources = [];
  for (const file of webFiles) {
    const text = await sourceText(file);
    const sf = parse(file, text);
    if (file !== webFile) {
      const name = file.endsWith('/traversal.ts') ? 'NODE_TRAVERSAL_API_SOURCE' : file.endsWith('/geometry.ts') ? 'DOM_MATRIX_API_SOURCE' : 'SELECTION_API_SOURCE';
      const declaration = findVariable(sf, name);
      if (declaration) sharedGuestSources.push(ownerRange(sf, file, declaration, name));
    }
    webGlobals.push(...extractGlobalRegistrations(text, file, sf));
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      for (const match of lines[i].matchAll(/\b(?:ctx\.)?(?:setProp|setPropD)\(\s*global\s*,\s*['"]([^'"]+)['"]/g)) webGlobals.push({ name: match[1], mechanism: 'QuickJS-global-property', path: file, line: i + 1, owner: 'ScriptRuntime.installGlobals' });
      for (const match of lines[i].matchAll(/\b(?:ctx\.)?defineProp\(\s*global\s*,\s*['"]([^'"]+)['"]/g)) webGlobals.push({ name: match[1], mechanism: 'QuickJS-global-descriptor', path: file, line: i + 1, owner: 'ScriptRuntime.installGlobals' });
    }
  }
  const entryFile = 'android/engine/entry.ts';
  const entryText = await sourceText(entryFile);
  const entrySf = parse(entryFile, entryText);
  const entryDispatch = findMethod(entrySf, 'dispatchGuestRpc');
  if (!entryDispatch?.body) throw new Error('Could not locate Android entry dispatchGuestRpc bridge');
  return {
    androidRpc,
    androidRpcOccurrences,
    androidHandlerOnly: handlerOnly,
    androidGlobals: [...uniqueGlobals.values()].sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path) || a.line - b.line),
    webGlobals: webGlobals.filter(item => !item.name.startsWith('__aurora')).sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path) || a.line - b.line),
    webCallbacks,
    webCallbackRoutes,
    webGuestSources,
    webMemberRegistrations,
    webGuestBindings: extractWebGuestBindings(webGuestSources),
    webGuestOperationContracts,
    webOwnerScopes,
    sharedGuestSources,
    ranges: {
      androidBootstrap: { path: androidFile, startLine: lineAt(androidSf, bootstrap), endLine: lineAt(androidSf, bootstrap) + bootstrap.getText(androidSf).split(/\r?\n/).length - 1, owner: 'BOOTSTRAP embedded guest source' },
      androidDispatch: { path: androidFile, startLine: lineAt(androidSf, dispatch), endLine: lineAt(androidSf, dispatch) + dispatch.getText(androidSf).split(/\r?\n/).length - 1, owner: 'AndroidGuestScriptRuntime.dispatch' },
      androidRpcEntry: ownerRange(entrySf, entryFile, entryDispatch, 'Android entry dispatchGuestRpc bridge to activeGuestRuntime'),
      webInstallGlobals: { path: webFile, startLine: lineAt(webSf, install), endLine: lineAt(webSf, install) + install.getText(webSf).split(/\r?\n/).length - 1, owner: 'ScriptRuntime.installGlobals' },
    },
  };
}

export function deriveCoreReconciliation(actual, inventory) {
  const guestOps = new Set(actual.androidRpcOccurrences.map(item => item.operation));
  const handlerOps = new Set([...actual.androidRpc.map(item => item.operation), ...actual.androidHandlerOnly.map(item => item.operation)]);
  const webInventory = reconcileWebInventory(actual, inventory);
  const callbackUnlinked = actual.webCallbackRoutes.filter(item => item.registration.mechanism === 'callback-registration-not-statically-linked');
  const callbackAmbiguous = actual.webCallbackRoutes.filter(item => !item.callbackFactoryParameter && (!item.registration.target || item.registration.property === '<computed>'));
  const unresolvedFiniteRules = actual.webMemberRegistrations.filter(item => item.dynamic && item.finiteNames.length === 0);
  const parseFailures = actual.webGuestSources.filter(item => item.parseDiagnostics.length);
  return {
    androidRpcGuestRegistrations: guestOps.size,
    androidRpcGuestOccurrences: actual.androidRpcOccurrences.length,
    androidRpcDispatchHandlers: handlerOps.size,
    androidRpcMissingHandlers: [...guestOps].filter(operation => !handlerOps.has(operation)).length,
    androidRpcHandlerOnly: actual.androidHandlerOnly.length,
    androidRpcUnexpectedGuestOperations: [...guestOps].filter(operation => !handlerOps.has(operation)).length,
    androidRpcDuplicateOccurrences: actual.androidRpcOccurrences.length - guestOps.size,
    androidRpcAmbiguousConsumerRoutes: actual.androidRpc.filter(item => item.hostDispatch.consumer === 'inline-dispatch').length,
    webInstallGlobalCallbackOccurrences: actual.webCallbacks.length,
    webRuntimeCallbackOccurrences: actual.webCallbackRoutes.length,
    webRuntimeCallbackPublic: actual.webCallbackRoutes.filter(item => item.classification === 'guest-visible-callback').length,
    webRuntimeCallbackInternal: actual.webCallbackRoutes.filter(item => item.classification === 'internal-only').length,
    webCallbackTerminalConsumersResolved: actual.webCallbackRoutes.filter(item => item.consumerContract?.resolutionStatus === 'resolved-local').length,
    webCallbackTerminalConsumersUnresolved: actual.webCallbackRoutes.filter(item => item.consumerContract?.resolutionStatus === 'unresolved').length,
    webCallbackUnlinkedRegistrations: callbackUnlinked.length,
    webCallbackAmbiguousOwners: callbackAmbiguous.length,
    webMemberRegistrationOccurrences: actual.webMemberRegistrations.length,
    webGuestClassAndDescriptorMembers: webInventory.candidateMembers,
    webMissingInventoryRows: webInventory.missingInventoryRows.length,
    webUnexpectedInventoryRows: webInventory.unexpectedInventoryRows.length,
    webSourcePresentButWebAbsent: webInventory.sourcePresentButWebAbsent.length,
    webOwnerAmbiguities: webInventory.ownerAmbiguities.length,
    webUnresolvedDynamicRegistries: unresolvedFiniteRules.length,
    webEmbeddedSourceParseFailures: parseFailures.length,
    webInventoryReconciliation: webInventory,
  };
}

function expectedSurfaceState(actual, inventory) {
  const reconciliation = deriveCoreReconciliation(actual, inventory);
  const web = reconciliation.webInventoryReconciliation;
  const webUnresolved = [];
  if (web.missingInventoryRows.length) webUnresolved.push('web.inventory.missing-source-backed-members');
  if (web.unexpectedInventoryRows.length) webUnresolved.push('web.inventory.unexpected-or-unextracted-source-references');
  if (web.sourcePresentButWebAbsent.length) webUnresolved.push('web.inventory.source-present-but-marked-absent');
  if (web.ownerAmbiguities.length) webUnresolved.push('web.inventory.owner-ambiguous');
  if (reconciliation.webCallbackUnlinkedRegistrations) webUnresolved.push('web.callback.registration-route-unlinked');
  if (reconciliation.webCallbackAmbiguousOwners) webUnresolved.push('web.callback.owner-or-member-ambiguous');
  if (reconciliation.webUnresolvedDynamicRegistries) webUnresolved.push('web.members.dynamic-registry-not-finite');
  if (reconciliation.webEmbeddedSourceParseFailures) webUnresolved.push('web.guest-source-parse-failure');
  const rpcWeb = [];
  if (reconciliation.webCallbackTerminalConsumersUnresolved) rpcWeb.push('rpc.web.terminal-consumer-contracts-unresolved');
  if (reconciliation.webCallbackUnlinkedRegistrations) rpcWeb.push('rpc.web.callback-registration-unlinked');
  if (reconciliation.webCallbackAmbiguousOwners) rpcWeb.push('rpc.web.callback-owner-unresolved');
  return { webUnresolved, rpcWeb, androidUnresolved: ['android.member-prototype-accessor-indexed-prefix-factory-scope'], rpcAndroid: ['rpc.android-native-bridge-consumers-not-reconciled'] };
}

export async function validateCoreSourceManifest(manifest, inventory) {
  const errors = [];
  if (!inventory) {
    try { inventory = JSON.parse(await readFile(path.join(root, 'docs/js-fidelity/inventory.json'), 'utf8')); }
    catch (error) { errors.push(`core census requires inventory for reconciliation: ${error.message}`); }
  }
  if (manifest?.schemaVersion !== 2) errors.push('core bootstrap census schemaVersion must be 2');
  const surfaces = new Map((manifest?.surfaces ?? []).map(item => [item.id, item]));
  for (const id of ['JS0A-SURF-WEB-BOOTSTRAP', 'JS0A-SURF-ANDROID-BOOTSTRAP', 'JS0A-SURF-RPC']) {
    if (!surfaces.has(id)) errors.push(`core census missing required surface ${id}`);
  }
  if (surfaces.size !== (manifest?.surfaces ?? []).length) errors.push('core census has duplicate source-surface IDs');
  for (const surface of manifest?.surfaces ?? []) {
    if (!['partial', 'closed'].includes(surface.disposition) || !Array.isArray(surface.auditedScopes) || surface.auditedScopes.length === 0 || !Array.isArray(surface.requiredScopes) || !Array.isArray(surface.unresolvedScopes) || !Array.isArray(surface.remaining)) errors.push(`core census surface ${surface.id} requires disposition, audited/required/unresolved scopes, and remaining-work list`);
    if (Array.isArray(surface.unresolvedScopes) && Array.isArray(surface.requiredScopes) && surface.unresolvedScopes.some(scope => !surface.requiredScopes.includes(scope))) errors.push(`core census surface ${surface.id} lists an unresolved scope that is not required`);
    const expectedDisposition = surface.unresolvedScopes?.length ? 'partial' : 'closed';
    if (surface.disposition !== expectedDisposition) errors.push(`core census surface ${surface.id} disposition ${surface.disposition} contradicts ${surface.unresolvedScopes?.length ?? 0} unresolved required scopes`);
    if (JSON.stringify(surface.remaining) !== JSON.stringify(surface.unresolvedScopes)) errors.push(`core census surface ${surface.id} remaining list must be derived from unresolved scopes`);
    for (const scope of surface.auditedScopes ?? []) {
      if (!scope.path || !scope.owner) { errors.push(`core census surface ${surface.id} has an ownerless source scope`); continue; }
      try {
        const text = await sourceText(scope.path);
        const lineCount = text.split(/\r?\n/).length;
        if (scope.startLine !== undefined && (!Number.isInteger(scope.startLine) || scope.startLine < 1 || scope.startLine > lineCount)) errors.push(`core census surface ${surface.id} has invalid scope start line in ${scope.path}`);
        if (scope.endLine !== undefined && (!Number.isInteger(scope.endLine) || scope.endLine < scope.startLine || scope.endLine > lineCount)) errors.push(`core census surface ${surface.id} has invalid scope end line in ${scope.path}`);
      } catch { errors.push(`core census surface ${surface.id} references missing source ${scope.path}`); }
    }
  }
  let actual;
  try { actual = await extractCoreSourceEvidence(); }
  catch (error) { return [...errors, `core source extraction failed: ${error.message}`]; }
  for (const key of ['androidRpc', 'androidRpcOccurrences', 'androidHandlerOnly', 'androidGlobals', 'webGlobals', 'webCallbacks', 'webCallbackRoutes', 'webGuestSources', 'webMemberRegistrations', 'webGuestBindings', 'webGuestOperationContracts', 'webOwnerScopes', 'sharedGuestSources', 'ranges']) {
    if (JSON.stringify(manifest?.[key]) !== JSON.stringify(actual[key])) errors.push(`core census ${key} does not match current source extraction`);
  }
  const opIds = (manifest?.androidRpc ?? []).map(item => item.operation);
  if (new Set(opIds).size !== opIds.length) errors.push('core census has duplicate Android RPC operations');
  const derivedReconciliation = deriveCoreReconciliation(actual, inventory);
  if (JSON.stringify(manifest?.reconciliation) !== JSON.stringify(derivedReconciliation)) errors.push('core census reconciliation totals do not match source extraction');
  if (inventory) {
    const expected = expectedSurfaceState(actual, inventory);
    const web = manifest?.reconciliation?.webInventoryReconciliation;
    if (!web || JSON.stringify(web) !== JSON.stringify(deriveCoreReconciliation(actual, inventory).webInventoryReconciliation)) errors.push('core census web inventory reconciliation missing or inconsistent');
    const expectedScopes = new Map([
      ['JS0A-SURF-WEB-BOOTSTRAP', expected.webUnresolved],
      ['JS0A-SURF-ANDROID-BOOTSTRAP', expected.androidUnresolved],
      ['JS0A-SURF-RPC', [...expected.rpcWeb, ...expected.rpcAndroid]],
    ]);
    for (const [id, unresolved] of expectedScopes) {
      const surface = surfaces.get(id);
      if (!surface) continue;
      if (JSON.stringify(surface.unresolvedScopes) !== JSON.stringify(unresolved)) errors.push(`core census surface ${id} unresolved scopes do not match independently derived source evidence`);
      const webStatus = id === 'JS0A-SURF-WEB-BOOTSTRAP' ? (expected.webUnresolved.length ? 'partial' : 'closed') : id === 'JS0A-SURF-RPC' ? (expected.rpcWeb.length ? 'partial' : 'closed') : undefined;
      if (webStatus && surface.platformDispositions?.web !== webStatus) errors.push(`core census surface ${id} web platform disposition contradicts derived evidence`);
      if (id === 'JS0A-SURF-ANDROID-BOOTSTRAP' && surface.platformDispositions?.android !== 'partial') errors.push(`core census surface ${id} Android platform disposition contradicts its unresolved source scope`);
      if (id === 'JS0A-SURF-RPC' && surface.platformDispositions?.android !== 'partial') errors.push(`core census surface ${id} Android RPC disposition contradicts unresolved native consumer scope`);
    }
  }
  return errors;
}

export function coreGlobalNames(evidence) {
  return [...new Set([...evidence.webGlobals, ...evidence.androidGlobals].map(item => item.name).filter(name => !name.startsWith('__') && name !== 'globalThis' && !outsideCoreGuestScope.test(name)))].sort();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const actual = await extractCoreSourceEvidence();
  if (process.argv.includes('--write')) {
    const inventory = JSON.parse(await readFile(path.join(root, 'docs/js-fidelity/inventory.json'), 'utf8'));
    const reconciliation = deriveCoreReconciliation(actual, inventory);
    const webUnresolved = [];
    if (reconciliation.webMissingInventoryRows) webUnresolved.push('web.inventory.missing-source-backed-members');
    if (reconciliation.webUnexpectedInventoryRows) webUnresolved.push('web.inventory.unexpected-or-unextracted-source-references');
    if (reconciliation.webSourcePresentButWebAbsent) webUnresolved.push('web.inventory.source-present-but-marked-absent');
    if (reconciliation.webOwnerAmbiguities) webUnresolved.push('web.inventory.owner-ambiguous');
    if (reconciliation.webCallbackUnlinkedRegistrations) webUnresolved.push('web.callback.registration-route-unlinked');
    if (reconciliation.webCallbackAmbiguousOwners) webUnresolved.push('web.callback.owner-or-member-ambiguous');
    if (reconciliation.webUnresolvedDynamicRegistries) webUnresolved.push('web.members.dynamic-registry-not-finite');
    if (reconciliation.webEmbeddedSourceParseFailures) webUnresolved.push('web.guest-source-parse-failure');
    const androidUnresolved = ['android.member-prototype-accessor-indexed-prefix-factory-scope'];
    const rpcWebUnresolved = [];
    if (reconciliation.webCallbackTerminalConsumersUnresolved) rpcWebUnresolved.push('rpc.web.terminal-consumer-contracts-unresolved');
    if (reconciliation.webCallbackUnlinkedRegistrations) rpcWebUnresolved.push('rpc.web.callback-registration-unlinked');
    if (reconciliation.webCallbackAmbiguousOwners) rpcWebUnresolved.push('rpc.web.callback-owner-unresolved');
    const rpcAndroidUnresolved = ['rpc.android-native-bridge-consumers-not-reconciled'];
    const makeSurface = (id, auditedScopes, requiredScopes, unresolvedScopes, platformDispositions) => ({
      id,
      disposition: unresolvedScopes.length ? 'partial' : 'closed',
      auditedScopes,
      requiredScopes,
      unresolvedScopes,
      remaining: [...unresolvedScopes],
      platformDispositions,
    });
    const surfaces = [
      makeSurface('JS0A-SURF-WEB-BOOTSTRAP', [actual.ranges.webInstallGlobals, ...actual.webOwnerScopes, ...actual.sharedGuestSources], ['web.runtime.quickjs-bindings', 'web.embedded-guest-prototypes', 'web.wrapper-member-registrations', 'web.public-global-registrations', 'web.member-inventory-reconciliation', ...webUnresolved], webUnresolved, { web: webUnresolved.length ? 'partial' : 'closed' }),
      makeSurface('JS0A-SURF-ANDROID-BOOTSTRAP', [actual.ranges.androidBootstrap, { path: 'android/engine/guest-runtime.ts', startLine: 150, endLine: 246, owner: 'INTERSECTION_OBSERVER_SOURCE' }, ...actual.sharedGuestSources], ['android.guest-global-registrations', 'android.member-prototype-accessor-indexed-prefix-factory-scope'], androidUnresolved, { android: 'partial' }),
      makeSurface('JS0A-SURF-RPC', [actual.ranges.androidDispatch, actual.ranges.androidRpcEntry, actual.ranges.webInstallGlobals, ...actual.webOwnerScopes], ['rpc.web.callback-registration-and-consumer-routes', 'rpc.android.guest-dispatch', 'rpc.android-native-entry-consumers', ...rpcWebUnresolved, ...rpcAndroidUnresolved], [...rpcWebUnresolved, ...rpcAndroidUnresolved], { web: rpcWebUnresolved.length ? 'partial' : 'closed', android: 'partial' }),
    ];
    const result = { schemaVersion: 2, generatedBy: 'scripts/js-core-source-census.mjs --write', surfaces, ...actual, reconciliation };
    await writeFile(manifestPath, `${JSON.stringify(result, null, 2)}\n`);
    console.log(`Wrote ${rel(manifestPath)}: ${actual.androidRpc.length} guest RPC operations, ${actual.webCallbacks.length} web host callbacks`);
  } else {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    const inventory = JSON.parse(await readFile(path.join(root, 'docs/js-fidelity/inventory.json'), 'utf8'));
    const errors = await validateCoreSourceManifest(manifest, inventory);
    if (errors.length) { for (const error of errors) console.error(`ERROR ${error}`); process.exit(1); }
    console.log(`JS_CORE_SOURCE_CENSUS_OK ${JSON.stringify({ androidRpc: actual.androidRpc.length, androidHandlerOnly: actual.androidHandlerOnly.length, webCallbacks: actual.webCallbacks.length, androidGlobals: new Set(actual.androidGlobals.map(item => item.name)).size, webGlobals: new Set(actual.webGlobals.map(item => item.name)).size, dispositions: manifest.surfaces.map(surface => `${surface.id}:${surface.disposition}`) })}`);
  }
}
