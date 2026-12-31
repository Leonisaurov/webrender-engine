-- Narrow Aurora native Lua WebIDL bridge for Seis Tonos's J prelude.
-- Must run in the same official Lua guest, after the verified upstream jsrt.lua.
do
  local nativeDocument, nativeWindow = document, window
  local J = J
  local origProp, origWrite, origMet = J.prop, J.escribe, J.met
  local known = setmetatable({}, {__mode='k'})
  local opened2D = setmetatable({}, {__mode='k'})
  known[nativeDocument]='document'
  if nativeWindow~=nil then known[nativeWindow]='window';local nativeLocation=nativeWindow.location;if nativeLocation~=nil then known[nativeLocation]='location';_G.location=nativeLocation end end
  local readable={textContent=true,id=true,className=true,value=true}
  -- Replaced during build from the shared native Lua Canvas capability profile.
  local canvasMethods=__AURORA_CANVAS_METHODS
  local canvasProps=__AURORA_CANVAS_PROPS
  local function isCanvas(o) return known[o]=='element' and tostring(o.tagName):lower()=='canvas' end
  local function scalar(v) local t=type(v); if t=='string' or t=='boolean' or t=='number' and v==v and v~=math.huge and v~=-math.huge then return v end; error('Canvas requiere argumentos escalares finitos.') end
  local function canvasValue(v,expected) local n=scalar(v); if type(n)~=expected then error('Tipo de propiedad Canvas incompatible: '..expected) end; return n end
  local listeners=0
  local registrations=setmetatable({}, {__mode='k'})
  local mediaEvents={loadedmetadata=true,loadeddata=true,play=true,playing=true,pause=true,seeking=true,seeked=true,ended=true,volumechange=true,error=true}
  local domEvents={click=true,keydown=true,submit=true,input=true,scroll=true,resize=true,DOMContentLoaded=true};for event in pairs(mediaEvents) do domEvents[event]=true end
  local function attr(o,k,write)
    if type(k)~='string' or not(k=='id' or k=='class' or k=='title' or (not write and k=='href') or ((k=='width' or k=='height') and isCanvas(o)) or k:match('^data%-[%w_-]+$') or k:match('^aria%-[%w_-]+$')) then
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
    if known[v] and known[v]~=(kind or 'element') then error('Objeto DOM con identidad incompatible.') end
    known[v]=kind or 'element'; return v
  end
  local function rememberList(items)
    if type(items)~='table' or #items>512 then error('Colección DOM fuera del presupuesto de conversión.') end
    local o={};known[o]='list';for i=1,#items do o[i]=remember(items[i]) end;return o
  end
  local regexKinds=setmetatable({}, {__mode='k'})
  local manifestAttrs=setmetatable({}, {__mode='k'})
  local manifestRegex={['manifest-adaptation']=true,['manifest-representation']=true,
    ['manifest-initialization']=true,['manifest-segment-url']=true,['manifest-newline']=true,
    ['manifest-codecs']=true,['manifest-resolution']=true,['manifest-map-uri']=true,['manifest-attribute']=true}
  local RegExpToken=function() error('RegExp requiere new.') end
  function J.regexLiteral(id)
    if id~='nebula-email-v1' and id~='nebula-group-thousands-v1' and (not manifestRegex[id] or id=='manifest-attribute') then error('Patrón literal fuera del perfil.') end
    local value=J.obj();regexKinds[value]=id;return value
  end
  local function manifestInput(input)
    if type(input)~='string' or #input>65536 then return J._lanzaTypeError('Manifest regex requiere texto de hasta 64 KiB') end
    return input
  end
  local whitespace={}
  for _,cp in ipairs({9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279}) do whitespace[#whitespace+1]=utf8.char(cp) end
  local function beforeWhitespace(input,i)
    if i==1 then return 1 end
    for _,ws in ipairs(whitespace) do
      if i>#ws and input:sub(i-#ws,i-1)==ws then return i-#ws end
    end
  end
  local function manifestFind(input,id,attr,from)
    local prefix,closing,selfClosing
    if id=='manifest-adaptation' then prefix='<AdaptationSet'
    elseif id=='manifest-representation' then prefix='<Representation';closing='</Representation>'
    elseif id=='manifest-initialization' then prefix='<Initialization';selfClosing=true
    elseif id=='manifest-segment-url' then prefix='<SegmentURL';selfClosing=true end
    if prefix then
      local cursor=from
      while cursor<=#input do
        local start,last=input:find(prefix,cursor,true);if not start then return end
        local bound=input:find('>',last+1,true);if not bound then return end
        if not selfClosing or input:sub(bound-1,bound-1)=='/' then
          local attributes=input:sub(last+1,bound-(selfClosing and 2 or 1))
          if closing then
            local closeStart,closeEnd=input:find(closing,bound+1,true);if not closeStart then return end
            return start,closeEnd,attributes,input:sub(bound+1,closeStart-1)
          end
          return start,bound,attributes
        end
        cursor=bound+1
      end
      return
    end
    if id=='manifest-resolution' then return input:find('RESOLUTION=([0-9]+)x',from) end
    local name=id=='manifest-codecs' and 'CODECS' or id=='manifest-map-uri' and 'URI' or attr
    if not name then return end
    local cursor=from
    while cursor<=#input do
      local start,last=input:find(name..'="',cursor,true);if not start then return end
      local matchStart=start;if id=='manifest-attribute' then matchStart=beforeWhitespace(input,start) end
      local close=input:find('"',last+1,true);if not close then return end
      if matchStart and close>last+1 then return matchStart,close,input:sub(last+1,close-1) end
      cursor=start+1
    end
  end
  local function manifestMatch(input,pattern,all)
    input=manifestInput(input)
    local id,attr=regexKinds[pattern],manifestAttrs[pattern]
    if id=='manifest-newline' then return J._lanzaTypeError('Patrón de salto de línea requiere split') end
    local global=id=='manifest-representation' or id=='manifest-segment-url'
    if all and not global then return J._lanzaTypeError('matchAll requiere literal global') end
    local matches=J.arr();local cursor,count=1,0
    repeat
      local start,finish,a,b=manifestFind(input,id,attr,cursor)
      if not start then break end
      local full=input:sub(start,finish)
      local row=b~=nil and J.arr(full,a,b) or J.arr(full,a)
      J.escribe(row,'index',J.prop(input:sub(1,start-1),'length'));J.escribe(row,'input',input)
      if not all and not global then return row end
      count=count+1;if count>512 then return J._lanzaTypeError('Límite de resultados de manifest regex') end
      J.escribe(matches,count-1,all and row or full);cursor=finish+1
    until cursor>#input
    if all then return matches end
    return count==0 and J.NULO or matches
  end
  local function manifestSplit(input,pattern)
    input=manifestInput(input)
    if regexKinds[pattern]~='manifest-newline' then return J._lanzaTypeError('Perfil split no admitido') end
    local parts=J.arr();local cursor,count=1,0
    while true do
      local i=input:find('\n',cursor,true)
      local stop=i and i-1 or #input
      if i and stop>=cursor and input:sub(stop,stop)=='\r' then stop=stop-1 end
      if count>=512 then return J._lanzaTypeError('Límite de líneas de manifest') end
      J.escribe(parts,count,input:sub(cursor,stop));count=count+1
      if not i then return parts end;cursor=i+1
    end
  end
  local DateToken={}
  _G.Date=DateToken
  local binaryMedia=type(J.bufferFromBytes)=='function' and type(J.bufferBytes)=='function'
  local sourceEvents={sourceopen=true,sourceended=true,sourceclose=true}
  local bufferEvents={updatestart=true,update=true,updateend=true,error=true,abort=true}
  local ownURLs={}
  local MediaSourceToken=function() error('MediaSource requiere new.') end
  local URLToken={}
  local NativeXHR=XMLHttpRequest
  local XHRToken=function() error('XMLHttpRequest requiere new.') end
  local xhrStates=setmetatable({}, {__mode='k'})
  local xhrEvents={load=true,error=true,abort=true,timeout=true,loadend=true,loadstart=true,readystatechange=true,progress=true}
  local xhrReadable={readyState=true,status=true,statusText=true,responseURL=true,responseType=true,timeout=true,withCredentials=true}
  local xhrCallbacks={}
  for name in pairs(xhrEvents) do xhrCallbacks['on'..name]=true end
  local function xhrEvent(wrapper,event)
    return J.obj('type',event.type,'target',wrapper,'currentTarget',wrapper,'loaded',event.loaded,'total',event.total,'lengthComputable',event.lengthComputable)
  end
  local function resetXHR(state) state.rawResponse=nil;state.buffer=nil end
  if binaryMedia and type(NativeXHR)=='table' and type(NativeXHR.new)=='function' then _G.XMLHttpRequest=XHRToken end
  if binaryMedia then
    _G.MediaSource=MediaSourceToken;_G.URL=URLToken;_G.RegExp=RegExpToken
    _G.__AuroraDecodeBase64=J.sinReceptor(function(input,profile)
      if profile~='mp4-base64-loop-v1' or type(input)~='string' then error('Perfil de decodificación MSE inválido.') end
      local ok,result=pcall(function() return nativeWindow:decodeBase64Loop(profile,input) end)
      if not ok then
        if tostring(result):find('bad base64',1,true) then J.lanza(J.nuevo(J.Error,'bad base64')) end
        error(result)
      end
      local buffer=J.bufferFromBytes(result.bytes)
      local view=J.nuevo(Uint8Array,buffer)
      return J.aplica(J.met(view,'subarray'),view,0,result.length)
    end)
  end
  local origNew=J.nuevo
  local ImageDataToken={};if type(J.bufferBytes)=='function'then _G.ImageData=ImageDataToken end
  function J.nuevo(C,...)
    if C==ImageDataToken then local data,w,h=...;if select('#',...)~=3 or not J.instanceOf(data,Uint8ClampedArray) then return J._lanzaTypeError('ImageData requiere Uint8ClampedArray, ancho y alto')end;return remember(nativeWindow:createCanvasImageDataBytes(J.num(w),J.num(h),J.bufferBytes(data)),'imageData')end
    if binaryMedia and C==RegExpToken then
      local pattern,flags=...
      if type(pattern)~='string' or flags~=nil and flags~='' or select('#',...)>2 then return J._lanzaTypeError('RegExp fuera del perfil de manifest') end
      local prefix=[=[(?:^|\s)]=];local suffix=[=[="([^"]+)"]=]
      if pattern:sub(1,#prefix)~=prefix or pattern:sub(-#suffix)~=suffix then return J._lanzaTypeError('RegExp dinámico fuera del perfil de atributos') end
      local name=pattern:sub(#prefix+1,#pattern-#suffix)
      if #name>64 or not name:match('^[A-Za-z_][A-Za-z0-9_%-]*$') then return J._lanzaTypeError('Nombre de atributo fuera del perfil') end
      local value=J.obj();regexKinds[value]='manifest-attribute';manifestAttrs[value]=name;return value
    end
    if binaryMedia and C==XHRToken then
      if select('#',...)~=0 then return J._lanzaTypeError('XMLHttpRequest no acepta argumentos') end
      local wrapper=J.obj()
      xhrStates[wrapper]={native=NativeXHR.new(),callbacks={}}
      return wrapper
    end
    if binaryMedia and C==MediaSourceToken then if select('#',...)~=0 then error('MediaSource no acepta argumentos.') end;return remember(nativeWindow:createMediaSource(),'mediaSource') end
    if C~=DateToken then return origNew(C,...) end
    if select('#',...)~=0 then error('Solo new Date() sin argumentos está incluido.') end
    local now=nativeWindow:localTime()
    local hours,minutes,seconds=now.hours,now.minutes,now.seconds
    return J.obj('getHours',J.sinReceptor(function() return hours end),'getMinutes',J.sinReceptor(function() return minutes end),'getSeconds',J.sinReceptor(function() return seconds end))
  end
  function J.prop(o,k)
    local state=xhrStates[o]
    if state then
      local x=state.native
      if xhrReadable[k] then return x[k] end
      if xhrCallbacks[k] then return state.callbacks[k] or J.NULO end
      if k=='responseText' then
        if x.responseType~='' and x.responseType~='text' then return J._lanzaTypeError('responseText requiere una respuesta textual') end
        return x.responseText
      end
      if k=='response' then
        if x.response==nil then return J.NULO end
        if x.responseType~='arraybuffer' then return x.response end
        if state.buffer==nil or state.rawResponse~=x.response then state.rawResponse=x.response;state.buffer=J.bufferFromBytes(x.response) end
        return state.buffer
      end
      return J._lanzaTypeError('Propiedad XMLHttpRequest fuera del perfil: '..tostring(k))
    end
    local kind=known[o]
    if kind=='list' then
      if k=='length' then return #o end
      if type(k)=='number' and k%1==0 then return o[k+1] end
      error('Propiedad NodeList fuera del perfil: '..tostring(k))
    end
    if binaryMedia and ((kind=='sourceBuffer' and k=='updating') or (kind=='mediaSource' and k=='readyState')) then return o[k] end
    if type(o)~='userdata' then return origProp(o,k) end
    if binaryMedia and kind=='element' and k=='error' then
      local tag=tostring(o.tagName):lower();if tag~='video' and tag~='audio' then error('error requiere elemento multimedia conocido.') end
      local e=o.error;if e==nil then return J.NULO end;return remember(e,'mediaError')
    end
    if binaryMedia and kind=='mediaError' and (k=='code' or k=='message') then return o[k] end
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
    if kind=='document' and (k=='documentElement' or k=='body' or k=='activeElement') then return remember(o[k]) end
    if kind=='window' and (k=='innerHeight' or k=='innerWidth' or k=='scrollY') then return o[k] end
    if kind=='window' and k=='location' then return remember(o.location,'location') end
    if kind=='location' and k=='search' then return o.search end
    if kind=='element' and k=='parentElement' then return remember(o.parentElement) end
    if kind=='element' and k=='classList' then return remember(o.classList,'classlist') end
    if kind=='element' and k=='style' then return remember(o.style,'style') end
    if kind=='element' and (k=='hidden' or k=='disabled' or k=='checked' or k=='type' or k=='scrollHeight') then return o[k] end
    if kind=='style' and k=='width' then return o:getPropertyValue('width') end
    if kind=='rect' and (k=='x' or k=='y' or k=='width' or k=='height' or k=='left' or k=='top' or k=='right' or k=='bottom') then return o[k] end
    if known[o]=='event' then
      if k=='type' then return o.type end
      if k=='key' then return o.key or '' end
      if k=='target' then
        local target=o.target
        if target==nil then return J.NULO end
        if not known[target] then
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
    local state=xhrStates[o]
    if state then
      local x=state.native
      if k=='responseType' then
        if v~='' and v~='text' and v~='arraybuffer' then return J._lanzaTypeError('responseType fuera del perfil XMLHttpRequest') end
        x.responseType=v;resetXHR(state);return v
      end
      if k=='timeout' then
        local ms=J.num(v);if ms~=ms or ms<0 or ms>2147483647 then return J._lanzaTypeError('timeout XMLHttpRequest fuera de rango') end
        x.timeout=math.floor(ms);return v
      end
      if xhrCallbacks[k] then
        if v==nil or v==J.NULO then state.callbacks[k]=nil;x[k]=nil;return v end
        if type(v)~='function' then return J._lanzaTypeError('Callback XMLHttpRequest inválido') end
        state.callbacks[k]=v;x[k]=function(event) J.aplica(v,o,xhrEvent(o,event)) end;return v
      end
      return J._lanzaTypeError('Propiedad XMLHttpRequest no editable: '..tostring(k))
    end
    if known[o]=='list' then error('NodeList no editable.') end
    if binaryMedia and known[o]=='element' and k=='src' then local tag=tostring(o.tagName):lower();if not ownURLs[v] or (tag~='video' and tag~='audio') then error('src requiere URL MSE de este documento y elemento multimedia.') end;o:setAttribute('src',v);return v end
    if type(o)~='userdata' then return origWrite(o,k,v) end
    if known[o]=='element' and (k=='hidden' or k=='disabled' or k=='checked') then o[k]=J.t(v);return v end
    if known[o]=='style' and k=='width' then o:setProperty('width',stringValue(v));return v end
    if known[o]=='context' and canvasProps[k] then
      if (k=='fillStyle' or k=='strokeStyle') and known[v]=='gradient' then o[k]=v else o[k]=canvasValue(v,canvasProps[k]) end
      return v
    end
    if isCanvas(o) and (k=='width' or k=='height') then o[k]=canvasValue(v,'number');return v end
    if known[o]=='element' and readable[k] then o[k]=stringValue(v);return v end
    error('Propiedad DOM no editable en el perfil: '..tostring(k))
  end
  function J.met(o,k)
    if xhrStates[o] then
      if k=='open' then return function(self,method,url,async,...)
        if select('#',...)~=0 or async==false or async==J.NULO then return J._lanzaTypeError('XMLHttpRequest requiere modo asíncrono sin credenciales') end
        local state=xhrStates[self];resetXHR(state);state.native:open(stringArg(method),stringArg(url),true)
      end end
      if k=='send' then return function(self,body,...)
        if select('#',...)~=0 or body~=nil and body~=J.NULO and type(body)~='string' then return J._lanzaTypeError('Cuerpo XMLHttpRequest fuera del perfil') end
        local state=xhrStates[self];resetXHR(state);state.native:send(body~=J.NULO and body or nil)
      end end
      if k=='abort' then return function(self) local state=xhrStates[self];resetXHR(state);state.native:abort() end end
      if k=='setRequestHeader' then return function(self,name,value) xhrStates[self].native:setRequestHeader(stringArg(name),stringArg(value)) end end
      if k=='getResponseHeader' then return function(self,name) return xhrStates[self].native:getResponseHeader(stringArg(name)) or J.NULO end end
      if k=='getAllResponseHeaders' then return function(self) return xhrStates[self].native:getAllResponseHeaders() end end
      return J._lanzaTypeError('Método XMLHttpRequest fuera del perfil: '..tostring(k))
    end
    if regexKinds[o] then
      if k=='test' and regexKinds[o]=='nebula-email-v1' then return function(self,input) return nativeWindow:regexTest(regexKinds[self],J.String(input)) end end
      error('Operación RegExp fuera del perfil.')
    end
    if type(o)=='string' and (k=='match' or k=='matchAll' or k=='split') then
      local original=origMet(o,k)
      return function(self,pattern,...)
        if manifestRegex[regexKinds[pattern]] then
          if select('#',...)~=0 then return J._lanzaTypeError('Argumentos adicionales de manifest regex no admitidos') end
          if k=='split' then return manifestSplit(self,pattern) end
          return manifestMatch(self,pattern,k=='matchAll')
        end
        return J.aplica(original,self,pattern,...)
      end
    end
    if type(o)=='string' and k=='replace' then
      local original=origMet(o,k)
      return function(self,pattern,replacement,...)
        if regexKinds[pattern] then
          if regexKinds[pattern]~='nebula-group-thousands-v1' or J.String(replacement)~='.' or select('#',...)~=0 then error('Sustitución RegExp fuera del perfil.') end
          return nativeWindow:regexReplace(regexKinds[pattern],self,'.')
        end
        return J.aplica(original,self,pattern,replacement,...)
      end
    end
    if known[o]=='list' then error('Método NodeList fuera del perfil.') end
    if binaryMedia and o==MediaSourceToken and k=='isTypeSupported' then return function(self,value) return nativeWindow:isMediaSourceTypeSupported(stringArg(value)) end end
    if binaryMedia and o==URLToken and k=='createObjectURL' then return function(self,source) if known[source]~='mediaSource' then error('createObjectURL requiere MediaSource conocido.') end;local value=source:createObjectURL();ownURLs[value]=true;return value end end
    if binaryMedia and known[o]=='mediaSource' then
      if k=='addSourceBuffer' then return function(self,codec) return remember(self:addSourceBuffer(stringArg(codec)),'sourceBuffer') end end
      if k=='endOfStream' then return function(self) self:endOfStream() end end
    end
    if binaryMedia and known[o]=='sourceBuffer' then
      if k=='appendBuffer' then return function(self,view) self:appendBufferBytes(J.bufferBytes(view)) end end
      if k=='remove' then return function(self,start,finish) self:remove(canvasValue(start,'number'),canvasValue(finish,'number')) end end
      if k=='abort' then return function(self) self:abort() end end
    end
    if type(o)~='userdata' then return origMet(o,k) end
    local kind=known[o]
    if kind=='document' and k=='getElementById' then return function(self,id) return remember(self:getElementById(stringArg(id))) end end
    if kind=='document' and k=='createElement' then return function(self,tag) if tag~='canvas' then error('Solo canvas está incluido en este perfil.') end;return remember(self:createElement(tag)) end end
    if (kind=='document' or kind=='element') and k=='querySelectorAll' then return function(self,selector) return rememberList(self:querySelectorAll(stringArg(selector))) end end
    if (kind=='document' or kind=='element') and k=='querySelector' then return function(self,selector) return remember(self:querySelector(stringArg(selector))) end end
    if kind=='element' and k=='setAttribute' then return function(self,key,value) self:setAttribute(attr(self,key,true),stringValue(value)) end end
    if kind=='element' and k=='getAttribute' then return function(self,key) return self:getAttribute(attr(self,key,false)) or J.NULO end end
    if kind=='element' and k=='contains' then return function(self,child) if child==nil or child==J.NULO then return false end;if known[child]~='element' and known[child]~='document' then error('contains requiere receptor DOM conocido.') end;return self:contains(child) end end
    if kind=='element' and (k=='focus' or k=='reset') then return function(self,...) if select('#',...)~=0 then error('Método de formulario sin opciones.') end;return self[k](self) end end
    if kind=='element' and k=='getBoundingClientRect' then return function(self,...) if select('#',...)~=0 then error('Geometría sin opciones.') end;return remember(self:getBoundingClientRect(),'rect') end end
    if kind=='event' and (k=='preventDefault' or k=='stopPropagation') then return function(self,...) if select('#',...)~=0 then error('Método de evento sin argumentos.') end;return self[k](self) end end
    if kind=='window' and k=='scrollTo' then return function(self,x,y) return self:scrollTo(canvasValue(x,'number'),canvasValue(y,'number')) end end
    if kind=='classlist' and (k=='add' or k=='remove') then return function(self,...) local n=select('#',...);if n>32 then error('DOMTokenList fuera del presupuesto.') end;local args={...};for i=1,n do args[i]=stringValue(args[i]) end;return self[k](self,table.unpack(args,1,n)) end end
    if kind=='classlist' and k=='contains' then return function(self,value) return self:contains(stringValue(value)) end end
    if kind=='classlist' and k=='toggle' then return function(self,value,force) if force==nil then return self:toggle(stringValue(value)) end;return self:toggle(stringValue(value),J.t(force)) end end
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
        listeners=listeners+1;if listeners>512 then error('Límite de eventos de la conversión.') end
        self:addEventListener(name,function() J.aplica(callback,self) end)
      end
    end
    if (kind=='element' or kind=='document' or kind=='window' or binaryMedia and (kind=='mediaSource' or kind=='sourceBuffer')) and (k=='addEventListener' or k=='removeEventListener') then
      return function(self,name,callback,...)
        local allowed=kind=='mediaSource' and sourceEvents or kind=='sourceBuffer' and bufferEvents or domEvents
        if not allowed[name] or select('#',...)>1 then error('Evento fuera del perfil de conversión.') end
        if type(callback)~='function' then error('Callback JavaScript convertido inválido.') end
        local options=select(1,...)
        local once=false
        if options~=nil and options~=J.NULO and options~=false then
          if type(options)~='table' then error('Solo se admite capture=false u opción once.') end
          for _,key in J.it(J.claves(options)) do if key~='once' then error('Opción de evento fuera del perfil: '..tostring(key)) end end
          once=J.t(J.prop(options,'once'))
        end
        local byName=registrations[self];if not byName then byName={};registrations[self]=byName end
        local callbacks=byName[name];if not callbacks then callbacks={};byName[name]=callbacks end
        local previous=callbacks[callback]
        if k=='removeEventListener' then if previous then self:removeEventListener(name,previous);callbacks[callback]=nil;listeners=listeners-1 end;return end
        if previous then return end
        if listeners>=512 then error('Límite de eventos de la conversión.') end
        local wrapper
        wrapper=function(event)
          if callbacks[callback]~=wrapper then return end
          if once then callbacks[callback]=nil;listeners=listeners-1;self:removeEventListener(name,wrapper) end
          if event~=nil then known[event]='event' end
          J.aplica(callback,self,event)
        end
        self:addEventListener(name,wrapper);callbacks[callback]=wrapper;listeners=listeners+1
      end
    end
    error('Método DOM fuera del perfil de conversión: '..tostring(k))
  end
end
