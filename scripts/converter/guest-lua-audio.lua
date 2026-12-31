-- Native Web Audio bindings for the binary+async Seis Tonos guest. The
-- actual native graph and its lifecycle remain owned by AudioRegistry.
do
  local J,nativeWindow=J,window
  local kinds=setmetatable({},{__mode='k'})
  local views=setmetatable({},{__mode='k'})
  local listeners=setmetatable({},{__mode='k'})
  local oldNew,oldProp,oldWrite,oldMet,oldInstance=J.nuevo,J.prop,J.escribe,J.met,J.instanceOf
  local classes,types={},{}
  for _,name in ipairs({'AudioContext','OfflineAudioContext','AudioBuffer','AudioParam','OscillatorNode','GainNode','AudioBufferSourceNode','AnalyserNode','AudioDestinationNode','AudioNode'})do
    local token=function()error('Web Audio constructor requires new')end
    classes[name]=token;types[token]=name;_G[name]=token
  end
  local function wrap(o,kind)
    if o==nil then return J.NULO end
    if kinds[o] and kinds[o]~=kind then error('Incompatible audio object identity')end
    kinds[o]=kind;return o
  end
  local function raiseNative(err)
    local msg=tostring(err);local name=msg:match('([%a]+Error):') or 'Error'
    local e=J.nuevo(J.Error,msg);J.escribe(e,'name',name);J.lanza(e)
  end
  local function native(fn,...)
    local ok,value=pcall(fn,...);if not ok then return raiseNative(value)end;return value
  end
  local function node(o)if o==nil then return J.NULO end;return wrap(o,o.nodeType)end
  local function ctx(o)return wrap(o,o.contextType)end
  local function num(v)return J.num(v)end
  local function optNum(v,default)if v==nil then return default end;return num(v)end
  local function channel(b,index)
    index=num(index)
    local map=views[b];if not map then map={};views[b]=map end
    if not map[index] then map[index]=J.nuevo(Float32Array,J.bufferFromBytes(native(function()return b:getChannelBytes(index)end)))end
    return map[index]
  end
  local function sync(b)
    if b~=nil and b~=J.NULO then
      for index,v in pairs(views[b] or {})do native(function()b:copyToChannelBytes(J.bufferBytes(v),index,0)end)end
    end
  end
  local function async(fn,wrapResult)
    return J.nuevaPromesa(function(resolve,reject)
      task.spawn(function()
        local ok,value=pcall(function()return task.await(fn())end)
        if ok then
          if wrapResult then value=wrap(value,wrapResult)end
          resolve(value)
        else
          local msg=tostring(value);local e=J.nuevo(J.Error,msg);J.escribe(e,'name',msg:match('([%a]+Error):') or 'Error');reject(e)
        end
      end)
    end)
  end
  function J.nuevo(C,...)
    local kind=types[C];if not kind then return oldNew(C,...)end
    if not nativeWindow:isWebAudioAvailable()then return J._lanzaTypeError('Web Audio unavailable')end
    local a,b,c=...
    if kind=='OfflineAudioContext' then
      if type(a)=='table'then a,b,c=J.prop(a,'numberOfChannels'),J.prop(a,'length'),J.prop(a,'sampleRate')end
      return native(function()return ctx(nativeWindow:createOfflineAudioContext(num(a),num(b),num(c)))end)
    elseif kind=='AudioContext'then
      local rate=a~=nil and J.prop(a,'sampleRate') or nil
      return native(function()if rate==nil then return ctx(nativeWindow:createAudioContext())end;return ctx(nativeWindow:createAudioContext(num(rate)))end)
    elseif kind=='AudioBuffer'then
      return native(function()return wrap(nativeWindow:createAudioBuffer(num(J.prop(a,'numberOfChannels')),num(J.prop(a,'length')),num(J.prop(a,'sampleRate'))),'AudioBuffer')end)
    end
    return J._lanzaTypeError('Illegal audio constructor')
  end
  local contextProps={currentTime=true,sampleRate=true,state=true}
  local nodeProps={type=true,fftSize=true,smoothingTimeConstant=true,frequencyBinCount=true}
  local bufferProps={length=true,sampleRate=true,numberOfChannels=true,duration=true}
  local paramProps={value=true,defaultValue=true}
  local function isContext(k)return k=='AudioContext' or k=='OfflineAudioContext'end
  function J.prop(o,k)
    local kind=kinds[o];if not kind then return oldProp(o,k)end
    if isContext(kind)then if k=='destination'then return native(function()return node(o.destination)end)end;if contextProps[k]then return native(function()return o[k]end)end
    elseif kind=='AudioBuffer'then if bufferProps[k]then return o[k]end
    elseif kind=='AudioParam'then if paramProps[k]then return o[k]end
    else
      if k=='context'then return ctx(o.context)end
      if k=='buffer'then return wrap(o.buffer,'AudioBuffer')end
      if k=='gain'or k=='frequency'or k=='detune'or k=='playbackRate'then return wrap(o[k],'AudioParam')end
      if nodeProps[k]then return native(function()return o[k]end)end
    end
    error('Web Audio property outside conversion profile: '..tostring(k))
  end
  function J.escribe(o,k,v)
    local kind=kinds[o];if not kind then return oldWrite(o,k,v)end
    if kind=='AudioParam'and k=='value'then native(function()o.value=num(v)end);return v end
    if kind=='AudioBufferSourceNode'and k=='buffer'then
      if v~=J.NULO and kinds[v]~='AudioBuffer'then return J._lanzaTypeError('Expected AudioBuffer')end
      native(function()sync(v);if v==J.NULO then o.buffer=nil else o.buffer=v end end);return v
    end
    if kind=='OscillatorNode'and k=='type'then native(function()o.type=J.str(v)end);return v end
    if kind=='AnalyserNode'and(k=='fftSize'or k=='smoothingTimeConstant')then native(function()o[k]=num(v)end);return v end
    error('Web Audio property is not writable: '..tostring(k))
  end
  local function eventMethod(o,k)
    return function(self,name,callback,options)
      local typeName=kinds[self]
      if not ((isContext(typeName)and(name=='complete'or name=='statechange'))or ((typeName=='OscillatorNode'or typeName=='AudioBufferSourceNode')and name=='ended'))then error('Audio event outside profile')end
      if type(callback)~='function'then return J._lanzaTypeError('Audio callback required')end
      local byName=listeners[self];if not byName then byName={};listeners[self]=byName end
      local callbacks=byName[name];if not callbacks then callbacks={};byName[name]=callbacks end
      local previous=callbacks[callback]
      if k=='removeEventListener'then if previous then self:removeEventListener(name,previous);callbacks[callback]=nil end;return end
      if previous then return end
      local once=options and options~=J.NULO and J.t(J.prop(options,'once'))or false
      local wrapper
      wrapper=function(e)
        if callbacks[callback]~=wrapper then return end
        if once then callbacks[callback]=nil;self:removeEventListener(name,wrapper)end
        local event=J.obj('type',e.type,'target',self,'currentTarget',self)
        if name=='complete'then J.escribe(event,'renderedBuffer',wrap(e.renderedBuffer,'AudioBuffer'))end
        J.aplica(callback,self,event)
      end
      self:addEventListener(name,wrapper);callbacks[callback]=wrapper
    end
  end
  function J.met(o,k)
    local kind=kinds[o];if not kind then return oldMet(o,k)end
    if k=='addEventListener'or k=='removeEventListener'then return eventMethod(o,k)end
    if isContext(kind)then
      if k=='createGain'or k=='createOscillator'or k=='createBufferSource'or k=='createAnalyser'then return function(self)return native(function()return node(self[k](self))end)end end
      if k=='createBuffer'then return function(self,a,b,c)return native(function()return wrap(self:createBuffer(num(a),num(b),num(c)),'AudioBuffer')end)end end
      if k=='startRendering'then return function(self)return async(function()return self:startRendering()end,'AudioBuffer')end end
      if k=='decodeAudioData'then return function(self,bytes)return async(function()return self:decodeAudioData(J.bufferBytes(bytes))end,'AudioBuffer')end end
      if k=='resume'or k=='suspend'or k=='close'then return function(self)return async(function()return self[k](self)end)end end
    elseif kind=='AudioBuffer'then
      if k=='getChannelData'then return function(self,ch)return channel(self,ch)end end
      if k=='copyFromChannel'then return function(self,dst,ch,start)
        local src=channel(self,ch);start=optNum(start,0);local n=math.min(J.prop(dst,'length'),math.max(0,J.prop(src,'length')-start))
        local sub=J.aplica(J.met(src,'subarray'),src,start,start+n);J.aplica(J.met(dst,'set'),dst,sub,0)
      end end
      if k=='copyToChannel'then return function(self,src,ch,start)
        ch=num(ch);start=optNum(start,0);native(function()self:copyToChannelBytes(J.bufferBytes(src),ch,start)end)
        local dest=views[self]and views[self][ch]
        if dest then local n=math.min(J.prop(src,'length'),math.max(0,J.prop(dest,'length')-start));J.aplica(J.met(dest,'set'),dest,J.aplica(J.met(src,'subarray'),src,0,n),start)end
      end end
    elseif kind=='AudioParam'then
      if k=='setValueAtTime'or k=='linearRampToValueAtTime'or k=='exponentialRampToValueAtTime'then return function(self,v,t)return native(function()self[k](self,num(v),num(t));return self end)end end
    else
      if k=='connect'then return function(self,dst,output,input)return native(function()return self:connect(dst,optNum(output,0),optNum(input,0))end)end end
      if k=='disconnect'then return function(self)return native(function()self:disconnect()end)end end
      if k=='start'or k=='stop'then return function(self,...)
        local count=select('#',...);local args={...};for i=1,count do args[i]=num(args[i])end
        if k=='start'and kind=='AudioBufferSourceNode'then sync(self.buffer)end
        return native(function()return self[k](self,table.unpack(args,1,count))end)
      end end
      if k=='getByteFrequencyData'or k=='getFloatTimeDomainData'then return function(self,dst)
        local n=J.prop(dst,'length')
        local bytes=native(function()if k=='getByteFrequencyData'then return self:getByteFrequencyBytes(n)else return self:getFloatTimeDomainBytes(n)end end)
        J.bufferWriteBytes(dst,bytes,0)
      end end
    end
    error('Web Audio operation outside conversion profile: '..tostring(k))
  end
  function J.instanceOf(o,C)
    local kind=types[C]
    if kind then return kinds[o]==kind or kind=='AudioNode' and kinds[o]~=nil and not isContext(kinds[o])and kinds[o]~='AudioBuffer'and kinds[o]~='AudioParam'end
    return oldInstance(o,C)
  end
  J.instanceof=J.instanceOf;J.put=J.escribe
  local function analyze(a,start,finish,mode)
    if not J.instanceOf(a,Float32Array)or type(start)~='number'or type(finish)~='number'or start%1~=0 or finish%1~=0 or start<0 or finish<start or finish>J.prop(a,'length')then return J.NULO end
    return nativeWindow:analyzeAudioFloat32(J.bufferBytes(a),start,finish,mode)
  end
  _G.__AuroraAudioRms=J.sinReceptor(function(a,start,finish)return analyze(a,start,finish,'rms')end)
  _G.__AuroraAudioCrossings=J.sinReceptor(function(a,start,finish)return analyze(a,start,finish,'crossings')end)
  _G.__AuroraAudioCopyError=J.sinReceptor(function(a,b,start)
    if not J.instanceOf(a,Float32Array)or not J.instanceOf(b,Float32Array)or type(start)~='number'or start%1~=0 or start<0 or start+J.prop(a,'length')>J.prop(b,'length')then return J.NULO end
    return nativeWindow:compareAudioFloat32(J.bufferBytes(a),J.bufferBytes(b),start)
  end)
  _G.__AuroraAudioPeak=J.sinReceptor(function(a)
    if not J.instanceOf(a,Uint8Array)then return J.NULO end
    local raw=J.bufferBytes(a);if #raw==0 or #raw>32768 then return J.NULO end
    local peak,value=1,raw:byte(1)
    for i=2,#raw do local n=raw:byte(i);if n>value then peak,value=i,n end end
    return peak-1
  end)
  _G.__AuroraDecodeAudioFixture=J.sinReceptor(function(input)
    local result=nativeWindow:decodeBase64Loop('pcm-base64-loop-v1',input)
    return J.bufferFromBytes(result.bytes:sub(1,result.length))
  end)
end
