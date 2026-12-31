#!/usr/bin/env python3
"""Red-on-white exact/tolerance difference from actual matched viewport PNGs."""
import hashlib,json,sys
from pathlib import Path
from PIL import Image,ImageChops

def compare(native,reference,out):
    native,reference,out=map(Path,(native,reference,out))
    a=Image.open(native).convert("RGB");b=Image.open(reference).convert("RGB")
    if a.size!=b.size:raise ValueError(f"unmatched viewport sizes {a.size} and {b.size}")
    d=ImageChops.difference(a,b);n=a.width*a.height
    pixels=list(d.getdata());maxdelta=[max(p) for p in pixels]
    out.mkdir(parents=True,exist_ok=True)
    thresholds={}
    for threshold in (0,8,16):
        count=sum(v>threshold for v in maxdelta)
        thresholds[str(threshold)]={"mismatchedPixels":count,"percent":100*count/n}
        if threshold in (0,16):
            diff=Image.new("RGB",a.size);diff.putdata([(220,0,0) if v>threshold else (255,255,255) for v in maxdelta])
            diff.save(out/f"home-difference-gt{threshold}.png")
    report={"size":list(a.size),"pixels":n,"thresholds":thresholds,"meanAbsoluteRGBChannelDelta":sum(sum(v) for v in pixels)/(3*n),
      "nativePNG":native.name,"referencePNG":reference.name,"nativeSHA256":hashlib.sha256(native.read_bytes()).hexdigest(),"referenceSHA256":hashlib.sha256(reference.read_bytes()).hexdigest(),
      "method":"No content alignment, no GTK chrome, absolute RGB channel difference; pixel red if max channel delta exceeds threshold, white otherwise. External live responses may differ; observation is not a deterministic regression gate."}
    (out/"home-difference.json").write_text(json.dumps(report,indent=2)+"\n");return report

if __name__=="__main__":
    print(json.dumps(compare(*sys.argv[1:4])))
