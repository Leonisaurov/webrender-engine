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

function staticText(node, sf) {
  if (!node) return undefined;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isIdentifier(node)) return node.text;
  return undefined;
}

function arrayLiteralValues(node, sf) {
  let current = node;
  while (current && (ts.isAsExpression(current) || ts.isParenthesizedExpression(current) || ts.isTypeAssertionExpression(current))) current = current.expression;
  if (!current || !ts.isArrayLiteralExpression(current)) return [];
  return current.elements.map(item => staticText(item, sf)).filter(value => value !== undefined);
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
    if (ts.isIfStatement(current)) conditions.unshift(current.expression.getText(sf));
    if (ts.isConditionalExpression(current)) conditions.unshift(current.condition.getText(sf));
  }
  return conditions;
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
      ...callbackConversions(entry.callback, sf),
    };
  });
}

function sourceMemberKind(member) {
  if (ts.isConstructorDeclaration(member)) return 'constructor';
  if (ts.isGetAccessor(member)) return 'accessor-get';
  if (ts.isSetAccessor(member)) return 'accessor-set';
  if (ts.isMethodDeclaration(member)) return 'static-method';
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
  const visit = node => {
    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      const name = node.name?.text ?? '<anonymous>';
      const extendsClause = node.heritageClauses?.find(item => item.token === ts.SyntaxKind.ExtendsKeyword)?.types?.[0]?.getText(guest) ?? null;
      const members = node.members.map(member => ({
        name: member.name ? member.name.getText(guest).replace(/^['"]|['"]$/g, '') : (ts.isConstructorDeclaration(member) ? 'constructor' : '<computed>'),
        kind: sourceMemberKind(member),
        static: !!member.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.StaticKeyword),
        visibility: member.name?.getText(guest).replace(/^['"]|['"]$/g, '').startsWith('_') ? 'internal-helper' : 'guest-public-candidate',
        range: [guest.getLineAndCharacterOfPosition(member.getStart(guest)).line + 1, guest.getLineAndCharacterOfPosition(member.getEnd()).line + 1],
      }));
      const constructor = node.members.find(ts.isConstructorDeclaration);
      const instanceAssignments = [];
      const dynamicRules = [];
      if (constructor?.body) {
        const scanConstructor = current => {
          if (ts.isBinaryExpression(current) && current.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(current.left) && current.left.expression.getText(guest) === 'this') {
            instanceAssignments.push({ name: current.left.name.text, line: guest.getLineAndCharacterOfPosition(current.getStart(guest)).line + 1, visibility: current.left.name.text.startsWith('_') ? 'internal-helper' : 'guest-public-candidate' });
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
      const target = node.arguments[0].getText(guest);
      const key = staticText(node.arguments[1], guest);
      if (key) objectPrototypeMembers.push({ owner: target, member: key, mechanism: 'Object.defineProperty', line: guest.getLineAndCharacterOfPosition(node.getStart(guest)).line + 1 });
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'defineProperties' && node.arguments.length >= 2 && ts.isObjectLiteralExpression(node.arguments[1])) {
      const target = node.arguments[0].getText(guest);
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
      sources.push(extractGuestClassDeclarations(templateSource(node), file, ownerRange(sf, file, node, label), label));
    } else if (ts.isTemplateExpression(node) && node.templateSpans.length === 0) {
    sources.push(extractGuestClassDeclarations(templateSource(node.head), file, ownerRange(sf, file, node, label), label));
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
    if (owner === 'defineNodeProperties') {
      apiInterface = ownerExpression === 'classListTarget' ? 'DOMTokenList'
        : ownerExpression === 'style' ? 'CSSStyleDeclaration'
        : conditions.some(item => item.includes("node.tagName === 'video'") || item.includes("node.tagName === 'audio'")) ? 'HTMLMediaElement'
        : conditions.some(item => item.includes("['input', 'textarea', 'select', 'option', 'button']")) ? 'HTMLFormControlElement'
        : conditions.some(item => item.includes("node.tagName === 'img'")) ? 'HTMLImageElement'
        : conditions.some(item => item.includes('isDocument')) ? 'Document'
        : conditions.some(item => item.includes('isElement') || item.includes('nodeType === 1')) ? 'Element' : 'Node';
    } else if (owner === 'defineEventMethods') apiInterface = 'EventTarget';
    else if (owner === 'engineEventToJs') apiInterface = 'Event';
    else if (owner === 'wrapNodeList') apiInterface = 'NodeList';
    else if (owner === 'rectToJs') apiInterface = 'DOMRect';
    else if (extra.helper === 'styleMethod' || owner === 'wrapComputedStyle') apiInterface = 'CSSStyleDeclaration';
    else if (extra.helper === 'clMethod') apiInterface = 'DOMTokenList';
    else if (owner === 'installGlobals') {
      apiInterface = ({ global: 'GlobalThis', globalThis: 'GlobalThis', loc: 'Location', nav: 'Navigator', consoleObj: 'Console', storage: 'Storage', mq: 'MediaQueryList', perf: 'Performance', h: 'History', doc: 'Document' })[ownerExpression] ?? (ownerExpression.includes('wrapNode') ? 'Document' : ownerExpression === 'css' ? 'CSS' : 'UnknownGuestOwner');
    } else if (owner === 'fireMediaQueryChanges') apiInterface = 'MediaQueryList';
    result.push({
      sourceId: `${file}:${lineAt(sf, node)}:${owner}:${mechanism}:${String(dynamicMember)}`,
      owner,
      apiInterface,
      member: dynamicMember,
      kind,
      mechanism,
      ownerExpression,
      path: file,
      sourceRange: [lineAt(sf, node), sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1],
      conditions,
      publicClassification: String(dynamicMember).startsWith('_') ? 'internal-only' : 'public-member-candidate',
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
          const finiteNames = loop ? arrayLiteralValues(loop.expression, sf) : [];
          add(node, methodOwner, node.arguments[0], kind, `${callName}-helper`, 'QuickJS wrapper object', { dynamic: !ts.isStringLiteral(node.arguments[0]) && !ts.isNoSubstitutionTemplateLiteral(node.arguments[0]), dynamicTableVariable: table, finiteNames, helper: callName });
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
            const finiteNames = loop ? arrayLiteralValues(loop.expression, sf) : [];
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
    objectFactoryMethods.push(...(source.objectFactoryMethods ?? []).map(item => ({ ...item, source: source.source })));
    proxyRules.push(...(source.proxyRules ?? []).map(item => ({ ...item, source: source.source })));
    for (const cls of source.classes ?? []) {
      inheritance.push({ interface: cls.name, extends: cls.extends, source: source.source, range: cls.range });
      if (cls.name !== '<anonymous>') globalRegistrations.push(...(source.globals ?? []).filter(item => item.value === cls.name).map(item => ({ name: item.name, source: source.source, guestLine: item.line, kind: item.mechanism ?? 'globalThis-assignment' })));
      for (const member of cls.members ?? []) {
        if (member.kind === 'constructor' || member.name === '<computed>') continue;
        bindings.push({ interface: cls.name, member: member.name, kind: member.kind, static: member.static, visibility: member.visibility, source: source.source, guestRange: member.range, installation: 'class declaration / prototype installation' });
      }
      for (const field of cls.instanceAssignments ?? []) bindings.push({ interface: cls.name, member: field.name, kind: 'property', static: false, visibility: field.visibility, source: source.source, guestRange: [field.line, field.line], installation: 'constructor instance assignment' });
      for (const rule of cls.dynamicRules ?? []) dynamicRules.push({ interface: cls.name, source: source.source, ...rule });
    }
    for (const descriptor of source.descriptorTables ?? []) {
      const owner = descriptor.owner.replace(/\.prototype$/, '').replace(/^.*\./, '');
      bindings.push({ interface: owner, member: descriptor.member, kind: /get\s*:/.test(descriptor.descriptor) || /set\s*:/.test(descriptor.descriptor) ? 'accessor' : 'property', static: !descriptor.owner.endsWith('.prototype'), visibility: descriptor.member.startsWith('_') ? 'internal-helper' : 'guest-public-candidate', source: source.source, guestRange: [descriptor.line, descriptor.line], installation: descriptor.mechanism });
    }
    for (const member of source.objectPrototypeMembers ?? []) {
      const owner = member.owner.replace(/\.prototype$/, '').replace(/^.*\./, '');
      if (member.member === '<prototype-object>') continue;
      bindings.push({ interface: owner, member: member.member, kind: 'property', static: !member.owner.endsWith('.prototype'), visibility: member.member.startsWith('_') ? 'internal-helper' : 'guest-public-candidate', source: source.source, guestRange: [member.line, member.line], installation: member.mechanism });
    }
    for (const global of source.globals ?? []) if (!globalRegistrations.some(item => item.name === global.name && item.source === source.source && item.guestLine === global.line)) globalRegistrations.push({ name: global.name, source: source.source, guestLine: global.line, kind: global.mechanism ?? 'globalThis-assignment' });
  }
  return { bindings, inheritance, dynamicRules, globalRegistrations, objectFactoryMethods, proxyRules };
}

function reconcileWebInventory(evidence, inventory) {
  if (!inventory?.members) return { candidateMembers: 0, missingInventoryRows: [], sourcePresentButWebAbsent: [], ownerAmbiguities: [], unexpectedInventoryRows: [] };
  const guest = extractWebGuestBindings(evidence.webGuestSources);
  const candidates = [];
  for (const binding of [...evidence.webMemberRegistrations, ...guest.bindings]) {
    if (binding.publicClassification === 'internal-only' || binding.visibility === 'internal-helper') continue;
    const names = binding.finiteNames?.length ? binding.finiteNames : [binding.member];
    for (const member of names) {
      const owner = binding.apiInterface ?? binding.interface;
    if (!owner || owner === 'UnknownGuestOwner' || owner === '<anonymous>') continue;
      candidates.push({ owner, member, kind: binding.kind, source: binding.path ?? binding.source, sourceRange: binding.sourceRange ?? binding.guestRange, installation: binding.mechanism ?? binding.installation, conditions: binding.conditions ?? [] });
    }
  }
  for (const registration of evidence.webGlobals) {
    if (registration.name === 'globalThis' || registration.name.startsWith('__')) continue;
    candidates.push({ owner: 'GlobalThis', member: registration.name, kind: 'constructor-or-global', source: registration.path, sourceRange: [registration.line, registration.line], installation: registration.mechanism, conditions: [] });
  }
  for (const item of guest.globalRegistrations) candidates.push({ owner: 'GlobalThis', member: item.name, kind: 'constructor-or-global', source: item.source, sourceRange: [item.guestLine, item.guestLine], installation: item.kind, conditions: [] });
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
    if (!row) missingInventoryRows.push({ owner: candidate.owner, member: candidate.member, kind: candidate.kind, source: candidate.source, sourceRange: candidate.sourceRange, installation: candidate.installation });
    else {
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
    webGuestSources.push(extractGuestClassDeclarations(templateSource(declaration), file, ownerRange(sf, file, declaration, name), name));
  }
  const webMemberRegistrations = extractWebMemberRegistrations(webSf, webFile);
  const webOwnerScopes = [];
  for (const name of ['wrapNodeList', 'wrapNode', 'defineNodeProperties', 'rectToJs', 'defineEventMethods', 'engineEventToJs', 'installGlobals', 'fireMediaQueryChanges', 'dispatchWindowEvent', 'wrapComputedStyle']) {
    const method = findMethod(webSf, name);
    if (method?.body) webOwnerScopes.push(ownerRange(webSf, webFile, method, `ScriptRuntime.${name}`));
  }
  const webGlobals = [];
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
      for (const match of lines[i].matchAll(/\b(?:ctx\.)?setProp\(\s*global\s*,\s*['"]([^'"]+)['"]/g)) webGlobals.push({ name: match[1], mechanism: 'QuickJS-global-property', path: file, line: i + 1, owner: 'ScriptRuntime.installGlobals' });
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
  for (const key of ['androidRpc', 'androidRpcOccurrences', 'androidHandlerOnly', 'androidGlobals', 'webGlobals', 'webCallbacks', 'webCallbackRoutes', 'webGuestSources', 'webMemberRegistrations', 'webGuestBindings', 'webOwnerScopes', 'sharedGuestSources', 'ranges']) {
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
