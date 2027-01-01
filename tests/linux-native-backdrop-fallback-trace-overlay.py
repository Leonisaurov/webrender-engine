#!/usr/bin/env python3
"""CI-only read of the production bounded fallback counters, not a guest API."""
from pathlib import Path
p=Path('linux/native/engine-entry.ts');s=p.read_text()
needle="  if(action==='partial')return engine.paintEngine?.stats.partial===true?'1':'0';"
assert s.count(needle)==1
s=s.replace(needle,needle+'''
  if(action==='paint-fallback'){
    const stats=engine.paintEngine?.stats;
    return stats?.backdropFallbacks?JSON.stringify({count:stats.backdropFallbacks,reason:stats.backdropFallbackReason}):'';
  }''')
p.write_text(s)
p=Path('linux/native/browser.c');s=p.read_text()
needle='        if(a->evidence&&r->surface&&display){r->display=g_strdup(display);'
assert s.count(needle)==1
s=s.replace(needle,'''        if(p&&a->evidence&&r->surface&&display){
            char*stats=linux_action(p,"paint-fallback",NULL,NULL);
            if(stats&&*stats)fprintf(stderr,"NATIVE_BACKDROP_FALLBACK action=%s %s\\n",kind_name(c->type),stats);
            g_free(stats);
        }
''' + needle)
p.write_text(s)
