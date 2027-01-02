from pathlib import Path
import hashlib,json,struct,sys
root=Path(sys.argv[1]);data=(root/"fixture.mp4").read_bytes()
at=0;moofs=[]
while at<len(data):
    size,typ=struct.unpack_from(">I4s",data,at)
    assert size>=8 and at+size<=len(data)
    if typ==b"moof":moofs.append(at)
    at+=size
assert at==len(data) and len(moofs)>=2
starts=moofs[:3];ends=starts[1:]+[len(data)]
parts=[("fragment-init.mp4",data[:starts[0]])]+[(f"fragment-{i}.m4s",data[x:y]) for i,(x,y) in enumerate(zip(starts,ends))]
assert b"".join(v for _,v in parts)==data
manifest=[]
for name,v in parts:
    (root/name).write_bytes(v);manifest.append({"sha256":hashlib.sha256(v).hexdigest(),"bytes":len(v)})
(root/"fragment-manifest.json").write_text(json.dumps(manifest,separators=(",",":"))+"\n")
print(json.dumps(manifest))
