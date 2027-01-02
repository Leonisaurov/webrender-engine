#!/usr/bin/env python3
"""Actual GTK/X11 isolated JS-1D pilot. Original loopback fixtures only."""
import json, os, re, subprocess, sys, threading, time
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from PIL import Image

binary,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:4])
out.mkdir(parents=True,exist_ok=True)
disabled_compile='--disabled-compile' in sys.argv[4:]
origin='http://127.0.0.1:4189'
prefix='/aurora-js1d-linux/'
GOOD=(34,136,68); BAD=(170,34,34)
markers=['ready','initial','boundary','network','click','micro','timer','cancel','armed','stale','isolation','replacement','memory','escape','module','dom']
points={name:(76+(i%5)*110,66+(i//5)*80) for i,name in enumerate(markers)}
def document(title, scripts):
    style=['html,body{margin:0;background:#102030;color:white}.tile{position:absolute;width:72px;height:40px;background:#aa2222}.tile.ok{background:#228844}',
           '#trigger,#arm{position:absolute;top:300px;width:150px;height:55px;background:#445566;color:white;font-size:20px}#trigger{left:160px}#arm{left:350px}']
    style.append('.detail{position:absolute;top:370px;width:20px;height:20px;background:#888888}.detail.pass{background:#228844}.detail.mismatch{background:#aa2222}.detail.exception{background:#cc22cc}')
    for i in range(len(dom_details)):style.append('#dom-detail-'+str(i)+'{left:'+str(10+i*30)+'px}')
    for name,(x,y) in points.items():style.append('#'+name+'{left:'+str(x-30)+'px;top:'+str(y-15)+'px}')
    divs=''.join('<div class="tile" id="'+name+'"></div>' for name in markers)
    return ('<!doctype html><html><head><title>'+title+'</title><style>'+''.join(style)+
           '</style></head><body>'+divs+'<div id="trigger">Click</div><div id="arm">Arm stale</div>'+
           '<div id="scope" style="display:none"><span id="leaf-a" class="leaf">A</span><span id="leaf-b" class="leaf">B</span></div>'+
           ''.join('<i class="detail" id="dom-detail-'+str(i)+'"></i>' for i in range(len(dom_details)))+
           scripts+'</body></html>').encode()

# One authored DOM contract probe, executed in each independent document.
# Uses only exposed native guest APIs; every green tile reflects page paint.
dom_details=[
    'scoped query','query list length','query list item','query list iterator',
    'first/last child','first/last element','next sibling','previous sibling',
    'parent','root','has children','text has no children','element collection',
    'node collection','document child collection','matches','closest',
    'attribute presence','attribute reads',
]
dom_probe="""
function probeDom(){
  const scope=document.getElementById('scope'), a=document.getElementById('leaf-a'),
        b=document.getElementById('leaf-b');
  const checks=[
    ()=>scope.querySelector('.leaf')===a,
    ()=>scope.querySelectorAll('.leaf').length===2,
    ()=>scope.querySelectorAll('.leaf').item(1)===b,
    ()=>Array.from(scope.querySelectorAll('.leaf')).map(n=>n.id).join(',')==='leaf-a,leaf-b',
    ()=>scope.firstChild===a && scope.lastChild===b,
    ()=>scope.firstElementChild===a && scope.lastElementChild===b,
    ()=>a.nextSibling===b && a.nextElementSibling===b,
    ()=>b.previousSibling===a && b.previousElementSibling===a,
    ()=>a.parentNode===scope && a.parentElement===scope,
    ()=>a.getRootNode()===document,
    ()=>scope.hasChildNodes(),
    ()=>!a.firstChild.hasChildNodes(),
    ()=>scope.children.length===2 && scope.children.item(0)===a,
    ()=>scope.childNodes.length===2 && scope.childNodes[1]===b,
    ()=>Array.from(document.childNodes).includes(document.documentElement),
    ()=>a.matches('.leaf'),
    ()=>a.closest('#scope')===scope,
    ()=>b.hasAttribute('class'),
    ()=>a.getAttribute('id')==='leaf-a' && b.getAttribute('class')==='leaf',
  ];
  let all=true;
  for(let i=0;i<checks.length;i++){
    let state='mismatch';
    try{if(checks[i]())state='pass'}catch(e){state='exception'}
    const result=document.getElementById('dom-detail-'+i).classList;
    result.remove('pass','mismatch','exception');result.add(state);
    all=all&&state==='pass';
  }
  document.getElementById('dom').classList.toggle('ok',all);
  return all;
}
"""
first=document('JS1D First',"""
<script>"""+dom_probe+"""
function mark(id){document.getElementById(id).classList.add('ok')}
const ready=document.getElementById('ready'), list=ready.classList;
list.add('old');list.replace('old','old2');list.remove('old2');
list.toggle('ok',true);
if(list!==ready.classList || !list.contains('ok') || list.length!==2 ||
  list.item(1)!=='ok' || [...list].join(' ')!=='tile ok')list.remove('ok');
probeDom();
window.PILOT_PRIVATE='first only';
let denied=0;
try{localStorage.setItem('probe','x')}catch(e){denied++}
try{sessionStorage.getItem('probe')}catch(e){denied++}
try{document.write('<img src="/leak">')}catch(e){denied++}
try{setInterval(()=>{},5)}catch(e){denied++}
try{ready.getAttribute('src')}catch(e){denied++}
try{ready.setAttribute('id','blocked')}catch(e){denied++}
try{document.createElement('div')}catch(e){denied++}
const raw=JSON.parse(__auroraGuestRpc(JSON.stringify({op:'navigate',url:'http://127.0.0.1:4189/leak'})));
const forbiddenCollection=JSON.parse(__auroraGuestRpc(JSON.stringify({op:'collection.get',id:ready.__auroraNodeId,key:'forms'})));
if(denied===7 && raw.__auroraError && forbiddenCollection.__auroraError && parent===window && top===window &&
 typeof window.opener==='undefined' && typeof AuroraAndroid==='undefined' &&
 typeof __auroraNativeGuestEval==='undefined' && typeof __auroraLinuxHostAction==='undefined' &&
 typeof std==='undefined' && typeof os==='undefined')mark('boundary');
(async()=>{let blocked=0;
  try{await fetch('/leak')}catch(e){blocked++}
  try{await import('http://127.0.0.1:4189/leak-module')}catch(e){blocked++}
  if(blocked===2)mark('network');
})();
const clickTarget=document.getElementById('trigger');
clickTarget.addEventListener('click', event=>{
 const sample=document.getElementById('click'), tokens=sample.classList;
 for(let n=0;n<80;n++)tokens.toggle('pulse');
 const rect=sample.getBoundingClientRect();
 if(event.type==='click'&&event.target===clickTarget&&!tokens.contains('pulse')&&rect.width===72&&rect.height===40&&probeDom())mark('click');
 const order=[];
 Promise.resolve().then(()=>order.push('promise'));
 queueMicrotask(()=>{order.push('microtask');if(order.join(',')==='promise,microtask')mark('micro')});
 const cancelled=setTimeout(()=>mark('cancel'),650);clearTimeout(cancelled);
 setTimeout(()=>mark('timer'),350);
 throw new Error('original callback exception');
});
document.getElementById('arm').addEventListener('click',()=>{
 mark('armed');setTimeout(()=>mark('stale'),2500);
});
const initialOrder=[];
Promise.resolve().then(()=>initialOrder.push('promise'));
queueMicrotask(()=>{initialOrder.push('microtask');if(initialOrder.join(',')==='promise,microtask')mark('initial')});
throw new Error('original script exception');
</script>
""")
other=document('JS1D Other',"""
<script>"""+dom_probe+"""
if(typeof window.PILOT_PRIVATE==='undefined')document.getElementById('isolation').classList.add('ok');
window.PILOT_PRIVATE='other only';
probeDom();
document.getElementById('trigger').addEventListener('click',event=>{
  if(window.PILOT_PRIVATE!=='other only'||event.target.id!=='trigger'||!probeDom())return;
  queueMicrotask(()=>document.getElementById('micro').classList.add('ok'));
  setTimeout(()=>{
    if(window.PILOT_PRIVATE==='other only'&&probeDom())document.getElementById('timer').classList.add('ok');
  },200);
});
</script>
""")
replacement=document('JS1D Replacement',"""
<script>"""+dom_probe+"""
if(typeof window.PILOT_PRIVATE==='undefined')document.getElementById('isolation').classList.add('ok');
probeDom();
setTimeout(()=>queueMicrotask(()=>{
  if(typeof window.PILOT_PRIVATE==='undefined'&&probeDom())document.getElementById('replacement').classList.add('ok');
}),150);
</script>
""")
limit=document('JS1D Limit',"""
<script>
globalThis.badAllocation = new ArrayBuffer(32*1024*1024);
</script>
<script>
if (typeof globalThis.badAllocation === 'undefined') document.getElementById('memory').classList.add('ok');
for(;;){}
</script>
<script>document.getElementById('escape').classList.add('ok');</script>
""")
module=document('JS1D Module',"""
<script type="module">document.getElementById('module').classList.add('ok');</script>
<script>document.getElementById('ready').classList.add('ok');</script>
""")
pages={prefix+'first.html':first,prefix+'other.html':other,prefix+'replacement.html':replacement,
       prefix+'limit.html':limit,prefix+'rejected-module.html':module,'/outside.html':first}
requests=[]
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_GET(self):
        requests.append(self.path)
        if self.path not in pages:self.send_error(404);return
        body=pages[self.path];self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8')
        self.send_header('Content-Length',str(len(body)));self.end_headers()
        self.wfile.write(body)
server=ThreadingHTTPServer(('127.0.0.1',4189),Handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
wm=subprocess.Popen(['openbox','--sm-disable'],stdout=(out/'window-manager.log').open('w'),stderr=subprocess.STDOUT)
time.sleep(.5)
def wait(condition,timeout=20):
    until=time.monotonic()+timeout
    while time.monotonic()<until:
        try:
            v=condition()
            if v:return v
        except (FileNotFoundError,OSError):pass
        time.sleep(.035)
    raise AssertionError('timed out: '+repr(condition))
def regex(log,pattern,offset=0,timeout=20):
    try:return wait(lambda:re.search(pattern,log.read_text(errors='replace')[offset:],re.M),timeout)
    except AssertionError:
        raise AssertionError('missing '+pattern+'\n'+log.read_text(errors='replace')[-9000:])
def xd(*a):return subprocess.check_output(['xdotool',*map(str,a)],text=True,timeout=8).strip()
def key(*keys):xd('key',*keys)
def frame_path(folder,tab,frame):
    path=folder if tab==1 else folder/('tab-'+str(tab))
    return path/('frame-%03d.png'%frame)
def has_pixels(p,good=(),bad=()):
    if not p.is_file():return False
    with Image.open(p) as im:
        im=im.convert('RGB')
        if im.size!=(640,400):return False
        return all(im.getpixel(points[x])==GOOD for x in good) and all(im.getpixel(points[x])==BAD for x in bad)
def start(name,path,opt_in,smoke=False):
    folder=out/name;folder.mkdir(exist_ok=True)
    env=dict(os.environ,XDG_DATA_HOME=str(folder/'data'),XDG_CONFIG_HOME=str(folder/'config'),AURORA_NATIVE_BUNDLE_MODE='auto')
    env.pop('AURORA_LINUX_JS1D_PILOT',None)
    if opt_in:env['AURORA_LINUX_JS1D_PILOT']='1'
    log=folder/'browser.log'
    args=[str(binary),str(bundle),origin+path,str(folder),'--no-update-check']
    if smoke:args.append('--smoke')
    proc=subprocess.Popen(args,stdout=log.open('w'),stderr=subprocess.STDOUT,env=env)
    return folder,log,proc
def stop(proc):
    if proc.poll() is None:
        try:key('ctrl+q');proc.wait(timeout=8)
        except Exception:
            proc.terminate()
            try:proc.wait(timeout=4)
            except subprocess.TimeoutExpired:proc.kill();proc.wait(timeout=4)
def smoke_disabled(name,path,flag):
    folder,log,proc=start(name,path,flag,True)
    try:
        assert proc.wait(timeout=35)==0,log.read_text(errors='replace')[-7000:]
        actual=log.read_text(errors='replace')
        assert 'JS1D_LINUX_POLICY enabled=0' in actual
        assert 'JS1D_LINUX_CREATE' not in actual
        assert 'native_classic=0' in actual
        assert has_pixels(frame_path(folder,1,1),bad=['ready','initial','boundary','network','dom'])
    finally:stop(proc)
def pss_kib(pid):
    rows=Path('/proc/%d/smaps_rollup'%pid).read_text().splitlines()
    return int(next(row.split()[1] for row in rows if row.startswith('Pss:')))
report={'origin':origin,'actualNativePhysicalInput':False,'checks':{},'measurements':{},'requests':requests}
proc=None
try:
    if disabled_compile:
        smoke_disabled('compile-default',prefix+'first.html',True)
        report['checks']['compileDefaultOffEvenWithEnv']=True
    else:
        smoke_disabled('runtime-default',prefix+'first.html',False)
        smoke_disabled('outside-fixture', '/outside.html',True)
        report['checks']['defaultRuntimeOff']=True
        report['checks']['nonFixtureRefused']=True
        folder,log,proc=start('enabled',prefix+'first.html',True)
        def pixels(tab,good=(),bad=(),url=None,action=None,offset=0,timeout=20):
            pattern=r'^TAB_FRAME id='+str(tab)+r' frame=(\d+) action=(\S+) url=(\S+)'
            def condition():
                for m in reversed(list(re.finditer(pattern,log.read_text(errors='replace')[offset:],re.M))):
                    if action and m[2]!=action:continue
                    if url and m[3]!=origin+url:continue
                    p=frame_path(folder,tab,int(m[1]))
                    if has_pixels(p,good,bad):return (int(m[1]),p.name)
                return None
            try:return wait(condition,timeout)
            except AssertionError:
                actual_folder=folder if tab==1 else folder/('tab-'+str(tab))
                last=sorted(actual_folder.glob('frame-*.png'))
                if last:
                    with Image.open(last[-1]) as im:
                        rgb=im.convert('RGB')
                        detail_colors={name:rgb.getpixel((20+i*30,380)) for i,name in enumerate(dom_details)}
                        print('DOM detail actual rendered colors (green=pass red=mismatch purple=exception): '+str(detail_colors),flush=True)
                        print('Actual main marker colors: '+str({name:rgb.getpixel(point) for name,point in points.items()}),flush=True)
                raise AssertionError('missing frame pixels good='+str(good)+' bad='+str(bad)+'\n'+log.read_text(errors='replace')[-10000:])
        pixels(1,good=['ready','initial','boundary','network','dom'],bad=['click','micro','timer','cancel','armed','stale'],url=prefix+'first.html')
        firstId=int(regex(log,r'^JS1D_LINUX_CREATE id=(\d+)')[1])
        assert 'JS1D_LINUX_EVAL id=%d kind=inline'%firstId in log.read_text(errors='replace')
        report['checks']['canonicalClassListAndExceptionMicrotasks']=True
        report['checks']['sharedIdlScopedTraversalCollectionsAndReadOnlyAttributes']=True
        report['checks']['noPrivilegedWindowStorageNetwork']=True
        report['measurements']['initialPssKiB']=pss_kib(proc.pid)
        m=regex(log,r'^AREA (\d+) (\d+) (\d+) (\d+)$');area=list(map(int,m.groups()))
        assert area==[0,0,640,400],area
        wid=xd('search','--name','^Aurora — JS1D First$').splitlines()[-1];xd('windowactivate','--sync',wid)
        def click(x,y):
            # Ctrl+T exposes the real tab sidebar; 280ms is shorter than its
            # 320ms auto-hide and a tap at x=220 would cancel dismissal.
            # Wait for the actual GTK reveal state before physical input.
            before=log.read_text(errors='replace')
            shown=re.findall(r'^TAB_SIDEBAR_VISIBLE ([01])$',before,re.M)
            xd('windowactivate','--sync',wid)
            xd('mousemove','--window',wid,400,240)
            if shown and shown[-1]=='1':
                regex(log,r'^TAB_SIDEBAR_VISIBLE 0$',len(before))
                time.sleep(.20)  # actual revealer transition is 180ms
            else:time.sleep(.28)
            xd('mousemove','--window',wid,x,y,'click',1)
        def nav(path):
            key('ctrl+l');key('ctrl+a');xd('type','--delay','1','--clearmodifiers',origin+path);key('Return')
        offset=len(log.read_text());click(220,326)
        pixels(1,good=['click','micro','dom'],bad=['cancel','stale'],url=prefix+'first.html',action='tap',offset=offset)
        pixels(1,good=['click','micro','timer'],bad=['cancel','stale'],url=prefix+'first.html',action='timer',offset=offset)
        time.sleep(.8)
        assert 'result=exception' in log.read_text(errors='replace')[offset:]
        latest1=sorted(folder.glob('frame-*.png'))[-1]
        assert has_pixels(latest1,good=['click','micro','timer'],bad=['cancel','stale'])
        report['actualNativePhysicalInput']=True
        report['checks']['physicalClickCallbackExceptionAndJobs']=True
        report['checks']['timerDeliveredCancelledSuppressedAfterDue']=True
        report['measurements']['postTimerPssKiB']=pss_kib(proc.pid)
        offset=len(log.read_text());key('ctrl+t');regex(log,r'^TAB_CREATED id=2 count=2$',offset)
        offset=len(log.read_text());nav(prefix+'other.html')
        pixels(2,good=['isolation','dom'],bad=['ready','click','stale','micro','timer'],url=prefix+'other.html',action='navigate',offset=offset)
        report['measurements']['twoTabsPssKiB']=pss_kib(proc.pid)
        otherId=int(regex(log,r'^JS1D_LINUX_CREATE id=(\d+)',offset)[1]);assert firstId!=otherId
        # Actual clicks in two independent tab contexts must use their own
        # dispatcher, node handles, global and timer/microtask checkpoints.
        offset=len(log.read_text());click(220,326)
        pixels(2,good=['isolation','dom','micro'],bad=['ready','click','stale'],url=prefix+'other.html',action='tap',offset=offset)
        pixels(2,good=['isolation','dom','micro','timer'],bad=['ready','click','stale'],url=prefix+'other.html',action='timer',offset=offset)
        report['checks']['twoNativeTabAdaptersIndependentPhysicalJobs']=True
        before=list(requests);offset=len(log.read_text());key('ctrl+Tab')
        regex(log,r'^TAB_ACTIVATED id=1 count=2 url='+re.escape(origin+prefix+'first.html'),offset)
        time.sleep(.2);assert requests==before,'switch unexpectedly reloaded'
        # Physical action on restored first tab arms a real callback due after replacement.
        offset=len(log.read_text());click(405,326)
        pixels(1,good=['armed','click','timer'],bad=['stale','cancel'],action='tap',offset=offset)
        offset=len(log.read_text());nav(prefix+'replacement.html')
        pixels(1,good=['isolation','dom'],bad=['stale','armed'],url=prefix+'replacement.html',action='navigate',offset=offset)
        replacementId=int(regex(log,r'^JS1D_LINUX_CREATE id=(\d+)',offset)[1]);assert replacementId not in (firstId,otherId)
        regex(log,r'^JS1D_LINUX_DESTROY id='+str(firstId)+r' ',offset)
        release=regex(log,r'^JS1D_LINUX_OWNER_RELEASE id='+str(firstId)+r' prior_native_timers=(\d+) owner_arrays_freed=1$',offset)
        assert int(release[1])>0,'replacement did not dispose armed timer ownership'
        pixels(1,good=['replacement','isolation','dom'],bad=['stale','armed'],url=prefix+'replacement.html',action='timer',offset=offset)
        time.sleep(2.7)
        later=log.read_text(errors='replace')[offset:]
        destruction=later.index('JS1D_LINUX_DESTROY id='+str(firstId)+' ')
        assert 'JS1D_LINUX_EVAL id='+str(firstId)+' ' not in later[destruction:]
        assert not any(has_pixels(p,good=['stale']) for p in folder.glob('frame-*.png'))
        report['checks']['sameOriginIndependentTabsNoReload']=True
        report['checks']['armedStaleCallbackRevokedReplacementPositive']=True
        # Memory and deadline refusal: one fixture observes allocation refusal in a subsequent task,
        # then loops forever. The native runtime must be destroyed and never
        # recreated for the following inline script or a timer.
        offset=len(log.read_text());nav(prefix+'limit.html')
        pixels(1,good=['memory'],bad=['escape'],url=prefix+'limit.html',action='navigate',offset=offset)
        limitId=int(regex(log,r'^JS1D_LINUX_CREATE id=(\d+)',offset)[1])
        oom=regex(log,r'^JS1D_LINUX_EVAL id='+str(limitId)+r' kind=inline elapsed_us=(\d+) jobs=(\d+) pending=(\d+) result=exception used=(\d+) allocated=(\d+)$',offset)
        assert int(oom[5])<=16*1024*1024
        fatal=regex(log,r'^JS1D_LINUX_EVAL id='+str(limitId)+r' kind=inline elapsed_us=(\d+) jobs=(\d+) pending=(\d+) result=fatal used=(\d+) allocated=(\d+)$',offset)
        assert int(fatal[1])<700000 and int(fatal[5])<=16*1024*1024
        regex(log,r'^JS1D_LINUX_DESTROY id='+str(limitId)+r' ',offset)
        report['checks']['memoryCeilingAndDeadlineTeardown']=True
        # Module refusal must not execute the module; following classic script
        # is an independent positive control on the same fixture.
        offset=len(log.read_text());nav(prefix+'rejected-module.html')
        pixels(1,good=['ready'],bad=['module'],url=prefix+'rejected-module.html',action='navigate',offset=offset)
        regex(log,r'^JS1D_LINUX_SCRIPT_COUNTS enabled=1 native_classic=1 module_refusals=1 ',offset)
        report['checks']['moduleRefusedClassicPositive']=True
        offset=len(log.read_text());key('ctrl+Tab');regex(log,r'^TAB_ACTIVATED id=2 count=2 url='+re.escape(origin+prefix+'other.html'),offset)
        offset=len(log.read_text());key('ctrl+w')
        activated=regex(log,r'^TAB_ACTIVATED id=1 count=2 url='+re.escape(origin+prefix+'rejected-module.html'),offset)
        regex(log,r'^TAB_CLOSED id=2 count=1$',offset+activated.end())
        key('ctrl+q');assert proc.wait(timeout=10)==0
        actual=log.read_text(errors='replace');created=re.findall(r'^JS1D_LINUX_CREATE id=(\d+)',actual,re.M);destroyed=re.findall(r'^JS1D_LINUX_DESTROY id=(\d+)',actual,re.M)
        released=re.findall(r'^JS1D_LINUX_OWNER_RELEASE id=(\d+)',actual,re.M)
        assert len(set(created))==len(created) and sorted(created)==sorted(destroyed)==sorted(released),(created,destroyed,released)
        report['checks']['allNativeGuestRuntimesDestroyedAndOwnerArraysReleased']=True
        report['measurements']['runtimeEvaluations']=[{'id':int(m[1]),'kind':m[2],'elapsedUs':int(m[3]),'jobs':int(m[4]),'pendingJobs':int(m[5]),'result':m[6],'usedBytes':int(m[7]),'allocatedBytes':int(m[8])} for m in re.finditer(r'^JS1D_LINUX_EVAL id=(\d+) kind=(\S+) elapsed_us=(\d+) jobs=(\d+) pending=(\d+) result=(\S+) used=(\d+) allocated=(\d+)$',actual,re.M)]
        report['measurements']['runtimeTotals']=[{'id':int(m[1]),'evaluations':int(m[2]),'rpcCalls':int(m[3]),'requestBytes':int(m[4]),'responseBytes':int(m[5]),'totalEvalUs':int(m[6])} for m in re.finditer(r'^JS1D_LINUX_DESTROY id=(\d+) evals=(\d+) rpc=(\d+) request_bytes=(\d+) response_bytes=(\d+) eval_us=(\d+)$',actual,re.M)]
        report['measurements']['postDestructionGuestOwnership']={'status':'unavailable','reason':'QuickJS runtime/context destroyed; owner arrays released'}
        report['measurements']['compiledNativeQuickJS']='6ec23107805f2bec02cd06d70eceee037c6095b9'
        report['measurements']['wasmBytesHistorical']='105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232'
        report['measurements']['performanceComparison']='No counterbalanced native/wasm or legacy/shared pair in this focused Linux pilot'
    assert all(path in pages for path in requests),requests
    report['checks']['noHiddenResourceOrExternalRequests']=True
    (out/'report.json').write_text(json.dumps(report,indent=2))
    print('PASS Linux JS-1D pilot '+json.dumps(report['checks'],sort_keys=True),flush=True)
finally:
    if proc is not None:stop(proc)
    server.shutdown();server.server_close()
    wm.terminate()
    try:wm.wait(timeout=5)
    except subprocess.TimeoutExpired:wm.kill();wm.wait()
