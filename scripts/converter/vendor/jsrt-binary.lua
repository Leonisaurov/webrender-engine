-- JS binary semantics for fixed length buffers, portable Lua 5.4.
-- Load after jsrt.lua. Binary strings cross the native host ONLY via explicit
-- BinaryString arguments; do not pass these strings through JS UTF-8 helpers.
do
  assert(type(J) == "table", "load jsrt.lua before jsrt-binary.lua")
  if J.bufferBytes == nil then
    local LIMIT, PAGE = 8 * 1024 * 1024, 256
    local ZERO = string.rep("\0", PAGE)
    local states = setmetatable({}, { __mode = "k" })
    local constructors, factories = {}, {}
    local mtBuffer, mtView, mtData = {}, {}, {}
    local bm, tm, dm = {}, {}, {}
    local function range(m) error(J.nuevo(J.RangeError, m), 0) end
    local function typeerr(m) return J._lanzaTypeError(m) end
    local function integer(x)
      local v = J.num(x)
      if v ~= v or v == 0 then return 0 end
      if v == math.huge or v == -math.huge then return v end
      return v < 0 and math.ceil(v) or math.floor(v)
    end
    local function index(x)
      local v = integer(x)
      if v < 0 or v > 9007199254740991 then range("invalid binary index") end
      return v
    end
    local function bounded(n)
      if n > LIMIT then range("binary allocation exceeds 8 MiB profile limit") end
      return n
    end
    local function relative(x,n,default)
      if x == nil then return default end
      local i=integer(x)
      return i < 0 and math.max(n+i,0) or math.min(i,n)
    end
    local function buffer(n)
      local b = setmetatable({}, mtBuffer)
      states[b] = { kind = "buffer", n = bounded(n), pages = {} }
      return b
    end
    local function state(v,kind)
      local s=states[v]
      if s == nil or (kind and s.kind ~= kind) then typeerr("incompatible binary receiver") end
      return s
    end
    -- Large binary results (PCM, fetched media) stay in one immutable Lua
    -- string. Mutable views share the same buffer state and record only
    -- touched pages. Whole-buffer replacement removes stale overlays.
    local function pageBytes(s,page)
      local p=s.pages[page];if p then return p end
      if not s.base then return ZERO end
      local first=page*PAGE+1;local raw=s.base:sub(first,first+PAGE-1)
      if #raw<PAGE then raw=raw..ZERO:sub(1,PAGE-#raw) end
      return raw
    end
    local function bytes(s, offset, len)
      if len == 0 then return "" end
      if s.base and next(s.pages)==nil then return s.base:sub(offset+1,offset+len) end
      local full=(offset==0 and len==s.n)
      local out = {}
      while len > 0 do
        local page, at = offset // PAGE, offset % PAGE
        local count = math.min(PAGE - at, len)
        out[#out+1] = pageBytes(s,page):sub(at+1,at+count)
        offset, len = offset+count,len-count
      end
      local result=table.concat(out)
      if full then s.base=result;s.pages={} end
      return result
    end
    local function put(s, offset, raw)
      local p, len = 1, #raw
      if offset==0 and len==s.n then s.base=raw;s.pages={};return end
      while p <= len do
        local page, at = offset // PAGE, offset % PAGE
        local count = math.min(PAGE-at,len-p+1)
        if at==0 and count==PAGE then s.pages[page]=raw:sub(p,p+count-1)
        else local old=pageBytes(s,page);s.pages[page]=old:sub(1,at)..raw:sub(p,p+count-1)..old:sub(at+count+1) end
        offset,p=offset+count,p+count
      end
    end
    function J.bufferFromBytes(raw)
      if type(raw) ~= "string" then typeerr("binary string required") end
      local b=buffer(#raw); put(states[b],0,raw); return b
    end
    function J.bufferBytes(v)
      local s = state(v)
      if s.kind == "buffer" then return bytes(s,0,s.n) end
      return bytes(states[s.buffer],s.offset,s.size)
    end
    -- Exact, bounded shortcut for a proved pure Uint8Array comparison.
    -- Return JS null for other receivers or large buffers; the translated
    -- original loop is still executed in that case. No host calls, no copies.
    _G.__AuroraEqualArrayBuffers=J.sinReceptor(function(a,b)
      local x,y=states[a],states[b]
      if not x or not y or x.kind~="buffer" or y.kind~="buffer" or math.max(x.n,y.n)>1024*1024 then return J.NULO end
      if x.n~=y.n then return false end
      if a==b then return true end
      if x.base and y.base and next(x.pages)==nil and next(y.pages)==nil then return x.base==y.base end
      for offset=0,x.n-1,PAGE do
        local p,n=offset//PAGE,math.min(PAGE,x.n-offset)
        local left,right=pageBytes(x,p),pageBytes(y,p)
        if n==PAGE then if left~=right then return false end
        elseif left:sub(1,n)~=right:sub(1,n) then return false end
      end
      return true
    end)
    -- Native readback into existing array/buffer: relative byte offset; never
    -- writes outside a view, preserving aliasing of underlying memory.
    function J.bufferWriteBytes(v,raw,offset)
      if type(raw)~="string" then typeerr("binary string required") end
      local s=state(v); local p=index(offset); local size=s.size or s.n
      if p>size or #raw>size-p then range("binary write exceeds view") end
      if s.kind=="buffer" then put(s,p,raw) else put(states[s.buffer],s.offset+p,raw) end
    end
    local specs={
      Uint8Array={"I1",1,256}, Uint8ClampedArray={"I1",1,256,true},
      Int8Array={"i1",1,256}, Uint16Array={"I2",2,65536}, Int16Array={"i2",2,65536},
      Uint32Array={"I4",4,4294967296}, Int32Array={"i4",4,4294967296},
      Float32Array={"f",4}, Float64Array={"d",8}
    }
    local function encode(spec,x,little)
      local n=J.num(x); local fmt,w,mod,clamp=table.unpack(spec)
      if clamp then
        if n~=n or n<=0 then n=0 elseif n>=255 then n=255
        else local f=math.floor(n); local r=n-f
          n=(r>0.5 or (r==0.5 and f%2~=0)) and f+1 or f
        end
      elseif mod then
        if n~=n or n==math.huge or n==-math.huge then n=0
        else n=(n<0 and math.ceil(n) or math.floor(n))%mod end
        if fmt:sub(1,1)=="i" and n>=mod/2 then n=n-mod end
      end
      return string.pack((little and "<" or ">")..fmt,n)
    end
    local function decode(spec,raw,little)
      local v=string.unpack((little and "<" or ">")..spec[1],raw)
      return v
    end
    local function read(v,i)
      local s=state(v,"typed")
      if i<0 or i>=s.n or i%1~=0 then return nil end
      local w=s.spec[2]
      if w==1 then
        local offset=s.offset+i;local bufferState=states[s.buffer];local page=offset//PAGE
        local value;if bufferState.base and bufferState.pages[page]==nil then value=bufferState.base:byte(offset+1) else value=pageBytes(bufferState,page):byte(offset%PAGE+1) end
        if s.name=="Int8Array" and value>=128 then return value-256 end
        return value
      end
      return decode(s.spec,bytes(states[s.buffer],s.offset+i*w,w),true)
    end
    local function write(v,i,x)
      local s=state(v,"typed"); local raw=encode(s.spec,x,true)
      if i>=0 and i<s.n and i%1==0 then put(states[s.buffer],s.offset+i*s.spec[2],raw) end
    end
    -- Canonical numeric keys include NaN, Infinity, fractions and "-0"; they
    -- cannot become expando properties of a typed view.
    local function numeric(k)
      if type(k)=="number" then return k end
      if type(k)~="string" then return nil end
      if k=="-0" then return 0/0 end
      local n=J.num(k)
      if J.str(n)==k then return n end
      return nil
    end
    local function view(name,b,offset,n)
      local spec=specs[name]; local w=spec[2]; local obj=setmetatable({},mtView)
      states[obj]={kind="typed",name=name,spec=spec,buffer=b,offset=offset,n=n,size=n*w}
      return obj
    end
    local function fresh(name,n)
      local size=bounded(n*specs[name][2]); return view(name,buffer(size),0,n)
    end
    local function arrayLength(src)
      local n=J.prop(src,"length")
      return math.max(0,integer(n))
    end
    local function materialSource(src)
      local mt=getmetatable(src)
      if mt==J.MAPA or mt==J.SETA then return J.iterador(src) end
      return src
    end
    local function make(name,arg,off,len)
      local spec,w=specs[name],specs[name][2]
      local source=states[arg]
      if source and source.kind=="buffer" then
        local p=index(off)
        if p%w~=0 or p>source.n then range("invalid typed array byteOffset") end
        local n
        if len==nil then
          if (source.n-p)%w~=0 then range("misaligned typed array byteLength") end
          n=(source.n-p)//w
        else n=index(len) end
        if n>(source.n-p)//w then range("typed array exceeds buffer") end
        return view(name,arg,p,n)
      end
      if type(arg)=="table" and arg~=J.NULO then
        arg=materialSource(arg)
        local n=arrayLength(arg)
        local v=fresh(name,n)
        if source and source.kind=="typed" and source.name==name then
          put(states[states[v].buffer],0,J.bufferBytes(arg))
        else for i=0,n-1 do write(v,i,J.prop(arg,i)) end end
        return v
      end
      return fresh(name,index(arg))
    end
    function bm.slice(self,start,finish)
      local s=state(self,"buffer"); local a=relative(start,s.n,0); local b=relative(finish,s.n,s.n)
      return J.bufferFromBytes(bytes(s,a,math.max(b-a,0)))
    end
    function tm.subarray(self,start,finish)
      local s=state(self,"typed"); local a=relative(start,s.n,0); local b=relative(finish,s.n,s.n)
      return view(s.name,s.buffer,s.offset+a*s.spec[2],math.max(b-a,0))
    end
    function tm.slice(self,start,finish)
      local s=state(tm.subarray(self,start,finish),"typed")
      local v=fresh(s.name,s.n); put(states[states[v].buffer],0,bytes(states[s.buffer],s.offset,s.size))
      return v
    end
    function tm.set(self,src,offset)
      local s=state(self,"typed"); local p=index(offset)
      if src==nil or src==J.NULO then typeerr("typed array set requires source") end
      local n=arrayLength(src)
      if p>s.n or n>s.n-p then range("typed array set out of bounds") end
      -- Snapshot/conversion into independent bytes before write: overlapping
      -- aliases (including differently typed views) cannot clobber source.
      local temp=fresh(s.name,n)
      local source=states[src]
      if source and source.kind=="typed" and source.name==s.name then
        put(states[states[temp].buffer],0,J.bufferBytes(src))
      else for i=0,n-1 do write(temp,i,J.prop(src,i)) end end
      put(states[s.buffer],s.offset+p*s.spec[2],J.bufferBytes(temp))
    end
    function tm.fill(self,x,start,finish)
      local s=state(self,"typed"); local raw=encode(s.spec,x,true)
      local a=relative(start,s.n,0); local b=relative(finish,s.n,s.n)
      local count=math.max(0,b-a)
      put(states[s.buffer],s.offset+a*s.spec[2],string.rep(raw,count))
      return self
    end
    function tm.join(self,sep)
      local s=state(self,"typed"); local out={}
      for i=0,s.n-1 do out[i+1]=J.str(read(self,i)) end
      return table.concat(out,sep==nil and "," or J.str(sep))
    end
    tm.toString=tm.join
    function tm.map(self,fn,thisArg)
      J._callback(fn); local s=state(self,"typed"); local v=fresh(s.name,s.n)
      for i=0,s.n-1 do write(v,i,J.aplica(fn,thisArg,read(self,i),i,self)) end
      return v
    end
    function tm.forEach(self,fn,thisArg)
      J._callback(fn); local s=state(self,"typed")
      for i=0,s.n-1 do J.aplica(fn,thisArg,read(self,i),i,self) end
    end
    function tm.at(self,i)
      local s=state(self,"typed"); i=integer(i)
      if i<0 then i=s.n+i end
      return read(self,i)
    end
    for name,spec in pairs(specs) do
      if name~="Uint8ClampedArray" then
        local suffix=name:gsub("Array$","")
        dm["get"..suffix]=function(self,offset,little)
          local s=state(self,"data"); local i=index(offset); local w=spec[2]
          if i>s.size-w then range("DataView offset out of bounds") end
          return decode(spec,bytes(states[s.buffer],s.offset+i,w),J.t(little))
        end
        dm["set"..suffix]=function(self,offset,x,little)
          local s=state(self,"data"); local i=index(offset); local raw=encode(spec,x,J.t(little))
          if i>s.size-#raw then range("DataView offset out of bounds") end
          put(states[s.buffer],s.offset+i,raw)
        end
      end
    end
    local function ctor(name,makeValue)
      local f=function(...) return typeerr("Constructor "..name.." requires new") end
      constructors[name]=f; factories[f]=makeValue; J.escribe(f,"name",name)
      J[name]=f; _G[name]=f
      return f
    end
    local AB=ctor("ArrayBuffer",function(n,opts)
      if opts~=nil and opts~=J.NULO and J.prop(opts,"maxByteLength")~=nil then typeerr("resizable ArrayBuffer not supported by binary profile") end
      return buffer(index(n))
    end)
    local DV=ctor("DataView",function(b,off,len)
      local s=state(b,"buffer"); local p=index(off)
      if p>s.n then range("DataView offset out of bounds") end
      local n=len==nil and s.n-p or index(len)
      if n>s.n-p then range("DataView length out of bounds") end
      local v=setmetatable({},mtData); states[v]={kind="data",buffer=b,offset=p,size=n}
      return v
    end)
    J.escribe(AB,"isView",J.sinReceptor(function(v) local s=states[v]; return s~=nil and s.kind~="buffer" end))
    for name,spec in pairs(specs) do
      local f=ctor(name,function(arg,off,len) return make(name,arg,off,len) end)
      J.escribe(f,"BYTES_PER_ELEMENT",spec[2])
      J.escribe(f,"of",J.sinReceptor(function(...) return make(name,J.arr(...)) end))
      J.escribe(f,"from",J.sinReceptor(function(src,fn,thisArg)
        if src==nil or src==J.NULO then typeerr("TypedArray.from requires source") end
        if fn~=nil then J._callback(fn) end
        src=materialSource(src)
        local n=arrayLength(src); local v=fresh(name,n)
        for i=0,n-1 do
          local x=J.prop(src,i)
          if fn~=nil then x=J.aplica(fn,thisArg,x,i) end
          write(v,i,x)
        end
        return v
      end))
    end
    -- Only the actual new operation constructs a typed object. Direct calls
    -- (including aliases) fail even when the first argument is an object.
    local oldNew=J.nuevo
    J.nuevo=function(C,...) local f=factories[C]; if f then return f(...) end; return oldNew(C,...) end
    J.new=J.nuevo
    local function property(o,k)
      local s=states[o]
      if s.kind=="typed" then
        local i=numeric(k); if i~=nil then return read(o,i) end
        if k=="length" then return s.n elseif k=="BYTES_PER_ELEMENT" then return s.spec[2] end
        if k=="constructor" then return constructors[s.name] end
      elseif k=="constructor" then return s.kind=="data" and DV or AB end
      if k=="byteLength" then return s.size or s.n end
      if k=="byteOffset" then return s.offset end
      if k=="buffer" then return s.buffer end
      return (s.kind=="typed" and tm or s.kind=="data" and dm or bm)[k]
    end
    mtBuffer.__index=property; mtData.__index=property; mtView.__index=property
    mtView.__len=function(o) return states[o].n end
    mtView.__newindex=function(o,k,v) local i=numeric(k); if i~=nil then write(o,i,v) else J.escribe(o,k,v) end end
    local oldWrite,oldDelete,oldIn,oldKeys,oldInstance,oldIter,oldIt=J.escribe,J.borra,J.pertenece,J.claves,J.instanceOf,J.iterador,J.it
    J.escribe=function(o,k,x)
      local s=states[o]
      if s then
        if s.kind=="typed" then local i=numeric(k); if i~=nil then write(o,i,x); return x end end
        if k=="length" or k=="byteLength" or k=="byteOffset" or k=="buffer" or k=="BYTES_PER_ELEMENT" then return x end
      end
      return oldWrite(o,k,x)
    end
    J.borra=function(o,k)
      local s=states[o]
      if s and s.kind=="typed" then local i=numeric(k); if i~=nil then return read(o,i)==nil end end
      return oldDelete(o,k)
    end
    J.pertenece=function(o,k)
      local s=states[o]
      if s and s.kind=="typed" then local i=numeric(k); if i~=nil then return read(o,i)~=nil end end
      return oldIn(o,k)
    end
    J.claves=function(o)
      local s=states[o]; local r=oldKeys(o)
      if s and s.kind=="typed" then
        local z=J.arr()
        for i=0,s.n-1 do z[i]=tostring(i) end
        for i=0,J.prop(r,"length")-1 do z[s.n+i]=J.prop(r,i) end
        return z
      end
      return r
    end
    local oldOwn=J.Object.hasOwn
    J.Object.hasOwn=function(o,k)
      local s=states[o]
      if s and s.kind=="typed" then local i=numeric(k); if i~=nil then return read(o,i)~=nil end end
      return oldOwn(o,k)
    end
    J.instanceOf=function(o,f)
      local s=states[o]
      if s then
        if f==AB then return s.kind=="buffer" end
        if f==DV then return s.kind=="data" end
        for name,c in pairs(constructors) do if f==c then return s.name==name end end
      end
      return oldInstance(o,f)
    end
    J.iterador=function(o,...)
      local s=states[o]
      if s and s.kind=="typed" then
        -- Small snapshots (Array.from/spread): decode contiguous chunks
        -- without thousands of host-like property dispatches. The result is
        -- still an independent ordinary Array, with the original typed values.
        if s.n<=4096 then
          local raw=J.bufferBytes(o);local values={};local offset=1
          for i=0,s.n-1,128 do
            local count=math.min(128,s.n-i)
            local part=table.pack(string.unpack("<"..string.rep(s.spec[1],count),raw,offset))
            for j=1,count do values[i+j]=part[j] end
            offset=part[count+1]
          end
          return J.arrDe(values)
        end
        local r=J.arr(); for i=0,s.n-1 do r[i]=read(o,i) end; return r
      end
      return oldIter(o,...)
    end
    -- Array.from is emitted directly for this builtin by the compiler. Route
    -- its mapper-free typed view case through the same independent snapshot.
    local oldArrayFrom=J.Array.from
    J.Array.from=function(v,fn,esto)
      local state=states[v]
      if state and state.kind=='typed' and fn==nil then return J.iterador(v) end
      return oldArrayFrom(v,fn,esto)
    end
    -- The converter uses this separate live-iteration hook only for for-of;
    -- spread, Array.from and argument expansion still need a snapshot.
    J.put=J.escribe; J.delete=J.borra; J.inOp=J.pertenece; J.keys=J.claves; J.instanceof=J.instanceOf
    local oldLength=J.largo
    J.largo=function(o) local s=states[o]; if s and s.kind=="typed" then return s.n end; return oldLength(o) end
    J.iteradorForOf=function(o,...) local s=states[o]; if s and s.kind=="typed" then return o end; return oldIter(o,...) end
    J.it=function(o)
      local s=states[o]
      if s and s.kind=="typed" then return function(_,i) local j=i==nil and 0 or i+1; if j<s.n then return j,read(o,j) end end end
      return oldIt(o)
    end
  end
end
