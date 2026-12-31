// Lua page scripts execute in the official Lua 5.4.9 C VM compiled to Wasm.
// The vendored Seis Tonos interpreter remains a differential reference only.
import { LuaCanvas2DState } from './canvas2d';
import {LuaGLTypedData,LUA_GL_MAX_BYTES} from './webgl';
import { LuaTextTrackState, LuaTextTrack } from './text-tracks';
import {HOST_REGEX_MAX_UTF8_BYTES} from '../scripting/host-regex-profile';
import { LuaRawMediaBytes,MAX_BASE64_LOOP_UTF8_BYTES } from './base64-loop';
import { LuaAudioState,LuaAudioAwait,LuaAudioEventTarget } from './audio';
import { LuaMediaStreamState, LuaMediaStreamEventTarget, MAX_LUA_MEDIA_APPEND_BYTES } from './media-streams';
import { LUA_CANVAS_MAX_PIXEL_SEQUENCE } from '../graphics/lua-canvas2d-profile';
import { EngineEvent, EngineHashChangeEvent, EnginePopStateEvent, dispatchEvent as dispatchDomEvent } from '../events/events';
import { DomNode, Element } from '../dom/nodes';
import { MAX_DOM_TRAVERSAL_NODES } from '../dom/limits';
import { createMutationObserver, destroyMutationObserver, type MutationRecordSnapshot } from '../dom/mutation';
import { InlineStyleDeclaration } from '../css/styledecl';
import {
  LuaMutationObserver,
  LuaMutationRecord,
  LuaLocationFacade,
  LuaPerformanceFacade,
  LuaURLFacade,
  LuaURLSearchParamsFacade,
  LuaFormDataFacade,
  LuaMediaQueryListFacade,
  LuaMediaQueryListEvent,
  LuaDOMRectJSONSnapshot,
  MAX_LUA_FORM_DATA_BYTES,
  MAX_LUA_FORM_DATA_ENTRIES,
  MAX_LUA_HOST_SEQUENCE_LENGTH,
  WEB_API_IMPLEMENTATIONS,
  inheritedAttributes,
  inheritedOperations,
  interfaceForHost,
  type LuaBindingContext,
  type LuaConsoleFacade,
  type LuaWindowFacade,
} from './bindings';
import { AURORA_WEB_IDL, type WebIDLArgument, type WebIDLInterface } from '../scripting/web-idl';
import { resolveVirtualFetchResponseUrl, resolveVirtualFetchUrl } from '../scripting/virtual-fetch-origin';
import { enqueuePlatformMicrotask as enqueueHostPlatformMicrotask } from '../scheduler';
import { collectFormDataEntries } from '../scripting/form-data';
import { DEFAULT_GEOMETRY_BUDGET, type GeometryBudget } from '../layout/client-rects';
import type { LuaValue } from './vendor/seis-tonos/luaValues';

interface LuaWasmModule {
  [name: string]: any;
  HEAPU8: Uint8Array;
  HEAPU32: Uint32Array;
  HEAP32: Int32Array;
  _aurora_lua_memory_remaining(state: number): number;
  _aurora_lua_force_gc(state: number): number;
  _aurora_lua_begin_handle_gc_window(state: number, handleId: number): number;
  _aurora_lua_finish_handle_gc_window(state: number): number;
  _aurora_lua_load_module_source(state: number, source: number, length: number, chunkName: number): number;
  _aurora_lua_push_caller_source(state: number): number;
  UTF8ToString(pointer: number, maxBytes?: number): string;
  stringToUTF8(value: string, pointer: number, maxBytes: number): void;
  lengthBytesUTF8(value: string): number;
}

interface ListenerRecord {
  target: DomNode | LuaWindowFacade | LuaMediaQueryListFacade | LuaTextTrack | LuaMediaStreamEventTarget | LuaAudioEventTarget;
  type: string;
  callback: LuaFunctionToken;
  capture: boolean;
  wrapper: (event: EngineEvent) => void;
  once: boolean;
  fired: boolean;
}

interface TimerRecord {
  kind: 'timeout' | 'interval' | 'raf';
  callback: LuaFunctionToken;
  hostId: number | null;
  retained: boolean;
}

interface LuaFunctionToken {
  readonly __auroraLuaFunction: true;
  readonly pointer: number;
  readonly reference: number;
  activeCalls: number;
  retainedUses: number;
}

interface LuaTaskRecord {
  thread: number;
  threadReference: number;
  callback: LuaFunctionToken;
  timerId: number | null;
  running: boolean;
  cancelRequested: boolean;
  initialArgumentCount: number;
  resumeValue: LuaTaskResume | null;
  awaitingFetchId: number | null;
  awaitingHostId: number | null;
}

interface LuaFetchResponse {
  status: number;
  ok: boolean;
  url: string;
  body: Uint8Array;
  statusText: string;
  headers: Array<[string, string]>;
}

type LuaFetchSettlement =
  | { fulfilled: true; response: LuaFetchResponse }
  | { fulfilled: false; error: string };

type LuaTaskResume =
  | { kind: 'wait' }
  | ({ kind: 'fetch' } & LuaFetchSettlement)
  | ({ kind:'host' } & LuaHostSettlement);

type LuaHostSettlement={fulfilled:true;value:unknown}|{fulfilled:false;error:string};
interface LuaHostRequest {id:number;ownerThread:number;consumerThread:number|null;settlement:LuaHostSettlement|null;}

interface LuaFetchRequest {
  id: number;
  ownerThread: number;
  controller: AbortController;
  consumerThread: number | null;
  settlement: LuaFetchSettlement | null;
}

interface LuaMutationObserverRecord {
  observer: LuaMutationObserver;
  callback: LuaFunctionToken;
}

interface DeferredLuaCallback {
  invoke(): void;
  release(): void;
}

interface LuaQueuedMicrotask {
  callback: LuaFunctionToken;
  retained: boolean;
}

const LUA_TNIL = 0;
const LUA_TBOOLEAN = 1;
const LUA_TNUMBER = 3;
const LUA_TSTRING = 4;
const LUA_TTABLE = 5;
const LUA_TFUNCTION = 6;
const LUA_TUSERDATA = 7;
const LUA_TTHREAD = 8;
const LUA_OK = 0;
const LUA_YIELD = 1;
const MAX_LUA_EVENT_LISTENERS = 4096;
const MAX_SYNCHRONOUS_EVENT_CALLBACK_DEPTH = 32;
const MAX_LUA_HOST_TO_VM_REENTRANCY_DEPTH = 32;
const MAX_DEFERRED_CALLBACK_QUEUE = 1024;
const MAX_DEFERRED_CALLBACKS_PER_FLUSH = 64;
const MAX_DEFERRED_CALLBACK_FLUSH_MS = 25;
const MAX_FETCH_REQUESTS = 64;
const MAX_HOST_REQUESTS=16;
const MAX_FETCH_RESPONSE_BYTES = 1 * 1024 * 1024;
const FETCH_RESUME_MEMORY_MARGIN = 64 * 1024;
const MAX_FETCH_JSON_NODES = 32_768;
const MAX_FETCH_JSON_DEPTH = 64;
const FETCH_JSON_VALUE_OVERHEAD_BYTES = 192;
const MAX_LUA_MODULE_SOURCE_BYTES = 1 * 1024 * 1024;
const MAX_LUA_HOST_STRING_BYTES = 5 * 1024 * 1024;
const MAX_LUA_HOST_TRANSFER_BYTES = 5 * 1024 * 1024;
const MAX_LUA_HOST_VARIADIC_ARGUMENTS = MAX_LUA_HOST_SEQUENCE_LENGTH;
const MAX_LUA_HOST_VARIADIC_STRING_BYTES = 5 * 1024 * 1024;
const MAX_LUA_URL_INPUT_CHARS = 1_000_000;
const MAX_LUA_URL_INPUT_BYTES = MAX_LUA_URL_INPUT_CHARS * 3;
const MAX_LUA_MUTATION_OBSERVERS = 128;
const MAX_LUA_MUTATION_RECORDS = 512;
const MAX_LUA_TOTAL_MUTATION_RECORDS = 4096;
const MAX_LUA_ACTIVE_TASKS = 128;
const MAX_LUA_CALLBACK_TIMERS = 1024;
const MAX_LUA_PENDING_MICROTASKS = 1024;

interface LuaHostTransferBudget {
  sequenceItems: number;
  stringBytes: number;
}

function measureUtf8BytesAtMost(value: string, maximumBytes: number): number | null {
  let bytes = 0;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code <= 0x7f) bytes++;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index++;
      } else bytes += 3;
    } else bytes += 3;
    if (bytes > maximumBytes) return null;
  }
  return bytes;
}

const OP_PRINT = -1001;
const OP_TASK_SPAWN = -1002;
const OP_TASK_CANCEL = -1003;
const OP_GLOBAL_SET_TIMEOUT = -1004;
const OP_GLOBAL_SET_INTERVAL = -1005;
const OP_GLOBAL_CLEAR_TIMER = -1006;
const OP_GLOBAL_RAF = -1007;
const OP_GLOBAL_CANCEL_RAF = -1008;
const OP_GLOBAL_FETCH = -1009;
const OP_GLOBAL_JSON_DECODE = -1010;
const OP_GLOBAL_RESOLVE_LUA_MODULE = -1011;
const OP_GLOBAL_LOAD_LUA_MODULE = -1012;
const OP_GLOBAL_MUTATION_OBSERVER = -1013;
const OP_GLOBAL_URL_CONSTRUCTOR = -1014;
const OP_GLOBAL_URL_SEARCH_PARAMS_CONSTRUCTOR = -1015;
const OP_GLOBAL_FORM_DATA_CONSTRUCTOR = -1016;
const OP_GLOBAL_EVENT_CONSTRUCTOR = -1017;
const OP_GLOBAL_QUEUE_MICROTASK = -1018;
const OP_GLOBAL_KEYBOARD_EVENT_CONSTRUCTOR = -1019;
const OP_GLOBAL_MOUSE_EVENT_CONSTRUCTOR = -1020;
const OP_GLOBAL_WHEEL_EVENT_CONSTRUCTOR = -1021;
const OP_GLOBAL_INPUT_EVENT_CONSTRUCTOR = -1022;
const OP_GLOBAL_POPSTATE_EVENT_CONSTRUCTOR = -1023;
const OP_GLOBAL_HASHCHANGE_EVENT_CONSTRUCTOR = -1024;
const OP_GLOBAL_FETCH_DECODE = -1025;

const INSTRUCTION_GUARD_SOURCE = `
do
  local budget_hit = __aurora_budget_hit
  __aurora_budget_hit = nil
  local raw_pcall, raw_xpcall = pcall, xpcall
  __aurora_internal_pcall = raw_pcall
  local raw_resume = coroutine.resume
  local pack, unpack = table.pack, table.unpack
  local gsub = string.gsub
  local select, lua_type = select, type
  local function guard(result)
    if budget_hit() then error("Lua instruction budget exceeded", 0) end
    return unpack(result, 1, result.n)
  end
  pcall = function(...) return guard(pack(raw_pcall(...))) end
  xpcall = function(...) return guard(pack(raw_xpcall(...))) end
  coroutine.resume = function(...)
    if select("#", ...) == 0 then
      error("bad argument #1 to 'coroutine.resume' (thread expected, got no value)", 0)
    end
    local thread = select(1, ...)
    if lua_type(thread) ~= "thread" then
      error("bad argument #1 to 'coroutine.resume' (thread expected, got " .. lua_type(thread) .. ")", 0)
    end
    local result = pack(raw_pcall(raw_resume, ...))
    if not result[1] then
      local message = tostring(result[2])
      message = gsub(message, "^.-: bad argument", "bad argument", 1)
      message = gsub(message, "'raw_resume'", "'coroutine.resume'", 1)
      error(message, 0)
    end
    return guard(pack(unpack(result, 2, result.n)))
  end
end
`;

