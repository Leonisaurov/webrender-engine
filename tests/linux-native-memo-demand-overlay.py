#!/usr/bin/env python3
"""Diagnostic-only overlay for fixed owner-authored test page. Preserve actual refused display and memo consumer order."""
from pathlib import Path
p=Path('linux/native/browser.c');s=p.read_text()
needle='        if(a->evidence&&r->surface&&display){r->display=g_strdup(display);'
assert s.count(needle)==1
s=s.replace(needle,'''        if(a->evidence&&r->error&&display&&strlen(display)<=MAX_DISPLAY){
            char*file=g_strdup_printf("%s/failed-%s-display.json",a->evidence,kind_name(c->type));
            g_file_set_contents(file,display,-1,NULL);g_free(file);
        }
''' + needle)
p.write_text(s)
p=Path('linux/native/image_memo.h');s=p.read_text()
replace={
'e->remaining--;return e;':'e->remaining--;fprintf(stderr,"MEMO_DEMAND hash=%u size=%dx%d work=%llu remaining=%u retained=%d commands=%u depth=%u\\n",e->key.hash,e->key.w,e->key.h,(unsigned long long)e->work,e->remaining,e->surface!=NULL,e->commands,e->relative_depth);return e;',
'if(m->retained+area>removable+NATIVE_MEMO_RETAIN_PIXELS||m->retained_count+1>removable_count+NATIVE_MEMO_RETAIN_COUNT)return;':'if(m->retained+area>removable+NATIVE_MEMO_RETAIN_PIXELS||m->retained_count+1>removable_count+NATIVE_MEMO_RETAIN_COUNT){fprintf(stderr,"MEMO_SKIP hash=%u size=%dx%d work=%llu score=%llu retained=%llu\\n",e->key.hash,e->key.w,e->key.h,(unsigned long long)e->work,(unsigned long long)score,(unsigned long long)m->retained);return;}',
'if(!old)return;memo_drop(m,old);m->evictions++;':'if(!old)return;fprintf(stderr,"MEMO_EVICT hash=%u size=%dx%d score=%llu forHash=%u forScore=%llu\\n",old->key.hash,old->key.w,old->key.h,(unsigned long long)memo_value(old),e->key.hash,(unsigned long long)score);memo_drop(m,old);m->evictions++;',
'e->surface=cairo_surface_reference(s);e->stamp=++m->stamp;':'e->surface=cairo_surface_reference(s);e->stamp=++m->stamp;fprintf(stderr,"MEMO_STORE hash=%u size=%dx%d score=%llu\\n",e->key.hash,e->key.w,e->key.h,(unsigned long long)score);',
'*commands-=e->commands;m->logical_charged+=e->commands;':'fprintf(stderr,"MEMO_HIT hash=%u size=%dx%d avoidedRaw=%llu remaining=%u level=%u\\n",e->key.hash,e->key.w,e->key.h,(unsigned long long)e->work,e->remaining,level);*commands-=e->commands;m->logical_charged+=e->commands;'
}
for a,b in replace.items():
 assert s.count(a)==1,a
 s=s.replace(a,b)
p.write_text(s)
