import http.server,json,pathlib,re,subprocess,sys,tempfile,threading
binary,bundle,out=sys.argv[1:]
dest=pathlib.Path(out);dest.mkdir(parents=True,exist_ok=True)
def make(n,rules):
 css=['html,body{margin:0}.item{display:block;height:10px;width:160px;background:#8cc}']
 for j in range(rules):
  k=j%41
  choices=['.item[data-k="'+str(k)+'"]','.group > .item[data-k="'+str(k)+'"]:not(.skip)','.item.row[data-k="'+str(k)+'"]::before','.item:is([data-k="'+str(k)+'"],.never)', '.group .item.row[data-k="'+str(k)+'"]::after']
  css.append(choices[j%len(choices)]+'{background-color:rgb('+str(j%251)+',33,55);padding-left:'+str(j%4)+'px'+(';content:""' if j%len(choices) in [2,4] else '')+'}')
 body='<main class="group">'+''.join('<div class="item row" data-k="'+str(i%41)+'"></div>' for i in range(n))+'</main>'
 return ('<!doctype html><title>Matcher charge profile</title><style>'+''.join(css)+'</style>'+body).encode()
fixtures={'small':make(40,120),'medium':make(120,300),'large':make(240,600)}
class Handler(http.server.BaseHTTPRequestHandler):
 def do_GET(self):
  d=fixtures.get(self.path.strip('/'),fixtures['small']);self.send_response(200);self.send_header('Content-Type','text/html');self.send_header('Content-Length',str(len(d)));self.end_headers();self.wfile.write(d)
 def log_message(self,*a):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
results=[]
try:
 for key in fixtures:
  with tempfile.TemporaryDirectory(prefix='aurora-matcher-profile-') as tmp:
   p=subprocess.run([binary,bundle,f'http://127.0.0.1:{server.server_port}/{key}','--no-update-check','--smoke','--evidence-dir',tmp],capture_output=True,text=True,timeout=40)
   log=p.stdout+p.stderr
   f=re.search(r'FRAME \d+ action=navigate .*?commands=(\d+).*? ms=(\d+)',log)
   profile=re.search(r'^MATCHER_PROFILE ([^\n]+)$',log,re.M)
   assert f and profile and p.returncode==0,log[-1000:]
   counts={k:int(v) for k,v in re.findall(r'([A-Za-z]+)=(-?\d+)',profile.group(1))}
   assert counts['chargeCalls']==counts['defaultUnit']+counts['normalizedOther']
   assert counts['matchForStyle']>0 and counts['multiRightmost']>0 and counts['pseudoRightmost']>0
   row=dict(fixture=key,commands=int(f.group(1)),ms=int(f.group(2)),counts=counts)
   results.append(row);print('MATCHER_CONTROLLED_PROFILE',json.dumps(row,sort_keys=True),flush=True)
 (dest/'matcher-profile.json').write_text(json.dumps(results,indent=2))
finally:server.shutdown()
