#!/usr/bin/env python3
"""Physical X11 F12 and context menu, actual native inspector and CSSOM paint."""
import os,sys,re,time,subprocess,threading,json
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from PIL import Image
binary,bundle,out=map(lambda p:Path(p).resolve(),sys.argv[1:4]);out.mkdir(parents=True,exist_ok=True)
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        if self.path=='/missing.css':self.send_error(404);return
        title='Second page' if self.path=='/second' else 'Inspect fixture'
        wide=''.join('<i>wide '+str(i)+'</i>' for i in range(72))
        deep='<section>'*12+'<small>Deep text sample and &lt;escaped&gt; characters; '+('long node text '*40)+'</small>'+'</section>'*12
        content=(f'<!doctype html><html style="color:rgb(12, 34, 56)"><head><title>{title}</title><link rel="stylesheet" href="/missing.css"><style>html {{ background-color: rgb(10, 20, 30) }} h1 {{ color: red }} .low {{color:red}} #target {{background-color:rgb(12,34,56);position:absolute;left:280px;top:120px;width:200px;height:60px;color:blue}} #ed,#ed2 {{position:absolute;left:280px;top:240px;width:150px;height:40px;margin:0;background-color:rgb(22,44,66)}} #ed2 {{background-color:rgb(33,66,99)}} #ed2[data-state=one] {{background-color:rgb(40,80,120)}} #ed2[data-state=two] {{background-color:rgb(60,100,140)}} #ed2[data-tone=warm] {{background-color:rgb(70,120,70)}} p#ed2[data-state=two] {{background-color:rgb(110,65,35)}}</style></head><body><h1>{title}</h1><p>Actual DOM text</p><div id="target" class="low" data-fixture="&lt;actual &amp; escaped&gt;" data-token="do-not-expose"><span>Nested text</span><!--inspect comment--></div><div id="ed" class="local" data-mode="one"><span>local text</span></div><aside style="display:none">{wide}</aside><section style="display:none">{deep}</section><a href="/second" style="position:absolute;left:30px;top:260px;width:150px;height:30px">Link fixture</a><input value="actual selection" style="position:absolute;left:30px;top:200px;width:160px;height:35px"><input type="password" value="notcopied" style="position:absolute;left:30px;top:310px;width:160px;height:30px"><script>throw new Error("must not execute")</script></body></html>').encode()
        self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.end_headers();self.wfile.write(content)
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
origin=f'http://127.0.0.1:{server.server_port}';log=out/'browser.log'
env=dict(os.environ,XDG_CONFIG_HOME=str(out/'config'),XDG_DATA_HOME=str(out/'data'))
wm=subprocess.Popen(['openbox','--sm-disable'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,env=env);time.sleep(.4)
proc=subprocess.Popen([str(binary),str(bundle),origin+'/',str(out),'--no-update-check'],stdout=log.open('w'),stderr=subprocess.STDOUT,env=env)
def read():return log.read_text(errors='replace')
def wait(pattern,offset=0,timeout=15):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        m=re.search(pattern,read()[offset:],re.M)
        if m:return m
        assert proc.poll() is None,read()[-4000:]
        time.sleep(.05)
    raise AssertionError(pattern+'\n'+read()[-5000:])
def xd(*args):return subprocess.check_output(['xdotool',*map(str,args)],text=True).strip()
def key(*k):xd('key',*k)
def click(win,x,y):xd('mousemove','--window',win,x,y,'click',1)
def shot(win,name):subprocess.run(['import','-window',win,str(out/(name+'.png'))],check=True,timeout=10)
def contrast_report(path):
    from collections import Counter
    im=Image.open(path).convert('RGB')
    im=im.crop((0,min(145,im.height//3),im.width,im.height))
    counts=Counter(im.getdata())
    def lum(rgb):
        c=[v/255 for v in rgb]
        l=[v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4 for v in c]
        return .2126*l[0]+.7152*l[1]+.0722*l[2]
    backgrounds=[rgb for rgb,count in counts.most_common() if lum(rgb)<.15 and count>=100][:3]
    assert backgrounds,'No observed dark native panel backgrounds'
    results={}
    for name,target in {'property':(225,211,255),'value':(255,230,160),'selector':(166,242,216)}.items():
        matches=[(rgb,count) for rgb,count in counts.items() if max(abs(x-y) for x,y in zip(rgb,target))<=8]
        assert sum(count for _,count in matches)>=3,(name,target,'Palette not drawn')
        measured=max(matches,key=lambda p:p[1])[0]
        ratio=min((lum(measured)+.05)/(lum(bg)+.05) for bg in backgrounds)
        assert ratio>=4.5,(name,measured,backgrounds,ratio)
        results[name]={'pixel':measured,'against':backgrounds,'minContrast':round(ratio,3)}
    (out/'syntax-contrast.json').write_text(json.dumps(results,indent=2)+'\n')
    print('SYNTAX_CONTRAST',json.dumps(results))
def tree_layout(offset=0):
    text=read()
    revisions=re.findall(r'^DEVTOOLS_TREE_REVISION (\d+)$',text,re.M)
    if not revisions:return ''
    layouts=list(re.finditer(r'^DEVTOOLS_TREE_LAYOUT revision=(\d+)$',text,re.M))
    if not layouts or layouts[-1][1]!=revisions[-1] or layouts[-1].start()<offset:return ''
    return text[layouts[-1].start():]
def tree_rows(offset=0):
    matches=re.findall(r'^DEVTOOLS_TREE_ROW id=(\d+) depth=(\d+) expanded=([01]) tag=([^\n]+)$',read()[offset:],re.M)
    return [(int(uid),int(depth),int(expanded),tag) for uid,depth,expanded,tag in matches]
def tree_action(win,name,selected=None,offset=0):
    before=len(read());x,y=rect(name,offset)
    xd('mousemove','--window',win,x,y);time.sleep(.18)
    print('PHYSICAL_TREE',name,x,y,tree_layout().splitlines()[0] if tree_layout() else 'layout unavailable',flush=True)
    xd('mousedown',1);time.sleep(.08);xd('mouseup',1)
    action='toggle' if name.startswith('toggle-') else 'page' if name.startswith('page-') else 'select'
    try:
        receipt=wait(r'^DEVTOOLS_TREE_ACTION action='+action+r' id=(\d+) allowed=([01]) generation=(\d+) current=(\d+) pending=([01])$',before,timeout=5)
        assert int(receipt[1])==int(name.split('-')[1]) and receipt[2]=='1' and receipt[3]==receipt[4],receipt.groups()
        m=wait(r'^DEVTOOLS_TREE_VIEW selected=(\d+) rows=(\d+) limited=([01])$',before)
    except Exception:
        shot(win,'failed-'+name);raise
    if selected is not None:assert int(m[1])==selected,m.groups()
    assert 0<int(m[2])<=384,m.groups()
    wait(r'^DEVTOOLS_VIEW tab=1 document=1 ',before)
    return before,tree_rows(before)
def reveal_tree(win,name,offset=0):
    tree=rect('tree-scroll',offset);time.sleep(.35)
    for direction in ((5,4) if name.startswith('page-') else (4,5)):
        for _ in range(64):
            hits=re.findall(r'^DEVTOOLS_CONTROL '+re.escape(name)+r' (-?\d+) (-?\d+) (\d+) (\d+)$',tree_layout(offset),re.M)
            if hits:
                x,y,w,h=map(int,hits[-1])
                minimum=(4,10) if name.startswith('dom-') else (20,20)
                if w>=minimum[0] and h>=minimum[1]:return offset
            positions=re.findall(r'^DEVTOOLS_TREE_SCROLL (\d+) (\d+) (\d+)$',tree_layout(),re.M)
            if positions:
                y,upper,page=map(int,positions[-1])
                if page>20 and upper>page+5 and ((direction==4 and y<=1) or (direction==5 and y+page>=upper-1)):
                    break
            before=len(read());xd('mousemove','--window',win,*tree,'click',direction);time.sleep(.32)
            offset=before
    raise AssertionError('Could not physically reveal '+name+'\n'+read()[-2500:])
def tree_palette(path,light):
    from collections import Counter
    im=Image.open(path).convert('RGB');counts=Counter(im.getdata())
    colors={'tag':(86,43,131),'attribute':(135,88,0),'value':(5,97,74)} if light else {'tag':(225,211,255),'attribute':(255,230,160),'value':(166,242,216)}
    bg=(246,248,251) if light else (23,35,55)
    def lum(rgb):
        c=[v/255 for v in rgb]
        l=[v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4 for v in c]
        return .2126*l[0]+.7152*l[1]+.0722*l[2]
    assert counts[bg]>1000,(bg,'actual tree surface absent')
    report={}
    for name,target in colors.items():
        candidates=[(pixel,count) for pixel,count in counts.items() if max(abs(a-b) for a,b in zip(pixel,target))<=8]
        assert sum(count for _,count in candidates)>=3,(name,target)
        p=max(candidates,key=lambda x:x[1])[0];ratio=(max(lum(p),lum(bg))+.05)/(min(lum(p),lum(bg))+.05)
        assert ratio>=4.5,(name,p,bg,ratio)
        report[name]={'pixel':p,'background':bg,'contrast':round(ratio,3)}
    return report
def clipboard():return subprocess.check_output(['xclip','-selection','clipboard','-o'],timeout=5).decode()
def rect(name,offset=0):
    until=time.monotonic()+5
    while time.monotonic()<until:
        source=tree_layout(offset) if name.startswith(('node-','toggle-','page-','crumb-','tree-','dom-')) else read()[offset:]
        matches=re.findall(r'^DEVTOOLS_CONTROL '+re.escape(name)+r' (-?\d+) (-?\d+) (\d+) (\d+)$',source,re.M)
        for raw in reversed(matches):
            x,y,w,h=map(int,raw)
            minimum=10 if name=='node-text-expander' else 20 if name.startswith(('node-','toggle-','page-','crumb-')) else 1
            if w>=minimum and h>=minimum:return x+w//2,y+h//2
        time.sleep(.05)
    raise AssertionError('Missing physical control geometry '+name+'\n'+read()[-2000:])
def named(win,name,offset=0):click(win,*rect(name,offset))
def menu_click(win,name,offset):
    m=wait(r'^CONTEXT_CONTROL '+re.escape(name)+r' (-?\d+) (-?\d+) (\d+) (\d+)$',offset)
    x,y,w,h=map(int,m.groups());assert w>0 and h>0
    click(win,x+w//2,y+h//2)
def copied(win,name,textname):
    off=len(read());named(win,name);time.sleep(.25);x,y=rect(textname,off)
    click(win,x,y);key('ctrl+a','ctrl+c');time.sleep(.15);result=clipboard();key('Left');return result
def inspect_editor(main,document,previous=None):
    if previous is not None:
        xd('windowactivate','--sync',previous);key('alt+F4');time.sleep(.25)
    xd('windowactivate','--sync',main)
    off=len(read());xd('mousemove','--window',main,405,265,'click',3);wait(r'^WEB_CONTEXT_READY editable=0 selected=0 link=0$',off);menu_click(main,'inspect',off)
    highlight='DEVTOOLS_HIGHLIGHT tab=1 bounds=280.00,240.00,150.00,40.00'
    wait(r'^'+re.escape(highlight)+'$',off);pos=read().index(highlight,off)
    m=wait(r'^DEVTOOLS_VIEW tab=1 document='+str(document)+r' node=(\d+) ',pos)
    win=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',win);time.sleep(.25)
    return win,int(m[1])
def dom_double(win,node,field,attr=None):
    control='dom-'+field+'-'+str(node)+(('-'+attr) if attr else '')
    reveal=reveal_tree(win,control);off=len(read());x,y=rect(control,reveal)
    xd('mousemove','--window',win,x,y);time.sleep(.2)
    print('PHYSICAL_DOM',control,x,y,tree_layout().splitlines()[0],flush=True)
    xd('mousedown',1);time.sleep(.055);xd('mouseup',1);time.sleep(.09);xd('mousedown',1);time.sleep(.055);xd('mouseup',1)
    code={'tag':1,'name':2,'value':3}[field]
    try:wait(r'^DEVTOOLS_DOM_EDITOR_OPEN id='+str(node)+r' field='+str(code)+'$',off)
    except Exception:shot(win,'failed-dom-'+field+'-'+str(node));raise
    return off
def dom_add(win,node):
    off=len(read());named(win,'dom-add');wait(r'^DEVTOOLS_DOM_EDITOR_OPEN id='+str(node)+r' field=2$',off);return off
def dom_entry(win,field,value,offset):
    named(win,'dom-editor-'+field,offset);key('ctrl+a');xd('type','--clearmodifiers',value)
def dom_apply(win,operation,expected,editor_offset,control='dom-editor-apply'):
    off=len(read());named(win,control,editor_offset);wait(r'^DEVTOOLS_DOM_APPLIED operation='+re.escape(operation)+r' tab=1$',off)
    assert 'DEVTOOLS_EDIT_FRAME' in read()[off:]
    pix=Image.open(out/'devtools-edit.png').convert('RGB').getpixel((405,265));assert pix==expected,(operation,expected,pix)
    # The apply receipt precedes tree rebuilding and native layout. Never
    # click a token in the preceding layout revision after an attribute edit.
    revision=wait(r'^DEVTOOLS_TREE_REVISION (\d+)$',off)
    wait(r'^DEVTOOLS_TREE_LAYOUT revision='+revision[1]+r'$',off)
    return off
def dom_denied(win,node,name):
    editor=dom_add(win,node);dom_entry(win,'name',name,editor);dom_entry(win,'value','test',editor)
    before=len(read());named(win,'dom-editor-apply',editor);wait(r'^DEVTOOLS_DOM_REJECTED$',before)
    assert 'DEVTOOLS_EDIT_FRAME' not in read()[before:] and 'DEVTOOLS_DOM_APPLIED' not in read()[before:]
    # Rejection displays a status label which can move the actual editor.
    # Wait for the post-error physical layout, not its previous bounds.
    rejected=read().index('DEVTOOLS_DOM_REJECTED',before)
    layout=wait(r'^DEVTOOLS_TREE_LAYOUT revision=\d+
try:
    wait(r'^TAB_FRAME id=1 .*action=navigate')
    wid=xd('search','--name','^Aurora — Inspect fixture$').splitlines()[-1];xd('windowactivate','--sync',wid)
    off=len(read());key('F12');m=wait(r'^DEVTOOLS_VIEW tab=1 document=1 node=(\d+) children=(\d+) styles=(\d+) console=(\d+)$',off)
    assert int(m[2])>0 and int(m[3])>100 and int(m[4])>0,m.groups()
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.4);shot(dt,'elements')
    root=int(m[1]);rows=tree_rows(off);body=next(uid for uid,depth,_,tag in rows if depth==1 and tag=='body')
    off,rows=tree_action(dt,'toggle-'+str(body),selected=root)
    retained=next(uid for uid,depth,_,tag in rows if depth==2 and tag=='h1')
    target=next(uid for uid,depth,_,tag in rows if depth==2 and tag=='div')
    assert any(uid==root for uid,_,_,_ in rows) and any(uid==retained for uid,_,_,_ in rows)
    off=reveal_tree(dt,'node-'+str(target),off)
    off,rows=tree_action(dt,'node-'+str(target),selected=target,offset=off)
    wait(r'^DEVTOOLS_HIGHLIGHT tab=1 bounds=280\.00,120\.00,200\.00,60\.00$',off)
    off,rows=tree_action(dt,'toggle-'+str(target),selected=target,offset=off)
    assert any(tag=='span' and depth==3 for _,depth,_,tag in rows) and any(tag=='#comment' and depth==3 for _,depth,_,tag in rows)
    span=next(uid for uid,depth,_,tag in rows if tag=='span' and depth==3)
    off=reveal_tree(dt,'toggle-'+str(span),off)
    off,rows=tree_action(dt,'toggle-'+str(span),selected=target,offset=off)
    txt=next(uid for uid,depth,_,tag in rows if tag=='#text' and depth==4)
    off=reveal_tree(dt,'node-'+str(txt),off)
    off,rows=tree_action(dt,'node-'+str(txt),selected=txt,offset=off)
    assert any(uid==target and depth==2 for uid,depth,_,_ in rows)
    off,rows=tree_action(dt,'crumb-'+str(target),selected=target,offset=off)
    time.sleep(.25);shot(dt,'elements-expanded-dark')
    dark=tree_palette(out/'elements-expanded-dark.png',False)
    off=len(read());named(dt,'tree-theme');wait(r'^DEVTOOLS_TREE_THEME light$',off);wait(r'^DEVTOOLS_VIEW tab=1 document=1 ',off);time.sleep(.3);shot(dt,'elements-expanded-light')
    light=tree_palette(out/'elements-expanded-light.png',True)
    (out/'tree-contrast.json').write_text(json.dumps({'dark':dark,'light':light},indent=2)+'\n')
    off=len(read());named(dt,'tree-theme');wait(r'^DEVTOOLS_TREE_THEME dark$',off);wait(r'^DEVTOOLS_VIEW tab=1 document=1 ',off);time.sleep(.2)
    off=reveal_tree(dt,'toggle-'+str(target),off)
    off,rows=tree_action(dt,'toggle-'+str(target),selected=target,offset=off)
    assert not any(uid==span for uid,_,_,_ in rows)
    off,rows=tree_action(dt,'crumb-'+str(body),selected=body,offset=off)
    assert any(uid==root for uid,_,_,_ in rows) and any(uid==retained for uid,_,_,_ in rows)
    wideid=next(uid for uid,depth,_,tag in rows if depth==2 and tag=='aside')
    off=reveal_tree(dt,'toggle-'+str(wideid),off)
    off,rows=tree_action(dt,'toggle-'+str(wideid),selected=body,offset=off)
    assert sum(tag=='i' and depth==3 for _,depth,_,tag in rows)==64
    off=reveal_tree(dt,'page-'+str(wideid)+'-64',off)
    off,rows=tree_action(dt,'page-'+str(wideid)+'-64',selected=wideid,offset=off)
    assert sum(tag=='i' and depth==3 for _,depth,_,tag in rows)==8 and any(uid==root for uid,_,_,_ in rows)
    time.sleep(.2);shot(dt,'elements-wide-paged')
    off=reveal_tree(dt,'toggle-'+str(wideid),off)
    off,rows=tree_action(dt,'toggle-'+str(wideid),selected=wideid,offset=off)
    deepid=next(uid for uid,depth,_,tag in rows if depth==2 and tag=='section')
    for depth in range(2,14):
        off=reveal_tree(dt,'toggle-'+str(deepid),off)
        off,rows=tree_action(dt,'toggle-'+str(deepid),selected=wideid,offset=off)
        deepid=next(uid for uid,d,_,tag in rows if d==depth+1 and tag=='section')
    off=reveal_tree(dt,'node-'+str(deepid),off)
    off,rows=tree_action(dt,'node-'+str(deepid),selected=deepid,offset=off)
    assert any(uid==root for uid,_,_,_ in rows) and any(uid==retained for uid,_,_,_ in rows)
    time.sleep(.2);shot(dt,'elements-deep')
    off=reveal_tree(dt,'toggle-'+str(deepid),off)
    off,rows=tree_action(dt,'toggle-'+str(deepid),selected=deepid,offset=off)
    small=next(uid for uid,d,_,tag in rows if d==15 and tag=='small')
    off=reveal_tree(dt,'toggle-'+str(small),off)
    off,rows=tree_action(dt,'toggle-'+str(small),selected=deepid,offset=off)
    long_id=next(uid for uid,d,_,tag in rows if d==16 and tag=='#text')
    off=reveal_tree(dt,'node-'+str(long_id),off)
    off,rows=tree_action(dt,'node-'+str(long_id),selected=long_id,offset=off)
    shot(dt,'elements-long-compact')
    expand_off=len(read());named(dt,'node-text-expander',off);time.sleep(.25)
    named(dt,'node-text',expand_off);key('ctrl+a','ctrl+c');time.sleep(.15)
    raw=clipboard();assert 'Deep text sample and <escaped> characters;' in raw and 'long node text' in raw and len(raw)<=512,raw
    shot(dt,'elements-long-expanded')
    # The text expander must not consume the tree's viewport for the next target.
    close_off=len(read());named(dt,'node-text-expander',expand_off);time.sleep(.25)
    off=reveal_tree(dt,'node-'+str(root),close_off)
    before=len(read());named(dt,'node-'+str(root),off);mm=wait(r'^DEVTOOLS_VIEW tab=1 document=1 node=(\d+) children=(\d+) styles=(\d+) console=(\d+)$',before)
    assert int(mm[1])==root;shot(dt,'selected-child')
    named(dt,'Styles');time.sleep(.3);styles=copied(dt,'raw-switch','styles-text');shot(dt,'styles')
    assert 'Matched rules' in styles,styles[:200]
    computed=copied(dt,'computed-switch','computed-text');assert 'color:' in computed,computed[:200]
    shot(dt,'computed')
    # Reset the nested notebook by closing and reopening below.
    console=copied(dt,'Console','console-text');shot(dt,'console')
    assert 'deshabilitado' in console or 'no se pudo cargar' in console,console[:200]
    assert 'must not execute' not in console
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid)
    off=len(read());click(wid,80,215);key('ctrl+a');wait(r'^TAB_FRAME id=1 .*action=select-all',off)
    off=len(read());xd('mousemove','--window',wid,80,215,'click',3);wait(r'^WEB_CONTEXT_READY editable=1 selected=1 link=0$',off);shot('root','context-selected')
    menu_click(wid,'copy',off);wait(r'^WEB_CONTEXT_ACTION copy$',off);wait(r'^WEB_CONTEXT_COPY bytes=16$',off);assert clipboard()=='actual selection'
    off=len(read());xd('mousemove','--window',wid,70,275,'click',3);wait(r'^WEB_CONTEXT_READY editable=0 selected=0 link=1$',off);shot('root','context-link')
    menu_click(wid,'link-copy',off);wait(r'^WEB_CONTEXT_ACTION link-copy$',off);assert clipboard()==origin+'/second'
    off=len(read());click(wid,80,325);key('ctrl+a');wait(r'^TAB_FRAME id=1 .*action=select-all',off)
    off=len(read());xd('mousemove','--window',wid,80,325,'click',3);wait(r'^WEB_CONTEXT_READY editable=1 selected=0 link=0$',off);wait(r'^CONTEXT_CONTROL select ',off)
    assert 'CONTEXT_CONTROL copy ' not in read()[off:] and 'CONTEXT_CONTROL search-selection ' not in read()[off:]
    key('Escape');wait(r'^WEB_CONTEXT_CLOSED',off);assert clipboard()==origin+'/second'
    # Physical right click; the context action receives real native focus.
    off=len(read());xd('mousemove','--window',wid,450,155,'click',3);wait(r'^WEB_CONTEXT_MENU tab=1 ',off);wait(r'^WEB_CONTEXT_READY editable=0 selected=0 link=0$',off);time.sleep(.2);shot('root','context-menu');menu_click(wid,'inspect',off)
    wait(r'^DEVTOOLS_HIGHLIGHT tab=1 bounds=280\.00,120\.00,200\.00,60\.00$',off)
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.25);shot(dt,'context-inspected');shot('root','context-page-and-panel')
    named(dt,'Styles');time.sleep(.3);styles=copied(dt,'raw-switch','styles-text')
    assert '#target' in styles and '[Author]' in styles and '[lower rank]' in styles,styles[-2500:]
    shot(dt,'matched-target-rules')
    off=len(read());named(dt,'rules-switch');time.sleep(.35);shot(dt,'editable-rules');contrast_report(out/'editable-rules.png')
    x,y=rect('author-background-display',off);hover_off=len(read());xd('mousemove','--window',dt,x,y);wait(r'^DEVTOOLS_RULE_HOVER$',hover_off);assert 'DEVTOOLS_RULE_EDITOR_OPEN' not in read()[hover_off:];shot(dt,'rule-hover')
    edit_off=len(read());click(dt,x,y);wait(r'^DEVTOOLS_RULE_EDITOR_OPEN$',edit_off);time.sleep(.3)
    named(dt,'author-background-value',edit_off);key('ctrl+a');xd('type','rgb(99, 88, 77)')
    cancel_off=len(read());named(dt,'author-background-cancel');wait(r'^DEVTOOLS_RULE_EDITOR_CANCEL$',cancel_off);assert 'DEVTOOLS_EDIT_APPLIED' not in read()[edit_off:]
    time.sleep(.2);edit_off=len(read());key('Return');wait(r'^DEVTOOLS_RULE_EDITOR_OPEN$',edit_off);time.sleep(.3);named(dt,'author-background-value',edit_off);key('ctrl+a','ctrl+c');time.sleep(.15);assert clipboard().replace(' ','')=='rgb(12,34,56)';xd('type','rgb(80, 60, 40)')
    off=len(read());named(dt,'author-background-apply');wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off);assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(80,60,40)
    time.sleep(.3);named(dt,'author-background-display',off);time.sleep(.3);named(dt,'author-background-value');key('ctrl+a');xd('type','rgb(12, 34, 56)');off=len(read());named(dt,'author-background-apply');wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off);assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(12,34,56)
    shot(dt,'author-rule-restored')
    time.sleep(.3);off=len(read());named(dt,'author-background-disable');wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off);assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(10,20,30)
    time.sleep(.3);restore_off=len(read());named(dt,'author-background-apply',off);wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',restore_off);assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(12,34,56)
    off=len(read());named(dt,'inline-editor');time.sleep(.25);named(dt,'property',off);key('ctrl+a');xd('type','background-color')
    named(dt,'value');key('ctrl+a');xd('type','rgb(30, 90, 150)')
    off=len(read());named(dt,'apply');wait(r'^DEVTOOLS_EDIT_FRAME$',off);wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off)
    assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(30,90,150)
    shot(dt,'inline-edit')
    named(dt,'Network');time.sleep(.3);shot(dt,'network-overview');assert re.search(r'^DEVTOOLS_NETWORK_ROWS [2-9]\d*$',read(),re.M)
    # Network receives native keyboard focus on entry, often already selecting
    # the first row. Prove two real selection changes rather than requiring a
    # redundant signal from clicking an already-selected GtkListBoxRow.
    off=len(read());named(dt,'request-1');wait(r'^DEVTOOLS_NETWORK_SELECTED row=1$',off);time.sleep(.25);shot(dt,'network-stylesheet-details')
    named(dt,'request-detail',off);key('ctrl+a','ctrl+c');time.sleep(.15);details=clipboard()
    assert 'Resource: stylesheet' in details and 'Status: Failed' in details and 'Content type: unavailable' in details,details
    off=len(read());named(dt,'request-0');wait(r'^DEVTOOLS_NETWORK_SELECTED row=0$',off);time.sleep(.25);shot(dt,'network-details')
    named(dt,'request-detail',off);key('ctrl+a','ctrl+c');time.sleep(.15);details=clipboard()
    assert 'Method: GET' in details and 'Resource: document' in details and 'Status: 200' in details and 'Content type: text/html' in details and 'Redirected: no' in details and origin not in details,details
    network=copied(dt,'network-text-switch','network-text');assert 'GET  document  200' in network and 'stylesheet' in network and '| text/html | no' in network,network
    assert origin not in network and 'charset=' not in network,network
    shot(dt,'network')
    named(dt,'Performance');time.sleep(.3);shot(dt,'performance-overview');assert 'DEVTOOLS_PERFORMANCE_METRICS 5' in read()
    performance=copied(dt,'performance-text-switch','performance-text');assert re.search(r'QuickJS runtime used memory: [1-9]\d+ bytes',performance),performance
    shot(dt,'performance')
    off=len(read());named(dt,'dock');wait(r'^DEVTOOLS_DOCKED 1$',off);time.sleep(.3);shot(wid,'docked');shot('root','docked-screen')
    named(wid,'dock',off);wait(r'^DEVTOOLS_DOCKED 0$',off);dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt,'detached')
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid);key('ctrl+l');xd('type','--clearmodifiers',origin+'/second');key('Return');wait(r'^PAGE_TITLE Second page$')
    off=len(read());key('ctrl+shift+i');wait(r'^DEVTOOLS_VIEW tab=1 document=2 ',off);dt2=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt2,'reopened')
    # Real mutation fixture in the freshly navigated document: double-click
    # syntax tokens, edit attribute name/value, add/remove and safe replacement.
    dt2,node=inspect_editor(wid,2,dt2)
    before=dom_double(dt2,node,'value','id');dom_entry(dt2,'value','ed2',before)
    dom_apply(dt2,'attribute',(33,66,99),before);shot(dt2,'dom-id-edited')
    before=dom_double(dt2,node,'name','data-mode');dom_entry(dt2,'name','data-state',before)
    dom_apply(dt2,'attribute',(40,80,120),before);shot(dt2,'dom-name-edited')
    before=dom_double(dt2,node,'value','data-state');dom_entry(dt2,'value','two',before)
    shot(dt2,'dom-inline-editor');dom_apply(dt2,'attribute',(60,100,140),before)
    before=dom_add(dt2,node);dom_entry(dt2,'name','data-tone',before);dom_entry(dt2,'value','warm',before)
    dom_apply(dt2,'attribute',(70,120,70),before);shot(dt2,'dom-attribute-added')
    before=dom_double(dt2,node,'name','data-tone');dom_apply(dt2,'removeAttribute',(60,100,140),before,'dom-editor-remove')
    for attempted in ('onclick','src','data-token'):dom_denied(dt2,node,attempted)
    before=dom_double(dt2,node,'tag');dom_entry(dt2,'name','p',before)
    dom_apply(dt2,'rename',(110,65,35),before);shot(dt2,'dom-tag-renamed')
    dt2,pnode=inspect_editor(wid,2,dt2);assert pnode!=node
    before=dom_double(dt2,pnode,'tag');dom_entry(dt2,'name','div',before)
    dom_apply(dt2,'rename',(60,100,140),before)
    dt2,new_node=inspect_editor(wid,2,dt2);assert new_node!=node and new_node!=pnode
    before=dom_double(dt2,new_node,'name','data-state');dom_entry(dt2,'name','data-mode',before)
    dom_apply(dt2,'attribute',(33,66,99),before)
    before=dom_double(dt2,new_node,'value','data-mode');dom_entry(dt2,'value','one',before)
    dom_apply(dt2,'attribute',(33,66,99),before)
    before=dom_double(dt2,new_node,'value','id');dom_entry(dt2,'value','ed',before)
    dom_apply(dt2,'attribute',(22,44,66),before);shot(dt2,'dom-restored')
    before=len(read());dom_apply(dt2,'delete',(10,20,30),0,'dom-delete');shot(dt2,'dom-deleted')
    # The local mutation is not persisted or posted. Reload brings original DOM.
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid)
    off=len(read());key('ctrl+r');wait(r'^TAB_FRAME id=1 .*action=reload',off)
    dt2,reloaded=inspect_editor(wid,3);assert reloaded!=new_node or 'document=3' in read()[off:]
    shot(dt2,'dom-reload-original')
    (out/'report.json').write_text(json.dumps({'physicalSelection':True,'localAttributeEdit':True,'localTagReplaceAndRestore':True,'protectedAttributeRefusals':True,'localNodeDeleteReload':True,'continuousTree':True,'actualBreadcrumb':True,'actualTreeThemes':True,'widePaged':True,'deepTree':True,'longTextExpandedAndCopied':True,'networkSelected':True,'nativeStylesClipboard':True,'nativeConsoleClipboard':True,'documentGenerationChanged':True,'guestScriptNotEvaluated':True,'contextMenuHit':True,'inlineCssPixel':True,'realNetwork':True,'realRuntimeMemory':True,'dockDetach':True},indent=2)+'\n')
    print('LINUX_DEVTOOLS_NATIVE_OK')