const TASK_BOOTSTRAP_SOURCE = `
local active_tasks = setmetatable({}, { __mode = "k" })
local pack, unpack = table.pack, table.unpack
local module_type, module_next, module_rawset = type, next, rawset
local module_getmetatable, module_setmetatable = getmetatable, setmetatable
local json_null = setmetatable({}, { __tostring = function() return "json.null" end })
local json_decode = __aurora_json_decode
local decode_fetch_body = __aurora_fetch_decode
__aurora_json_decode = nil
__aurora_fetch_decode = nil
json = { null = json_null }

local resolve_lua_module = __aurora_resolve_lua_module
local load_lua_module = __aurora_load_lua_module
local internal_pcall = __aurora_internal_pcall
__aurora_resolve_lua_module = nil
__aurora_load_lua_module = nil
__aurora_internal_pcall = nil
local loaded_lua_modules = {}
local loaded_lua_module_dependencies = {}
local loading_lua_modules = {}
local active_lua_module_sources = setmetatable({}, { __mode = "k" })
local active_lua_module_records = setmetatable({}, { __mode = "k" })
local function invalidate_lua_module_tree(module_id, visited)
  if visited[module_id] then return end
  visited[module_id] = true
  local dependencies = loaded_lua_module_dependencies[module_id]
  loaded_lua_module_dependencies[module_id] = nil
  loaded_lua_modules[module_id] = nil
  if dependencies then
    for dependency in module_next, dependencies do
      invalidate_lua_module_tree(dependency, visited)
    end
  end
end
local function merge_lua_module_exports(target, source)
  if module_type(source) ~= "table" then return false end
  for key, value in module_next, source do
    module_rawset(target, key, value)
  end
  local metatable = module_getmetatable(source)
  if metatable ~= nil then
    if module_type(metatable) ~= "table" then return false end
    module_setmetatable(target, metatable)
  end
  return true
end
local coroutine_running = coroutine.running
local raw_coroutine_yield = coroutine.yield
local function guarded_coroutine_yield(...)
  local thread = coroutine_running()
  if active_lua_module_sources[thread] ~= nil then
    error("Lua module initialization cannot yield", 2)
  end
  return raw_coroutine_yield(...)
end
coroutine.yield = guarded_coroutine_yield
require = function(name)
  if type(name) ~= "string" then
    error("bad argument #1 to 'require' (string expected)", 2)
  end
  local thread = coroutine_running()
  local module_id = resolve_lua_module(name, active_lua_module_sources[thread])
  local cached = loaded_lua_modules[module_id]
  if cached ~= nil then return cached end
  local loading_record = loading_lua_modules[module_id]
  if loading_record and loading_record.thread == thread then
    loading_record.circular = true
    return loading_record.exports
  end
  if loading_record ~= nil then
    error("Lua module is already being initialized by another coroutine: " .. module_id, 2)
  end
  local parent_record = active_lua_module_records[thread]
  local record = { thread = thread, exports = {}, circular = false, children = {} }
  if parent_record then parent_record.children[module_id] = true end
  local module = { exports = record.exports }
  loading_lua_modules[module_id] = record
  local previous_lua_module_source = active_lua_module_sources[thread]
  local previous_lua_module_record = active_lua_module_records[thread]
  active_lua_module_sources[thread] = module_id
  active_lua_module_records[thread] = record
  local result = table.pack(internal_pcall(function()
    local chunk_results = pack(load_lua_module(module_id)(record.exports, module))
    local value = chunk_results[1]
    if value == nil then
      if module.exports ~= record.exports then
        value = module.exports
      end
      if value == nil then
        if module_next(record.exports) ~= nil then
          value = record.exports
        else
          value = true
        end
      end
    end
    if record.circular then
      if module.exports ~= record.exports then
        if not merge_lua_module_exports(record.exports, module.exports) then
          error("cyclic module must keep module.exports as a table", 0)
        end
        module.exports = record.exports
      end
      if chunk_results[1] ~= nil and chunk_results[1] ~= record.exports then
        if not merge_lua_module_exports(record.exports, chunk_results[1]) then
          error("cyclic module must return a table of partial exports", 0)
        end
      end
      value = record.exports
    end
    return value
  end))
  active_lua_module_sources[thread] = previous_lua_module_source
  active_lua_module_records[thread] = previous_lua_module_record
  if loading_lua_modules[module_id] == record then loading_lua_modules[module_id] = nil end
  if not result[1] then
    for dependency in module_next, record.children do
      invalidate_lua_module_tree(dependency, {})
    end
    error(result[2], 2)
  end
  loaded_lua_modules[module_id] = result[2]
  loaded_lua_module_dependencies[module_id] = record.children
  return result[2]
end

task.wait = function(delay)
  local milliseconds = tonumber(delay) or 0
  if milliseconds < 0 then milliseconds = 0 end
  if milliseconds > 60000 then milliseconds = 60000 end
  return guarded_coroutine_yield({ __aurora_task_wait = true, delay = milliseconds })
end

task.await = function(promise)
  local thread, is_main = coroutine_running()
  if is_main or not active_tasks[thread] then
    error("task.await must be called inside task.spawn", 2)
  end
  local fulfilled, value, result_kind = guarded_coroutine_yield({
    __aurora_task_await = true,
    request = promise,
  })
  if not fulfilled then error(value, 2) end
  if result_kind == 'host' then return value end
  local function create_response()
    local response
    local used = false
    local function consume_body()
      if used then error("response body has already been consumed", 2) end
      used = true
      response.bodyUsed = true
      return value.body
    end
    -- Independent read state; the underlying Lua byte string is immutable.
    local headers = {}
    local values = {}
    for _, pair in ipairs(value.headers) do values[pair[1]] = pair[2] end
    function headers.get(self, name)
      if name == nil then name = self end
      return values[string.lower(tostring(name))]
    end
    function headers.has(self, name) return headers.get(self, name) ~= nil end
    function headers.entries()
      local items = {}
      for i,pair in ipairs(value.headers) do items[i] = { pair[1], pair[2] } end
      return items
    end
    response = {
      status = value.status,
      statusText = value.statusText,
      ok = value.ok,
      url = value.url,
      headers = headers,
      bodyUsed = false,
      text = function() return decode_fetch_body(consume_body()) end,
      json = function() return json_decode(decode_fetch_body(consume_body()), json_null) end,
      arrayBuffer = function() return consume_body() end,
      clone = function()
        if used then error("response body has already been consumed", 2) end
        return create_response()
      end,
    }
    return response
  end
  return create_response()
end

-- Buffered asynchronous XHR over the same origin/CSP-constrained fetch path.
-- No streaming, synchronous XHR, upload events, or credentials in this profile.
do
  local XHR = { UNSENT=0, OPENED=1, HEADERS_RECEIVED=2, LOADING=3, DONE=4 }
  local methods = {}
  local function reset_response(x)
    x.status=0; x.statusText=""; x.responseURL=""; x.response=nil; x.responseText=""
    x._headers=nil
  end
  local function invoke(cb, event)
    local ok, err = pcall(cb, event)
    if not ok then queueMicrotask(function() error(err, 0) end) end
  end
  local function fire(x, name, loaded)
    local event={type=name,target=x,currentTarget=x,loaded=loaded or 0,total=loaded or 0,lengthComputable=loaded~=nil}
    function event.preventDefault() end
    function event.stopPropagation() end
    function event.stopImmediatePropagation() event._stop=true end
    local handler=x["on"..name]
    local snapshot={}
    for i, item in ipairs(x._listeners[name] or {}) do snapshot[i]=item end
    if type(handler)=="function" then invoke(handler,event) end
    for _,item in ipairs(snapshot) do
      if event._stop then break end
      if item.active then
        if item.once then methods.removeEventListener(x,name,item.callback) end
        invoke(item.callback,event)
      end
    end
  end
  local function state(x, n)
    x.readyState=n
    fire(x,"readystatechange")
  end
  local function cancel(x)
    if x._timer then clearTimeout(x._timer); x._timer=nil end
    if x._task then task.cancel(x._task); x._task=nil end
    x._sending=false
    x._generation=x._generation+1
  end
  local function fail(x, kind)
    cancel(x); reset_response(x)
    local gen=x._generation
    state(x,4)
    if gen~=x._generation then return end
    fire(x,kind)
    if gen==x._generation then fire(x,"loadend") end
  end
  function XHR.new()
    local x={readyState=0,responseType="",timeout=0,withCredentials=false,_generation=0,_sending=false,_listeners={},_requestHeaders={}}
    reset_response(x)
    return setmetatable(x,{__index=methods})
  end
  function methods:addEventListener(name,callback,options)
    if type(callback)~="function" then return end
    name=tostring(name)
    local list=self._listeners[name] or {}
    self._listeners[name]=list
    for _,item in ipairs(list) do if item.active and item.callback==callback then return end end
    if #list>=256 then error("XHR listener limit exceeded",2) end
    list[#list+1]={callback=callback,once=type(options)=="table" and options.once==true,active=true}
  end
  function methods:removeEventListener(name,callback)
    local list=self._listeners[tostring(name)] or {}
    for i=#list,1,-1 do
      if list[i].callback==callback then list[i].active=false; table.remove(list,i) end
    end
  end
  function methods:open(method,url,async)
    if async==false then error("synchronous XMLHttpRequest is not supported",2) end
    method=string.upper(tostring(method))
    if not string.match(method,"^[%w!#$%%&'*+.^_\`|~-]+$") or method=="CONNECT" or method=="TRACE" or method=="TRACK" then
      error("invalid XMLHttpRequest method",2)
    end
    cancel(self); reset_response(self)
    self._method=method; self._url=tostring(url); self._requestHeaders={}
    state(self,1)
  end
  function methods:setRequestHeader(name,value)
    if self.readyState~=1 or self._sending then error("setRequestHeader requires an opened request",2) end
    name=string.lower(tostring(name)); value=tostring(value)
    if not string.match(name,"^[%w!#$%%&'*+.^_\`|~-]+$") or string.find(value,"[\\r\\n%z]") then error("invalid request header",2) end
    value=string.match(value,"^%s*(.-)%s*$")
    for _,pair in ipairs(self._requestHeaders) do
      if pair[1]==name then pair[2]=pair[2]..", "..value; return end
    end
    if #self._requestHeaders>=64 then error("XHR request header limit exceeded",2) end
    self._requestHeaders[#self._requestHeaders+1]={name,value}
  end
  function methods:getResponseHeader(name)
    return self._headers and self._headers.get(name) or nil
  end
  function methods:getAllResponseHeaders()
    local out={}
    if self._headers then for _,pair in ipairs(self._headers.entries()) do out[#out+1]=pair[1]..": "..pair[2].."\\r\\n" end end
    return table.concat(out)
  end
  function methods:send(body)
    if self.readyState~=1 or self._sending then error("send requires an opened request",2) end
    if self.withCredentials then error("credentialed XMLHttpRequest is not supported",2) end
    if body~=nil and type(body)~="string" then error("XHR request body must be a string",2) end
    if self._method=="GET" or self._method=="HEAD" then body=nil end
    if self.responseType~="" and self.responseType~="text" and self.responseType~="arraybuffer" and self.responseType~="json" then
      error("unsupported XMLHttpRequest responseType",2)
    end
    local timeout=tonumber(self.timeout) or 0
    self._sending=true; self._generation=self._generation+1
    local gen=self._generation
    local function active() return self._sending and gen==self._generation end
    fire(self,"loadstart")
    if not active() then return end
    self._task=task.spawn(function()
      local ok,r=pcall(function() return task.await(fetch(self._url,{method=self._method,headers=self._requestHeaders,body=body})) end)
      if not active() then return end
      if not ok then fail(self,"error"); return end
      self.status=r.status; self.statusText=r.statusText; self.responseURL=r.url; self._headers=r.headers
      state(self,2)
      if not active() then return end
      local raw=r.arrayBuffer()
      local mode=self.responseType
      if mode=="arraybuffer" then self.response=raw
      else
        local decoded,text=pcall(decode_fetch_body,raw)
        if not decoded then fail(self,"error"); return end
        if mode=="json" then
          local parsed,value=pcall(json_decode,text,json_null)
          self.response=parsed and value or nil
        else self.response=text; self.responseText=text end
      end
      state(self,3)
      if not active() then return end
      fire(self,"progress",#raw)
      if not active() then return end
      if self._timer then clearTimeout(self._timer); self._timer=nil end
      self._task=nil; self._sending=false
      state(self,4)
      if self._generation~=gen then return end
      fire(self,"load",#raw)
      if self._generation==gen then fire(self,"loadend",#raw) end
    end)
    if timeout>0 then
      self._timer=setTimeout(function() if active() then fail(self,"timeout") end end,timeout)
    end
  end
  function methods:abort()
    if self._sending then
      local before=self._generation
      fail(self,"abort")
      if self._generation==before+1 then self.readyState=0 end
    else
      cancel(self); reset_response(self); self.readyState=0
    end
  end
  XMLHttpRequest=XHR
end

__aurora_task_start = function(callback, ...)
  local thread = coroutine.running()
  active_tasks[thread] = true
  local result = pack(pcall(callback, ...))
  active_tasks[thread] = nil
  if not result[1] then error(result[2], 0) end
  return unpack(result, 2, result.n)
end
`;

/**
 * One official Lua 5.4.9 VM and one isolated Wasm memory per HTML document.
 * DOM objects cross into Lua as canonical full userdata with opaque handles.
 */
export class LuaScriptRuntime implements LuaBindingContext {
  readonly engine: any;
  readonly canvas2d: LuaCanvas2DState;
  readonly textTracks: LuaTextTrackState;
  readonly mediaStreams: LuaMediaStreamState;
  readonly audio: LuaAudioState;
  geometryBudget: GeometryBudget = { ...DEFAULT_GEOMETRY_BUDGET };
  readonly windowFacade: LuaWindowFacade;
  readonly locationFacade: LuaLocationFacade;
  readonly performanceFacade: LuaPerformanceFacade = new LuaPerformanceFacade(monotonicNow);
  readonly consoleFacade: LuaConsoleFacade = { __auroraLuaConsole: true };
  private module: LuaWasmModule | null = null;
  private state = 0;
  private readonly interfaces: WebIDLInterface[];
  private readonly interfaceIds = new Map<string, number>();
  private readonly interfaceById = new Map<number, WebIDLInterface>();
  private readonly operationIds = new Map<string, number>();
  private readonly operationsById = new Map<number, WebIDLInterface['operations'][number]>();
  private readonly objectHandles = new WeakMap<object, number>();
  private readonly objectsByHandle = new Map<number, object>();
  private readonly objectHandleReferences = new Map<number, number>();
  private readonly functionTokens = new Map<number, LuaFunctionToken>();
  private readonly listenerRecords = new Set<ListenerRecord>();
  private readonly activeMediaQueryLists = new Set<LuaMediaQueryListFacade>();
  private readonly mutationObservers = new Map<number, LuaMutationObserverRecord>();
  private readonly mutationRecordBudget = { maxQueuedRecords: MAX_LUA_TOTAL_MUTATION_RECORDS, queuedRecords: 0 };
  private readonly timers = new Map<number, TimerRecord>();
  private readonly tasks = new Map<number, LuaTaskRecord>();
  private readonly fetchRequests = new Map<number, LuaFetchRequest>();
  private readonly functionFrames: Array<Set<LuaFunctionToken>> = [];
  private readonly deferredCallbacks: DeferredLuaCallback[] = [];
  private readonly pendingMicrotasks = new Set<LuaQueuedMicrotask>();
  private readonly dialogCloseEventTimerIds = new Set<number>();
  private nextObjectHandle = 1;
  private nextTimerId = 1;
  private nextFetchRequestId = 1;
  private nextHostRequestId=1;
  private readonly hostRequests=new Map<number,LuaHostRequest>();
  private taskStarterReference: number | null = null;
  private consoleCompleterReference: number | null = null;
  private running = false;
  private hostToVmStringConversionDepth = 0;
  private synchronousEventDispatchDepth = 0;
  private synchronousEventCallbackDepth = 0;
  private flushingDeferred = false;
  private disposed = false;

  private constructor(engine: any) {
    this.engine = engine;
    this.canvas2d = new LuaCanvas2DState(engine);
    this.textTracks = new LuaTextTrackState(engine);
    this.mediaStreams = new LuaMediaStreamState(engine);
    this.audio=new LuaAudioState(engine);
    if (!engine.windowEventTarget) {
      engine.windowEventTarget = Object.freeze({ __auroraLuaWindow: true as const, __auroraWindowTarget: true as const });
    }
    this.windowFacade = engine.windowEventTarget;
    this.locationFacade = new LuaLocationFacade(engine);
    this.interfaces = findAllInterfaces();
    let nextInterfaceId = 1;
    let nextOperationId = 1;
    for (const iface of this.interfaces) {
      this.interfaceIds.set(iface.name, nextInterfaceId);
      this.interfaceById.set(nextInterfaceId, iface);
      nextInterfaceId++;
      for (const operation of inheritedOperations(iface).values()) {
        if (this.operationIds.has(operation.implementation)) continue;
        this.operationIds.set(operation.implementation, nextOperationId);
        this.operationsById.set(nextOperationId, operation);
        nextOperationId++;
      }
    }
  }

  static async create(engine: any): Promise<LuaScriptRuntime> {
    const runtime = new LuaScriptRuntime(engine);
    try {
      await runtime.initialize();
      return runtime;
    } catch (error) {
      try { runtime.dispose(); } catch { /* Preserve the initialization failure. */ }
      throw error;
    }
  }

  /** Execute source text directly with the official Lua VM. */
  execute(source: string, filename: string): boolean {
    if (this.disposed || !this.module || !this.state) return false;
    if (source.length > 1_000_000) {
      this.reportLuaError(new Error('Lua source exceeds the 1 MB document limit'), filename);
      return false;
    }
    return this.withVmCall(() => this.executeSource(source, filename));
  }

  /** Interactive host tooling: compile-check expressions without executing them twice.
   * Uses the same sandboxed Lua state, source budget and error path as document scripts. */
  executeConsole(source: string, filename = 'devtools-console.lua'): boolean {
    if (this.disposed || !this.module || !this.state) return false;
    if (source.length > 100_000) {
      this.reportLuaError(new Error('Lua console command exceeds the source limit'), filename);
      return false;
    }
    return this.withVmCall(() => {
      const module = this.module!;
      const expression = source.trim().replace(/^return\s+/, '').replace(/;\s*$/, '');
      const expressionChunk = 'return ' + expression;
      const bytes = new TextEncoder().encode(expressionChunk);
      const pointer = module._malloc(bytes.length || 1);
      if (!pointer) throw new Error('Lua console source allocation failed');
      const top = module._lua_gettop(this.state);
      let expressionValid = false;
      try {
        module.HEAPU8.set(bytes, pointer);
        this.withCString('@' + filename, chunkName => {
          expressionValid = module._aurora_lua_load_module_source(this.state, pointer, bytes.length, chunkName) === LUA_OK;
        });
      } finally {
        module._lua_settop(this.state, top);
        module._free(pointer);
      }
      return this.executeSource(expressionValid ? 'local function __aurora_console_result(...) if select("#", ...) > 0 then print(...) end end; __aurora_console_result(' + expression + '\n)' : source, filename);
    });
  }

  dispatchWindowEvent(
    event: EngineEvent,
    targetWindow = false,
    eventPhase: 1 | 2 | 3 = 2,
    synchronous = false,
  ): boolean {
    if (this.disposed) return !event.defaultPrevented;
    const savedCurrentTarget = event.currentTarget;
    const savedEventPhase = event.eventPhase;
    if (targetWindow) event.target = this.windowFacade;
    event.currentTarget = this.windowFacade;
    event.eventPhase = eventPhase;
    const tracksSynchronousDispatch = targetWindow || synchronous;
    if (tracksSynchronousDispatch) this.synchronousEventDispatchDepth++;
    try {
      const captureGroups = eventPhase === 2 ? [true, false] : [eventPhase === 1];
      for (const capture of captureGroups) {
        for (const record of [...this.listenerRecords]) {
          if (record.target !== this.windowFacade || record.type !== event.type || record.capture !== capture) continue;
          record.wrapper(event);
          if (event.immediateStopped) break;
        }
        if (event.immediateStopped) break;
      }
      return !event.defaultPrevented;
    } finally {
      event.currentTarget = savedCurrentTarget;
      event.eventPhase = savedEventPhase;
      if (tracksSynchronousDispatch) this.synchronousEventDispatchDepth--;
    }
  }

  dispatchMediaQueryEvent(target: LuaMediaQueryListFacade, event: EngineEvent): boolean {
    if (this.disposed) return !event.defaultPrevented;
    event.target = target;
    event.propagationStopped = false;
    event.immediateStopped = false;
    event.currentTarget = target;
    event.eventPhase = 2;
    this.synchronousEventDispatchDepth++;
    try {
      for (const record of [...this.listenerRecords]) {
        if (record.target !== target || record.type !== event.type) continue;
        record.wrapper(event);
        if (event.immediateStopped) break;
      }
      return !event.defaultPrevented;
    } finally {
      event.currentTarget = null;
      event.eventPhase = 0;
      this.synchronousEventDispatchDepth--;
    }
  }

  fireMediaQueryChanges(): void {
    if (this.disposed) return;
    for (const target of [...this.activeMediaQueryLists]) {
      if (!this.activeMediaQueryLists.has(target)) continue;
      const matches = this.engine.evaluateMediaQuery(target.media);
      if (matches === target.lastMatches) continue;
      target.lastMatches = matches;
      this.dispatchMediaQueryEvent(target, new LuaMediaQueryListEvent(target.media, matches));
    }
  }

  setMediaQueryOnChange(target: LuaMediaQueryListFacade, callback: LuaValue | null): void {
    if (target.onchange === callback) return;
    const previous = target.onchange;
    if (previous) this.removeEventListener(target, 'change', previous, false);
    target.onchange = callback;
    if (callback) this.addEventListener(target, 'change', callback, false);
  }

  dispatchEvent(target: DomNode, event: EngineEvent): boolean {
    this.synchronousEventDispatchDepth++;
    try {
      return dispatchDomEvent(target, event);
    } finally {
      this.synchronousEventDispatchDepth--;
    }
  }

  queueDialogCloseEvent(target: Element): void {
    if (this.disposed) return;
    const ownerDocument = target.ownerDocument;
    let timerId = 0;
    timerId = this.engine.scheduleTimeout(() => {
      this.dialogCloseEventTimerIds.delete(timerId);
      if (this.disposed || this.engine.document !== ownerDocument) return;
      this.dispatchEvent(target, new EngineEvent('close', { bubbles: false, cancelable: false }));
    }, 0);
    this.dialogCloseEventTimerIds.add(timerId);
  }

  hostToLua(value: unknown): LuaValue {
    // The official adapter pushes host objects through pushHostValue at the
    // active C stack boundary. This method exists for the shared IDL context.
    if (value && typeof value === 'object' && !Array.isArray(value) && !interfaceForHost(value)) {
      throw new Error('Aurora refused to expose an unregistered host object to Lua');
    }
    return value as unknown as LuaValue;
  }

  luaToHost(value: LuaValue, _rawType: string): unknown {
    return value;
  }

