-- Native WebGPU JSRT facade. CanvasRegistry's shared native GPURegistry
-- owns resources and validates every descriptor and GPU operation.
do
 local J,nativeWindow=J,window
 local oldProp,oldMet=J.prop,J.met
 local kinds=setmetatable({},{__mode='k'})
 local queues=setmetatable({},{__mode='k'})
 local devices=setmetatable({},{__mode='k'})
 local buffers=setmetatable({},{__mode='k'})
 local navigatorToken=J.obj();_G.navigator=navigatorToken
 _G.GPUBufferUsage=J.obj('MAP_READ',1,'MAP_WRITE',2,'COPY_SRC',4,'COPY_DST',8,'INDEX',16,'VERTEX',32,'UNIFORM',64,'STORAGE',128,'INDIRECT',256,'QUERY_RESOLVE',512)
 _G.GPUTextureUsage=J.obj('COPY_SRC',1,'COPY_DST',2,'TEXTURE_BINDING',4,'STORAGE_BINDING',8,'RENDER_ATTACHMENT',16)
 _G.GPUMapMode=J.obj('READ',1,'WRITE',2)
 local function raise(err)
  local msg=tostring(err);local e=J.nuevo(J.Error,msg);J.escribe(e,'name',msg:match('([%a]+Error):')or'Error');J.lanza(e)
 end
 local function native(fn,...)local ok,v=pcall(fn,...);if not ok then return raise(v)end;return v end
 local function wrap(v,kind)
  if v==nil then return J.NULO end
  if type(v)~='userdata'or v.kind~=kind or kinds[v] and kinds[v]~=kind then error('WebGPU resource identity mismatch')end
  kinds[v]=kind;return v
 end
 local function encode(value,refs,seen,depth,budget)
  budget.n=budget.n+1;if depth>16 or budget.n>4096 then return J._lanzaTypeError('WebGPU descriptor exceeds budget')end
  if value==nil or value==J.NULO or type(value)=='boolean'or type(value)=='string'or type(value)=='number'then return value end
  if kinds[value] and kinds[value]~='queue' and kinds[value]~='gpu'then refs[#refs+1]=value;return J.obj('$resource',#refs)end
  if type(value)~='table'or seen[value] then return J._lanzaTypeError('Expected WebGPU descriptor data')end
  seen[value]=true;local out
  if J.esArreglo(value)then
   local n=J.prop(value,'length');if n>4096 then error('WebGPU descriptor array exceeds budget')end;local seq={};for i=0,n-1 do local item=encode(J.prop(value,i),refs,seen,depth+1,budget);seq[i+1]=item==nil and J.NULO or item end;out=J.arrDe(seq)
  else
   local keys=J.keys(value);out=J.obj();for i=0,J.prop(keys,'length')-1 do local key=J.prop(keys,i);if key=='$resource'or key=='__proto__'or key=='prototype'or key=='constructor'then error('Reserved WebGPU descriptor key')end;J.escribe(out,key,encode(J.prop(value,key),refs,seen,depth+1,budget))end
  end
  seen[value]=nil;return out
 end
 local function request(desc)local refs={};local json=J.JSON.stringify(encode(desc or J.obj(),refs,{},0,{n=0}));if #refs>32 then error('WebGPU descriptor reference budget')end;return json,refs end
 local function sync(o,op,desc,kind)
  local json,refs=request(desc);local v=native(function()return o:invoke(op,json,table.unpack(refs))end)
  if kind then return wrap(v,kind)end;return v
 end
 local function async(o,op,desc,kind,finish)
  local json,refs=request(desc)
  return J.nuevaPromesa(function(resolve,reject)
   task.spawn(function()
    local ok,v=pcall(function()local res=task.await(o:invokeAsync(op,json,table.unpack(refs)));if kind then res=wrap(res,kind)end;if finish then res=finish(res)end;return res end)
    if ok then resolve(v)else local msg=tostring(v);local e=J.nuevo(J.Error,msg);J.escribe(e,'name',msg:match('([%a]+Error):')or'Error');reject(e)end
   end)
  end)
 end
 local function canvasNode(o)
  if type(o)~='userdata'or kinds[o]then return false end
  local ok,tag=pcall(function()return o.tagName end);return ok and type(tag)=='string'and tag:lower()=='canvas'
 end
 local function queue(device)
  local q=queues[device];if not q then q=J.obj();queues[device]=q;devices[q]=device;kinds[q]='queue'end;return q
 end
 local function defaults(v,d)if v==nil then return d end;return v end
 local function fields(obj,allowed)
  local keys=J.keys(obj);for i=0,J.prop(keys,'length')-1 do local k=J.prop(keys,i);if not allowed[k]then return J._lanzaTypeError('WebGPU descriptor field outside profile: '..k)end end
 end
 function J.prop(o,k)
  if o==navigatorToken then
   if k=='gpu'then local g=nativeWindow:getWebGPU();if not g.available then return nil end;return wrap(g,'gpu')end
   return nil
  end
  local kind=kinds[o]
  if not kind then return oldProp(o,k)end
  if kind=='device'and k=='queue'then return queue(o)end
  if kind=='adapter'and k=='info'then return nil end -- same bounded metadata as QuickJS guest adapter
  if kind=='buffer'and (k=='size'or k=='usage')then return buffers[o][k]end
  if kind=='buffer'and k=='mapState'then return buffers[o].mapped and 'mapped'or'unmapped'end
  return nil
 end
 local function bind(o,k,fn)return function(self,...)if self~=o then return J._lanzaTypeError('WebGPU receiver mismatch: '..k)end;return fn(...)end end
 function J.met(o,k)
  if k=='getContext'and canvasNode(o)then
   local prior=oldMet(o,k);return function(self,mode,...)
    if mode~='webgpu'then return prior(self,mode,...)end
    if select('#',...)~=0 then return J._lanzaTypeError('WebGPU getContext accepts no options in profile')end
    return wrap(native(function()return self:getContext('webgpu')end),'canvas')
   end
  end
  local kind=kinds[o];if not kind then return oldMet(o,k)end
  local function method(fn)return bind(o,k,fn)end
  if kind=='gpu'then
   if k=='requestAdapter'then return method(function(opts)return async(o,'adapter',J.obj('options',opts or J.obj()),'adapter')end)end
   if k=='getPreferredCanvasFormat'then return method(function()return sync(o,'format')end)end
  elseif kind=='adapter'and k=='requestDevice'then return method(function(opts)return async(o,'device',J.obj('options',opts or J.obj()),'device')end)
  elseif kind=='device'then
   if k=='createBuffer'then return method(function(d)local b=sync(o,'createBuffer',J.obj('desc',d),'buffer');buffers[b]={size=J.prop(d,'size'),usage=J.prop(d,'usage')};return b end)end
   local map={createTexture={'createTexture','texture'},createShaderModule={'shader','shader'},createComputePipeline={'computePipeline','computePipeline'},createRenderPipeline={'renderPipeline','renderPipeline'},createBindGroup={'bindGroup','bindGroup'}}
   if map[k]then return method(function(d)return sync(o,map[k][1],J.obj('desc',d),map[k][2])end)end
   if k=='createCommandEncoder'then return method(function()return sync(o,'encoder',nil,'encoder')end)end
   if k=='pushErrorScope'then return method(function(f)return sync(o,'pushError',J.obj('filter',f))end)end
   if k=='popErrorScope'then return method(function()return async(o,'popError',nil,nil,J.JSON.parse)end)end
   if k=='destroy'then return method(function()return sync(o,'destroyDevice')end)end
  elseif kind=='queue'then
   local d=devices[o]
   if k=='writeBuffer'then return method(function(b,offset,data,...)if select('#',...)~=0 or kinds[b]~='buffer'then return J._lanzaTypeError('Unsupported WebGPU writeBuffer arguments')end;return native(function()return d:writeBuffer(b,offset,J.bufferBytes(data))end)end)end
   if k=='submit'then return method(function(commands)return sync(d,'submit',J.obj('commands',commands))end)end
   if k=='onSubmittedWorkDone'then return method(function()return async(d,'done')end)end
  elseif kind=='canvas'then
   if k=='configure'then return method(function(c)local conf=J.obj();local keys=J.keys(c);for i=0,J.prop(keys,'length')-1 do local key=J.prop(keys,i);if key~='device'then J.escribe(conf,key,J.prop(c,key))end end;return sync(o,'configure',J.obj('device',J.prop(c,'device'),'config',conf))end)end
   if k=='unconfigure'then return method(function()return sync(o,'unconfigure')end)end
   if k=='getCurrentTexture'then return method(function()return sync(o,'currentTexture',nil,'texture')end)end
  elseif kind=='buffer'then
   local b=buffers[o]
   if k=='mapAsync'then return method(function(mode,offset,size)offset=defaults(offset,0);size=defaults(size,b.size-offset);return async(o,'map',J.obj('mode',mode,'offset',offset,'size',size),nil,function(raw)b.mapped=raw;b.offset=offset;return nil end)end)end
   if k=='getMappedRange'then return method(function(offset,size)offset=defaults(offset,0);size=defaults(size,b.size-offset);if not b.mapped or offset<b.offset or size<0 or offset+size>b.offset+#b.mapped then return J._lanzaTypeError('Invalid WebGPU mapped range')end;return J.bufferFromBytes(b.mapped:sub(offset-b.offset+1,offset-b.offset+size))end)end
   if k=='unmap'or k=='destroy'then return method(function()local op=k=='unmap'and'unmap'or'destroyBuffer';sync(o,op);b.mapped=nil;b.offset=nil end)end
  elseif kind=='shader'and k=='getCompilationInfo'then return method(function()return async(o,'compilationInfo',nil,nil,J.JSON.parse)end)
  elseif kind=='texture'then
   if k=='createView'then return method(function(d)return sync(o,'view',J.obj('desc',d or J.obj()),'view')end)end
   if k=='destroy'then return method(function()return sync(o,'destroyTexture')end)end
  elseif (kind=='computePipeline'or kind=='renderPipeline')and k=='getBindGroupLayout'then return method(function(index)return sync(o,'layout',J.obj('index',index),'layout')end)
  elseif kind=='encoder'then
   if k=='beginComputePass'then return method(function()return sync(o,'computePass',nil,'computePass')end)end
   if k=='beginRenderPass'then return method(function(d)return sync(o,'renderPass',J.obj('desc',d),'renderPass')end)end
   if k=='copyBufferToBuffer'then return method(function(a,ao,b,bo,size)return sync(o,'copyBuffer',J.obj('source',a,'sourceOffset',ao,'destination',b,'destinationOffset',bo,'size',size))end)end
   if k=='copyTextureToBuffer'then return method(function(a,b,size)fields(a,{texture=true});fields(b,{buffer=true,bytesPerRow=true,offset=true});return sync(o,'copyTexture',J.obj('texture',J.prop(a,'texture'),'buffer',J.prop(b,'buffer'),'bytesPerRow',J.prop(b,'bytesPerRow'),'offset',J.prop(b,'offset'),'size',size))end)end
   if k=='finish'then return method(function()return sync(o,'finish',nil,'commands')end)end
  elseif kind=='computePass'or kind=='renderPass'then
   if k=='setPipeline'then return method(function(p)return sync(o,'pipeline',J.obj('pipeline',p))end)end
   if k=='setBindGroup'then return method(function(index,g)return sync(o,'group',J.obj('index',index,'group',g))end)end
   if k=='dispatchWorkgroups'then return method(function(x,y,z)return sync(o,'dispatch',J.obj('x',x,'y',defaults(y,1),'z',defaults(z,1)))end)end
   if k=='drawIndexed'then return method(function(count,instances,first,base,start)return sync(o,'drawIndexed',J.obj('count',count,'instances',defaults(instances,1),'first',defaults(first,0),'base',defaults(base,0),'firstInstance',defaults(start,0)))end)end
   if k=='draw'then return method(function(count,instances,first,start)return sync(o,'draw',J.obj('count',count,'instances',defaults(instances,1),'first',defaults(first,0),'firstInstance',defaults(start,0)))end)end
   if k=='setVertexBuffer'then return method(function(slot,b)return sync(o,'vertexBuffer',J.obj('slot',slot,'buffer',b))end)end
   if k=='setIndexBuffer'then return method(function(b,format)return sync(o,'indexBuffer',J.obj('buffer',b,'format',format))end)end
   if k=='end'then return method(function()return sync(o,'end')end)end
  end
  return J._lanzaTypeError('WebGPU method outside native profile: '..tostring(k))
 end
end
