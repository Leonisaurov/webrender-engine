#!/usr/bin/env python3
"""Deterministic qualification-only accessor overlay for exact pinned QuickJS-NG."""
import pathlib,subprocess,sys,hashlib
root=pathlib.Path(sys.argv[1])
def git(*args):return subprocess.check_output(['git','-C',str(root),*args],text=True).strip()
assert git('rev-parse','HEAD')=='6ec23107805f2bec02cd06d70eceee037c6095b9'
assert not git('status','--porcelain')
def insert(name,anchor,extra):
 p=root/name
 s=p.read_text()
 assert s.count(anchor)==1,(name,'anchor count')
 p.write_text(s.replace(anchor,anchor+extra))
 print('QJS_ALLOCATOR_OVERLAY',name,hashlib.sha256(p.read_bytes()).hexdigest())
insert('quickjs.h','JS_EXTERN void JS_ComputeMemoryUsage(JSRuntime *rt, JSMemoryUsage *s);\n','JS_EXTERN void JS_AuroraAllocatorUsage(JSRuntime *rt, int64_t *size, int64_t *limit);\n')
insert('quickjs.c','void JS_SetMemoryLimit(JSRuntime *rt, size_t limit)\n{\n    rt->malloc_state.malloc_limit = limit;\n}\n','\nvoid JS_AuroraAllocatorUsage(JSRuntime *rt, int64_t *size, int64_t *limit)\n{\n    *size = rt->malloc_state.malloc_size;\n    *limit = rt->malloc_state.malloc_limit;\n}\n')
assert set(git('diff','--name-only').splitlines())=={'quickjs.c','quickjs.h'}