  addEventListener(target: unknown, type: string, callback: LuaValue | null, options: any): void {
    if (callback === null) return;
    const fn = this.requireFunctionToken(callback);
    const capture = typeof options === 'boolean' ? options : !!options?.capture;
    const existing = [...this.listenerRecords].find((record) =>
      record.target === target && record.type === type && record.callback.pointer === fn.pointer && record.capture === capture);
    if (existing) return;
    if (this.listenerRecords.size >= MAX_LUA_EVENT_LISTENERS) {
      throw new Error(`Lua event listener limit exceeded (${MAX_LUA_EVENT_LISTENERS} active listeners per runtime)`);
    }
    this.retainFunction(fn);
    const record: ListenerRecord = {
      target: target as DomNode | LuaWindowFacade | LuaMediaQueryListFacade | LuaTextTrack | LuaMediaStreamEventTarget | LuaAudioEventTarget,
      type,
      callback: fn,
      capture,
      once: !!options?.once,
      fired: false,
      wrapper: (event) => {
        if (record.once && record.fired) return;
        if (record.once) {
          record.fired = true;
          this.retainFunction(fn);
        }
        try {
          if (record.once) this.removeListenerRecord(record);
          if (this.running && (this.synchronousEventDispatchDepth > 0 || type === 'reset')) {
            this.invokeSynchronousEventCallback(fn, event, type);
          } else {
            this.invokeCallback(fn, [event], `event:${type}`);
          }
        } finally {
          if (record.once) this.releaseFunction(fn);
        }
      },
    };
    let attachAttempted = false;
    try {
      if (target instanceof DomNode) {
        attachAttempted = true;
        target.addEventListener(type, record.wrapper, options);
      } else if((target instanceof LuaTextTrack || target instanceof LuaMediaStreamEventTarget || target instanceof LuaAudioEventTarget)){attachAttempted=true;target.addEventListener(type,record.wrapper);}
      this.listenerRecords.add(record);
      if (target instanceof LuaMediaQueryListFacade && !this.activeMediaQueryLists.has(target)) {
        target.lastMatches = this.engine.evaluateMediaQuery(target.media);
        this.activeMediaQueryLists.add(target);
      }
    } catch (error) {
      if (attachAttempted && (target instanceof DomNode || (target instanceof LuaTextTrack || target instanceof LuaMediaStreamEventTarget || target instanceof LuaAudioEventTarget))) {
        try { (target instanceof LuaTextTrack || target instanceof LuaMediaStreamEventTarget || target instanceof LuaAudioEventTarget)?target.removeEventListener(type,record.wrapper):target.removeEventListener(type, record.wrapper, { capture }); } catch { /* Preserve the registration failure. */ }
      }
      this.listenerRecords.delete(record);
      this.releaseFunction(fn);
      throw error;
    }
  }

  removeEventListener(target: unknown, type: string, callback: LuaValue | null, options: any): void {
    if (callback === null) return;
    const fn = this.requireFunctionToken(callback);
    const capture = typeof options === 'boolean' ? options : !!options?.capture;
    const record = [...this.listenerRecords].find((candidate) =>
      candidate.target === target && candidate.type === type && candidate.callback.pointer === fn.pointer && candidate.capture === capture);
    if (record) this.removeListenerRecord(record);
  }

  scheduleTimeout(callback: LuaValue, delay: number): number {
    return this.scheduleTimer('timeout', callback, delay);
  }

  scheduleMicrotask(callback: LuaValue): void {
    if (this.pendingMicrotasks.size >= MAX_LUA_PENDING_MICROTASKS) {
      throw new Error(`Lua queueMicrotask limit exceeded (${MAX_LUA_PENDING_MICROTASKS} pending callbacks per runtime)`);
    }
    const fn = this.requireFunctionToken(callback);
    const record: LuaQueuedMicrotask = { callback: fn, retained: false };
    const release = () => this.releaseQueuedMicrotask(record);
    try {
      this.retainFunction(fn);
      record.retained = true;
      this.pendingMicrotasks.add(record);
      const accepted = this.enqueuePlatformMicrotask(() => {
        if (!record.retained) return;
        this.pendingMicrotasks.delete(record);
        try {
          if (!this.disposed) this.invokeCallback(fn, [], 'queuemicrotask');
        } finally {
          release();
        }
      }, release, true);
      if (!accepted) throw new Error('The Engine microtask queue is disposed');
    } catch (error) {
      release();
      throw error;
    }
  }

  scheduleInterval(callback: LuaValue, delay: number): number {
    return this.scheduleTimer('interval', callback, delay);
  }

  clearTimer(id: number): void {
    const record = this.timers.get(id);
    if (!record) return;
    this.cancelTimerRecord(id, record);
  }

  scheduleRaf(callback: LuaValue): number {
    const fn = this.requireFunctionToken(callback);
    this.assertCallbackTimerCapacity();
    const id = this.nextTimerId++;
    const record: TimerRecord = { kind: 'raf', callback: fn, hostId: null, retained: false };
    try {
      this.retainFunction(fn);
      record.retained = true;
      this.timers.set(id, record);
      record.hostId = this.engine.scheduleRaf((time: number) => {
        if (this.disposed || this.timers.get(id) !== record) return;
        this.timers.delete(id);
        try {
          this.invokeCallback(fn, [time], 'requestAnimationFrame');
        } finally {
          this.releaseTimerFunction(record);
        }
      });
      return id;
    } catch (error) {
      if (this.timers.get(id) === record) this.timers.delete(id);
      try {
        if (record.hostId !== null) this.engine.cancelRaf(record.hostId);
      } finally {
        this.releaseTimerFunction(record);
      }
      throw error;
    }
  }

  cancelRaf(id: number): void {
    const record = this.timers.get(id);
    if (!record || record.kind !== 'raf') return;
    this.cancelTimerRecord(id, record);
  }

  writeConsole(level: 'log' | 'info' | 'warn' | 'error', values: LuaValue[]): void {
    this.engine.log?.(values.map((value) => String(value)), level, 'page');
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas2d.dispose();
    this.textTracks.dispose();
    this.mediaStreams.dispose();
    this.audio.dispose();
    this.hostRequests.clear();
    this.engine.cancelPlatformMicrotasks?.(this);
    for (const record of [...this.pendingMicrotasks]) this.releaseQueuedMicrotask(record);
    let timerCleanupError: unknown;
    let timerCleanupFailed = false;
    for (const id of [...this.dialogCloseEventTimerIds]) {
      try { this.engine.clearTimer?.(id); }
      catch (error) {
        if (!timerCleanupFailed) timerCleanupError = error;
        timerCleanupFailed = true;
      }
    }
    this.dialogCloseEventTimerIds.clear();
    for (const record of [...this.listenerRecords]) this.removeListenerRecord(record);
    this.activeMediaQueryLists.clear();
    for (const [id, record] of this.mutationObservers) {
      destroyMutationObserver(id);
      this.releaseFunction(record.callback);
    }
    this.mutationObservers.clear();
    for (const [id, record] of [...this.timers]) {
      try { this.cancelTimerRecord(id, record); }
      catch (error) {
        if (!timerCleanupFailed) timerCleanupError = error;
        timerCleanupFailed = true;
      }
    }
    this.timers.clear();
    for (const task of [...this.tasks.values()]) this.closeTask(task);
    this.tasks.clear();
    for (const id of [...this.fetchRequests.keys()]) this.cancelFetchRequest(id);
    for (const pending of this.deferredCallbacks.splice(0)) pending.release();
    if (this.module && this.state && this.taskStarterReference !== null) {
      this.module._aurora_lua_unref(this.state, this.taskStarterReference);
    }
    this.taskStarterReference = null;
    if (this.module && this.state && this.consoleCompleterReference !== null) this.module._aurora_lua_unref(this.state,this.consoleCompleterReference);
    this.consoleCompleterReference = null;
    if (this.module && this.state) this.module._aurora_lua_close(this.state);
    this.state = 0;
    this.module = null;
    this.objectsByHandle.clear();
    this.objectHandleReferences.clear();
    this.functionTokens.clear();
    if (timerCleanupFailed) {
      try { this.engine.reportError?.(timerCleanupError, 'lua:timer-cleanup'); } catch { /* Disposal must finish. */ }
    }
  }

  private async initialize(): Promise<void> {
    const nodeProcess = (globalThis as any).process;
    const wasmBase = nodeProcess?.cwd ? `${nodeProcess.cwd()}/public/lua-wasm/` : '/lua-wasm/';
    const moduleUrl = nodeProcess?.cwd
      ? `file://${nodeProcess.cwd().split('/').map((part: string) => encodeURIComponent(part)).join('/')}/public/lua-wasm/aurora-lua.js`
      : '/lua-wasm/aurora-lua.js';
    const imported = await import(moduleUrl);
    const module = await (imported.default as any)({
      locateFile: (path: string) => path.endsWith('.wasm') ? `${wasmBase}${path}` : path,
      auroraWebDispatch: (state: number, operation: number) => this.dispatchHostCall(state, operation),
      auroraWebIndex: (state: number, interfaceId: number) => this.dispatchHostIndex(state, interfaceId),
      auroraWebNewIndex: (state: number, interfaceId: number) => this.dispatchHostNewIndex(state, interfaceId),
      auroraRetainHandle: (_state: number, handleId: number) => this.retainObjectHandle(handleId),
      auroraReleaseHandle: (_state: number, handleId: number) => this.releaseObjectHandle(handleId),
      print: () => {},
      printErr: () => {},
    }) as LuaWasmModule;
    this.module = module;
    this.state = module._aurora_lua_create();
    if (!this.state) throw new Error('Lua 5.4.9 could not create a quota-limited state');
    for (const iface of this.interfaces) {
      const interfaceId = this.interfaceIds.get(iface.name)!;
      this.withCString(iface.name, (name) => {
        if (!module._aurora_lua_register_interface(this.state, name, interfaceId)) {
          throw new Error(`could not register Lua interface ${iface.name}`);
        }
      });
    }
    this.installGlobals();
    if (!this.executeSource(INSTRUCTION_GUARD_SOURCE, '<aurora-lua-guard>')) {
      throw new Error('could not install the Lua instruction guard');
    }
    if (!this.executeSource(TASK_BOOTSTRAP_SOURCE, '<aurora-task-bootstrap>')) {
      throw new Error('could not install the Aurora task API');
    }
    this.withCString('__aurora_task_start', (name) => module._lua_getglobal(this.state, name));
    const taskStarterReference = module._aurora_lua_reference(this.state, -1);
    if (taskStarterReference < 0) throw new Error('could not retain the Aurora task wrapper');
    this.taskStarterReference = taskStarterReference;
    module._lua_settop(this.state, 0);
    module._lua_pushnil(this.state);
    this.withCString('__aurora_task_start', (name) => module._lua_setglobal(this.state, name));
    this.installConsoleCompleter();
  }

  /** Store a private closure using pristine raw table primitives. It inspects only
   * own string keys: no __index, __pairs, tostring, user callbacks or source eval. */
  private installConsoleCompleter(): void {
    const module=this.module!, state=this.state;
    const source=`
      local env, next0, rawget0, type0, sub0, select0 = _G, next, rawget, type, string.sub, select
      return function(prefix, ...)
        local value=env
        for i=1,select0('#',...) do
          if type0(value)~='table' then return {} end
          value=rawget0(value,select0(i,...))
        end
        local out={}
        if type0(value)~='table' then return out end
        local key, count, seen = nil, 0, 0
        repeat
          key=next0(value,key)
          seen=seen+1
          if type0(key)=='string' and #key<=80 and sub0(key,1,#prefix)==prefix and sub0(key,1,8)~='__aurora' then
            count=count+1;out[count]=key
          end
        until key==nil or count>=80 or seen>=4096
        return out
      end
    `;
    const bytes=new TextEncoder().encode(source), pointer=module._malloc(bytes.length);
    if (!pointer) return;
    const top=module._lua_gettop(state);
    try {
      module.HEAPU8.set(bytes,pointer);
      const status=this.withCString('@<aurora-console-completion>',name=>module._aurora_lua_load_module_source(state,pointer,bytes.length,name));
      if(status!==LUA_OK || module._aurora_lua_pcall(state,0,1)!==LUA_OK) return;
      const reference=module._aurora_lua_reference(state,-1);
      if(reference>=0) this.consoleCompleterReference=reference;
    } finally { module._lua_settop(state,top);module._free(pointer); }
  }

  completeConsole(path: string[], prefix: string): string[] {
    if (this.disposed || this.running || !this.module || !this.state || this.consoleCompleterReference===null) return [];
    const module=this.module, state=this.state, top=module._lua_gettop(state);
    const result: string[]=[];
    try {
      // For engine-owned userdata, inspect its actual binding's members without
      // calling any of its getters. Raw lookups are side-effect free.
      module._lua_rawgeti(state,this.registryIndex(),2n);
      for(const key of path) {
        if(module._lua_type(state,-1)!==LUA_TTABLE) break;
        this.pushLuaString(state,key);module._lua_rawget(state,-2);
      }
      if (path.length === 1 && module._lua_type(state,-1)===LUA_TUSERDATA) {
        const iface=interfaceForHost(this.readHostObject(state,-1));
        if(iface) return [...new Set([...inheritedAttributes(iface).keys(),...inheritedOperations(iface).keys()])].filter(key=>key.startsWith(prefix)).sort().slice(0,60);
      }
      module._lua_settop(state,top);
      module._aurora_lua_push_reference(state,this.consoleCompleterReference);
      this.pushLuaString(state,prefix);
      for(const key of path) this.pushLuaString(state,key);
      if(module._aurora_lua_pcall(state,path.length+1,1)!==LUA_OK || module._lua_type(state,-1)!==LUA_TTABLE) return [];
      const index=module._lua_gettop(state);
      for(let i=1; i<=Math.min(80,Number(module._lua_rawlen(state,index))); i++){
        module._lua_rawgeti(state,index,BigInt(i));
        const name=this.readLuaString(state,-1,80);
        if(name && /^[a-zA-Z_][\w]*$/.test(name)) result.push(name);
        module._lua_settop(state,index);
      }
      return result.sort().slice(0,60);
    } catch { return []; }
    finally {module._lua_settop(state,top);}
  }

  setConsoleSelection(element: Element): void {
    if (!this.module || !this.state || this.disposed || this.running) return;
    const m=this.module, s=this.state, top=m._lua_gettop(s);
    try {
      m._lua_rawgeti(s,this.registryIndex(),2n);
      this.pushLuaString(s,'selectedElement');this.pushHostValue(s,element);m._lua_rawset(s,-3);
    } finally {m._lua_settop(s,top);}
  }

  private installGlobals(): void {
    this.registerGlobal('print', OP_PRINT);
    this.registerGlobal('setTimeout', OP_GLOBAL_SET_TIMEOUT);
    this.registerGlobal('setInterval', OP_GLOBAL_SET_INTERVAL);
    this.registerGlobal('clearTimeout', OP_GLOBAL_CLEAR_TIMER);
    this.registerGlobal('clearInterval', OP_GLOBAL_CLEAR_TIMER);
    this.registerGlobal('requestAnimationFrame', OP_GLOBAL_RAF);
    this.registerGlobal('cancelAnimationFrame', OP_GLOBAL_CANCEL_RAF);
    this.registerGlobal('queueMicrotask', OP_GLOBAL_QUEUE_MICROTASK);
    this.registerGlobal('fetch', OP_GLOBAL_FETCH);
    this.registerGlobal('__aurora_json_decode', OP_GLOBAL_JSON_DECODE);
    this.registerGlobal('__aurora_fetch_decode', OP_GLOBAL_FETCH_DECODE);
    this.registerGlobal('__aurora_resolve_lua_module', OP_GLOBAL_RESOLVE_LUA_MODULE);
    this.registerGlobal('__aurora_load_lua_module', OP_GLOBAL_LOAD_LUA_MODULE);
    this.registerGlobal('MutationObserver', OP_GLOBAL_MUTATION_OBSERVER);
    this.registerGlobal('URL', OP_GLOBAL_URL_CONSTRUCTOR);
    this.registerGlobal('URLSearchParams', OP_GLOBAL_URL_SEARCH_PARAMS_CONSTRUCTOR);
    this.registerGlobal('FormData', OP_GLOBAL_FORM_DATA_CONSTRUCTOR);
    this.registerGlobal('Event', OP_GLOBAL_EVENT_CONSTRUCTOR);
    this.registerGlobal('KeyboardEvent', OP_GLOBAL_KEYBOARD_EVENT_CONSTRUCTOR);
    this.registerGlobal('MouseEvent', OP_GLOBAL_MOUSE_EVENT_CONSTRUCTOR);
    this.registerGlobal('WheelEvent', OP_GLOBAL_WHEEL_EVENT_CONSTRUCTOR);
    this.registerGlobal('InputEvent', OP_GLOBAL_INPUT_EVENT_CONSTRUCTOR);
    this.registerGlobal('PopStateEvent', OP_GLOBAL_POPSTATE_EVENT_CONSTRUCTOR);
    this.registerGlobal('HashChangeEvent', OP_GLOBAL_HASHCHANGE_EVENT_CONSTRUCTOR);

    const module = this.module!;
    const state = this.state;
    module._lua_createtable(state, 0, 3);
    const tableIndex = module._lua_gettop(state);
    this.withCString('spawn', (name) => module._aurora_lua_register_table_method(state, tableIndex, name, OP_TASK_SPAWN));
    this.withCString('cancel', (name) => module._aurora_lua_register_table_method(state, tableIndex, name, OP_TASK_CANCEL));
    this.withCString('task', (name) => module._lua_setglobal(state, name));

    if (this.engine.document) this.setGlobal('document', this.engine.document);
    this.setGlobal('localStorage', this.engine.localStorageArea);
    this.setGlobal('sessionStorage', this.engine.sessionStorageArea);
    this.setGlobal('navigator', this.engine.navigator);
    this.setGlobal('window', this.windowFacade);
    this.setGlobal('console', this.consoleFacade);
  }

  private registerGlobal(name: string, operation: number): void {
    const module = this.module!;
    this.withCString(name, (pointer) => module._aurora_lua_register_global(this.state, pointer, operation));
  }

  private setGlobal(name: string, value: unknown): void {
    const module = this.module!;
    this.pushHostValue(this.state, value);
    this.withCString(name, (pointer) => module._lua_setglobal(this.state, pointer));
  }

  private executeSource(source: string, filename: string): boolean {
    const module = this.module!;
    const bytes = new TextEncoder().encode(source);
    const sourcePointer = module._malloc(bytes.length || 1);
    if (!sourcePointer) throw new Error('Lua source allocation failed');
    module.HEAPU8.set(bytes, sourcePointer);
    let status = LUA_OK;
    try {
      const chunkName = filename.startsWith('@') || filename.startsWith('=') ? filename : `@${filename}`;
      this.withCString(chunkName, (chunkNamePointer) => {
        status = module._aurora_lua_execute(this.state, sourcePointer, bytes.length, chunkNamePointer);
      });
      if (status !== LUA_OK) {
        const message = this.readLuaString(this.state, -1) ?? `Lua returned error status ${status}`;
        this.reportLuaError(nativeLuaError(message), filename);
        return false;
      }
      return true;
    } finally {
      module._free(sourcePointer);
      module._lua_settop(this.state, 0);
    }
  }

