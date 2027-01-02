#!/usr/bin/env python3
"""Safely unpack exactly the official Pages tar and extract one native archive."""
import argparse,hashlib,os,pathlib,tarfile,zipfile,io,re
ap=argparse.ArgumentParser();ap.add_argument("mode",choices=["pages","package"]);ap.add_argument("archive");ap.add_argument("output");ap.add_argument("digest");ap.add_argument("--name");a=ap.parse_args()
def sha(p):
 h=hashlib.sha256()
 with open(p,"rb") as f:
  for b in iter(lambda:f.read(1024*1024),b""):h.update(b)
 return h.hexdigest()
assert sha(a.archive)==a.digest,"artifact ZIP checksum differs"
out=pathlib.Path(a.output)
with zipfile.ZipFile(a.archive) as z:
 if a.mode=="package":
  names=[n for n in z.namelist() if pathlib.PurePosixPath(n).name==a.name]
  assert len(names)==1,"exact release package absent or ambiguous"
  info=z.getinfo(names[0]);assert 0<info.file_size<=50*1024*1024
  out.write_bytes(z.read(info))
 else:
  names=[n for n in z.infolist() if not n.is_dir()]
  assert len(names)==1 and names[0].filename=="artifact.tar","unexpected Pages ZIP structure"
  assert 0<names[0].file_size<=512*1024*1024
  out.mkdir(parents=True,exist_ok=False)
  seen=set();total=0
  with z.open(names[0]) as raw,tarfile.open(fileobj=raw,mode="r|*") as t:
   for member in t:
    p=pathlib.PurePosixPath(member.name)
    assert not p.is_absolute() and ".." not in p.parts,"unsafe member path"
    if str(p)==".":assert member.isdir();continue
    assert str(p) not in seen,"duplicate member"
    seen.add(str(p));assert len(seen)<=10000
    dest=out.joinpath(*p.parts)
    if member.isdir():dest.mkdir(parents=True,exist_ok=True)
    else:
     assert member.isfile() and not member.issym() and not member.islnk(),"unsupported archive member"
     total+=member.size;assert total<=512*1024*1024
     dest.parent.mkdir(parents=True,exist_ok=True)
     with t.extractfile(member) as src,open(dest,"xb") as dst:
      for b in iter(lambda:src.read(1024*1024),b""):dst.write(b)
  assert (out/"index.html").is_file() and (out/"assets/app.js").is_file(),"Pages output incomplete"
print("VERIFIED_ARTIFACT",a.mode,a.digest)