finally:
    proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    wm.terminate();server.shutdown()
,rejected)
    named(win,'dom-editor-cancel',rejected);wait(r'^DEVTOOLS_DOM_EDITOR_CANCEL
try:
    wait(r'^TAB_FRAME id=1 .*action=navigate')
    wid=xd('search','--name','^Aurora — Inspect fixture$').splitlines()[-1];xd('windowactivate','--sync',wid)
    off=len(read());key('F12');m=wait(r'^DEVTOOLS_VIEW tab=1 document=1 node=(\d+) children=(\d+) styles=(\d+) console=(\d+)$',off)
    assert int(m[2])>0 and int(m[3])>100 and int(m[4])>0,m.groups()
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.4);shot(dt,'elements')
    root=int(m[1]);rows=tree_rows(off);body=next(uid for uid,depth,_,tag in rows if depth==1 and tag=='body')
    off,rows=tree_action(dt,'toggle-'+str(body),selected=root)
    retained=next(uid for uid,depth,_,tag in rows if depth==2 and tag=='h1')
    target=next(uid for uid,depth,_,tag in rows if depth==2 and tag=='div')
    assert any(uid==root for uid,_,_,_ in rows) and any(uid==retained for uid,_,_,_ in rows)
    off=reveal_tree(dt,'node-'+str(target),off)
    off,rows=tree_action(dt,'node-'+str(target),selected=target,offset=off)
    wait(r'^DEVTOOLS_HIGHLIGHT tab=1 bounds=280\.00,120\.00,200\.00,60\.00$',off)
    off,rows=tree_action(dt,'toggle-'+str(target),selected=target,offset=off)
    assert any(tag=='span' and depth==3 for _,depth,_,tag in rows) and any(tag=='#comment' and depth==3 for _,depth,_,tag in rows)
    span=next(uid for uid,depth,_,tag in rows if tag=='span' and depth==3)
    off=reveal_tree(dt,'toggle-'+str(span),off)
    off,rows=tree_action(dt,'toggle-'+str(span),selected=target,offset=off)
    txt=next(uid for uid,depth,_,tag in rows if tag=='#text' and depth==4)
    off=reveal_tree(dt,'node-'+str(txt),off)
    off,rows=tree_action(dt,'node-'+str(txt),selected=txt,offset=off)
    assert any(uid==target and depth==2 for uid,depth,_,_ in rows)
    off,rows=tree_action(dt,'crumb-'+str(target),selected=target,offset=off)
    time.sleep(.25);shot(dt,'elements-expanded-dark')
    dark=tree_palette(out/'elements-expanded-dark.png',False)
    off=len(read());named(dt,'tree-theme');wait(r'^DEVTOOLS_TREE_THEME light$',off);wait(r'^DEVTOOLS_VIEW tab=1 document=1 ',off);time.sleep(.3);shot(dt,'elements-expanded-light')
    light=tree_palette(out/'elements-expanded-light.png',True)
    (out/'tree-contrast.json').write_text(json.dumps({'dark':dark,'light':light},indent=2)+'\n')
    off=len(read());named(dt,'tree-theme');wait(r'^DEVTOOLS_TREE_THEME dark$',off);wait(r'^DEVTOOLS_VIEW tab=1 document=1 ',off);time.sleep(.2)
    off=reveal_tree(dt,'toggle-'+str(target),off)
    off,rows=tree_action(dt,'toggle-'+str(target),selected=target,offset=off)
    assert not any(uid==span for uid,_,_,_ in rows)
    off,rows=tree_action(dt,'crumb-'+str(body),selected=body,offset=off)
    assert any(uid==root for uid,_,_,_ in rows) and any(uid==retained for uid,_,_,_ in rows)
    wideid=next(uid for uid,depth,_,tag in rows if depth==2 and tag=='aside')
    off=reveal_tree(dt,'toggle-'+str(wideid),off)
    off,rows=tree_action(dt,'toggle-'+str(wideid),selected=body,offset=off)
    assert sum(tag=='i' and depth==3 for _,depth,_,tag in rows)==64
    off=reveal_tree(dt,'page-'+str(wideid)+'-64',off)
    off,rows=tree_action(dt,'page-'+str(wideid)+'-64',selected=wideid,offset=off)
    assert sum(tag=='i' and depth==3 for _,depth,_,tag in rows)==8 and any(uid==root for uid,_,_,_ in rows)
    time.sleep(.2);shot(dt,'elements-wide-paged')
    off=reveal_tree(dt,'toggle-'+str(wideid),off)
    off,rows=tree_action(dt,'toggle-'+str(wideid),selected=wideid,offset=off)
    deepid=next(uid for uid,depth,_,tag in rows if depth==2 and tag=='section')
    for depth in range(2,14):
        off=reveal_tree(dt,'toggle-'+str(deepid),off)
        off,rows=tree_action(dt,'toggle-'+str(deepid),selected=wideid,offset=off)
        deepid=next(uid for uid,d,_,tag in rows if d==depth+1 and tag=='section')
    off=reveal_tree(dt,'node-'+str(deepid),off)
    off,rows=tree_action(dt,'node-'+str(deepid),selected=deepid,offset=off)
    assert any(uid==root for uid,_,_,_ in rows) and any(uid==retained for uid,_,_,_ in rows)
    time.sleep(.2);shot(dt,'elements-deep')
    off=reveal_tree(dt,'toggle-'+str(deepid),off)
    off,rows=tree_action(dt,'toggle-'+str(deepid),selected=deepid,offset=off)
    small=next(uid for uid,d,_,tag in rows if d==15 and tag=='small')
    off=reveal_tree(dt,'toggle-'+str(small),off)
    off,rows=tree_action(dt,'toggle-'+str(small),selected=deepid,offset=off)
    long_id=next(uid for uid,d,_,tag in rows if d==16 and tag=='#text')
    off=reveal_tree(dt,'node-'+str(long_id),off)
    off,rows=tree_action(dt,'node-'+str(long_id),selected=long_id,offset=off)
    shot(dt,'elements-long-compact')
    expand_off=len(read());named(dt,'node-text-expander',off);time.sleep(.25)
    named(dt,'node-text',expand_off);key('ctrl+a','ctrl+c');time.sleep(.15)
    raw=clipboard();assert 'Deep text sample and <escaped> characters;' in raw and 'long node text' in raw and len(raw)<=512,raw
    shot(dt,'elements-long-expanded')
    # The text expander must not consume the tree's viewport for the next target.
    close_off=len(read());named(dt,'node-text-expander',expand_off);time.sleep(.25)
    off=reveal_tree(dt,'node-'+str(root),close_off)
    before=len(read());named(dt,'node-'+str(root),off);mm=wait(r'^DEVTOOLS_VIEW tab=1 document=1 node=(\d+) children=(\d+) styles=(\d+) console=(\d+)$',before)
    assert int(mm[1])==root;shot(dt,'selected-child')
    named(dt,'Styles');time.sleep(.3);styles=copied(dt,'raw-switch','styles-text');shot(dt,'styles')
    assert 'Matched rules' in styles,styles[:200]
    computed=copied(dt,'computed-switch','computed-text');assert 'color:' in computed,computed[:200]
    shot(dt,'computed')
    # Reset the nested notebook by closing and reopening below.
    console=copied(dt,'Console','console-text');shot(dt,'console')
    assert 'deshabilitado' in console or 'no se pudo cargar' in console,console[:200]
    assert 'must not execute' not in console
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid)
    off=len(read());click(wid,80,215);key('ctrl+a');wait(r'^TAB_FRAME id=1 .*action=select-all',off)
    off=len(read());xd('mousemove','--window',wid,80,215,'click',3);wait(r'^WEB_CONTEXT_READY editable=1 selected=1 link=0$',off);shot('root','context-selected')
    menu_click(wid,'copy',off);wait(r'^WEB_CONTEXT_ACTION copy$',off);wait(r'^WEB_CONTEXT_COPY bytes=16$',off);assert clipboard()=='actual selection'
    off=len(read());xd('mousemove','--window',wid,70,275,'click',3);wait(r'^WEB_CONTEXT_READY editable=0 selected=0 link=1$',off);shot('root','context-link')
    menu_click(wid,'link-copy',off);wait(r'^WEB_CONTEXT_ACTION link-copy$',off);assert clipboard()==origin+'/second'
    off=len(read());click(wid,80,325);key('ctrl+a');wait(r'^TAB_FRAME id=1 .*action=select-all',off)
    off=len(read());xd('mousemove','--window',wid,80,325,'click',3);wait(r'^WEB_CONTEXT_READY editable=1 selected=0 link=0$',off);wait(r'^CONTEXT_CONTROL select ',off)
    assert 'CONTEXT_CONTROL copy ' not in read()[off:] and 'CONTEXT_CONTROL search-selection ' not in read()[off:]
    key('Escape');wait(r'^WEB_CONTEXT_CLOSED',off);assert clipboard()==origin+'/second'
    # Physical right click; the context action receives real native focus.
    off=len(read());xd('mousemove','--window',wid,450,155,'click',3);wait(r'^WEB_CONTEXT_MENU tab=1 ',off);wait(r'^WEB_CONTEXT_READY editable=0 selected=0 link=0$',off);time.sleep(.2);shot('root','context-menu');menu_click(wid,'inspect',off)
    wait(r'^DEVTOOLS_HIGHLIGHT tab=1 bounds=280\.00,120\.00,200\.00,60\.00$',off)
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.25);shot(dt,'context-inspected');shot('root','context-page-and-panel')
    named(dt,'Styles');time.sleep(.3);styles=copied(dt,'raw-switch','styles-text')
    assert '#target' in styles and '[Author]' in styles and '[lower rank]' in styles,styles[-2500:]
    shot(dt,'matched-target-rules')
    off=len(read());named(dt,'rules-switch');time.sleep(.35);shot(dt,'editable-rules');contrast_report(out/'editable-rules.png')
    x,y=rect('author-background-display',off);hover_off=len(read());xd('mousemove','--window',dt,x,y);wait(r'^DEVTOOLS_RULE_HOVER$',hover_off);assert 'DEVTOOLS_RULE_EDITOR_OPEN' not in read()[hover_off:];shot(dt,'rule-hover')
    edit_off=len(read());click(dt,x,y);wait(r'^DEVTOOLS_RULE_EDITOR_OPEN$',edit_off);time.sleep(.3)
    named(dt,'author-background-value',edit_off);key('ctrl+a');xd('type','rgb(99, 88, 77)')
    cancel_off=len(read());named(dt,'author-background-cancel');wait(r'^DEVTOOLS_RULE_EDITOR_CANCEL$',cancel_off);assert 'DEVTOOLS_EDIT_APPLIED' not in read()[edit_off:]
    time.sleep(.2);edit_off=len(read());key('Return');wait(r'^DEVTOOLS_RULE_EDITOR_OPEN$',edit_off);time.sleep(.3);named(dt,'author-background-value',edit_off);key('ctrl+a','ctrl+c');time.sleep(.15);assert clipboard().replace(' ','')=='rgb(12,34,56)';xd('type','rgb(80, 60, 40)')
    off=len(read());named(dt,'author-background-apply');wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off);assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(80,60,40)
    time.sleep(.3);named(dt,'author-background-display',off);time.sleep(.3);named(dt,'author-background-value');key('ctrl+a');xd('type','rgb(12, 34, 56)');off=len(read());named(dt,'author-background-apply');wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off);assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(12,34,56)
    shot(dt,'author-rule-restored')
    time.sleep(.3);off=len(read());named(dt,'author-background-disable');wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off);assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(10,20,30)
    time.sleep(.3);restore_off=len(read());named(dt,'author-background-apply',off);wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',restore_off);assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(12,34,56)
    off=len(read());named(dt,'inline-editor');time.sleep(.25);named(dt,'property',off);key('ctrl+a');xd('type','background-color')
    named(dt,'value');key('ctrl+a');xd('type','rgb(30, 90, 150)')
    off=len(read());named(dt,'apply');wait(r'^DEVTOOLS_EDIT_FRAME$',off);wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off)
    assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(30,90,150)
    shot(dt,'inline-edit')
    named(dt,'Network');time.sleep(.3);shot(dt,'network-overview');assert re.search(r'^DEVTOOLS_NETWORK_ROWS [2-9]\d*$',read(),re.M)
    # Network receives native keyboard focus on entry, often already selecting
    # the first row. Prove two real selection changes rather than requiring a
    # redundant signal from clicking an already-selected GtkListBoxRow.
    off=len(read());named(dt,'request-1');wait(r'^DEVTOOLS_NETWORK_SELECTED row=1$',off);time.sleep(.25);shot(dt,'network-stylesheet-details')
    named(dt,'request-detail',off);key('ctrl+a','ctrl+c');time.sleep(.15);details=clipboard()
    assert 'Resource: stylesheet' in details and 'Status: Failed' in details and 'Content type: unavailable' in details,details
    off=len(read());named(dt,'request-0');wait(r'^DEVTOOLS_NETWORK_SELECTED row=0$',off);time.sleep(.25);shot(dt,'network-details')
    named(dt,'request-detail',off);key('ctrl+a','ctrl+c');time.sleep(.15);details=clipboard()
    assert 'Method: GET' in details and 'Resource: document' in details and 'Status: 200' in details and 'Content type: text/html' in details and 'Redirected: no' in details and origin not in details,details
    network=copied(dt,'network-text-switch','network-text');assert 'GET  document  200' in network and 'stylesheet' in network and '| text/html | no' in network,network
    assert origin not in network and 'charset=' not in network,network
    shot(dt,'network')
    named(dt,'Performance');time.sleep(.3);shot(dt,'performance-overview');assert 'DEVTOOLS_PERFORMANCE_METRICS 5' in read()
    performance=copied(dt,'performance-text-switch','performance-text');assert re.search(r'QuickJS runtime used memory: [1-9]\d+ bytes',performance),performance
    shot(dt,'performance')
    off=len(read());named(dt,'dock');wait(r'^DEVTOOLS_DOCKED 1$',off);time.sleep(.3);shot(wid,'docked');shot('root','docked-screen')
    named(wid,'dock',off);wait(r'^DEVTOOLS_DOCKED 0$',off);dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt,'detached')
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid);key('ctrl+l');xd('type','--clearmodifiers',origin+'/second');key('Return');wait(r'^PAGE_TITLE Second page$')
    off=len(read());key('ctrl+shift+i');wait(r'^DEVTOOLS_VIEW tab=1 document=2 ',off);dt2=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt2,'reopened')
    # Real mutation fixture in the freshly navigated document: double-click
    # syntax tokens, edit attribute name/value, add/remove and safe replacement.
    dt2,node=inspect_editor(wid,2,dt2)
    before=dom_double(dt2,node,'value','id');dom_entry(dt2,'value','ed2',before)
    dom_apply(dt2,'attribute',(33,66,99),before);shot(dt2,'dom-id-edited')
    before=dom_double(dt2,node,'name','data-mode');dom_entry(dt2,'name','data-state',before)
    dom_apply(dt2,'attribute',(40,80,120),before);shot(dt2,'dom-name-edited')
    before=dom_double(dt2,node,'value','data-state');dom_entry(dt2,'value','two',before)
    shot(dt2,'dom-inline-editor');dom_apply(dt2,'attribute',(60,100,140),before)
    before=dom_add(dt2,node);dom_entry(dt2,'name','data-tone',before);dom_entry(dt2,'value','warm',before)
    dom_apply(dt2,'attribute',(70,120,70),before);shot(dt2,'dom-attribute-added')
    before=dom_double(dt2,node,'name','data-tone');dom_apply(dt2,'removeAttribute',(60,100,140),before,'dom-editor-remove')
    for attempted in ('onclick','src','data-token'):dom_denied(dt2,node,attempted)
    before=dom_double(dt2,node,'tag');dom_entry(dt2,'name','p',before)
    dom_apply(dt2,'rename',(110,65,35),before);shot(dt2,'dom-tag-renamed')
    dt2,pnode=inspect_editor(wid,2,dt2);assert pnode!=node
    before=dom_double(dt2,pnode,'tag');dom_entry(dt2,'name','div',before)
    dom_apply(dt2,'rename',(60,100,140),before)
    dt2,new_node=inspect_editor(wid,2,dt2);assert new_node!=node and new_node!=pnode
    before=dom_double(dt2,new_node,'name','data-state');dom_entry(dt2,'name','data-mode',before)
    dom_apply(dt2,'attribute',(33,66,99),before)
    before=dom_double(dt2,new_node,'value','data-mode');dom_entry(dt2,'value','one',before)
    dom_apply(dt2,'attribute',(33,66,99),before)
    before=dom_double(dt2,new_node,'value','id');dom_entry(dt2,'value','ed',before)
    dom_apply(dt2,'attribute',(22,44,66),before);shot(dt2,'dom-restored')
    before=len(read());dom_apply(dt2,'delete',(10,20,30),0,'dom-delete');shot(dt2,'dom-deleted')
    # The local mutation is not persisted or posted. Reload brings original DOM.
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid)
    off=len(read());key('ctrl+r');wait(r'^TAB_FRAME id=1 .*action=reload',off)
    dt2,reloaded=inspect_editor(wid,3);assert reloaded!=new_node or 'document=3' in read()[off:]
    shot(dt2,'dom-reload-original')
    (out/'report.json').write_text(json.dumps({'physicalSelection':True,'localAttributeEdit':True,'localTagReplaceAndRestore':True,'protectedAttributeRefusals':True,'localNodeDeleteReload':True,'continuousTree':True,'actualBreadcrumb':True,'actualTreeThemes':True,'widePaged':True,'deepTree':True,'longTextExpandedAndCopied':True,'networkSelected':True,'nativeStylesClipboard':True,'nativeConsoleClipboard':True,'documentGenerationChanged':True,'guestScriptNotEvaluated':True,'contextMenuHit':True,'inlineCssPixel':True,'realNetwork':True,'realRuntimeMemory':True,'dockDetach':True},indent=2)+'\n')
    print('LINUX_DEVTOOLS_NATIVE_OK')
