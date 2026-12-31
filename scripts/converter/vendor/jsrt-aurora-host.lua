-- Adaptador para el runtime Lua nativo de Aurora (no Fengari ni JS eval).
-- Cargar después de jsrt.lua y jsrt-async.lua, luego llamar a instalar.
-- El fetch actual de Aurora tiene respuesta completamente almacenada y exige
-- task.spawn/task.await; no emula streaming, headers de respuesta ni AbortSignal.
function J.installAuroraAsyncHost()
  local enqueue = assert(J.nativeQueueMicrotask, "Aurora no ofrece queueMicrotask")
  local once, repeatTimer = assert(setTimeout), assert(setInterval)
  local clear = assert(clearTimeout)
  local spawn, await, cancel = assert(task.spawn), assert(task.await), assert(task.cancel)
  local nativeFetch = assert(fetch)
  -- Keep the native buffered Response behind closures. Binary readback does
  -- not eagerly decode arbitrary media bytes as UTF-8 or refetch on clone.
  local function wrapResponse(r)
    local raw={status=r.status, statusText=r.statusText, ok=r.ok, url=r.url,
      readText=function() return r.text() end}
    if type(r.arrayBuffer)=="function" then raw.readBytes=function() return r.arrayBuffer() end end
    if type(r.clone)=="function" then raw.cloneResponse=function() return wrapResponse(r.clone()) end end
    return raw
  end
  local function opciones(o)
    if o == nil or o == J.NULO then return nil end
    if type(o) ~= "table" then error("fetch options must be an object", 0) end
    local out = {}
    for _, k in J.it(J.claves(o)) do
      if k ~= "method" and k ~= "body" and k ~= "headers" then
        error("fetch option not supported by Aurora bridge: " .. k, 0)
      end
      local v = J.prop(o, k)
      if v ~= nil then
        if k == "headers" then
          out.headers = {}
          if type(v) ~= "table" then error("fetch headers must be a pair array or object", 0) end
          local n = J.prop(v, "length")
          if type(n) == "number" then
            for i = 0, n - 1 do
              local pair = J.prop(v, i)
              if type(pair) ~= "table" or J.prop(pair, "length") ~= 2 then error("invalid header pair", 0) end
              out.headers[#out.headers + 1] = { J.str(J.prop(pair, 0)), J.str(J.prop(pair, 1)) }
            end
          else
            for _, key in J.it(J.claves(v)) do
              out.headers[#out.headers + 1] = { key, J.str(J.prop(v, key)) }
            end
          end
        elseif type(v) == "string" then out[k] = v
        else error("fetch option " .. k .. " must be a string", 0) end
      end
    end
    return out
  end
  J.installAsyncHost({
    enqueue = enqueue,
    -- Aurora's exposed Lua API does not yet provide an end-of-checkpoint hook.
    -- Reactions themselves use the shared real FIFO; rejection diagnostics and
    -- the job-count reset happen on this next timer turn, not a polling loop.
    afterCheckpoint = function(fn) return once(fn, 0) end,
    cancelCheckpoint = clear,
    timer = function(fn, ms, repite)
      if repite then return repeatTimer(fn, ms) end
      return once(fn, ms)
    end,
    clear = clear,
    request = function(url, o, settle)
      local opts = opciones(o)
      return spawn(function()
        local ok, result = pcall(function()
          local r = await(nativeFetch(url, opts))
          return wrapResponse(r)
        end)
        settle(ok, result)
      end)
    end,
    cancelRequest = cancel,
  })
end
