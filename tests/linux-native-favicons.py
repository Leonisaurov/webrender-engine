#!/usr/bin/env python3
"""Actual native GTK/Cairo rendering of original icon fixtures; loopback only."""
import io,json,os,re,struct,subprocess,sys,threading
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from PIL import Image
binary,bundle,out=map(Path,sys.argv[1:4]);binary=binary.resolve();bundle=bundle.resolve();out.mkdir(parents=True,exist_ok=True)
mode=sys.argv[4];assert mode in ('baseline','candidate')
BG=(20,33,61)
resources={};seen=[];lock=threading.Lock()
def png(w,h,rgba):
    b=io.BytesIO();Image.new('RGBA',(w,h),rgba).save(b,'PNG');return b.getvalue()
def ico(frames):
    # (width,height,depth,palette count,original PNG or DIB).
    entries=[];payload=[];offset=6+16*len(frames)
    for w,h,bpp,colors,data in frames:
        entries.append(struct.pack('<BBBBHHII',w%256,h%256,colors%256,0,1,bpp,len(data),offset));payload.append(data);offset+=len(data)
    return struct.pack('<HHH',0,1,len(frames))+b''.join(entries+payload)
def dib(w,h,bpp,rgb,transparent=False):
    max_colors=(1<<bpp) if bpp<=8 else 0
    # Full palette plus row padding; valid Windows BITMAPINFOHEADER ICO payload.
    palette=b''.join(bytes((rgb[2],rgb[1],rgb[0],0)) if i==1 else b'\x00'*4 for i in range(max_colors))
    xor_stride=((w*bpp+31)//32)*4;and_stride=((w+31)//32)*4
    xor=bytearray();mask=bytearray()
    for y in reversed(range(h)):
        row=bytearray(xor_stride);and_row=bytearray(and_stride)
        for x in range(w):
            alpha=0 if transparent and x<4 and y<4 else 255
            if not alpha:and_row[x//8]|=0x80>>(x%8)
            if bpp==32:row[x*4:x*4+4]=bytes((rgb[2],rgb[1],rgb[0],alpha))
            elif bpp==24:row[x*3:x*3+3]=bytes((rgb[2],rgb[1],rgb[0]))
            elif bpp==8:row[x]=1
            elif bpp==4:row[x//2]|=1<<(4 if x%2==0 else 0)
            elif bpp==1 and alpha:row[x//8]|=0x80>>(x%8)
        xor.extend(row);mask.extend(and_row)
    header=struct.pack('<IiiHHIIiiII',40,w,h*2,1,bpp,0,len(xor),0,0,max_colors,0)
    return header+palette+xor+mask,max_colors
def add(path,mime,data):
    resources[path]=(mime,data);return path
colors=[(204,40,20),(21,180,55),(40,72,220),(185,50,190),(206,145,28)]
for i,color in enumerate(colors):add('/small%d.png'%i,'image/png',png(16,16,(*color,255)))
pngcolor=(45,220,180);pngico=ico([(16,16,32,0,png(16,16,(*pngcolor,255)))])
add('/embedded','application/octet-stream',pngico);add('/duplicate.ico','image/x-icon',pngico)
dibcolors={1:(229,90,42),4:(44,180,205),8:(180,56,133),24:(85,140,20),32:(15,136,220)}
for bpp,color in dibcolors.items():
    data,count=dib(16,16,bpp,color,bpp in (1,32))
    add('/dib%d.ico'%bpp,'image/vnd.microsoft.icon',ico([(16,16,bpp,count,data)]))
multi=(80,45,190)
add('/multi.ico','image/x-icon',ico([(16,16,32,0,png(16,16,(255,0,0,255))),(32,32,32,0,png(32,32,(*multi,255)))]))
svgcolor=(160,85,20)
add('/view.svg','image/svg+xml',b'<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#a05514"/></svg>')
bad=bytearray(pngico);struct.pack_into('<I',bad,18,0xfffffff0);add('/invalid-offset.ico','image/x-icon',bytes(bad))
truncdata,count=dib(16,16,32,dibcolors[32]);add('/truncated.ico','image/x-icon',ico([(16,16,32,count,truncdata[:60])]))
add('/oversize-ico.ico','image/x-icon',ico([(16,16,32,0,png(1024,1024,(255,0,0,255)))]))
add('/forbidden.png','image/png',png(16,16,(255,0,0,255)))
for path,dim,color in [('/big1.png',1024,(230,80,40)),('/big2.png',1024,(25,190,60)),('/big3.png',1023,(80,50,230)),('/too-many.png',64,(255,10,30))]:
    add(path,'image/png',png(dim,dim,(*color,255)))
add('/big.svg','image/svg+xml',b'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="#575dad"/></svg>')
add('/too-many.svg','image/svg+xml',b'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#f08f20"/></svg>')
pages={}
class Server(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        with lock:seen.append((self.server.label,self.path))
        if self.path=='/redirect-ico':
            self.send_response(302);self.send_header('Location',cdn+'/embedded');self.end_headers();return
        if self.path=='/unsafe':
            self.send_response(302);self.send_header('Location','file:///nonexistent/aurora-icon-policy-negative');self.end_headers();return
        if self.path=='/credential-redirect':
            self.send_response(302);self.send_header('Location','http://blocked@127.0.0.1:%d/forbidden.png'%cdn_server.server_port);self.end_headers();return
        entry=resources.get(self.path)
        if self.path in pages:entry=('text/html; charset=utf-8',pages[self.path].encode())
        if not entry:self.send_error(404);return
        mime,data=entry;self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(data)));self.end_headers()
        try:self.wfile.write(data)
        except (BrokenPipeError,ConnectionResetError):pass
def server(label):
    s=ThreadingHTTPServer(('127.0.0.1',0),Server);s.label=label;threading.Thread(target=s.serve_forever,daemon=True).start();return s,'http://127.0.0.1:%d'%s.server_port
main_server,base=server('document');cdn_server,cdn=server('cdn')
# favicon-style explicit-size inline img elements; six cross-origin images
# via protocol-relative URLs and a redirect; no Access-Control-Allow-Origin.
icons=[('png%d'%i,'/small%d.png'%i,color,False)for i,color in enumerate(colors)]
icons += [('pngico','/redirect-ico',pngcolor,False),('duplicate','//127.0.0.1:%d/duplicate.ico'%cdn_server.server_port,pngcolor,False)]
icons += [('dib%d'%bpp,'//127.0.0.1:%d/dib%d.ico'%(cdn_server.server_port,bpp),color,False)for bpp,color in dibcolors.items()]
icons += [('multi','/multi.ico',multi,False),('svg','/view.svg',svgcolor,True),('invalid','/invalid-offset.ico',BG,True),('truncated','/truncated.ico',BG,True),('oversize','/oversize-ico.ico',BG,True),('unsafe','/unsafe',BG,True),('credentials','/credential-redirect',BG,True)]
budget=[('big1','/big1.png',(230,80,40),True),('big2','/big2.png',(25,190,60),True),('bigsvg','/big.svg',(87,93,173),True),('smallico','/embedded',pngcolor,True),('big3','/big3.png',(80,50,230),True),('excesspng','/too-many.png',BG,True),('excesssvg','/too-many.svg',BG,True)]
def markup(items):
    parts=['<!doctype html><title>Native original icon fixtures</title><style>html,body{margin:0;background:#14213d}img,div{position:absolute;width:32px;height:32px;background-repeat:no-repeat;background-size:32px 32px}</style>']
    for i,(name,url,color,is_background) in enumerate(items):
        x=8+(i%9)*44;y=8+(i//9)*44;style='left:%dpx;top:%dpx'%(x,y)
        parts.append('<div id="%s" style="%s;background-image:url(%s)"></div>'%(name,style,url) if is_background else '<img id="%s" src="%s" style="%s" alt="">'%(name,url,style))
    return ''.join(parts)
png_only=icons[:5];ico_only=[icons[5],icons[11],icons[0]]
pages['/icons']=markup(icons);pages['/budget']=markup(budget);pages['/png-only']=markup(png_only);pages['/ico-only']=markup(ico_only)
def run(path,items):
    dest=out/path[1:];dest.mkdir(exist_ok=True);start=len(seen)
    proc=subprocess.run([str(binary),str(bundle),base+path,str(dest),'--smoke','--no-update-check'],stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,timeout=40)
    (dest/'browser.log').write_text(proc.stdout);assert proc.returncode==0,proc.stdout
    frames=re.findall(r'^FRAME (\d+) action=(\w+) url=(\S+) size=(\d+)x(\d+) commands=(\d+) requests=(\d+) images=(\d+) history=(\d+)/(\d+) ms=(\d+) input=(.*)$',proc.stdout,re.M)
    assert frames,proc.stdout;f=frames[-1];im=Image.open(dest/('frame-%03d.png'%int(f[0]))).convert('RGB')
    # Wayland may negotiate a smaller content viewport than X11; use the
    # actual reported native canvas geometry, not an assumed outer-window size.
    assert im.size==(int(f[3]),int(f[4])) and im.width>=400 and im.height>=120,(f,im.size)
    backend=os.environ.get('GDK_BACKEND')
    if backend=='x11':assert im.size==(640,400),im.size
    if backend in ('x11','wayland'):
        name='GdkX11Display' if backend=='x11' else 'GdkWaylandDisplay'
        assert 'GTK_NATIVE_DRAW backend='+name in proc.stdout and 'GTK_WIDGET_CAPTURE backend='+name in proc.stdout,proc.stdout
    probes={}
    for i,(name,url,color,is_background) in enumerate(items):
        x=8+(i%9)*44;y=8+(i//9)*44
        center=im.getpixel((x+16,y+16));corner=im.getpixel((x+3,y+3));probes[name]={'center':center,'corner':corner,'expected':color,'matches':center==color}
    requests=seen[start:]
    report={'frame':f,'probes':probes,'requests':requests,'imageCount':int(f[7]),'nativeWidget':(dest/'gtk-widget.png').exists()}
    assert report['nativeWidget'],proc.stdout
    (dest/'result.json').write_text(json.dumps(report,indent=2)+'\n')
    print('NATIVE_ICON_CASE',path,json.dumps(report),flush=True)
    return report
try:
    png_result=run('/png-only',png_only);ppr=png_result['probes']
    assert all(ppr['png%d'%i]['matches'] for i in range(4)),ppr
    ico_result=run('/ico-only',ico_only);ipr=ico_result['probes'];assert ipr['png0']['matches'],ipr
    if mode=='baseline':
        assert not ppr['png4']['matches'] and png_result['imageCount']==4,png_result
        assert not ipr['pngico']['matches'] and not ipr['dib32']['matches'] and ico_result['imageCount']==1,ico_result
    else:
        assert all(p['matches'] for p in ppr.values()) and png_result['imageCount']==5,png_result
        assert all(p['matches'] for p in ipr.values()) and ico_result['imageCount']==3,ico_result
    initial=run('/icons',icons);pr=initial['probes']
    if mode=='candidate' and '--reference' in sys.argv[5:]:
        subprocess.run(['node',str(Path(__file__).with_name('linux-native-favicon-reference.mjs')),base+'/icons',str(out/'reference')],check=True,timeout=45)
        independent=json.loads((out/'reference'/'chromium-reference.json').read_text())
        assert len(independent['probes'])==13,independent
        for name,probe in independent['probes'].items():
            assert tuple(probe['center'])==pr[name]['center'] and tuple(probe['corner'])==pr[name]['corner'],(name,probe,pr[name])
    assert ['cdn','/embedded'] in list(map(list,initial['requests'])) and ['cdn','/dib32.ico'] in list(map(list,initial['requests'])),initial
    assert ('cdn','/forbidden.png') not in initial['requests'],initial
    if mode=='baseline':
        assert not pr['pngico']['matches'] and not pr['dib32']['matches'],pr
        assert initial['imageCount']==4,initial
    else:
        assert all(p['matches'] for p in pr.values()),pr
        assert pr['dib32']['corner']==BG and pr['dib1']['corner']==BG,pr
        # 5 PNGs + PNG ICO (duplicate bytes share id) + 5 DIB + multi + SVG =13.
        assert initial['imageCount']==13,initial
    limit=run('/budget',budget);pr=limit['probes']
    if mode=='candidate':
        assert all(p['matches'] for p in pr.values()),pr
        assert limit['imageCount']==5,limit
        assert all(('document',path) in limit['requests'] for path in ['/big1.png','/big2.png','/big.svg','/embedded','/big3.png','/too-many.png','/too-many.svg']),limit
    # Candidate memory admission: 3*1024^2 + 16^2 + 1023^2 = 4,192,513
    # decoded pixels, below old 4,194,304 cap; each later 64^2 fails.
    report={'mode':mode,'pngOnly':png_result,'icoOnly':ico_result,'icons':initial,'budget':limit,'decodedAdmittedPixelsExpected':4192513,'decodedCeiling':4194304}
    (out/'favicon-results.json').write_text(json.dumps(report,indent=2)+'\n')
    print('NATIVE_ICON_QUALIFICATION_'+mode.upper(),json.dumps(report),flush=True)
finally:
    main_server.shutdown();cdn_server.shutdown()