  private dispatchHostCall(state: number, operationId: number): number {
    if (this.disposed || !this.module) return -1;
    try {
      return this.withFunctionFrame(() => {
        if (operationId === OP_PRINT) return this.dispatchPrint(state);
        if (operationId === OP_TASK_SPAWN) return this.dispatchTaskSpawn(state);
        if (operationId === OP_TASK_CANCEL) return this.dispatchTaskCancel(state);
        if (operationId === OP_GLOBAL_SET_TIMEOUT) return this.dispatchGlobalTimer(state, 'timeout');
        if (operationId === OP_GLOBAL_SET_INTERVAL) return this.dispatchGlobalTimer(state, 'interval');
        if (operationId === OP_GLOBAL_CLEAR_TIMER) {
          this.clearTimer(this.readInteger(state, 1));
          return 0;
        }
        if (operationId === OP_GLOBAL_RAF) return this.dispatchGlobalRaf(state);
        if (operationId === OP_GLOBAL_CANCEL_RAF) {
          this.cancelRaf(this.readInteger(state, 1));
          return 0;
        }
        if (operationId === OP_GLOBAL_QUEUE_MICROTASK) {
          this.scheduleMicrotask(this.readLuaArgument(state, 1, 'Function') as LuaValue);
          return 0;
        }
        if (operationId === OP_GLOBAL_FETCH) return this.dispatchFetch(state);
        if (operationId === OP_GLOBAL_JSON_DECODE) return this.dispatchJsonDecode(state);
        if (operationId === OP_GLOBAL_FETCH_DECODE) return this.dispatchFetchDecode(state);
        if (operationId === OP_GLOBAL_RESOLVE_LUA_MODULE) return this.dispatchResolveLuaModule(state);
        if (operationId === OP_GLOBAL_LOAD_LUA_MODULE) return this.dispatchLoadLuaModule(state);
        if (operationId === OP_GLOBAL_MUTATION_OBSERVER) return this.dispatchCreateMutationObserver(state);
        if (operationId === OP_GLOBAL_URL_CONSTRUCTOR) return this.dispatchCreateURL(state);
        if (operationId === OP_GLOBAL_URL_SEARCH_PARAMS_CONSTRUCTOR) return this.dispatchCreateURLSearchParams(state);
        if (operationId === OP_GLOBAL_FORM_DATA_CONSTRUCTOR) return this.dispatchCreateFormData(state);
        if (operationId === OP_GLOBAL_EVENT_CONSTRUCTOR) return this.dispatchCreateEvent(state);
        if (operationId === OP_GLOBAL_KEYBOARD_EVENT_CONSTRUCTOR) return this.dispatchCreateKeyboardEvent(state);
        if (operationId === OP_GLOBAL_MOUSE_EVENT_CONSTRUCTOR) return this.dispatchCreateMouseEvent(state);
        if (operationId === OP_GLOBAL_WHEEL_EVENT_CONSTRUCTOR) return this.dispatchCreateWheelEvent(state);
        if (operationId === OP_GLOBAL_INPUT_EVENT_CONSTRUCTOR) return this.dispatchCreateInputEvent(state);
        if (operationId === OP_GLOBAL_POPSTATE_EVENT_CONSTRUCTOR) return this.dispatchCreatePopStateEvent(state);
        if (operationId === OP_GLOBAL_HASHCHANGE_EVENT_CONSTRUCTOR) return this.dispatchCreateHashChangeEvent(state);

        const operation = this.operationsById.get(operationId);
        if (!operation) throw new Error(`unknown Aurora Lua operation ${operationId}`);
        const receiver = this.readHostObject(state, 1, undefined);
        const args = this.convertArguments(state, operation.arguments, 2);
        const implementation = WEB_API_IMPLEMENTATIONS[operation.implementation];
        if (!implementation) throw new Error(`missing implementation ${operation.implementation}`);
        const result = implementation(receiver, args, this);
        if(result instanceof LuaAudioAwait){if(operation.returns!=='AudioAwaitable')throw new Error('Unexpected host asynchronous result');return this.dispatchHostAwait(state,result);}
        if (result === undefined || operation.returns === 'void') return 0;
        this.pushHostValue(state, result);
        return 1;
      });
    } catch (error) {
      this.pushLuaError(state, error);
      return -1;
    }
  }

  private dispatchResolveLuaModule(state: number): number {
    const request = this.readLuaString(state, 1);
    if (request === null || request.length === 0) {
      throw new Error("bad argument #1 to 'require' (non-empty module name expected)");
    }
    const callerSource = this.readLuaString(state, 2) ?? this.readCallerLuaSource(state);
    const documentUrl = String(this.engine.currentUrl ?? 'about:blank');
    const baseUrl = callerSource && /^[a-z][a-z\d+.-]*:/i.test(callerSource)
      ? callerSource
      : documentUrl;
    let requestedUrl: URL;
    try {
      requestedUrl = new URL(request, baseUrl);
    } catch {
      throw new Error(`invalid Lua module name: ${request}`);
    }

    const candidateUrls = new Set<string>([requestedUrl.href]);
    if (!/\.lua$/i.test(requestedUrl.pathname)) {
      const withExtension = new URL(requestedUrl.href);
      withExtension.pathname += '.lua';
      candidateUrls.add(withExtension.href);
      const initModule = new URL(requestedUrl.href);
      if (!initModule.pathname.endsWith('/')) initModule.pathname += '/';
      initModule.pathname += 'init.lua';
      candidateUrls.add(initModule.href);
    }

    for (const candidate of candidateUrls) {
      const resolved = new URL(resolveVirtualFetchUrl(documentUrl, candidate));
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
        throw new Error('Lua modules require same-origin HTTP(S) source files');
      }
      resolved.hash = '';
      const moduleId = resolved.href;
      if (typeof this.engine.getPreloadedLuaModule === 'function'
        && this.engine.getPreloadedLuaModule(moduleId) !== null) {
        this.pushLuaString(state, moduleId);
        return 1;
      }
    }

