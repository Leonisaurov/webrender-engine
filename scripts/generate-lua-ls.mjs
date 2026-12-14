#!/usr/bin/env node

/**
 * Generate Lua Language Server stubs from Aurora's verified binding contract.
 * The script transpiles the self-contained Web IDL-inspired descriptor module
 * with the TypeScript compiler already used by this repository; it adds no
 * product or development dependency.
 */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const descriptorPath = resolve(repositoryRoot, 'src/engine/scripting/web-idl.ts');
const outputPath = resolve(repositoryRoot, 'types/lua/aurora.d.lua');
const checkOnly = process.argv.includes('--check');

const source = await readFile(descriptorPath, 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
    removeComments: true,
  },
  fileName: descriptorPath,
}).outputText;
const descriptorModule = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const interfaces = descriptorModule.AURORA_WEB_IDL;

const baseTypes = {
  void: 'nil',
  any: 'any',
  boolean: 'boolean',
  byte: 'integer',
  'unsigned short': 'integer',
  'unsigned long': 'integer',
  long: 'integer',
  double: 'number',
  Function: 'fun(...: any): any',
  DOMString: 'string',
  Node: 'Node',
  NodeOrDOMString: 'Node|string',
  DocumentFragment: 'DocumentFragment',
  Element: 'Element',
  Event: 'Event',
  EventTarget: 'EventTarget',
  Document: 'Document',
  DOMTokenList: 'DOMTokenList',
  DOMStringMap: 'DOMStringMap',
  CSSStyleDeclaration: 'CSSStyleDeclaration',
  Storage: 'Storage',
  Location: 'Location',
  History: 'History',
  Navigator: 'Navigator',
  PopStateEvent: 'PopStateEvent',
  HashChangeEvent: 'HashChangeEvent',
  URL: 'URL',
  URLSearchParams: 'URLSearchParams',
  FormData: 'FormData',
  ValidityState: 'ValidityState',
  DOMRectReadOnly: 'DOMRectReadOnly',
  Performance: 'Performance',
  MediaQueryList: 'MediaQueryList',
  MediaQueryListEvent: 'MediaQueryListEvent',
  EventListener: 'EventListener',
  EventListenerOptions: 'EventListenerOptions',
  'sequence<EventTarget>': 'EventTarget[]',
  MutationObserverOptions: 'MutationObserverOptions',
  MutationRecord: 'MutationRecord',
  'sequence<Node>': 'Node[]',
  'sequence<Element>': 'Element[]',
  'sequence<DOMRectReadOnly>': 'DOMRectReadOnly[]',
  'sequence<MutationRecord>': 'MutationRecord[]',
  'sequence<DOMString>': 'string[]',
  'sequence<sequence<DOMString>>': 'string[][]',
};

function luaType(webIdlType) {
  const nullable = webIdlType.endsWith('?');
  const base = nullable ? webIdlType.slice(0, -1) : webIdlType;
  const converted = baseTypes[base];
  if (!converted) throw new Error(`No LuaLS mapping for Web IDL type: ${webIdlType}`);
  return nullable ? `${converted}|nil` : converted;
}

const lines = [
  '---@meta',
  '-- Generated from src/engine/scripting/web-idl.ts by scripts/generate-lua-ls.mjs.',
  '-- This describes the currently verified subset exposed by Aurora, not all browser APIs.',
  '',
  '---@alias EventListener fun(event: Event): any',
  '---@alias EventListenerOptions table|boolean',
  '---@class EventInit',
  '---@field bubbles? boolean',
  '---@field cancelable? boolean',
  '---@class PopStateEventInit: EventInit',
  '---@field state? string|nil',
  '---@class HashChangeEventInit: EventInit',
  '---@field oldURL? string',
  '---@field newURL? string',
  '---@class KeyboardEventInit: EventInit',
  '---@field key? string',
  '---@field code? string',
  '---@field repeat? boolean',
  '---@field altKey? boolean',
  '---@field ctrlKey? boolean',
  '---@field shiftKey? boolean',
  '---@field metaKey? boolean',
  '---@class MouseEventInit: EventInit',
  '---@field clientX? number',
  '---@field clientY? number',
  '---@field pageX? number',
  '---@field pageY? number',
  '---@field button? number',
  '---@field buttons? number',
  '---@field altKey? boolean',
  '---@field ctrlKey? boolean',
  '---@field shiftKey? boolean',
  '---@field metaKey? boolean',
  '---@field detail? integer',
  '---@field relatedTarget? EventTarget',
  '---@class WheelEventInit: MouseEventInit',
  '---@field deltaX? number',
  '---@field deltaY? number',
  '---@field deltaMode? integer',
  '---@class InputEventInit: EventInit',
  '---@field data? string|nil',
  '---@field inputType? string',
  '---@class MutationObserverOptions',
  '---@field childList? boolean',
  '---@field attributes? boolean',
  '---@field characterData? boolean',
  '---@field subtree? boolean',
  '---@field attributeOldValue? boolean',
  '---@field characterDataOldValue? boolean',
  '---@field attributeFilter? string[]',
  '',
];