finally:
    proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    wm.terminate();server.shutdown()
,before);time.sleep(.2)
try:
    wait(r'^TAB_FRAME id=1 .*action=navigate')
    wid=xd('search','--name','^Aurora — Inspect fixture$').splitlines()[-1];xd('windowactivate','--sync',wid)
    off=len(read());key('F12');m=wait(r'^DEVTOOLS_VIEW tab=1 document=1 node=(\d+) children=(\d+) styles=(\d+) console=(\d+)$',off)
    assert int(m[2])>0 and int(m[3])>100 and int(m[4])>0,m.groups()
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.4);shot(dt,'elements')
    root=int(m[1]);rows=tree_rows(off);body=next(uid for uid,depth,_,tag in rows if depth==1 and tag=='body')
    off,rows=tree_action(dt,'toggle-'+str(body),selected=root)
    retained=next(uid for uid,depth,_,tag in rows if depth==2 and tag=='h1')
    target=next(uid for uid,depth,_,tag in rows if depth==2 and tag=='div')
    assert any(uid==root for uid,_,_,_ in rows) and any(uid==retained for uid,_,_,_ in rows)
    off=reveal_tree(dt,'node-'+str(target),off)
    off,rows=tree_action(dt,'node-'+str(target),selected=target,offset=off)
    wait(r'^DEVTOOLS_HIGHLIGHT tab=1 bounds=280\.00,120\.00,200\.00,60\.00$',off)
    off,rows=tree_action(dt,'toggle-'+str(target),selected=target,offset=off)
    assert any(tag=='span' and depth==3 for _,depth,_,tag in rows) and any(tag=='#comment' and depth==3 for _,depth,_,tag in rows)
    span=next(uid for uid,depth,_,tag in rows if tag=='span' and depth==3)
    off=reveal_tree(dt,'toggle-'+str(span),off)
    off,rows=tree_action(dt,'toggle-'+str(span),selected=target,offset=off)
    txt=next(uid for uid,depth,_,tag in rows if tag=='#text' and depth==4)
    off=reveal_tree(dt,'node-'+str(txt),off)
    off,rows=tree_action(dt,'node-'+str(txt),selected=txt,offset=off)
    assert any(uid==target and depth==2 for uid,depth,_,_ in rows)
    off,rows=tree_action(dt,'crumb-'+str(target),selected=target,offset=off)
    time.sleep(.25);shot(dt,'elements-expanded-dark')
    dark=tree_palette(out/'elements-expanded-dark.png',False)
    off=len(read());named(dt,'tree-theme');wait(r'^DEVTOOLS_TREE_THEME light$',off);wait(r'^DEVTOOLS_VIEW tab=1 document=1 ',off);time.sleep(.3);shot(dt,'elements-expanded-light')
    light=tree_palette(out/'elements-expanded-light.png',True)
    (out/'tree-contrast.json').write_text(json.dumps({'dark':dark,'light':light},indent=2)+'\n')
    off=len(read());named(dt,'tree-theme');wait(r'^DEVTOOLS_TREE_THEME dark$',off);wait(r'^DEVTOOLS_VIEW tab=1 document=1 ',off);time.sleep(.2)
    off=reveal_tree(dt,'toggle-'+str(target),off)
    off,rows=tree_action(dt,'toggle-'+str(target),selected=target,offset=off)
    assert not any(uid==span for uid,_,_,_ in rows)
    off,rows=tree_action(dt,'crumb-'+str(body),selected=body,offset=off)
    assert any(uid==root for uid,_,_,_ in rows) and any(uid==retained for uid,_,_,_ in rows)
    wideid=next(uid for uid,depth,_,tag in rows if depth==2 and tag=='aside')
    off=reveal_tree(dt,'toggle-'+str(wideid),off)
    off,rows=tree_action(dt,'toggle-'+str(wideid),selected=body,offset=off)
    assert sum(tag=='i' and depth==3 for _,depth,_,tag in rows)==64
    off=reveal_tree(dt,'page-'+str(wideid)+'-64',off)
    off,rows=tree_action(dt,'page-'+str(wideid)+'-64',selected=wideid,offset=off)
    assert sum(tag=='i' and depth==3 for _,depth,_,tag in rows)==8 and any(uid==root for uid,_,_,_ in rows)
    time.sleep(.2);shot(dt,'elements-wide-paged')
    off=reveal_tree(dt,'toggle-'+str(wideid),off)
    off,rows=tree_action(dt,'toggle-'+str(wideid),selected=wideid,offset=off)
    deepid=next(uid for uid,depth,_,tag in rows if depth==2 and tag=='section')
    for depth in range(2,14):
        off=reveal_tree(dt,'toggle-'+str(deepid),off)
        off,rows=tree_action(dt,'toggle-'+str(deepid),selected=wideid,offset=off)
        deepid=next(uid for uid,d,_,tag in rows if d==depth+1 and tag=='section')
    off=reveal_tree(dt,'node-'+str(deepid),off)
    off,rows=tree_action(dt,'node-'+str(deepid),selected=deepid,offset=off)
    assert any(uid==root for uid,_,_,_ in rows) and any(uid==retained for uid,_,_,_ in rows)
    time.sleep(.2);shot(dt,'elements-deep')
    off=reveal_tree(dt,'toggle-'+str(deepid),off)
    off,rows=tree_action(dt,'toggle-'+str(deepid),selected=deepid,offset=off)
    small=next(uid for uid,d,_,tag in rows if d==15 and tag=='small')
    off=reveal_tree(dt,'toggle-'+str(small),off)
    off,rows=tree_action(dt,'toggle-'+str(small),selected=deepid,offset=off)
    long_id=next(uid for uid,d,_,tag in rows if d==16 and tag=='#text')
    off=reveal_tree(dt,'node-'+str(long_id),off)
    off,rows=tree_action(dt,'node-'+str(long_id),selected=long_id,offset=off)
    shot(dt,'elements-long-compact')
    expand_off=len(read());named(dt,'node-text-expander',off);time.sleep(.25)
    named(dt,'node-text',expand_off);key('ctrl+a','ctrl+c');time.sleep(.15)
    raw=clipboard();assert 'Deep text sample and <escaped> characters;' in raw and 'long node text' in raw and len(raw)<=512,raw
    shot(dt,'elements-long-expanded')
    # The text expander must not consume the tree's viewport for the next target.
    close_off=len(read());named(dt,'node-text-expander',expand_off);time.sleep(.25)
    off=reveal_tree(dt,'node-'+str(root),close_off)
    before=len(read());named(dt,'node-'+str(root),off);mm=wait(r'^DEVTOOLS_VIEW tab=1 document=1 node=(\d+) children=(\d+) styles=(\d+) console=(\d+)$',before)
    assert int(mm[1])==root;shot(dt,'selected-child')
    named(dt,'Styles');time.sleep(.3);styles=copied(dt,'raw-switch','styles-text');shot(dt,'styles')
    assert 'Matched rules' in styles,styles[:200]
    computed=copied(dt,'computed-switch','computed-text');assert 'color:' in computed,computed[:200]
    shot(dt,'computed')
    # Reset the nested notebook by closing and reopening below.
    console=copied(dt,'Console','console-text');shot(dt,'console')
    assert 'deshabilitado' in console or 'no se pudo cargar' in console,console[:200]
    assert 'must not execute' not in console
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid)
    off=len(read());click(wid,80,215);key('ctrl+a');wait(r'^TAB_FRAME id=1 .*action=select-all',off)
    off=len(read());xd('mousemove','--window',wid,80,215,'click',3);wait(r'^WEB_CONTEXT_READY editable=1 selected=1 link=0$',off);shot('root','context-selected')
    menu_click(wid,'copy',off);wait(r'^WEB_CONTEXT_ACTION copy$',off);wait(r'^WEB_CONTEXT_COPY bytes=16$',off);assert clipboard()=='actual selection'
    off=len(read());xd('mousemove','--window',wid,70,275,'click',3);wait(r'^WEB_CONTEXT_READY editable=0 selected=0 link=1$',off);shot('root','context-link')
    menu_click(wid,'link-copy',off);wait(r'^WEB_CONTEXT_ACTION link-copy$',off);assert clipboard()==origin+'/second'
    off=len(read());click(wid,80,325);key('ctrl+a');wait(r'^TAB_FRAME id=1 .*action=select-all',off)
    off=len(read());xd('mousemove','--window',wid,80,325,'click',3);wait(r'^WEB_CONTEXT_READY editable=1 selected=0 link=0$',off);wait(r'^CONTEXT_CONTROL select ',off)
    assert 'CONTEXT_CONTROL copy ' not in read()[off:] and 'CONTEXT_CONTROL search-selection ' not in read()[off:]
    key('Escape');wait(r'^WEB_CONTEXT_CLOSED',off);assert clipboard()==origin+'/second'
    # Physical right click; the context action receives real native focus.
    off=len(read());xd('mousemove','--window',wid,450,155,'click',3);wait(r'^WEB_CONTEXT_MENU tab=1 ',off);wait(r'^WEB_CONTEXT_READY editable=0 selected=0 link=0$',off);time.sleep(.2);shot('root','context-menu');menu_click(wid,'inspect',off)
    wait(r'^DEVTOOLS_HIGHLIGHT tab=1 bounds=280\.00,120\.00,200\.00,60\.00$',off)
    dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];xd('windowactivate','--sync',dt);time.sleep(.25);shot(dt,'context-inspected');shot('root','context-page-and-panel')
    named(dt,'Styles');time.sleep(.3);styles=copied(dt,'raw-switch','styles-text')
    assert '#target' in styles and '[Author]' in styles and '[lower rank]' in styles,styles[-2500:]
    shot(dt,'matched-target-rules')
    off=len(read());named(dt,'rules-switch');time.sleep(.35);shot(dt,'editable-rules');contrast_report(out/'editable-rules.png')
    x,y=rect('author-background-display',off);hover_off=len(read());xd('mousemove','--window',dt,x,y);wait(r'^DEVTOOLS_RULE_HOVER$',hover_off);assert 'DEVTOOLS_RULE_EDITOR_OPEN' not in read()[hover_off:];shot(dt,'rule-hover')
    edit_off=len(read());click(dt,x,y);wait(r'^DEVTOOLS_RULE_EDITOR_OPEN$',edit_off);time.sleep(.3)
    named(dt,'author-background-value',edit_off);key('ctrl+a');xd('type','rgb(99, 88, 77)')
    cancel_off=len(read());named(dt,'author-background-cancel');wait(r'^DEVTOOLS_RULE_EDITOR_CANCEL$',cancel_off);assert 'DEVTOOLS_EDIT_APPLIED' not in read()[edit_off:]
    time.sleep(.2);edit_off=len(read());key('Return');wait(r'^DEVTOOLS_RULE_EDITOR_OPEN$',edit_off);time.sleep(.3);named(dt,'author-background-value',edit_off);key('ctrl+a','ctrl+c');time.sleep(.15);assert clipboard().replace(' ','')=='rgb(12,34,56)';xd('type','rgb(80, 60, 40)')
    off=len(read());named(dt,'author-background-apply');wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off);assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(80,60,40)
    time.sleep(.3);named(dt,'author-background-display',off);time.sleep(.3);named(dt,'author-background-value');key('ctrl+a');xd('type','rgb(12, 34, 56)');off=len(read());named(dt,'author-background-apply');wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off);assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(12,34,56)
    shot(dt,'author-rule-restored')
    time.sleep(.3);off=len(read());named(dt,'author-background-disable');wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off);assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(10,20,30)
    time.sleep(.3);restore_off=len(read());named(dt,'author-background-apply',off);wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',restore_off);assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(12,34,56)
    off=len(read());named(dt,'inline-editor');time.sleep(.25);named(dt,'property',off);key('ctrl+a');xd('type','background-color')
    named(dt,'value');key('ctrl+a');xd('type','rgb(30, 90, 150)')
    off=len(read());named(dt,'apply');wait(r'^DEVTOOLS_EDIT_FRAME$',off);wait(r'^DEVTOOLS_EDIT_APPLIED tab=1$',off)
    assert Image.open(out/'devtools-edit.png').convert('RGB').getpixel((450,155))==(30,90,150)
    shot(dt,'inline-edit')
    named(dt,'Network');time.sleep(.3);shot(dt,'network-overview');assert re.search(r'^DEVTOOLS_NETWORK_ROWS [2-9]\d*$',read(),re.M)
    # Network receives native keyboard focus on entry, often already selecting
    # the first row. Prove two real selection changes rather than requiring a
    # redundant signal from clicking an already-selected GtkListBoxRow.
    off=len(read());named(dt,'request-1');wait(r'^DEVTOOLS_NETWORK_SELECTED row=1$',off);time.sleep(.25);shot(dt,'network-stylesheet-details')
    named(dt,'request-detail',off);key('ctrl+a','ctrl+c');time.sleep(.15);details=clipboard()
    assert 'Resource: stylesheet' in details and 'Status: Failed' in details and 'Content type: unavailable' in details,details
    off=len(read());named(dt,'request-0');wait(r'^DEVTOOLS_NETWORK_SELECTED row=0$',off);time.sleep(.25);shot(dt,'network-details')
    named(dt,'request-detail',off);key('ctrl+a','ctrl+c');time.sleep(.15);details=clipboard()
    assert 'Method: GET' in details and 'Resource: document' in details and 'Status: 200' in details and 'Content type: text/html' in details and 'Redirected: no' in details and origin not in details,details
    network=copied(dt,'network-text-switch','network-text');assert 'GET  document  200' in network and 'stylesheet' in network and '| text/html | no' in network,network
    assert origin not in network and 'charset=' not in network,network
    shot(dt,'network')
    named(dt,'Performance');time.sleep(.3);shot(dt,'performance-overview');assert 'DEVTOOLS_PERFORMANCE_METRICS 5' in read()
    performance=copied(dt,'performance-text-switch','performance-text');assert re.search(r'QuickJS runtime used memory: [1-9]\d+ bytes',performance),performance
    shot(dt,'performance')
    off=len(read());named(dt,'dock');wait(r'^DEVTOOLS_DOCKED 1$',off);time.sleep(.3);shot(wid,'docked');shot('root','docked-screen')
    named(wid,'dock',off);wait(r'^DEVTOOLS_DOCKED 0$',off);dt=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt,'detached')
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid);key('ctrl+l');xd('type','--clearmodifiers',origin+'/second');key('Return');wait(r'^PAGE_TITLE Second page$')
    off=len(read());key('ctrl+shift+i');wait(r'^DEVTOOLS_VIEW tab=1 document=2 ',off);dt2=xd('search','--name','^Aurora DevTools$').splitlines()[-1];shot(dt2,'reopened')
    # Real mutation fixture in the freshly navigated document: double-click
    # syntax tokens, edit attribute name/value, add/remove and safe replacement.
    dt2,node=inspect_editor(wid,2,dt2)
    before=dom_double(dt2,node,'value','id');dom_entry(dt2,'value','ed2',before)
    dom_apply(dt2,'attribute',(33,66,99),before);shot(dt2,'dom-id-edited')
    before=dom_double(dt2,node,'name','data-mode');dom_entry(dt2,'name','data-state',before)
    dom_apply(dt2,'attribute',(40,80,120),before);shot(dt2,'dom-name-edited')
    before=dom_double(dt2,node,'value','data-state');dom_entry(dt2,'value','two',before)
    shot(dt2,'dom-inline-editor');dom_apply(dt2,'attribute',(60,100,140),before)
    before=dom_add(dt2,node);dom_entry(dt2,'name','data-tone',before);dom_entry(dt2,'value','warm',before)
    dom_apply(dt2,'attribute',(70,120,70),before);shot(dt2,'dom-attribute-added')
    before=dom_double(dt2,node,'name','data-tone');dom_apply(dt2,'removeAttribute',(60,100,140),before,'dom-editor-remove')
    for attempted in ('onclick','src','data-token'):dom_denied(dt2,node,attempted)
    before=dom_double(dt2,node,'tag');dom_entry(dt2,'name','p',before)
    dom_apply(dt2,'rename',(110,65,35),before);shot(dt2,'dom-tag-renamed')
    dt2,pnode=inspect_editor(wid,2,dt2);assert pnode!=node
    before=dom_double(dt2,pnode,'tag');dom_entry(dt2,'name','div',before)
    dom_apply(dt2,'rename',(60,100,140),before)
    dt2,new_node=inspect_editor(wid,2,dt2);assert new_node!=node and new_node!=pnode
    before=dom_double(dt2,new_node,'name','data-state');dom_entry(dt2,'name','data-mode',before)
    dom_apply(dt2,'attribute',(33,66,99),before)
    before=dom_double(dt2,new_node,'value','data-mode');dom_entry(dt2,'value','one',before)
    dom_apply(dt2,'attribute',(33,66,99),before)
    before=dom_double(dt2,new_node,'value','id');dom_entry(dt2,'value','ed',before)
    dom_apply(dt2,'attribute',(22,44,66),before);shot(dt2,'dom-restored')
    before=len(read());dom_apply(dt2,'delete',(10,20,30),0,'dom-delete');shot(dt2,'dom-deleted')
    # The local mutation is not persisted or posted. Reload brings original DOM.
    key('alt+F4');time.sleep(.25);xd('windowactivate','--sync',wid)
    off=len(read());key('ctrl+r');wait(r'^TAB_FRAME id=1 .*action=reload',off)
    dt2,reloaded=inspect_editor(wid,3);assert reloaded!=new_node or 'document=3' in read()[off:]
    shot(dt2,'dom-reload-original')
    (out/'report.json').write_text(json.dumps({'physicalSelection':True,'localAttributeEdit':True,'localTagReplaceAndRestore':True,'protectedAttributeRefusals':True,'localNodeDeleteReload':True,'continuousTree':True,'actualBreadcrumb':True,'actualTreeThemes':True,'widePaged':True,'deepTree':True,'longTextExpandedAndCopied':True,'networkSelected':True,'nativeStylesClipboard':True,'nativeConsoleClipboard':True,'documentGenerationChanged':True,'guestScriptNotEvaluated':True,'contextMenuHit':True,'inlineCssPixel':True,'realNetwork':True,'realRuntimeMemory':True,'dockDetach':True},indent=2)+'\n')
    print('LINUX_DEVTOOLS_NATIVE_OK')
finally:
    proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    wm.terminate();server.shutdown()