    throw new Error(`Lua module '${request}' is not declared and preloaded for this document`);
  }

  private dispatchLoadLuaModule(state: number): number {
    const moduleId = this.readLuaString(state, 1);
    if (moduleId === null) throw new Error("bad argument #1 to 'require' (module id expected)");
    const source = typeof this.engine.getPreloadedLuaModule === 'function'
      ? this.engine.getPreloadedLuaModule(moduleId)
      : null;
    if (typeof source !== 'string') {
      throw new Error(`Lua module '${moduleId}' is not declared and preloaded for this document`);
    }
    const bytes = new TextEncoder().encode(source);
    if (bytes.byteLength > MAX_LUA_MODULE_SOURCE_BYTES) {
      throw new Error(`Lua module source exceeds the ${MAX_LUA_MODULE_SOURCE_BYTES}-byte limit: ${moduleId}`);
    }

    const module = this.module!;
    const top = module._lua_gettop(state);
    const sourcePointer = module._malloc(bytes.length || 1);
    if (!sourcePointer) throw new Error('Lua module source allocation failed');
    try {
      if (bytes.length) module.HEAPU8.set(bytes, sourcePointer);
      let status = LUA_OK;
      this.withCString(`@${moduleId}`, (chunkName) => {
        status = module._aurora_lua_load_module_source(state, sourcePointer, bytes.length, chunkName);
      });
      if (status !== LUA_OK) {
        const message = this.readLuaString(state, -1) ?? `Lua returned error status ${status}`;
        module._lua_settop(state, top);
        throw new Error(`could not compile Lua module ${moduleId}: ${message}`);
      }
      return 1;
    } finally {
      module._free(sourcePointer);
    }
  }

  private readCallerLuaSource(state: number): string | null {
    const module = this.module!;
    const top = module._lua_gettop(state);
    try {
      if (!module._aurora_lua_push_caller_source(state)) return null;
      const source = this.readLuaString(state, -1);
      if (source === null) return null;
      return source.startsWith('@') ? source.slice(1) : source;
    } finally {
      module._lua_settop(state, top);
    }
  }

  private dispatchHostIndex(state: number, interfaceId: number): number {
    if (this.disposed || !this.module) return -1;
    try {
      const iface = this.interfaceById.get(interfaceId);
      if (!iface) throw new Error(`unknown Lua interface ${interfaceId}`);
      const target = this.readHostObject(state, 1, iface.name);
      const key = this.readLuaString(state, 2, MAX_LUA_HOST_STRING_BYTES) ?? '';
      const attribute = inheritedAttributes(iface).get(key);
      if (attribute) {
        const getter = WEB_API_IMPLEMENTATIONS[attribute.getter];
        if (!getter) throw new Error(`missing getter ${attribute.getter}`);
        this.pushHostValue(state, getter(target, [], this));
        return 1;
      }
      const operation = inheritedOperations(iface).get(key);
      if (operation) {
        const operationId = this.operationIds.get(operation.implementation);
        if (operationId === undefined) throw new Error(`missing operation id ${operation.implementation}`);
        this.module._aurora_lua_push_method(state, operationId);
        return 1;
      }
      if (iface.name === 'CSSStyleDeclaration') {
        const style = target as InlineStyleDeclaration;
        this.pushHostValue(state, style.getProp(key));
        return 1;
      }
      this.module._lua_pushnil(state);
      return 1;
    } catch (error) {
      this.pushLuaError(state, error);
      return -1;
    }
  }

  private dispatchHostNewIndex(state: number, interfaceId: number): number {
    if (this.disposed || !this.module) return -1;
    try {
      const iface = this.interfaceById.get(interfaceId);
      if (!iface) throw new Error(`unknown Lua interface ${interfaceId}`);
      const target = this.readHostObject(state, 1, iface.name);
      const key = this.readLuaString(state, 2, MAX_LUA_HOST_STRING_BYTES) ?? '';
      const attribute = inheritedAttributes(iface).get(key);
      if (attribute?.setter) {
        const setter = WEB_API_IMPLEMENTATIONS[attribute.setter];
        if (!setter) throw new Error(`missing setter ${attribute.setter}`);
        const value = this.readLuaArgument(state, 3, attribute.type);
        setter(target, [value], this);
        return 0;
      }
      if (iface.name === 'CSSStyleDeclaration') {
        const style = target as InlineStyleDeclaration;
        style.setProp(key, this.readLuaString(state, 3, MAX_LUA_HOST_STRING_BYTES) ?? '');
        return 0;
      }
      throw new Error(`cannot set readonly or unknown ${iface.name} property '${key}'`);
    } catch (error) {
      this.pushLuaError(state, error);
      return -1;
    }
  }

  private dispatchPrint(state: number): number {
    const count = this.module!._lua_gettop(state);
    const values: LuaValue[] = [];
    for (let index = 1; index <= count; index++) values.push(this.formatLuaValue(state, index) as unknown as LuaValue);
    this.writeConsole('log', values);
    return 0;
  }

  private dispatchGlobalTimer(state: number, kind: 'timeout' | 'interval'): number {
    const callback = this.readLuaArgument(state, 1, 'Function') as LuaValue;
    const delay = this.module!._lua_gettop(state) >= 2 ? this.readInteger(state, 2) : 0;
    const id = kind === 'timeout' ? this.scheduleTimeout(callback, delay) : this.scheduleInterval(callback, delay);
    this.pushHostValue(state, id);
    return 1;
  }

  private dispatchGlobalRaf(state: number): number {
    const callback = this.readLuaArgument(state, 1, 'Function') as LuaValue;
    this.pushHostValue(state, this.scheduleRaf(callback));
    return 1;
  }

  private dispatchCreateMutationObserver(state: number): number {
    if (this.mutationObservers.size >= MAX_LUA_MUTATION_OBSERVERS) {
      throw new Error(`Lua MutationObserver limit exceeded (${MAX_LUA_MUTATION_OBSERVERS})`);
    }
    const callbackValue = this.readLuaArgument(state, 1, 'Function') as LuaValue;
    const callback = this.requireFunctionToken(callbackValue);
    this.retainFunction(callback);
    let observer: LuaMutationObserver;
    const id = createMutationObserver((records) => {
      if (this.disposed) return;
      this.invokeCallback(callback, [records.map(record => new LuaMutationRecord(record)), observer], 'mutationobserver');
    }, {
      maxQueuedRecords: MAX_LUA_MUTATION_RECORDS,
      queueBudget: this.mutationRecordBudget,
      enqueueMicrotask: (callback, onDiscard) =>
        this.engine.enqueuePlatformMicrotask?.(callback, this, onDiscard) ?? enqueueHostPlatformMicrotask(callback),
      onOverflow: () => this.reportLuaError(
        new Error(`Lua MutationObserver dropped records after its ${MAX_LUA_MUTATION_RECORDS}-record observer or ${MAX_LUA_TOTAL_MUTATION_RECORDS}-record runtime queue filled`),
        'lua:mutationobserver',
      ),
    });
    observer = new LuaMutationObserver(id);
    this.mutationObservers.set(id, { observer, callback });
    try {
      this.pushHostValue(state, observer);
      return 1;
    } catch (error) {
      destroyMutationObserver(id);
      this.mutationObservers.delete(id);
      this.releaseFunction(callback);
      throw error;
    }
  }

  private dispatchCreateURL(state: number): number {
    const module = this.module!;
    if (module._lua_gettop(state) < 1) throw new Error("bad argument #1 to 'URL' (string expected)");
    const input = String(this.readLuaArgument(state, 1, 'DOMString', MAX_LUA_URL_INPUT_BYTES));
    const base = module._lua_gettop(state) >= 2 && module._lua_type(state, 2) !== LUA_TNIL
      ? String(this.readLuaArgument(state, 2, 'DOMString', MAX_LUA_URL_INPUT_BYTES))
      : undefined;
    if (input.length > MAX_LUA_URL_INPUT_CHARS || (base?.length ?? 0) > MAX_LUA_URL_INPUT_CHARS) {
      throw new Error(`URL input exceeds the ${MAX_LUA_URL_INPUT_CHARS}-character limit`);
    }
    const url = base === undefined ? new URL(input) : new URL(input, base);
    this.pushHostValue(state, new LuaURLFacade(url));
    return 1;
  }

  private dispatchCreateURLSearchParams(state: number): number {
    const module = this.module!;
    const hasInput = module._lua_gettop(state) >= 1 && module._lua_type(state, 1) !== LUA_TNIL;
    const input = hasInput
      ? String(this.readLuaArgument(state, 1, 'DOMString', MAX_LUA_URL_INPUT_BYTES))
      : '';
    if (input.length > MAX_LUA_URL_INPUT_CHARS) {
      throw new Error(`URLSearchParams input exceeds the ${MAX_LUA_URL_INPUT_CHARS}-character limit`);
    }
    this.pushHostValue(state, new LuaURLSearchParamsFacade(new URLSearchParams(input)));
    return 1;
  }

  private dispatchCreateFormData(state: number): number {
    const module = this.module!;
    const form = module._lua_gettop(state) >= 1 && module._lua_type(state, 1) !== LUA_TNIL
      ? this.readHostObject(state, 1, 'Element') as Element
      : null;
    this.pushHostValue(state, new LuaFormDataFacade(collectFormDataEntries(form, {
      maxEntries: MAX_LUA_FORM_DATA_ENTRIES,
      maxBytes: MAX_LUA_FORM_DATA_BYTES,
      maxVisitedNodes: MAX_DOM_TRAVERSAL_NODES,
    })));
    return 1;
  }

  private dispatchCreateEvent(state: number): number {
    const module = this.module!;
    if (module._lua_gettop(state) < 1) throw new Error("bad argument #1 to 'Event' (string expected)");
    const type = String(this.readLuaArgument(state, 1, 'DOMString'));
    const top = module._lua_gettop(state);
    const optionsIndex = 2;
    let bubbles = false;
    let cancelable = false;
    if (top >= optionsIndex && module._lua_type(state, optionsIndex) !== LUA_TNIL) {
      if (module._lua_type(state, optionsIndex) !== LUA_TTABLE) {
        throw new Error("bad argument #2 to 'Event' (EventInit table expected)");
      }
      const readBooleanField = (name: string): boolean => {
        module._lua_settop(state, top);
        this.pushLuaString(state, name);
        module._lua_rawget(state, optionsIndex);
        const value = !!module._lua_toboolean(state, -1);
        module._lua_settop(state, top);
        return value;
      };
      bubbles = readBooleanField('bubbles');
      cancelable = readBooleanField('cancelable');
    }
    const event = new EngineEvent(type, { bubbles, cancelable });
    // EngineEvent also supplies Aurora-specific defaults for native events;
    // the script-facing Event constructor follows the Web EventInit defaults.
    event.bubbles = bubbles;
    event.cancelable = cancelable;
    this.pushHostValue(state, event);
    return 1;
  }

  private dispatchCreateKeyboardEvent(state: number): number {
    return this.dispatchCreateMouseOrKeyboardEvent(state, 'KeyboardEvent', [
      { name: 'bubbles', type: 'boolean', fallback: false },
      { name: 'cancelable', type: 'boolean', fallback: false },
      { name: 'key', type: 'DOMString', fallback: '' },
      { name: 'code', type: 'DOMString', fallback: '' },
      { name: 'repeat', type: 'boolean', fallback: false },
      { name: 'altKey', type: 'boolean', fallback: false },
      { name: 'ctrlKey', type: 'boolean', fallback: false },
      { name: 'shiftKey', type: 'boolean', fallback: false },
      { name: 'metaKey', type: 'boolean', fallback: false },
    ]);
  }

  private dispatchCreateMouseEvent(state: number): number {
    return this.dispatchCreateMouseOrKeyboardEvent(state, 'MouseEvent', [
      { name: 'bubbles', type: 'boolean', fallback: false },
      { name: 'cancelable', type: 'boolean', fallback: false },
      { name: 'clientX', type: 'double', fallback: 0 },
      { name: 'clientY', type: 'double', fallback: 0 },
      { name: 'pageX', type: 'double', fallback: undefined },
      { name: 'pageY', type: 'double', fallback: undefined },
      { name: 'button', type: 'long', fallback: 0 },
      { name: 'buttons', type: 'unsigned short', fallback: 0 },
      { name: 'altKey', type: 'boolean', fallback: false },
      { name: 'ctrlKey', type: 'boolean', fallback: false },
      { name: 'shiftKey', type: 'boolean', fallback: false },
      { name: 'metaKey', type: 'boolean', fallback: false },
      { name: 'detail', type: 'long', fallback: 0 },
      { name: 'relatedTarget', type: 'EventTarget?', fallback: null },
    ]);
  }

  private dispatchCreateWheelEvent(state: number): number {
    return this.dispatchCreateMouseOrKeyboardEvent(state, 'WheelEvent', [
      { name: 'bubbles', type: 'boolean', fallback: false },
      { name: 'cancelable', type: 'boolean', fallback: false },
      { name: 'clientX', type: 'double', fallback: 0 },
      { name: 'clientY', type: 'double', fallback: 0 },
      { name: 'pageX', type: 'double', fallback: undefined },
      { name: 'pageY', type: 'double', fallback: undefined },
      { name: 'button', type: 'long', fallback: 0 },
      { name: 'buttons', type: 'unsigned short', fallback: 0 },
      { name: 'altKey', type: 'boolean', fallback: false },
      { name: 'ctrlKey', type: 'boolean', fallback: false },
      { name: 'shiftKey', type: 'boolean', fallback: false },
      { name: 'metaKey', type: 'boolean', fallback: false },
      { name: 'detail', type: 'long', fallback: 0 },
      { name: 'relatedTarget', type: 'EventTarget?', fallback: null },
      { name: 'deltaX', type: 'double', fallback: 0 },
      { name: 'deltaY', type: 'double', fallback: 0 },
      { name: 'deltaMode', type: 'unsigned long', fallback: 0 },
    ]);
  }

  private dispatchCreateInputEvent(state: number): number {
    return this.dispatchCreateMouseOrKeyboardEvent(state, 'InputEvent', [
      { name: 'bubbles', type: 'boolean', fallback: false },
      { name: 'cancelable', type: 'boolean', fallback: false },
      { name: 'data', type: 'DOMString?', fallback: null },
      { name: 'inputType', type: 'DOMString', fallback: '' },
    ]);
  }

  private dispatchCreatePopStateEvent(state: number): number {
    return this.dispatchCreateMouseOrKeyboardEvent(state, 'PopStateEvent', [
      { name: 'bubbles', type: 'boolean', fallback: false },
      { name: 'cancelable', type: 'boolean', fallback: false },
      { name: 'state', type: 'any', fallback: null },
    ]);
  }

  private dispatchCreateHashChangeEvent(state: number): number {
    return this.dispatchCreateMouseOrKeyboardEvent(state, 'HashChangeEvent', [
      { name: 'bubbles', type: 'boolean', fallback: false },
      { name: 'cancelable', type: 'boolean', fallback: false },
      { name: 'oldURL', type: 'DOMString', fallback: '' },
      { name: 'newURL', type: 'DOMString', fallback: '' },
    ]);
  }

  private dispatchCreateMouseOrKeyboardEvent(
    state: number,
    constructorName: 'MouseEvent' | 'KeyboardEvent' | 'WheelEvent' | 'InputEvent' | 'PopStateEvent' | 'HashChangeEvent',
    fields: ReadonlyArray<{
      name: string;
      type: 'any' | 'DOMString' | 'DOMString?' | 'boolean' | 'double' | 'long' | 'unsigned short' | 'unsigned long' | 'EventTarget?';
      fallback: unknown;
    }>,
  ): number {
    const module = this.module!;
    if (module._lua_gettop(state) < 1) throw new Error(`bad argument #1 to '${constructorName}' (string expected)`);
    const type = String(this.readLuaArgument(state, 1, 'DOMString'));
    const top = module._lua_gettop(state);
    const optionsIndex = 2;
    const init: Record<string, unknown> = Object.fromEntries(fields.map(({ name, fallback }) => [name, fallback]));
    if (top >= optionsIndex && module._lua_type(state, optionsIndex) !== LUA_TNIL) {
      if (module._lua_type(state, optionsIndex) !== LUA_TTABLE) {
        throw new Error(`bad argument #2 to '${constructorName}' (${constructorName}Init table expected)`);
      }
      for (const { name, type: fieldType } of fields) {
        module._lua_settop(state, top);
        try {
          this.pushLuaString(state, name);
          module._lua_rawget(state, optionsIndex);
          if (module._lua_type(state, top + 1) !== LUA_TNIL) {
            init[name] = this.readLuaArgument(state, top + 1, fieldType);
          }
        } finally {
          module._lua_settop(state, top);
        }
      }
    }
    const event = constructorName === 'PopStateEvent'
      ? new EnginePopStateEvent(type, init)
      : constructorName === 'HashChangeEvent'
        ? new EngineHashChangeEvent(type, init)
        : new EngineEvent(type, init);
    // Synthetic Event constructors use EventInit's false defaults even when
    // the event type normally bubbles or is cancelable in the Engine.
    event.bubbles = init.bubbles as boolean;
    event.cancelable = init.cancelable as boolean;
    this.pushHostValue(state, event);
    return 1;
  }

  private dispatchFetch(state: number): number {
    const module = this.module!;
    if (module._lua_gettop(state) < 1) throw new Error("bad argument #1 to 'fetch' (URL expected)");
    if (!this.tasks.has(state)) throw new Error('fetch must be called inside task.spawn');
    const rawUrl = this.formatLuaValue(state, 1);
    const options = this.readFetchOptions(state, 2);
    if (this.fetchRequests.size >= MAX_FETCH_REQUESTS) {
      throw new Error('Lua fetch request limit exceeded');
    }

    const id = this.nextFetchRequestId++;
    if (!Number.isSafeInteger(id)) throw new Error('Lua fetch request ID space exhausted');
    const request: LuaFetchRequest = {
      id,
      ownerThread: state,
      controller: new AbortController(),
      consumerThread: null,
      settlement: null,
    };
    this.fetchRequests.set(id, request);
    this.startFetchRequest(request, rawUrl, options);

    // This table is an opaque, one-use token consumed by task.await(). It is
    // deliberately not a Lua table copy of an HTTP response.
    module._lua_createtable(state, 0, 1);
    module._lua_pushinteger(state, BigInt(id));
    this.withCString('__aurora_fetch_id', (name) => module._lua_setfield(state, -2, name));
    return 1;
  }


  // Audio operations enter the same document-owned, one-use coroutine scheduler
  // as fetch. Only registered IDL implementations can create a native request.
  // A closed task drops settlements; navigation/registry disposal owns the
  // underlying non-cancelable offline rendering operation.
  private dispatchHostAwait(state:number,operation:LuaAudioAwait):number{
    if(!this.tasks.has(state))throw new Error('Asynchronous host operations require task.spawn');
    if(this.hostRequests.size>=MAX_HOST_REQUESTS)throw new Error('Lua host request limit exceeded');
    const id=this.nextHostRequestId++;if(!Number.isSafeInteger(id))throw new Error('Lua host request ID exhausted');
    const req:LuaHostRequest={id,ownerThread:state,consumerThread:null,settlement:null};
    this.hostRequests.set(id,req);
    const settle=(settlement:LuaHostSettlement)=>{
      if(this.disposed||this.hostRequests.get(id)!==req)return;
      req.settlement=settlement;if(req.consumerThread!==null)this.resumeAwaitingHost(req);
    };
    try{void operation.start().then(value=>settle({fulfilled:true,value}),error=>settle({fulfilled:false,error:String((error as any)?.name||'Error')+': '+String((error as any)?.message??error)}));}
    catch(error){settle({fulfilled:false,error:String((error as any)?.name||'Error')+': '+String((error as any)?.message??error)});}
    const module=this.module!;
    module._lua_createtable(state,0,1);module._lua_pushinteger(state,BigInt(id));
    this.withCString('__aurora_host_id',name=>module._lua_setfield(state,-2,name));return 1;
  }

  private awaitHost(task:LuaTaskRecord,id:number):void{
    const req=this.hostRequests.get(id);
    if(!req||req.consumerThread!==null||req.ownerThread!==task.thread){this.failTask(task,new Error('task.await expected an unused document-owned host request'));return;}
    req.consumerThread=task.thread;task.awaitingHostId=id;
    if(req.settlement)this.resumeAwaitingHost(req);
  }

  private resumeAwaitingHost(req:LuaHostRequest):void{
    const task=req.consumerThread===null?undefined:this.tasks.get(req.consumerThread);
    if(!task||!req.settlement||this.hostRequests.get(req.id)!==req)return;
    this.hostRequests.delete(req.id);req.consumerThread=null;task.awaitingHostId=null;
    task.resumeValue={kind:'host',...req.settlement};
    try{
      const queued=this.enqueuePlatformMicrotask(()=>{if(!this.disposed&&this.tasks.get(task.thread)===task)this.runTask(task);},()=>{if(this.tasks.get(task.thread)===task)this.closeTask(task);});
      if(!queued&&this.tasks.get(task.thread)===task)this.failTask(task,new Error('The Engine microtask queue is disposed'));
    }catch(error){this.failTask(task,error);}
  }

  private dispatchFetchDecode(state: number): number {
    const body = this.readLuaString(state, 1, MAX_FETCH_RESPONSE_BYTES);
    if (body === null) throw new Error('response text requires a byte string');
    const bytes = measureUtf8BytesAtMost(body, MAX_LUA_HOST_STRING_BYTES);
    if (bytes === null || this.module!._aurora_lua_memory_remaining(state) < bytes + FETCH_RESUME_MEMORY_MARGIN) {
      throw new Error('Lua memory limit leaves insufficient room for decoded fetch text');
    }
    this.pushLuaString(state, body);
    return 1;
  }

  private dispatchJsonDecode(state: number): number {
    const module = this.module!;
    if (module._lua_type(state, 1) !== LUA_TSTRING) {
      throw new Error('response.json() requires a text response body');
    }
    if (module._lua_type(state, 2) !== LUA_TTABLE) {
      throw new Error('response.json() received an invalid JSON null sentinel');
    }
    const source = this.readLuaString(state, 1);
    if (source === null) throw new Error('response.json() requires a text response body');

    const value: unknown = JSON.parse(source);
    const estimate = { nodes: 0, stringBytes: 0 };
    this.measureJsonValue(value, 0, estimate);
    const estimatedBytes = estimate.nodes * FETCH_JSON_VALUE_OVERHEAD_BYTES + estimate.stringBytes;
    const availableBytes = module._aurora_lua_memory_remaining(state);
    if (estimatedBytes + FETCH_RESUME_MEMORY_MARGIN > availableBytes) {
      throw new Error('JSON response exceeds the remaining Lua memory quota');
    }
    this.pushJsonValue(state, value, 2);
    return 1;
  }

  private measureJsonValue(
    value: unknown,
    depth: number,
    estimate: { nodes: number; stringBytes: number },
  ): void {
    if (depth > MAX_FETCH_JSON_DEPTH) {
      throw new Error(`JSON response exceeds the ${MAX_FETCH_JSON_DEPTH}-level nesting limit`);
    }
    estimate.nodes++;
    if (estimate.nodes > MAX_FETCH_JSON_NODES) {
      throw new Error(`JSON response exceeds the ${MAX_FETCH_JSON_NODES}-value limit`);
    }
    if (typeof value === 'string') {
      estimate.stringBytes += new TextEncoder().encode(value).byteLength;
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) this.measureJsonValue(item, depth + 1, estimate);
      return;
    }
    if (value !== null && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) {
        estimate.stringBytes += new TextEncoder().encode(key).byteLength;
        this.measureJsonValue(item, depth + 1, estimate);
      }
    }
  }

  private pushJsonValue(state: number, value: unknown, nullSentinelIndex: number): void {
    const module = this.module!;
    if (value === null) {
      module._lua_pushvalue(state, nullSentinelIndex);
      return;
    }
    if (typeof value === 'boolean') {
      module._lua_pushboolean(state, value ? 1 : 0);
      return;
    }
    if (typeof value === 'string') {
      this.pushLuaString(state, value);
      return;
    }
    if (typeof value === 'number') {
      if (Number.isSafeInteger(value)) module._lua_pushinteger(state, BigInt(value));
      else module._lua_pushnumber(state, value);
      return;
    }
    if (Array.isArray(value)) {
      module._lua_createtable(state, value.length, 0);
      for (let index = 0; index < value.length; index++) {
        this.pushJsonValue(state, value[index], nullSentinelIndex);
        module._lua_rawseti(state, -2, BigInt(index + 1));
      }
      return;
    }
    if (value !== null && typeof value === 'object') {
      const entries = Object.entries(value);
      module._lua_createtable(state, 0, entries.length);
      for (const [key, item] of entries) {
        this.pushLuaString(state, key);
        this.pushJsonValue(state, item, nullSentinelIndex);
        module._lua_rawset(state, -3);
      }
      return;
    }
    throw new Error('JSON response contains an unsupported value');
  }

  private readFetchOptions(state: number, index: number): { method: string; body?: string; headers: Array<[string, string]> } {
    const module = this.module!;
    const top = module._lua_gettop(state);
    if (index > top || module._lua_type(state, index) === LUA_TNIL) {
      return { method: 'GET', headers: [] };
    }
    if (module._lua_type(state, index) !== LUA_TTABLE) {
      throw new Error("bad argument #2 to 'fetch' (options table expected)");
    }
    const optionsIndex = index;
    const readField = (name: string): number => {
      module._lua_settop(state, top);
      this.pushLuaString(state, name);
      module._lua_rawget(state, optionsIndex);
      return module._lua_gettop(state);
    };

    let method = 'GET';
    const methodIndex = readField('method');
    if (module._lua_type(state, methodIndex) !== LUA_TNIL) {
      if (module._lua_type(state, methodIndex) !== LUA_TSTRING) {
        module._lua_settop(state, top);
        throw new Error("fetch option 'method' must be a string");
      }
      method = (this.readLuaString(state, methodIndex) ?? 'GET').toUpperCase();
    }

    let body: string | undefined;
    const bodyIndex = readField('body');
    if (module._lua_type(state, bodyIndex) !== LUA_TNIL) {
      if (module._lua_type(state, bodyIndex) !== LUA_TSTRING) {
        module._lua_settop(state, top);
        throw new Error("fetch option 'body' must be a string or nil");
      }
      body = this.readLuaString(state, bodyIndex) ?? '';
      if (new TextEncoder().encode(body).byteLength > MAX_FETCH_RESPONSE_BYTES) {
        module._lua_settop(state, top);
        throw new Error('Lua fetch request body exceeds 1 MiB');
      }
    }

    const headers: Array<[string, string]> = [];
    const headersIndex = readField('headers');
    if (module._lua_type(state, headersIndex) !== LUA_TNIL) {
      if (module._lua_type(state, headersIndex) !== LUA_TTABLE) {
        module._lua_settop(state, top);
        throw new Error("fetch option 'headers' must be an array of {name, value} pairs");
      }
      const headerCount = module._lua_rawlen(state, headersIndex);
      if (headerCount > 64) {
        module._lua_settop(state, top);
        throw new Error('Lua fetch accepts at most 64 request headers');
      }
      for (let offset = 1; offset <= headerCount; offset++) {
        module._lua_settop(state, headersIndex);
        module._lua_rawgeti(state, headersIndex, BigInt(offset));
        const pairIndex = module._lua_gettop(state);
        if (module._lua_type(state, pairIndex) !== LUA_TTABLE) {
          module._lua_settop(state, top);
          throw new Error("each fetch header must be a two-item array");
        }
        module._lua_rawgeti(state, pairIndex, 1n);
        const headerName = module._lua_type(state, -1) === LUA_TSTRING ? this.readLuaString(state, -1) : null;
        module._lua_settop(state, pairIndex);
        module._lua_rawgeti(state, pairIndex, 2n);
        const headerValue = module._lua_type(state, -1) === LUA_TSTRING ? this.readLuaString(state, -1) : null;
        if (headerName === null || headerValue === null) {
          module._lua_settop(state, top);
          throw new Error("each fetch header must contain string name and value");
        }
        headers.push([headerName, headerValue]);
      }
    }
    module._lua_settop(state, top);
    if ((method === 'GET' || method === 'HEAD') && body !== undefined) {
      throw new Error(`fetch method ${method} does not accept a body`);
    }
    return { method, body, headers };
  }

  private startFetchRequest(
    request: LuaFetchRequest,
    rawUrl: string,
    options: { method: string; body?: string; headers: Array<[string, string]> },
  ): void {
    const documentUrl = String(this.engine.currentUrl ?? '');
    let url: string;
    try {
      url = resolveVirtualFetchUrl(documentUrl, rawUrl);
    } catch (error) {
      this.settleFetchRequest(request, { fulfilled: false, error: String((error as Error)?.message ?? error) });
      return;
    }
    if (typeof this.engine.allowsCspResource === 'function'
      && !this.engine.allowsCspResource('connect', url)) {
      this.settleFetchRequest(request, { fulfilled: false, error: 'fetch bloqueado por la política CSP del documento' });
      return;
    }

    const hostFetch = globalThis.fetch;
    if (typeof hostFetch !== 'function') {
      this.settleFetchRequest(request, { fulfilled: false, error: 'El anfitrión no proporciona fetch()' });
      return;
    }
    const init: RequestInit = {
      method: options.method,
      headers: options.headers,
      body: options.body,
      mode: 'cors',
      credentials: 'omit',
      // Prevent fetch from issuing a second request to an unvalidated origin.
      redirect: 'error',
      signal: request.controller.signal,
    };
    void (async () => {
      const response = await hostFetch(url, init);
      const responseUrl = resolveVirtualFetchResponseUrl(documentUrl, url, response.url || url);
      const headers: Array<[string, string]> = [];
      let metadataBytes = 0;
      for (const [name, value] of response.headers.entries()) {
        if (/^set-cookie2?$/i.test(name)) continue;
        metadataBytes += new TextEncoder().encode(name + value).byteLength;
        if (metadataBytes > 32 * 1024 || headers.length >= 128) {
          try { await response.body?.cancel(); } catch { /* Preserve metadata error. */ }
          throw new Error('Lua fetch response headers exceed their bounded limit');
        }
        headers.push([name.toLowerCase(), value]);
      }
      const body = await readFetchBytesWithLimit(response, MAX_FETCH_RESPONSE_BYTES);
      return { status: response.status, ok: response.ok, url: responseUrl, body, statusText: response.statusText, headers };
    })().then(
      (response) => this.settleFetchRequest(request, { fulfilled: true, response }),
      (error: unknown) => this.settleFetchRequest(request, {
        fulfilled: false,
        error: String((error as Error)?.message ?? error ?? 'Error de red en fetch()'),
      }),
    );
  }

  private settleFetchRequest(request: LuaFetchRequest, settlement: LuaFetchSettlement): void {
    if (this.disposed || this.fetchRequests.get(request.id) !== request) return;
    request.settlement = settlement;
    if (request.consumerThread !== null) this.resumeAwaitingFetch(request);
  }

  private resumeAwaitingFetch(request: LuaFetchRequest): void {
    const task = request.consumerThread === null ? undefined : this.tasks.get(request.consumerThread);
    if (!task || !request.settlement || this.fetchRequests.get(request.id) !== request) return;
    task.awaitingFetchId = null;
    task.resumeValue = { kind: 'fetch', ...request.settlement };
    request.consumerThread = null;
    this.fetchRequests.delete(request.id);
    try {
      const queued = this.enqueuePlatformMicrotask(() => {
        if (this.disposed || this.tasks.get(task.thread) !== task) return;
        this.runTask(task);
      }, () => {
        if (this.tasks.get(task.thread) === task) this.closeTask(task);
      });
      if (!queued && this.tasks.get(task.thread) === task) this.failTask(task, new Error('The Engine microtask queue is disposed'));
    } catch (error) {
      this.failTask(task, error);
    }
  }

  private enqueuePlatformMicrotask(callback: () => void, onDiscard?: () => void, strictCheckpoint = false): boolean {
    if (typeof this.engine.enqueuePlatformMicrotask === 'function') {
      return this.engine.enqueuePlatformMicrotask(callback, this, onDiscard, strictCheckpoint);
    }
    // Legacy embedders without an Engine queue retain their former timer-based
    // task wakeup. Production Aurora Engines always use the bounded queue.
    if (typeof this.engine.scheduleTimeout === 'function') {
      this.engine.scheduleTimeout(callback, 0);
      return true;
    }
    enqueueHostPlatformMicrotask(callback);
    return true;
  }

  private awaitFetch(task: LuaTaskRecord, requestId: number): void {
    const request = this.fetchRequests.get(requestId);
    if (!request) {
      this.failTask(task, new Error('task.await expected an unused Aurora fetch request'));
      return;
    }
    if (request.consumerThread !== null) {
      this.failTask(task, new Error('an Aurora fetch request can only be awaited once'));
      return;
    }
    if (request.ownerThread !== task.thread) {
      this.failTask(task, new Error('an Aurora fetch request must be awaited by the task that created it'));
      return;
    }
    request.consumerThread = task.thread;
    task.awaitingFetchId = request.id;
    if (request.settlement) this.resumeAwaitingFetch(request);
  }

  private cancelFetchRequest(id: number): void {
    const request = this.fetchRequests.get(id);
    if (!request) return;
    this.fetchRequests.delete(id);
    request.consumerThread = null;
    try { request.controller.abort(); } catch { /* Host abort is best-effort during disposal. */ }
  }

  private dispatchTaskSpawn(state: number): number {
    const module = this.module!;
    if (this.tasks.size >= MAX_LUA_ACTIVE_TASKS) {
      throw new Error(`Lua task limit exceeded (${MAX_LUA_ACTIVE_TASKS} active tasks per runtime)`);
    }
    const taskStarterReference = this.taskStarterReference;
    if (taskStarterReference === null) throw new Error('Lua task scheduler is not initialized');

    const argumentCount = module._lua_gettop(state);
    const stackTop = module._lua_gettop(state);
    let fn: LuaFunctionToken | null = null;
    let functionRetained = false;
    let thread: number | null = null;
    let threadReference: number | null = null;
    let task: LuaTaskRecord | null = null;

    try {
      const callback = this.readLuaArgument(state, 1, 'Function') as LuaValue;
      const callbackToken = this.requireFunctionToken(callback);
      fn = callbackToken;
      this.retainFunction(callbackToken);
      functionRetained = true;

      const createdThread = module._lua_newthread(state);
      if (!createdThread) throw new Error('could not create Lua task coroutine');
      thread = createdThread;
      const retainedThreadReference = module._aurora_lua_reference(state, -1);
      if (retainedThreadReference < 0) throw new Error('could not retain Lua task coroutine');
      threadReference = retainedThreadReference;

      const initialArgumentCount = Math.max(0, argumentCount - 1);
      module._lua_settop(state, stackTop);
      module._aurora_lua_push_reference(state, taskStarterReference);
      module._aurora_lua_push_reference(state, callbackToken.reference);
      for (let index = 2; index <= argumentCount; index++) module._lua_pushvalue(state, index);
      module._lua_xmove(state, createdThread, initialArgumentCount + 2);

      const taskRecord: LuaTaskRecord = {
        thread: createdThread,
        threadReference: retainedThreadReference,
        callback: callbackToken,
        timerId: null,
        running: false,
        cancelRequested: false,
        // The Lua scheduler wrapper receives the page callback as its first argument.
        initialArgumentCount: initialArgumentCount + 1,
        resumeValue: null,
        awaitingFetchId: null,
        awaitingHostId:null,
      };
      task = taskRecord;
      this.tasks.set(createdThread, taskRecord);
      this.scheduleTask(taskRecord, 0, false);
      module._lua_rawgeti(state, this.registryIndex(), BigInt(retainedThreadReference));
      return 1;
    } catch (error) {
      if (task) {
        try { this.closeTask(task); } catch { /* Preserve the setup failure. */ }
      } else {
        if (thread !== null) {
          try { module._aurora_lua_close_thread(thread, this.state); } catch { /* Best-effort rollback. */ }
        }
        if (threadReference !== null && threadReference >= 0) {
          try { module._aurora_lua_unref(this.state, threadReference); } catch { /* Best-effort rollback. */ }
        }
        if (functionRetained && fn) {
          try { this.releaseFunction(fn); } catch { /* Best-effort rollback. */ }
        }
      }
      try { module._lua_settop(state, stackTop); } catch { /* Preserve the setup failure. */ }
      throw error;
    }
  }

  private dispatchTaskCancel(state: number): number {
    const thread = this.module!._lua_tothread(state, 1) as number;
    const task = thread ? this.tasks.get(thread) : undefined;
    if (task) {
      // lua_closethread cannot run on the coroutine currently inside lua_resume.
      // Defer self-cancellation cleanup until the VM has returned to the host.
      if (task.running) task.cancelRequested = true;
      else this.closeTask(task);
    }
    this.module!._lua_pushboolean(state, task ? 1 : 0);
    return 1;
  }

  private scheduleTask(task: LuaTaskRecord, delay: number, resumeWithTrue = false): void {
    task.timerId = this.engine.scheduleTimeout(() => {
      task.timerId = null;
      if (resumeWithTrue) task.resumeValue = { kind: 'wait' };
      this.runTask(task);
    }, Math.max(0, Math.min(60_000, delay)));
  }

  private runTask(task: LuaTaskRecord): void {
    if (this.disposed || !this.module || !this.tasks.has(task.thread)) return;
    this.withVmCall(() => {
      const module = this.module!;
      const resumeValue = task.resumeValue;
      task.resumeValue = null;
      let argumentCount = task.initialArgumentCount;
      task.initialArgumentCount = 0;
      if (resumeValue?.kind === 'wait') {
        module._lua_pushboolean(task.thread, 1);
        argumentCount = 1;
      } else if (resumeValue?.kind === 'fetch') {
        if (resumeValue.fulfilled) {
          const response = resumeValue.response;
          const responseBytes = response.body.byteLength
            + new TextEncoder().encode(response.url + response.statusText).byteLength
            + response.headers.reduce((n, [name, value]) =>
              n + new TextEncoder().encode(name + value).byteLength + 192, 0);
          const remainingBytes = module._aurora_lua_memory_remaining(task.thread);
          if (remainingBytes < responseBytes + FETCH_RESUME_MEMORY_MARGIN) {
            this.failTask(task, new Error('Lua memory limit leaves insufficient room for the fetch response'));
            return;
          }
        }
        module._lua_pushboolean(task.thread, resumeValue.fulfilled ? 1 : 0);
        if (!resumeValue.fulfilled) {
          this.pushLuaString(task.thread, resumeValue.error);
        } else {
          module._lua_createtable(task.thread, 0, 6);
          module._lua_pushinteger(task.thread, BigInt(resumeValue.response.status));
          this.withCString('status', (name) => module._lua_setfield(task.thread, -2, name));
          module._lua_pushboolean(task.thread, resumeValue.response.ok ? 1 : 0);
          this.withCString('ok', (name) => module._lua_setfield(task.thread, -2, name));
          this.pushLuaString(task.thread, resumeValue.response.url);
          this.withCString('url', (name) => module._lua_setfield(task.thread, -2, name));
          this.pushLuaBytes(task.thread, resumeValue.response.body);
          this.withCString('body', (name) => module._lua_setfield(task.thread, -2, name));
          this.pushLuaString(task.thread, resumeValue.response.statusText);
          this.withCString('statusText', (name) => module._lua_setfield(task.thread, -2, name));
          const headers = resumeValue.response.headers;
          module._lua_createtable(task.thread, headers.length, 0);
          for (let i = 0; i < headers.length; i++) {
            module._lua_createtable(task.thread, 2, 0);
            this.pushLuaString(task.thread, headers[i]![0]);
            module._lua_rawseti(task.thread, -2, 1n);
            this.pushLuaString(task.thread, headers[i]![1]);
            module._lua_rawseti(task.thread, -2, 2n);
            module._lua_rawseti(task.thread, -2, BigInt(i + 1));
          }
          this.withCString('headers', (name) => module._lua_setfield(task.thread, -2, name));
        }
        argumentCount = 2;
      } else if (resumeValue?.kind==='host') {
        try{
          module._lua_pushboolean(task.thread,resumeValue.fulfilled?1:0);
          if(resumeValue.fulfilled)this.pushHostValue(task.thread,resumeValue.value);
          else this.pushLuaString(task.thread,resumeValue.error);
          this.pushLuaString(task.thread,'host');argumentCount=3;
        }catch(error){module._lua_settop(task.thread,0);this.failTask(task,error);return;}
      }
      const resultCountPointer = module._malloc(4);
      if (!resultCountPointer) {
        module._lua_settop(task.thread, 0);
        this.failTask(task, new Error('Lua coroutine result allocation failed'));
        return;
      }
      module.HEAPU32[resultCountPointer >> 2] = 0;
      let status: number;
      let resultCount: number;
      task.running = true;
      try {
        status = module._aurora_lua_resume(task.thread, this.state, argumentCount, resultCountPointer);
        resultCount = module.HEAPU32[resultCountPointer >> 2];
      } finally {
        task.running = false;
        module._free(resultCountPointer);
      }

      if (task.cancelRequested) {
        // A self-cancel can only close the coroutine after lua_resume unwinds.
        // If it returned normally, release it as a completed task; otherwise
        // close it explicitly without reporting a cancellation as an error.
        if (status === LUA_OK) this.finishTask(task);
        else this.closeTask(task);
        return;
      }

      if (status === LUA_YIELD) {
        const yielded = this.readTaskYield(task.thread, resultCount);
        module._lua_settop(task.thread, 0);
        if (yielded.kind === 'wait') {
          try { this.scheduleTask(task, yielded.delay, true); }
          catch (error) { this.failTask(task, error); }
        }
        else if (yielded.kind === 'fetch') this.awaitFetch(task, yielded.requestId);
        else if(yielded.kind==='host')this.awaitHost(task,yielded.requestId);
        else {
          try { this.scheduleTask(task, 0, false); }
          catch (error) { this.failTask(task, error); }
        }
      } else if (status === LUA_OK) {
        module._lua_settop(task.thread, 0);
        this.finishTask(task);
      } else {
        const message = this.readLuaString(task.thread, -1) ?? `Lua coroutine failed with status ${status}`;
        module._lua_settop(task.thread, 0);
        this.failTask(task, nativeLuaError(message));
      }
    });
  }

  private readTaskYield(thread: number, resultCount: number):
    | { kind: 'wait'; delay: number }
    | { kind: 'fetch'|'host'; requestId: number }
    | { kind: 'other' } {
    const module = this.module!;
    if (resultCount < 1) return { kind: 'other' };
    const top = module._lua_gettop(thread);
    const firstResult = top - resultCount + 1;
    if (module._lua_type(thread, firstResult) !== LUA_TTABLE) return { kind: 'other' };
    const savedTop = top;
    this.pushLuaString(thread, '__aurora_task_wait');
    module._lua_rawget(thread, firstResult);
    const isWait = !!module._lua_toboolean(thread, -1);
    module._lua_settop(thread, savedTop);
    if (isWait) {
      this.pushLuaString(thread, 'delay');
      module._lua_rawget(thread, firstResult);
      const delay = Number(module._lua_tonumberx(thread, -1, 0));
      module._lua_settop(thread, savedTop);
      return { kind: 'wait', delay: Math.max(0, Math.min(60_000, delay || 0)) };
    }

    this.pushLuaString(thread, '__aurora_task_await');
    module._lua_rawget(thread, firstResult);
    const isAwait = !!module._lua_toboolean(thread, -1);
    module._lua_settop(thread, savedTop);
    if (!isAwait) return { kind: 'other' };
    this.pushLuaString(thread, 'request');
    module._lua_rawget(thread, firstResult);
    const requestTable = module._lua_gettop(thread);
    let requestId=0,hostId=0;
    if(module._lua_type(thread,requestTable)===LUA_TTABLE){
      this.pushLuaString(thread,'__aurora_fetch_id');module._lua_rawget(thread,requestTable);
      if(module._lua_isinteger(thread,-1))requestId=Number(module._lua_tointegerx(thread,-1,0));
      module._lua_settop(thread,requestTable);
      this.pushLuaString(thread,'__aurora_host_id');module._lua_rawget(thread,requestTable);
      if(module._lua_isinteger(thread,-1))hostId=Number(module._lua_tointegerx(thread,-1,0));
    }
    module._lua_settop(thread,savedTop);
    if(hostId!==0)return {kind:'host',requestId:requestId===0&&Number.isSafeInteger(hostId)&&hostId>0?hostId:0};
    return {kind:'fetch',requestId:Number.isSafeInteger(requestId)&&requestId>0?requestId:0};
  }

  private finishTask(task: LuaTaskRecord): void {
    this.tasks.delete(task.thread);
    try { this.cancelUnconsumedTaskRequests(task.thread); }
    finally {
      try { this.module?._aurora_lua_unref(this.state, task.threadReference); }
      finally { this.releaseFunction(task.callback); }
    }
  }

  private failTask(task: LuaTaskRecord, error: unknown): void {
    try {
      this.engine.reportError?.(error, 'lua:task');
    } finally {
      // A host failure can terminate a coroutine while it is still suspended,
      // before lua_resume has a chance to unwind its stack. Close it explicitly
      // so pending Lua 5.4 to-be-closed values run their __close handlers.
      this.closeTask(task);
    }
  }

  private closeTask(task: LuaTaskRecord): void {
    let cleanupError: unknown;
    let cleanupFailed = false;
    const attemptCleanup = (cleanup: () => void): void => {
      try { cleanup(); }
      catch (error) {
        if (!cleanupFailed) cleanupError = error;
        cleanupFailed = true;
      }
    };
    if (task.timerId !== null) {
      const timerId = task.timerId;
      attemptCleanup(() => this.engine.clearTimer(timerId));
    }
    task.timerId = null;
    this.tasks.delete(task.thread);
    if (task.awaitingFetchId !== null) {
      const requestId = task.awaitingFetchId;
      task.awaitingFetchId = null;
      attemptCleanup(() => this.cancelFetchRequest(requestId));
    }
    if(task.awaitingHostId!==null){this.hostRequests.delete(task.awaitingHostId);task.awaitingHostId=null;}
    attemptCleanup(() => this.cancelUnconsumedTaskRequests(task.thread));
    if (this.module && this.state) {
      attemptCleanup(() => this.module!._aurora_lua_close_thread(task.thread, this.state));
      attemptCleanup(() => this.module!._aurora_lua_unref(this.state, task.threadReference));
    }
    attemptCleanup(() => this.releaseFunction(task.callback));
    if (cleanupFailed) {
      try { this.engine.reportError?.(cleanupError, 'lua:task-cleanup'); } catch { /* Cleanup must not retain the task. */ }
    }
  }

  private cancelUnconsumedTaskRequests(thread:number):void{
    for(const [id,request] of this.fetchRequests)if(request.ownerThread===thread)this.cancelFetchRequest(id);
    for(const [id,request] of this.hostRequests)if(request.ownerThread===thread)this.hostRequests.delete(id);
  }

  private convertArguments(state: number, definitions: readonly WebIDLArgument[], firstIndex: number): unknown[] {
    const module = this.module!;
    const providedCount = module._lua_gettop(state) - firstIndex + 1;
    const output: unknown[] = [];
    let stringBytes = 0;
    for (let offset = 0; offset < definitions.length; offset++) {
      const definition = definitions[offset];
      const index = firstIndex + offset;
      if (definition.variadic) {
        const variadicCount = Math.max(0, providedCount - offset);
        if (variadicCount > MAX_LUA_HOST_VARIADIC_ARGUMENTS) {
          throw new Error(`Lua variadic host call exceeds the ${MAX_LUA_HOST_VARIADIC_ARGUMENTS}-argument limit`);
        }
        const stringArgument = definition.type === 'DOMString' || definition.type === 'DOMString?'
          || definition.type === 'NodeOrDOMString';
        for (let item = index; item < firstIndex + providedCount; item++) {
          const remainingBytes = MAX_LUA_HOST_STRING_BYTES - stringBytes;
          let value: unknown;
          try {
            value = this.readLuaArgument(state, item, definition.type, stringArgument ? remainingBytes : undefined);
          } catch (error) {
            if (stringArgument && error instanceof Error && error.message.includes('conversion limit')) {
              throw new Error(`Lua variadic host strings exceed the ${MAX_LUA_HOST_VARIADIC_STRING_BYTES}-byte aggregate limit`);
            }
            throw error;
          }
          if (stringArgument && typeof value === 'string') {
            const bytes = measureUtf8BytesAtMost(value, remainingBytes);
            if (bytes === null) {
              throw new Error(`Lua variadic host strings exceed the ${MAX_LUA_HOST_VARIADIC_STRING_BYTES}-byte aggregate limit`);
            }
            stringBytes += bytes;
          }
          output.push(value);
        }
        break;
      }
      const supplied = offset < providedCount;
      if (!supplied && definition.optional) {
        output.push(undefined);
        continue;
      }
      const stringArgument = definition.type === 'DOMString' || definition.type === 'DOMString?'
        || definition.type === 'NodeOrDOMString';
      const remainingBytes = MAX_LUA_HOST_STRING_BYTES - stringBytes;
      let value: unknown;
      try {
        value = this.readLuaArgument(state, index, definition.type,
          stringArgument ? remainingBytes : undefined);
      } catch (error) {
        if (stringArgument && stringBytes > 0 && error instanceof Error && error.message.includes('conversion limit')) {
          throw new Error(`Lua host strings exceed the ${MAX_LUA_HOST_STRING_BYTES}-byte aggregate limit`);
        }
        throw error;
      }
      if (stringArgument && typeof value === 'string') {
        const bytes = measureUtf8BytesAtMost(value, remainingBytes);
        if (bytes === null) {
          throw new Error(`Lua host strings exceed the ${MAX_LUA_HOST_STRING_BYTES}-byte aggregate limit`);
        }
        stringBytes += bytes;
      }
      output.push(value);
    }
    return output;
  }

  private readLuaArgument(
    state: number,
    index: number,
    rawType: string,
    maxStringBytes = rawType === 'DOMString' || rawType === 'DOMString?' || rawType === 'NodeOrDOMString'
      ? MAX_LUA_HOST_STRING_BYTES
      : undefined,
  ): unknown {
    const module = this.module!;
    const nullable = rawType.endsWith('?');
    const type = nullable ? rawType.slice(0, -1) : rawType;
    const luaType = module._lua_type(state, index);
    if (luaType === LUA_TNIL) {
      if (nullable || type === 'any' || type === 'WebGLArgument' || type === 'EventListener' || type === 'Function') {
        return null;
      }
      throw new Error(`nil is not valid for Web IDL type ${rawType}`);
    }
    switch (type) {
      case 'any':
        if (luaType === LUA_TSTRING) return this.readLuaString(state, index, 64 * 1024) ?? '';
        if (luaType === LUA_TBOOLEAN) return !!module._lua_toboolean(state, index);
        if (luaType === LUA_TNUMBER) {
          if (module._lua_isinteger(state, index)) {
            const integer = this.luaInteger(state, index);
            if (typeof integer === 'bigint'
              && (integer > BigInt(Number.MAX_SAFE_INTEGER) || integer < BigInt(Number.MIN_SAFE_INTEGER))) {
              throw new Error('History state integer exceeds the exact JavaScript number range');
            }
          }
          return Number(module._lua_tonumberx(state, index, 0));
        }
        throw new Error('History state supports only null, strings, booleans and finite numbers');
      case 'HostRegexText':
        if(luaType!==LUA_TSTRING)throw new Error('Host regex profile requires a string');
        return this.readLuaString(state,index,HOST_REGEX_MAX_UTF8_BYTES,true)??'';
      case 'WebGLArgument': {
        if(luaType===LUA_TUSERDATA)return this.readHostObject(state,index,'WebGLResource');
        if(luaType===LUA_TBOOLEAN)return !!module._lua_toboolean(state,index);
        if(luaType===LUA_TNUMBER){const n=Number(module._lua_tonumberx(state,index,0));if(!Number.isFinite(n))throw new Error('WebGL requires finite values');return n;}
        if(luaType===LUA_TSTRING)return this.readLuaString(state,index,8192,true)??'';
        if(luaType!==LUA_TTABLE)throw new Error('Invalid native Lua WebGL argument');
        const top=module._lua_gettop(state),tableIndex=index>0?index:top+index+1;
        try{
          this.pushLuaString(state,'type');module._lua_rawget(state,tableIndex);
          if(module._lua_type(state,-1)!==LUA_TNIL){
            if(module._lua_type(state,-1)!==LUA_TSTRING)throw new Error('WebGL typed array requires a type name');
            const name=this.readLuaString(state,-1,32,true)??'';module._lua_settop(state,top);
            this.pushLuaString(state,'bytes');module._lua_rawget(state,tableIndex);
            if(module._lua_type(state,-1)!==LUA_TSTRING)throw new Error('WebGL typed array requires raw bytes');
            return new LuaGLTypedData(name,this.readLuaBinaryString(state,-1,LUA_GL_MAX_BYTES));
          }
          module._lua_settop(state,top);
          const length=module._lua_rawlen(state,tableIndex),values:number[]=[];
          if(length>4096)throw new Error('WebGL numeric list budget exceeded');
          for(let i=1;i<=length;i++){module._lua_rawgeti(state,tableIndex,BigInt(i));if(module._lua_type(state,-1)!==LUA_TNUMBER)throw new Error('WebGL requires a dense numeric list');const n=Number(module._lua_tonumberx(state,-1,0));if(!Number.isFinite(n))throw new Error('WebGL requires finite numeric list');values.push(n);module._lua_settop(state,top);}
          return values;
        }finally{module._lua_settop(state,top);}
      }
      case 'CanvasRGBABytes':
        if(luaType!==LUA_TSTRING)throw new Error('ImageData requires raw RGBA bytes');
        return this.readLuaBinaryString(state,index,MAX_LUA_MEDIA_APPEND_BYTES);
      case 'AudioPCMBytes':
        if(luaType!==LUA_TSTRING)throw new Error('Audio operation requires exact raw PCM or encoded byte string');
        return this.readLuaBinaryString(state,index,MAX_LUA_MEDIA_APPEND_BYTES);
      case 'AudioNode':case 'AudioBuffer':case 'WebGPUResource':return this.readHostObject(state,index,type);
      case 'BinaryMediaString':
        if(luaType!==LUA_TSTRING)throw new Error('SourceBuffer append requires an exact raw Lua byte string');
        return this.readLuaBinaryString(state,index,MAX_LUA_MEDIA_APPEND_BYTES);
      case 'Base64LoopText':
        if(luaType!==LUA_TSTRING)throw new Error('Base64 loop requires a string');
        return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(this.readLuaBinaryString(state,index,MAX_BASE64_LOOP_UTF8_BYTES));
      case 'SourceBuffer':return this.readHostObject(state,index,'SourceBuffer');
      case 'CanvasStyle':
        if(luaType===LUA_TSTRING)return this.readLuaString(state,index,8192)??'';
        return this.readHostObject(state,index,'CanvasGradient');
      case 'CanvasPixelSequence': {
        if(luaType!==LUA_TTABLE)throw new Error('expected dense Lua PixelData sequence');
        const length=module._lua_rawlen(state,index);if(length>LUA_CANVAS_MAX_PIXEL_SEQUENCE)throw new Error('Lua PixelData sequence exceeds transfer budget');
        const top=module._lua_gettop(state),values:number[]=[];
        try{for(let i=1;i<=length;i++){module._lua_rawgeti(state,index,BigInt(i));if(module._lua_type(state,-1)!==LUA_TNUMBER)throw new Error('PixelData sequence requires finite numeric entries');const value=this.readLuaArgument(state,-1,'any');if(typeof value!=='number'||!Number.isFinite(value))throw new Error('PixelData sequence requires finite numeric entries');values.push(value);module._lua_settop(state,top);}}finally{module._lua_settop(state,top);}
        return values;
      }
      case 'HTMLCanvasElement':case 'CanvasImageData':case 'CanvasGradient':
        return this.readHostObject(state,index,type);
      case 'DOMString':
        return this.formatLuaValue(state, index, maxStringBytes);
      case 'boolean':
        return !!module._lua_toboolean(state, index);
      case 'byte':
        return this.toInteger(state, index, 8, true);
      case 'unsigned short':
        return this.toInteger(state, index, 16, false);
      case 'unsigned long':
        return this.toInteger(state, index, 32, false);
      case 'long':
        return this.toInteger(state, index, 32, true);
      case 'double': {
        if (module._lua_isinteger(state, index)) {
          const integer = this.luaInteger(state, index);
          if (typeof integer === 'bigint' && (integer > BigInt(Number.MAX_SAFE_INTEGER) || integer < BigInt(Number.MIN_SAFE_INTEGER))) {
            throw new Error('a Lua integer cannot be converted to Web IDL double without losing precision');
          }
        }
        return Number(module._lua_tonumberx(state, index, 0));
      }
      case 'Node':
      case 'Element':
      case 'Event':
      case 'EventTarget':
        return this.readHostObject(state, index, type);
      case 'NodeOrDOMString':
        if (luaType === LUA_TUSERDATA) return this.readHostObject(state, index, 'Node');
        if (luaType === LUA_TSTRING) return this.formatLuaValue(state, index, maxStringBytes);
        throw new Error('expected Node userdata or string');
      case 'EventListener':
      case 'Function':
        if (luaType !== LUA_TFUNCTION) throw new Error('expected a Lua function');
        return this.getFunctionToken(state, index) as unknown as LuaValue;
      case 'EventListenerOptions':
        if (luaType === 1) return !!module._lua_toboolean(state, index);
        if (luaType !== LUA_TTABLE) throw new Error('expected boolean or event listener options table');
        return this.readEventListenerOptions(state, index);
      case 'MutationObserverOptions':
        if (luaType !== LUA_TTABLE) throw new Error('expected MutationObserver options table');
        return this.readMutationObserverOptions(state, index);
      case 'sequence<Node>':
      case 'sequence<Element>':
        return this.readNodeSequence(state, index, type === 'sequence<Node>' ? 'Node' : 'Element');
      default:
        throw new Error(`unsupported Web IDL conversion: ${rawType}`);
    }
  }

  private readEventListenerOptions(state: number, index: number): { capture: boolean; once: boolean } {
    const module = this.module!;
    const top = module._lua_gettop(state);
    let capture = false;
    let once = false;
    this.pushLuaString(state, 'capture');
    module._lua_rawget(state, index);
    capture = !!module._lua_toboolean(state, -1);
    module._lua_settop(state, top);
    this.pushLuaString(state, 'once');
    module._lua_rawget(state, index);
    once = !!module._lua_toboolean(state, -1);
    module._lua_settop(state, top);
    return { capture, once };
  }

  private readMutationObserverOptions(state: number, index: number): {
    childList: boolean;
    attributes?: boolean;
    characterData?: boolean;
    subtree: boolean;
    attributeOldValue: boolean;
    characterDataOldValue: boolean;
    attributeFilter?: string[];
  } {
    const module = this.module!;
    const top = module._lua_gettop(state);
    try {
      const readField = (name: string): { present: boolean; value: boolean } => {
        this.pushLuaString(state, name);
        module._lua_rawget(state, index);
        const type = module._lua_type(state, -1);
        const value = !!module._lua_toboolean(state, -1);
        module._lua_settop(state, top);
        return { present: type !== LUA_TNIL, value };
      };
      const childList = readField('childList').value;
      const attributes = readField('attributes');
      const characterData = readField('characterData');
      const subtree = readField('subtree').value;
      const attributeOldValue = readField('attributeOldValue').value;
      const characterDataOldValue = readField('characterDataOldValue').value;
      this.pushLuaString(state, 'attributeFilter');
      module._lua_rawget(state, index);
      const filterType = module._lua_type(state, -1);
      let attributeFilter: string[] | undefined;
      if (filterType !== LUA_TNIL) {
        if (filterType !== LUA_TTABLE) throw new Error('MutationObserver attributeFilter must be a sequence of strings');
        const filterIndex = module._lua_gettop(state);
        const length = module._lua_rawlen(state, filterIndex);
        attributeFilter = [];
        for (let offset = 1; offset <= length; offset++) {
          module._lua_rawgeti(state, filterIndex, BigInt(offset));
          if (module._lua_type(state, -1) !== LUA_TSTRING) {
            throw new Error('MutationObserver attributeFilter entries must be strings');
          }
          const value = this.readLuaString(state, -1);
          if (value === null) throw new Error('MutationObserver attributeFilter entries must be strings');
          attributeFilter.push(value.toLowerCase());
          module._lua_settop(state, filterIndex);
        }
      }
      return {
        childList,
        attributes: attributes.present ? attributes.value : undefined,
        characterData: characterData.present ? characterData.value : undefined,
        subtree,
        attributeOldValue,
        characterDataOldValue,
        attributeFilter,
      };
    } finally {
      module._lua_settop(state, top);
    }
  }

  private readNodeSequence(state: number, index: number, type: 'Node' | 'Element'): unknown[] {
    const module = this.module!;
    if (module._lua_type(state, index) !== LUA_TTABLE) throw new Error(`expected sequence<${type}>`);
    const length = module._lua_rawlen(state, index);
    const top = module._lua_gettop(state);
    const values: unknown[] = [];
    for (let offset = 1; offset <= length; offset++) {
      module._lua_rawgeti(state, index, BigInt(offset));
      values.push(this.readHostObject(state, -1, type));
      module._lua_settop(state, top);
    }
    return values;
  }

  private readHostObject(state: number, index: number, expectedInterface?: string): any {
    const module = this.module!;
    if (module._lua_type(state, index) !== LUA_TUSERDATA) {
      throw new Error(`expected ${expectedInterface ?? 'Aurora'} userdata`);
    }
    const pointer = module._lua_touserdata(state, index) as number;
    if (!pointer) throw new Error('invalid Aurora userdata');
    const handleId = module.HEAPU32[pointer >>> 2];
    const value = this.objectsByHandle.get(handleId);
    if (!value) throw new Error('Aurora userdata handle has expired');
    if(expectedInterface==='LocalTimeSnapshot'&&interfaceForHost(value)?.name!==expectedInterface)throw new Error('expected LocalTimeSnapshot userdata');
    if(expectedInterface&&['HTMLCanvasElement','CanvasRenderingContext2D','CanvasGradient','CanvasImageData','CanvasPixelData','CanvasMatrix','HTMLMediaElement','TextTrackList','TextTrack','TextTrackCueList','TextTrackCue','MediaSource','SourceBuffer','SourceBufferList','MediaTimeRanges','Base64LoopResult','AudioNode','AudioBuffer','AudioContext','AudioParam','WebGLResource','WebGLContext','WebGPUResource'].includes(expectedInterface)&&interfaceForHost(value)?.name!==expectedInterface)throw new Error('expected '+expectedInterface+' userdata');
    if (expectedInterface === 'Node' && !(value instanceof DomNode)) throw new Error('expected Node userdata');
    if (expectedInterface === 'Element' && !(value instanceof Element)) throw new Error('expected Element userdata');
    if (expectedInterface === 'Event' && !(value instanceof EngineEvent)) throw new Error('expected Event userdata');
    if (expectedInterface === 'EventTarget'
      && !(value instanceof DomNode)
      && !(value instanceof LuaTextTrack)
      && !(value instanceof LuaMediaStreamEventTarget)
      && !(value instanceof LuaAudioEventTarget)
      && !(value && typeof value === 'object' && '__auroraLuaWindow' in value)) {
      throw new Error('expected EventTarget userdata');
    }
    return value;
  }

  private getFunctionToken(state: number, index: number): LuaFunctionToken {
    const module = this.module!;
    const pointer = Number(module._lua_topointer(state, index));
    if (!pointer) throw new Error('invalid Lua function reference');
    let token = this.functionTokens.get(pointer);
    if (!token) {
      token = {
        __auroraLuaFunction: true,
        pointer,
        reference: module._aurora_lua_reference(state, index),
        activeCalls: 0,
        retainedUses: 0,
      };
      this.functionTokens.set(pointer, token);
    }
    const frame = this.functionFrames[this.functionFrames.length - 1];
    if (frame && !frame.has(token)) {
      frame.add(token);
      token.activeCalls++;
    }
    return token;
  }

  private requireFunctionToken(value: LuaValue): LuaFunctionToken {
    const token = value as unknown as LuaFunctionToken;
    if (!token || token.__auroraLuaFunction !== true) throw new Error('expected a Lua function');
    return token;
  }

  private withFunctionFrame<T>(callback: () => T): T {
    const frame = new Set<LuaFunctionToken>();
    this.functionFrames.push(frame);
    try {
      return callback();
    } finally {
      this.functionFrames.pop();
      for (const token of frame) {
        token.activeCalls--;
        this.collectFunctionToken(token);
      }
    }
  }

  private retainFunction(token: LuaFunctionToken): void {
    token.retainedUses++;
  }

  private releaseQueuedMicrotask(record: LuaQueuedMicrotask): void {
    if (!record.retained) return;
    record.retained = false;
    this.pendingMicrotasks.delete(record);
    this.releaseFunction(record.callback);
  }

  private releaseFunction(token: LuaFunctionToken): void {
    token.retainedUses = Math.max(0, token.retainedUses - 1);
    this.collectFunctionToken(token);
  }

  private collectFunctionToken(token: LuaFunctionToken): void {
    if (token.activeCalls > 0 || token.retainedUses > 0 || !this.module || !this.state) return;
    if (this.functionTokens.get(token.pointer) !== token) return;
    this.functionTokens.delete(token.pointer);
    this.module._aurora_lua_unref(this.state, token.reference);
  }

  private pushHostValue(state: number, value: unknown): void {
    this.checkHostTransferLimits(value, { sequenceItems: 0, stringBytes: 0 });
    this.pushHostValueUnchecked(state, value);
  }

  private checkHostTransferLimits(value: unknown, budget: LuaHostTransferBudget, depth = 0): void {
    if(value instanceof LuaRawMediaBytes){const n=value.bytes.byteLength;if(n>MAX_LUA_MEDIA_APPEND_BYTES||budget.stringBytes+n>MAX_LUA_HOST_TRANSFER_BYTES)throw new Error('Lua raw byte transfer budget exceeded');budget.stringBytes+=n;return;}
    if (depth > 16) throw new Error('Lua host value exceeds the nested sequence depth limit');
    if (value instanceof LuaDOMRectJSONSnapshot) return;
    if (typeof value === 'string') {
      const bytes = measureUtf8BytesAtMost(value, MAX_LUA_HOST_STRING_BYTES);
      if (bytes === null) throw new Error(`Lua host string exceeds the ${MAX_LUA_HOST_STRING_BYTES}-byte limit`);
      if (budget.stringBytes + bytes > MAX_LUA_HOST_TRANSFER_BYTES) {
        throw new Error(`Lua host transfer exceeds the ${MAX_LUA_HOST_TRANSFER_BYTES}-byte string limit`);
      }
      budget.stringBytes += bytes;
      return;
    }
    if (Array.isArray(value)) {
      if (value.length > MAX_LUA_HOST_SEQUENCE_LENGTH
        || budget.sequenceItems + value.length > MAX_LUA_HOST_SEQUENCE_LENGTH) {
        throw new Error(`Lua host sequence exceeds the ${MAX_LUA_HOST_SEQUENCE_LENGTH}-item limit`);
      }
      budget.sequenceItems += value.length;
      for (const item of value) this.checkHostTransferLimits(item, budget, depth + 1);
      return;
    }
    if (typeof value === 'object' && value !== null && !interfaceForHost(value)) {
      throw new Error('Aurora refused to expose an unregistered host object to Lua');
    }
    if (typeof value === 'bigint' && (value > 9223372036854775807n || value < -9223372036854775808n)) {
      throw new Error('host integer is outside the Lua 5.4 signed 64-bit range');
    }
    if (value !== null && value !== undefined && !['boolean', 'bigint', 'number', 'string', 'object'].includes(typeof value)) {
      throw new Error(`cannot expose ${typeof value} to Lua`);
    }
  }

  private pushHostValueUnchecked(state: number, value: unknown): void {
    if(value instanceof LuaRawMediaBytes){const bytes=value.bytes,module=this.module!,ptr=module._malloc(bytes.length||1);if(!ptr)throw new Error('Lua raw byte allocation failed');try{if(bytes.length)module.HEAPU8.set(bytes,ptr);module._lua_pushlstring(state,ptr,bytes.length);}finally{module._free(ptr);}return;}
    const module = this.module!;
    if (value === null || value === undefined) {
      module._lua_pushnil(state);
    } else if (typeof value === 'boolean') {
      module._lua_pushboolean(state, value ? 1 : 0);
    } else if (typeof value === 'string') {
      this.pushLuaString(state, value);
    } else if (typeof value === 'bigint') {
      if (value > 9223372036854775807n || value < -9223372036854775808n) {
        throw new Error('host integer is outside the Lua 5.4 signed 64-bit range');
      }
      module._lua_pushinteger(state, value);
    } else if (typeof value === 'number') {
      if (Number.isSafeInteger(value)) module._lua_pushinteger(state, BigInt(value));
      else module._lua_pushnumber(state, value);
    } else if (Array.isArray(value)) {
      module._lua_createtable(state, value.length, 0);
      for (let index = 0; index < value.length; index++) {
        this.pushHostValueUnchecked(state, value[index]);
        module._lua_rawseti(state, -2, BigInt(index + 1));
      }
    } else if (value instanceof LuaDOMRectJSONSnapshot) {
      const entries = Object.entries(value.snapshot);
      module._lua_createtable(state, 0, entries.length);
      for (const [key, fieldValue] of entries) {
        this.pushLuaString(state, key);
        this.pushHostValueUnchecked(state, fieldValue);
        module._lua_rawset(state, -3);
      }
    } else if (typeof value === 'object') {
      const iface = interfaceForHost(value);
      if (!iface) throw new Error('Aurora refused to expose an unregistered host object to Lua');
      let handleId = this.objectHandles.get(value);
      if (!handleId || !this.objectsByHandle.has(handleId)) {
        handleId = this.nextObjectHandle++;
        if (handleId > 0xffffffff) throw new Error('Aurora Lua userdata handle space exhausted');
        this.objectHandles.set(value, handleId);
      }
      this.objectsByHandle.set(handleId, value);
      const interfaceName = iface.name;
      this.withCString(interfaceName, (name) => {
        if (!module._aurora_lua_push_object(state, handleId, name)) {
          throw new Error(`no Lua binding for ${interfaceName}`);
        }
      });
    } else {
      throw new Error(`cannot expose ${typeof value} to Lua`);
    }
  }

  private retainObjectHandle(handleId: number): void {
    if (!this.objectsByHandle.has(handleId)) return;
    this.objectHandleReferences.set(handleId, (this.objectHandleReferences.get(handleId) ?? 0) + 1);
  }

  private releaseObjectHandle(handleId: number): void {
    const references = this.objectHandleReferences.get(handleId) ?? 0;
    if (references <= 1) {
      this.objectHandleReferences.delete(handleId);
      this.objectsByHandle.delete(handleId);
    } else {
      this.objectHandleReferences.set(handleId, references - 1);
    }
  }

  private formatLuaValue(state: number, index: number, maxStringBytes?: number): string {
    if (this.hostToVmStringConversionDepth >= MAX_LUA_HOST_TO_VM_REENTRANCY_DEPTH) {
      throw new Error(
        `Lua host-to-VM string conversion reentrancy limit exceeded (${MAX_LUA_HOST_TO_VM_REENTRANCY_DEPTH})`,
      );
    }
    this.hostToVmStringConversionDepth++;
    const module = this.module!;
    try {
      const top = module._lua_gettop(state);
      const status = module._aurora_lua_tostring(state, index);
      try {
        if (status !== LUA_OK) {
          throw new Error(this.readLuaString(state, -1, maxStringBytes) ?? 'Lua tostring metamethod failed');
        }
        return this.readLuaString(state, -1, maxStringBytes) ?? '';
      } finally {
        module._lua_settop(state, top);
      }
    } finally {
      this.hostToVmStringConversionDepth--;
    }
  }

  private readLuaBinaryString(state:number,index:number,maxBytes:number):Uint8Array<ArrayBuffer> {
    const module=this.module!,lengthPointer=module._malloc(4);if(!lengthPointer)throw new Error('Lua byte conversion allocation failed');
    try{module.HEAPU32[lengthPointer>>>2]=0;const ptr=module._lua_tolstring(state,index,lengthPointer) as number;const n=module.HEAPU32[lengthPointer>>>2];if(!ptr||n>maxBytes)throw new Error('Lua binary string transfer budget exceeded');return new Uint8Array(module.HEAPU8.slice(ptr,ptr+n));}finally{module._free(lengthPointer)}
  }

  private readLuaString(state: number, index: number, maxBytes?: number, strictUtf8=false): string | null {
    const module = this.module!;
    const lengthPointer = module._malloc(4);
    if (!lengthPointer) throw new Error('Lua string conversion allocation failed');
    try {
      module.HEAPU32[lengthPointer >>> 2] = 0;
      const pointer = module._lua_tolstring(state, index, lengthPointer) as number;
      if (!pointer) return null;
      const length = module.HEAPU32[lengthPointer >>> 2];
      if (maxBytes !== undefined && length > maxBytes) {
        throw new Error(`Lua string exceeds the ${maxBytes}-byte conversion limit`);
      }
      return (strictUtf8?new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}):new TextDecoder()).decode(module.HEAPU8.slice(pointer, pointer + length));
    } finally {
      module._free(lengthPointer);
    }
  }

  private pushLuaString(state: number, value: string): void {
    const expectedBytes = measureUtf8BytesAtMost(value, MAX_LUA_HOST_STRING_BYTES);
    if (expectedBytes === null) {
      throw new Error(`Lua host string exceeds the ${MAX_LUA_HOST_STRING_BYTES}-byte limit`);
    }
    const bytes = new TextEncoder().encode(value);
    if (bytes.byteLength !== expectedBytes) throw new Error('host string UTF-8 length changed during conversion');
    this.pushLuaBytes(state, bytes);
  }

  private pushLuaBytes(state: number, bytes: Uint8Array): void {
    const module = this.module!;
    if (bytes.byteLength > MAX_LUA_HOST_STRING_BYTES) throw new Error('Lua host byte string exceeds transfer limit');
    const pointer = module._malloc(bytes.length || 1);
    if (!pointer) throw new Error('Lua string allocation failed');
    try {
      if (bytes.length) module.HEAPU8.set(bytes, pointer);
      module._lua_pushlstring(state, pointer, bytes.length);
    } finally {
      module._free(pointer);
    }
  }

  private pushLuaError(state: number, error: unknown): void {
    const message = String((error as Error)?.message ?? error);
    try {
      this.pushLuaString(state, message);
    } catch {
      this.module?._lua_pushnil(state);
    }
  }

  private luaInteger(state: number, index: number): number | bigint {
    const value = this.module!._lua_tointegerx(state, index, 0) as number | bigint;
    return typeof value === 'bigint' ? value : Number(value);
  }

  private readInteger(state: number, index: number): number {
    const module = this.module!;
    if (module._lua_isinteger(state, index)) return Number(this.luaInteger(state, index));
    return Math.trunc(Number(module._lua_tonumberx(state, index, 0)) || 0);
  }

  private toInteger(state: number, index: number, bits: number, signed: boolean): number {
    const module = this.module!;
    if (module._lua_isinteger(state, index)) {
      const value = this.luaInteger(state, index);
      if (typeof value === 'bigint') return Number(signed ? BigInt.asIntN(bits, value) : BigInt.asUintN(bits, value));
    }
    const value = Math.trunc(Number(module._lua_tonumberx(state, index, 0)) || 0);
    const modulus = 2 ** bits;
    const unsigned = ((value % modulus) + modulus) % modulus;
    return signed && unsigned >= modulus / 2 ? unsigned - modulus : unsigned;
  }

  private invokeCallback(callback: LuaFunctionToken, args: unknown[], source: string): void {
    if (this.disposed || !this.module || !this.state) return;
    if (this.running) {
      if (this.deferredCallbacks.length >= MAX_DEFERRED_CALLBACK_QUEUE) {
        this.reportLuaError(new Error('Lua deferred callback queue exceeded its limit'), 'lua:scheduler');
        return;
      }
      this.retainFunction(callback);
      this.deferredCallbacks.push({
        invoke: () => this.invokeCallbackNow(callback, args, source),
        release: () => this.releaseFunction(callback),
      });
      return;
    }
    this.invokeCallbackNow(callback, args, source);
  }

  private invokeSynchronousEventCallback(callback: LuaFunctionToken, event: EngineEvent, type: string): void {
    if (this.synchronousEventCallbackDepth >= MAX_SYNCHRONOUS_EVENT_CALLBACK_DEPTH) {
      event.preventDefault();
      this.reportLuaError(
        new Error(`Lua synchronous ${type} event callback depth exceeded (${MAX_SYNCHRONOUS_EVENT_CALLBACK_DEPTH})`),
        `lua:event:${type}`,
      );
      return;
    }
    this.synchronousEventCallbackDepth++;
    try {
      this.invokeCallbackNow(callback, [event], 'event:reset');
    } finally {
      this.synchronousEventCallbackDepth--;
    }
  }

  private invokeCallbackNow(callback: LuaFunctionToken, args: unknown[], source: string): void {
    if (this.disposed || !this.module || !this.state) return;
    this.withVmCall(() => {
      const module = this.module!;
      const top = module._lua_gettop(this.state);
      try {
        module._aurora_lua_push_reference(this.state, callback.reference);
        for (const arg of args) this.pushHostValue(this.state, arg);
        const status = module._aurora_lua_pcall(this.state, args.length, 0);
        if (status !== LUA_OK) {
          const message = this.readLuaString(this.state, -1) ?? `Lua callback failed with status ${status}`;
          this.reportLuaError(nativeLuaError(message), `lua:${source}`);
        }
      } catch (error) {
        this.reportLuaError(error, `lua:${source}`);
      } finally {
        module._lua_settop(this.state, top);
      }
    });
  }

  private scheduleTimer(kind: 'timeout' | 'interval', callback: LuaValue, delay: number): number {
    const fn = this.requireFunctionToken(callback);
    this.assertCallbackTimerCapacity();
    const id = this.nextTimerId++;
    const record: TimerRecord = { kind, callback: fn, hostId: null, retained: false };
    const invoke = () => {
      if (this.disposed || this.timers.get(id) !== record) return;
      if (kind === 'timeout') {
        this.timers.delete(id);
      }
      try {
        this.invokeCallback(fn, [], kind);
      } finally {
        if (kind === 'timeout') this.releaseTimerFunction(record);
      }
    };
    try {
      this.retainFunction(fn);
      record.retained = true;
      this.timers.set(id, record);
      record.hostId = kind === 'timeout'
        ? this.engine.scheduleTimeout(invoke, Math.max(0, Math.min(60_000, delay || 0)))
        : this.engine.scheduleInterval(invoke, Math.max(1, Math.min(60_000, delay || 1)));
      return id;
    } catch (error) {
      if (this.timers.get(id) === record) this.timers.delete(id);
      try {
        if (record.hostId !== null) this.engine.clearTimer(record.hostId);
      } finally {
        this.releaseTimerFunction(record);
      }
      throw error;
    }
  }

  private assertCallbackTimerCapacity(): void {
    if (this.timers.size >= MAX_LUA_CALLBACK_TIMERS) {
      throw new Error(`Lua callback timer limit exceeded (${MAX_LUA_CALLBACK_TIMERS} active timers per runtime)`);
    }
  }

  private releaseTimerFunction(record: TimerRecord): void {
    if (!record.retained) return;
    record.retained = false;
    this.releaseFunction(record.callback);
  }

  private cancelTimerRecord(id: number, record: TimerRecord): void {
    if (this.timers.get(id) !== record) return;
    this.timers.delete(id);
    try {
      if (record.hostId !== null) {
        if (record.kind === 'raf') this.engine.cancelRaf(record.hostId);
        else this.engine.clearTimer(record.hostId);
      }
    } finally {
      this.releaseTimerFunction(record);
    }
  }

  private removeListenerRecord(record: ListenerRecord): void {
    if (!this.listenerRecords.delete(record)) return;
    if (record.target instanceof LuaMediaQueryListFacade &&
        ![...this.listenerRecords].some((candidate) => candidate.target === record.target)) {
      this.activeMediaQueryLists.delete(record.target);
      record.target.lastMatches = this.engine.evaluateMediaQuery(record.target.media);
    }
    try {
      if (record.target instanceof DomNode) {
        record.target.removeEventListener(record.type, record.wrapper, { capture: record.capture });
      }else if((record.target instanceof LuaTextTrack || record.target instanceof LuaMediaStreamEventTarget || record.target instanceof LuaAudioEventTarget))record.target.removeEventListener(record.type,record.wrapper);
    } finally {
      this.releaseFunction(record.callback);
    }
  }

  private withVmCall<T>(callback: () => T): T {
    const alreadyRunning = this.running;
    this.running = true;
    try {
      return callback();
    } finally {
      this.running = alreadyRunning;
      if (!alreadyRunning) this.flushDeferredCallbacks();
    }
  }

  private flushDeferredCallbacks(): void {
    if (this.flushingDeferred || this.running || this.disposed) return;
    this.flushingDeferred = true;
    const started = monotonicNow();
    let invoked = 0;
    try {
      while (this.deferredCallbacks.length && !this.running && !this.disposed) {
        if (invoked >= MAX_DEFERRED_CALLBACKS_PER_FLUSH || monotonicNow() - started >= MAX_DEFERRED_CALLBACK_FLUSH_MS) {
          for (const pending of this.deferredCallbacks.splice(0)) pending.release();
          this.reportLuaError(new Error('Lua deferred callback budget exceeded; pending callbacks were discarded'), 'lua:scheduler');
          break;
        }
        const pending = this.deferredCallbacks.shift()!;
        invoked++;
        try {
          pending.invoke();
        } catch (error) {
          this.reportLuaError(error, 'lua:scheduler');
        } finally {
          pending.release();
        }
      }
    } finally {
      this.flushingDeferred = false;
    }
  }

  private registryIndex(): number {
    return this.module!._aurora_lua_registry_index();
  }

  private withCString<T>(value: string, callback: (pointer: number) => T): T {
    const module = this.module!;
    const length = module.lengthBytesUTF8(value);
    const pointer = module._malloc(length + 1);
    if (!pointer) throw new Error('Lua C string allocation failed');
    try {
      module.stringToUTF8(value, pointer, length + 1);
      return callback(pointer);
    } finally {
      module._free(pointer);
    }
  }

  private reportLuaError(error: unknown, source: string): void {
    this.engine.reportError?.(error, source);
    if (!this.engine.reportError) this.engine.log?.(`[lua] ${String((error as Error)?.message ?? error)}`, 'error', 'page');
  }
}

// These errors originate inside Lua, not in the JavaScript embedding code.
// Its native message may already include a real Lua traceback.
function nativeLuaError(message: string): Error {
  const error = new Error(message);
  error.stack = '';
  return error;
}

function findAllInterfaces(): WebIDLInterface[] {
  return [...AURORA_WEB_IDL];
}

async function readFetchBytesWithLimit(response: Response, maximumBytes: number): Promise<Uint8Array> {
  const reader = response.body?.getReader?.();
  if (!reader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maximumBytes) {
      throw new Error('La respuesta supera el límite de 1 MiB');
    }
    return bytes;
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maximumBytes) {
        try { await reader.cancel(); } catch { /* Preserve the response size error. */ }
        throw new Error('La respuesta supera el límite de 1 MiB');
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch { /* A cancelled stream may already be released. */ }
  }
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function monotonicNow(): number {
  return globalThis.performance?.now?.() ?? Date.now();
}
