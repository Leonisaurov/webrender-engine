#!/usr/bin/env python3
"""Hosted CI-only exact prefix proof; never commit patched native product source."""
from pathlib import Path
p=Path('linux/native/render_host.h')
s=p.read_text()
pairs=[
  [
    "typedef struct ReplayMemo ReplayMemo;",
    "typedef struct ReplayMemo ReplayMemo;\ntypedef struct NativePrefixState NativePrefixState;"
  ],
  [
    "ReplayMemo *replay_memo;",
    "ReplayMemo *replay_memo;NativePrefixState *prefix;"
  ],
  [
    "#include \"image_memo.h\"",
    "#include \"image_memo.h\"\n#include \"../../tests/linux-native-prefix-snapshot.h\""
  ],
  [
    "        JsonNode*n=json_array_get_element(a,i);if(!JSON_NODE_HOLDS_OBJECT(n)){fprintf(stderr,\"Replay non-object",
    "        if(level==0&&host->prefix)host->prefix->index=i;\n        JsonNode*n=json_array_get_element(a,i);if(!JSON_NODE_HOLDS_OBJECT(n)){fprintf(stderr,\"Replay non-object"
  ],
  [
    "                        ReplayMemo*m=host->replay_memo;RasterMemoEntry*e=memo_source(m,child,(int)cw,(int)ch);\n                        owned=memo_take(m,e,level,commands,&ok);\n                        if(owned)img=owned;",
    "                        owned=prefix_copy(host->prefix,cr,child,o,level,commands,pixels);\n                        ReplayMemo*m=host->replay_memo;RasterMemoEntry*e=NULL;\n                        if(!owned){e=memo_source(m,child,(int)cw,(int)ch);owned=memo_take(m,e,level,commands,&ok);}\n                        if(owned)img=owned;"
  ],
  [
    "ReplayMemo memo={0};memo_prepare(&memo,a);host->replay_memo=&memo;",
    "ReplayMemo memo={0};memo_prepare(&memo,a);host->replay_memo=&memo;\n    NativePrefixState prefix={0};if(prefix_clear_start(a,cr)){prefix.root=a;prefix.target=cairo_get_target(cr);host->prefix=&prefix;}"
  ],
  [
    "host->replay_memo=NULL;\n    if(g_getenv",
    "host->replay_memo=NULL;host->prefix=NULL;\n    if(g_getenv(\"AURORA_NATIVE_REPLAY_DIAGNOSTICS\"))fprintf(stderr,\"NATIVE_PREFIX_PROOF hits=%u logical=%u avoidedSourcePixels=%llu\\n\",prefix.hits,prefix.logical,(unsigned long long)prefix.avoided_pixels);\n    if(g_getenv"
  ]
]
for a,b in pairs:
 assert s.count(a)==1,a
 s=s.replace(a,b,1)
p.write_text(s)