for (const iface of interfaces) {
  const localName = ['URL', 'URLSearchParams', 'FormData'].includes(iface.name) ? `${iface.name}Object` : iface.name;
  const parent = iface.inherits ? `: ${iface.inherits}` : '';
  lines.push(`---@class ${iface.name}${parent}`);
  for (const attribute of iface.attributes) {
    const readOnly = attribute.readonly ? ' (read-only)' : '';
    lines.push(`---@field ${attribute.name} ${luaType(attribute.type)}${readOnly}`);
  }
  lines.push(`local ${localName} = {}`, '');

  for (const operation of iface.operations) {
    for (const argument of operation.arguments) {
      const annotationType = luaType(argument.type);
      if (argument.variadic) {
        lines.push(`---@param ... ${annotationType}`);
      } else if (argument.optional) {
        lines.push(`---@param ${argument.name}? ${annotationType}`);
      } else {
        lines.push(`---@param ${argument.name} ${annotationType}`);
      }
    }
    lines.push(`---@return ${luaType(operation.returns)}`);
    const args = operation.arguments.filter((argument) => !argument.variadic).map((argument) => argument.name);
    const hasVarargs = operation.arguments.some((argument) => argument.variadic);
    if (hasVarargs) args.push('...');
    lines.push(`function ${localName}:${operation.name}(${args.join(', ')}) end`, '');
  }
}

lines.push(
  '---@class AuroraFetchRequest',
  '-- Opaque, one-use token returned by fetch; only the task that created it may await it.',
  '',
  '---@class AuroraFetchOptions',
  '---@field method? string',
  '---@field body? string',
  '---@field headers? table[] Array of {name, value} string pairs.',
  '',
  '---@class AuroraFetchResponse',
  '---@field status integer',
  '---@field ok boolean',
  '---@field url string',
  '---@field bodyUsed boolean',
  '---@field text fun(): string',
  '---@field json fun(): any',
  '',
  '---@class AuroraJSON',
  '---@field null table Sentinel used for JSON null values returned by fetch().json().',
  '',
  '---@class AuroraTask',
  '---@field spawn fun(callback: fun(...: any): any, ...: any): thread',
  '---@field wait fun(milliseconds?: number): boolean',
  '---@field await fun(request: AuroraFetchRequest): AuroraFetchResponse',
  '---@field cancel fun(thread: thread): boolean',
  '',
  '---@type Document',
  'document = nil',
  '',
  '---@type Window',
  'window = nil',
  '',
  '---@type Navigator',
  'navigator = nil',
  '',
  '---@type Console',
  'console = nil',
  '',
  '---@type fun(callback: fun(records: MutationRecord[], observer: MutationObserver): any): MutationObserver',
  'MutationObserver = nil',
  '',
  '---@type fun(url: string, base?: string): URL',
  'URL = nil',
  '',
  '---@type fun(init?: string): URLSearchParams',
  'URLSearchParams = nil',
  '',
  '---@type fun(form?: Element): FormData',
  'FormData = nil',
  '',
  '---@type fun(type: string, eventInitDict?: EventInit): Event',
  'Event = nil',
  '',
  '---@type fun(type: string, keyboardEventInitDict?: KeyboardEventInit): Event',
  'KeyboardEvent = nil',
  '',
  '---@type fun(type: string, mouseEventInitDict?: MouseEventInit): Event',
  'MouseEvent = nil',
  '',
  '---@type fun(type: string, wheelEventInitDict?: WheelEventInit): Event',
  'WheelEvent = nil',
  '',
  '---@type fun(type: string, inputEventInitDict?: InputEventInit): Event',
  'InputEvent = nil',
  '',
  '---@type fun(type: string, popStateEventInitDict?: PopStateEventInit): PopStateEvent',
  'PopStateEvent = nil',
  '',
  '---@type fun(type: string, hashChangeEventInitDict?: HashChangeEventInit): HashChangeEvent',
  'HashChangeEvent = nil',
  '',
  '---@type AuroraTask',
  'task = nil',
  '',
  '---@type AuroraJSON',
  'json = nil',
  '',
  '---@param ... any',
  '---@return nil',
  'function print(...) end',
  '',
  '---@param url string',
  '---@param options? AuroraFetchOptions',
  '---@return AuroraFetchRequest',
  'function fetch(url, options) end',
  '',
  '---@param callback fun(...: any): any',
  '---@param delay? integer',
  '---@return integer',
  'function setTimeout(callback, delay) end',
  '',
  '---@param callback fun(...: any): any',
  '---@param delay? integer',
  '---@return integer',
  'function setInterval(callback, delay) end',
  '',
  '---@param id integer',
  '---@return nil',
  'function clearTimeout(id) end',
  '',
  '---@param id integer',
  '---@return nil',
  'function clearInterval(id) end',
  '',
  '---@param callback fun(timestamp: number): any',
  '---@return integer',
  'function requestAnimationFrame(callback) end',
  '',
  '---@param id integer',
  '---@return nil',
  'function cancelAnimationFrame(id) end',
  '',
  '---@param callback fun(...: any): any',
  '---@return nil',
  'function queueMicrotask(callback) end',
  '',
);

const output = `${lines.join('\n').trimEnd()}\n`;
if (checkOnly) {
  const existing = await readFile(outputPath, 'utf8').catch(() => null);
  if (existing !== output) {
    console.error('LuaLS annotations are stale. Run: node scripts/generate-lua-ls.mjs');
    process.exitCode = 1;
  } else {
    console.log('LuaLS annotations are up to date.');
  }
} else {
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, output);
  console.log(`Generated ${outputPath}`);
}
