-- Narrow Aurora native Lua WebIDL bridge for Seis Tonos's J prelude.
-- Must run in the same official Lua guest, after the verified upstream jsrt.lua.
do
  local nativeDocument = document
  local J = J
  local origProp, origWrite, origMet = J.prop, J.escribe, J.met
  local known = setmetatable({}, {__mode='k'})
  known[nativeDocument]='document'
  local readable={textContent=true,id=true,className=true,value=true}
  local listeners=0
  local function attr(k)
    if type(k)~='string' or not(k=='id' or k=='class' or k=='title' or k:match('^data%-[%w_-]+$') or k:match('^aria%-[%w_-]+$')) then
      error('Atributo DOM fuera del perfil de conversión: '..tostring(k))
    end
    return k
  end
  local function stringArg(v)
    if type(v)~='string' then error('El adaptador DOM requiere una cadena.') end
    return v
  end
  local function stringValue(v)
    local t=type(v)
    if t~='string' and t~='number' and t~='boolean' then error('El perfil solo permite valores DOM escalares.') end
    return J.String(v)
  end
  local function remember(v)
    if v==nil then return J.NULO end
    known[v]='element'; return v
  end
  function J.prop(o,k)
    if type(o)~='userdata' then return origProp(o,k) end
    if known[o]=='element' and readable[k] then return o[k] end
    error('Propiedad DOM fuera del perfil de conversión: '..tostring(k))
  end
  function J.escribe(o,k,v)
    if type(o)~='userdata' then return origWrite(o,k,v) end
    if known[o]=='element' and readable[k] then o[k]=stringValue(v);return v end
    error('Propiedad DOM no editable en el perfil: '..tostring(k))
  end
  function J.met(o,k)
    if type(o)~='userdata' then return origMet(o,k) end
    local kind=known[o]
    if kind=='document' and k=='getElementById' then return function(self,id) return remember(self:getElementById(stringArg(id))) end end
    if kind=='document' and k=='querySelector' then return function(self,selector) return remember(self:querySelector(stringArg(selector))) end end
    if kind=='element' and k=='setAttribute' then return function(self,key,value) self:setAttribute(attr(key),stringValue(value)) end end
    if kind=='element' and k=='getAttribute' then return function(self,key) return self:getAttribute(attr(key)) or J.NULO end end
    if kind=='element' and k=='addEventListener' then
      return function(self, name, callback, ...)
        if name~='click' or select('#',...)>0 then error('Perfil de conversión: solo click sin opciones.') end
        if type(callback)~='function' then error('Callback JavaScript convertido inválido.') end
        listeners=listeners+1; if listeners>32 then error('Límite de eventos de la conversión.') end
        self:addEventListener('click',function() callback() end)
      end
    end
    error('Método DOM fuera del perfil de conversión: '..tostring(k))
  end
end
