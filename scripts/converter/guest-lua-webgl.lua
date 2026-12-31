-- Native WebGL binding for the Seis Tonos binary guest. The actual GLSession
-- owns all native resources, validation, allocation limits and draw execution.
do
  local J=J
  local contexts,refs=setmetatable({},{__mode='k'}),setmetatable({},{__mode='k'})
  local oldProp,oldMet=J.prop,J.met
  local typed={{'Float32Array',Float32Array},{'Uint8Array',Uint8Array},{'Uint8ClampedArray',Uint8ClampedArray},{'Int8Array',Int8Array},{'Uint16Array',Uint16Array},{'Int16Array',Int16Array},{'Uint32Array',Uint32Array},{'Int32Array',Int32Array}}
  local function callNative(fn,...)
    local r=table.pack(pcall(fn,...))
    if not r[1]then local message=tostring(r[2]);local e=J.nuevo(J.Error,message);J.escribe(e,'name',message:match('([%a]+Error):')or'Error');J.lanza(e)end
    return table.unpack(r,2,r.n)
  end
  local function canvasNode(o)
    if type(o)~='userdata'or contexts[o]or refs[o]then return false end
    local ok,tag=pcall(function()return o.tagName end)
    return ok and type(tag)=='string'and tag:lower()=='canvas'
  end
  local function argument(v,owner)
    if v==J.NULO then return nil end
    if refs[v] then if refs[v]~=owner then return J._lanzaTypeError('Foreign WebGL object')end;return v end
    if type(v)=='number'or type(v)=='string'or type(v)=='boolean'or v==nil then return v end
    for _,entry in ipairs(typed)do if entry[2] and J.instanceOf(v,entry[2])then return {type=entry[1],bytes=J.bufferBytes(v)}end end
    if J.esArreglo(v)then local n=J.prop(v,'length');if n>4096 then error('WebGL numeric list exceeds Lua profile')end;local a={};for i=0,n-1 do local x=J.prop(v,i);if type(x)~='number'then error('WebGL list must contain numbers')end;a[i+1]=x end;return a end
    return J._lanzaTypeError('Unrecognized WebGL argument object')
  end
  function J.prop(o,k)
    if contexts[o]then
      if k=='canvas'then return o.canvas end
      if k=='drawingBufferWidth'or k=='drawingBufferHeight'then return o[k]end
      local value=callNative(function()return o:getConstant(k)end)
      return value
    end
    if refs[o]then return nil end
    return oldProp(o,k)
  end
  function J.met(o,k)
    if k=='getContext'and canvasNode(o)then
      local prior=oldMet(o,k)
      return function(self,mode,options,...)
        if mode~='webgl'and mode~='webgl2'and mode~='experimental-webgl'then if options==nil then return prior(self,mode)end;return prior(self,mode,options,...)end
        if select('#',...)~=0 then error('WebGL getContext argument count')end
        local anti,preserve=false,true
        if options~=nil and options~=J.NULO then local a,p=J.prop(options,'antialias'),J.prop(options,'preserveDrawingBuffer');if a~=nil then anti=J.t(a)end;if p~=nil then preserve=J.t(p)end end
        local gl=callNative(function()return self:getContext(mode,anti,preserve)end)
        if not gl then return J.NULO end;contexts[gl]=true;return gl
      end
    end
    if contexts[o]then
      if not o:hasMethod(k)then error('WebGL method outside native profile: '..tostring(k))end
      return function(self,...)
        local n=select('#',...);if n>12 then error('WebGL argument count')end
        local a=table.pack(...)
        if k=='readPixels'then
          local target=a[7]
          if n~=7 or not J.instanceOf(target,Uint8Array)then return J._lanzaTypeError('Expected Uint8Array readback')end
          a[7]=J.prop(target,'length')
          local raw=callNative(function()return self:invoke(k,table.unpack(a,1,7))end);J.bufferWriteBytes(target,raw,0);return
        end
        for i=1,n do a[i]=argument(a[i],self)end
        local r=table.pack(callNative(function()return self:invoke(k,table.unpack(a,1,n))end))
        if r.n==0 then return nil end
        local v=r[1];if v==nil then return J.NULO end
        if type(v)=='userdata'then refs[v]=self;return v end
        if type(v)=='table'then return J.arrDe(v)end
        return v
      end
    end
    return oldMet(o,k)
  end
end
