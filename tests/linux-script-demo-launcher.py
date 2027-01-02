#!/usr/bin/env python3
"""Exercise exactly the installed-style browser/bundle/launcher without env opt-in."""
import io,os,sys,socket,subprocess,time
from pathlib import Path
from PIL import Image
package,out=map(lambda x:Path(x).resolve(),sys.argv[1:3]);out.mkdir(parents=True,exist_ok=True)
env=dict(os.environ,XDG_DATA_HOME=str(out/'data'),XDG_CONFIG_HOME=str(out/'config'),AURORA_NATIVE_BUNDLE_MODE='auto')
for name in ('AURORA_LINUX_PILOT_TEST_AUTO','AURORA_LINUX_JS1D_PILOT','AURORA_LINUX_LUA_PILOT'):env.pop(name,None)
def xd(*args):return subprocess.check_output(['xdotool',*map(str,args)],text=True,timeout=10).strip()
def wait(fn,timeout=20):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        try:
            v=fn()
            if v:return v
        except (OSError,subprocess.CalledProcessError):pass
        time.sleep(.08)
    raise AssertionError('Timed out waiting for actual window/paint')
def snap():
    data=subprocess.check_output(['import','-window',wid,'png:-'],timeout=10)
    return Image.open(io.BytesIO(data)).convert('RGB')
names=['jsStart','luaSawJS','jsSawLua','luaIsolated','jsIsolated','jsClick','luaClick','jsMicro','luaMicro','jsTimer','luaTimer','armed','stale','jsBoundary','luaBoundary']
points={n:(76+(i%5)*110,66+(i//5)*80) for i,n in enumerate(names)}
initial=['jsStart','luaSawJS','jsSawLua','luaIsolated','jsIsolated','jsBoundary','luaBoundary']
def matching(good=(),bad=()):
    image=snap()
    if image.size!=(640,400):return False
    return image if all(image.getpixel(points[n])==(34,136,68) for n in good) and all(image.getpixel(points[n])==(170,34,34) for n in bad) else False
wm=subprocess.Popen(['openbox','--sm-disable'],stdout=(out/'wm.log').open('w'),stderr=subprocess.STDOUT,env=env)
time.sleep(.5)
proc=subprocess.Popen([sys.executable,str(package/'aurora-local-script-demo.py')],cwd=package,env=env,stdout=(out/'launcher.log').open('w'),stderr=subprocess.STDOUT)
try:
    wid=wait(lambda:xd('search','--name','^Aurora — External Shared DOM Fixture$')).splitlines()[-1]
    xd('windowactivate','--sync',wid)
    wait(lambda:matching(bad=names)).save(out/'package-helper-default-off.png')
    # Real GTK toolbar and first-row settings coordinates from qualified
    # native consent fixture. No test flags, evidence directory or hook.
    xd('mousemove','--window',wid,320,1);time.sleep(.4)
    xd('mousemove','--window',wid,545,27,'click',1);time.sleep(.4)
    snap().save(out/'package-helper-consent-menu.png')
    xd('mousemove','--window',wid,486,88,'click',1)
    xd('mousemove','--window',wid,400,240);time.sleep(.6)
    wait(lambda:matching(good=initial,bad=['jsClick','luaClick','stale'])).save(out/'package-helper-granted.png')
    xd('key','ctrl+q');assert proc.wait(timeout=15)==0
    with socket.socket() as sock:
        sock.settimeout(1);assert sock.connect_ex(('127.0.0.1',4189))!=0,'loopback service outlived browser'
    print('PASS package-style helper: no env grant, actual native off→grant, browser exit and loopback shutdown',flush=True)
finally:
    if proc.poll() is None:
        try:xd('key','ctrl+q');proc.wait(timeout=5)
        except Exception:proc.terminate();proc.wait(timeout=5)
    wm.terminate()
    try:wm.wait(timeout=5)
    except subprocess.TimeoutExpired:wm.kill();wm.wait()
