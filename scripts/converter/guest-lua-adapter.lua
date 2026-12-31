-- Narrow Aurora native Lua WebIDL bridge for Seis Tonos's J prelude.
-- Must run in the same official Lua guest, after the verified upstream jsrt.lua.
do
  local nativeDocument = document
  local J = J
  local origProp, origWrite, origMet = J.prop, J.escribe, J.met
  local known = setmetatable({}, {__mode='k'})
  local opened2D = setmetatable({}, {__mode='k'})
  known[nativeDocument]='document'
  local readable={textContent=true,id=true,className=true,value=true}
  -- Replaced during build from the shared native Lua Canvas capability profile.
  local canvasMethods=__AURORA_CANVAS_METHODS
  local canvasProps=__AURORA_CANVAS_PROPS
  local function isCanvas(o) return known[o]=='element' and tostring(o.tagName):lower()=='canvas' end
  local function scalar(v) local t=type(v); if t=='string' or t=='boolean' or t=='number' and v==v and v~=math.huge and v~=-math.huge then return v end; error('Canvas requiere argumentos escalares finitos.') end
  local function canvasValue(v,expected) local n=scalar(v); if type(n)~=expected then error('Tipo de propiedad Canvas incompatible: '..expected) end; return n end
  local listeners=0
  local mediaEvents={loadedmetadata=true,loadeddata=true,play=true,playing=true,pause=true,seeking=true,seeked=true,ended=true,volumechange=true,error=true}
  local function attr(o,k)
    if type(k)~='string' or not(k=='id' or k=='class' or k=='title' or ((k=='width' or k=='height') and isCanvas(o)) or k:match('^data%-[%w_-]+$') or k:match('^aria%-[%w_-]+$')) then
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
  local function remember(v,kind)
    if v==nil then return J.NULO end
    known[v]=kind or 'element'; return v
  end
  function J.prop(o,k)
    if type(o)~='userdata' then return origProp(o,k) end
    local kind=known[o]
    if kind=='element' and k=='textTracks' then
      local tag=tostring(o.tagName):lower();if tag~='video' and tag~='audio' then error('textTracks requiere elemento multimedia conocido.') end
      return remember(o.textTracks,'trackList')
    end
    if kind=='trackList' or kind=='cueList' then
      if k=='length' then return o.length end
      if type(k)=='number' and k%1==0 and k>=0 and k<=512 then local item=o:item(k);if item==nil then return nil end;return remember(item,kind=='trackList' and 'track' or 'cue') end
    end
    if kind=='track' then
      if k=='cues' or k=='activeCues' then return remember(o[k],'cueList') end
      if k=='id' or k=='kind' or k=='label' or k=='language' or k=='mode' then return o[k] end
    end
    if kind=='cue' and (k=='id' or k=='startTime' or k=='endTime' or k=='text') then return o[k] end
    if known[o]=='event' then
      if k=='type' then return o.type end
      if k=='target' then
        local target=o.target
        if target==nil then return J.NULO end
        if known[target]~='element' then
          local ok,tag=pcall(function() return target.tagName end)
          if not ok or type(tag)~='string' or tag=='' then error('Destino de evento fuera del perfil.') end
          known[target]='element'
        end
        return target
      end
    end
    if known[o]=='imageData' then
      if k=='width' or k=='height' then return o[k] end
      if k=='data' then return remember(o.data,'pixelData') end
    end
    if known[o]=='pixelData' then
      if k=='length' then return o.length end
      if type(k)=='number' and k%1==0 then if k<0 or k>=o.length then return nil end;return o:get(k) end
    end
    if known[o]=='matrix' and (k=='a' or k=='b' or k=='c' or k=='d' or k=='e' or k=='f' or k=='is2D') then return o[k] end
    if known[o]=='context' and canvasProps[k] then
      local v=o[k]
      if (k=='fillStyle' or k=='strokeStyle') and type(v)=='userdata' then return remember(v,'gradient') end
      return v
    end
    if known[o]=='element' and (readable[k] or isCanvas(o) and (k=='width' or k=='height')) then return o[k] end
    error('Propiedad DOM fuera del perfil de conversión: '..tostring(k))
  end
  function J.escribe(o,k,v)
    if type(o)~='userdata' then return origWrite(o,k,v) end
    if known[o]=='context' and canvasProps[k] then
      if (k=='fillStyle' or k=='strokeStyle') and known[v]=='gradient' then o[k]=v else o[k]=canvasValue(v,canvasProps[k]) end
      return v
    end
    if isCanvas(o) and (k=='width' or k=='height') then o[k]=canvasValue(v,'number');return v end
    if known[o]=='element' and readable[k] then o[k]=stringValue(v);return v end
    error('Propiedad DOM no editable en el perfil: '..tostring(k))
  end
  function J.met(o,k)
    if type(o)~='userdata' then return origMet(o,k) end
    local kind=known[o]
    if kind=='document' and k=='getElementById' then return function(self,id) return remember(self:getElementById(stringArg(id))) end end
    if kind=='document' and k=='createElement' then return function(self,tag) if tag~='canvas' then error('Solo canvas está incluido en este perfil.') end;return remember(self:createElement(tag)) end end
    if kind=='document' and k=='querySelector' then return function(self,selector) return remember(self:querySelector(stringArg(selector))) end end
    if kind=='element' and k=='setAttribute' then return function(self,key,value) self:setAttribute(attr(self,key),stringValue(value)) end end
    if kind=='element' and k=='getAttribute' then return function(self,key) return self:getAttribute(attr(self,key)) or J.NULO end end
    if kind=='element' and k=='getContext' and isCanvas(o) then
      return function(self,mode,...)
        if select('#',...)~=0 then error('Opciones de contexto fuera del perfil.') end
        if mode=='webgl' and opened2D[self] then return J.NULO end
        if mode~='2d' then error('Solo Canvas 2D está incluido en la conversión.') end
        local c=self:getContext('2d'); if c==nil then return J.NULO end
        opened2D[self]=true;known[c]='context';return c
      end
    end
    if kind=='element' and k=='toDataURL' and isCanvas(o) then
      return function(self,...) if select('#',...)~=0 then error('Solo exportación PNG sin opciones.') end;return self:toDataURL() end
    end
    if kind=='context' and (k=='createLinearGradient' or k=='createRadialGradient') then
      return function(self,...) local n=select('#',...);if n~=(k=='createLinearGradient' and 4 or 6) then error('Número de argumentos de gradiente inválido.') end;local args={...};for i=1,n do args[i]=canvasValue(args[i],'number') end;return remember(self[k](self,table.unpack(args,1,n)),'gradient') end
    end
    if kind=='gradient' and k=='addColorStop' then
      return function(self,offset,color) self:addColorStop(canvasValue(offset,'number'),stringArg(color)) end
    end
    if kind=='context' and k=='drawImage' then
      return function(self,source,...) if known[source]~='element' or not isCanvas(source) then error('drawImage requiere canvas conocido.') end;local n=select('#',...);if n~=2 and n~=4 and n~=8 then error('Argumentos drawImage inválidos.') end;local args={...};for i=1,n do args[i]=canvasValue(args[i],'number') end;self:drawImage(source,table.unpack(args,1,n)) end
    end
    if kind=='context' and (k=='createImageData' or k=='getImageData') then
      return function(self,...) local n=select('#',...);if n~=(k=='createImageData' and 2 or 4) then error('Argumentos ImageData inválidos.') end;local args={...};for i=1,n do args[i]=canvasValue(args[i],'number') end;return remember(self[k](self,table.unpack(args,1,n)),'imageData') end
    end
    if kind=='context' and k=='putImageData' then
      return function(self,data,...) if known[data]~='imageData' then error('putImageData requiere ImageData conocido.') end;local n=select('#',...);if n~=2 and n~=6 then error('Argumentos putImageData inválidos.') end;local args={...};for i=1,n do args[i]=canvasValue(args[i],'number') end;self:putImageData(data,table.unpack(args,1,n)) end
    end
    if kind=='context' and k=='getTransform' then return function(self,...) if select('#',...)~=0 then error('getTransform no acepta argumentos.') end;return remember(self:getTransform(),'matrix') end end
    if kind=='pixelData' and k=='set' then
      return function(self,values,offset)
        local n=J.prop(values,'length');if type(n)~='number' or n<0 or n>4096 or n%1~=0 then error('Presupuesto de transferencia ImageData excedido.') end
        local result={}
        for i=0,n-1 do
          local v=J.num(J.prop(values,i))
          if v~=v or v<=0 then v=0 elseif v>=255 then v=255 else local f=math.floor(v);local d=v-f;v=d>0.5 and f+1 or d<0.5 and f or f%2==0 and f or f+1 end
          result[i+1]=v
        end
        local at=offset==nil and 0 or J.num(offset);if at~=math.floor(at) or at<0 then error('Desplazamiento ImageData inválido.') end
        self:set(result,at)
      end
    end
    if kind=='context' and canvasMethods[k] then
      local spec=canvasMethods[k]
      return function(self,...)
        if known[self]~='context' then error('Receptor Canvas inválido.') end
        local n=select('#',...)
        if n<spec.min or n>spec.max then error('Número de argumentos Canvas inválido: '..k) end
        local args={...};for i=1,n do args[i]=scalar(args[i]) end
        return self[k](self,table.unpack(args,1,n))
      end
    end
    if kind=='track' and k=='addEventListener' then
      return function(self,name,callback,...)
        if name~='cuechange' or type(callback)~='function' or select('#',...)~=0 then error('Evento TextTrack fuera del perfil.') end
        listeners=listeners+1;if listeners>32 then error('Límite de eventos de la conversión.') end
        self:addEventListener(name,function() J.aplica(callback,self) end)
      end
    end
    if kind=='element' and k=='addEventListener' then
      return function(self, name, callback, ...)
        if name~='click' and not mediaEvents[name] or select('#',...)>0 then error('Evento fuera del perfil de conversión.') end
        if type(callback)~='function' then error('Callback JavaScript convertido inválido.') end
        listeners=listeners+1; if listeners>32 then error('Límite de eventos de la conversión.') end
        if name=='click' then self:addEventListener('click',function() callback() end)
        else
          self:addEventListener(name,function(event)
            known[event]='event'
            callback(event)
          end)
        end
      end
    end
    error('Método DOM fuera del perfil de conversión: '..tostring(k))
  end
end
