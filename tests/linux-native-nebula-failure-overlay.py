#!/usr/bin/env python3
"""CI-only read-only evidence overlay for local owned Nébula. No source commits or rendering policy changes."""
from pathlib import Path
p=Path('linux/native/render_host.h');s=p.read_text()
needle='                    if(!area||area>*pixels||level>=6)ok=FALSE;'
assert s.count(needle)==1
s=s.replace(needle,'''                    if(!area||area>*pixels||level>=6){
                        double x0,y0,x1,y1;cairo_clip_extents(cr,&x0,&y0,&x1,&y1);
                        fprintf(stderr,"DIAGNOSTIC_NESTED_IMAGE_REFUSAL level=%u index=%u cw=%g ch=%g area=%llu pixelsRemaining=%llu commandsRemaining=%u invalidArea=%d pixelBudget=%d depthBudget=%d clip=%g,%g,%g,%g\\n",level,i,cw,ch,(unsigned long long)area,(unsigned long long)*pixels,*commands,!area,area>*pixels,level>=6,x0,y0,x1,y1);
                        ok=FALSE;
                    }''')
p.write_text(s)
p=Path('linux/native/image_blur.h');s=p.read_text()
needle='if(area>NATIVE_BLUR_MAX_AREA||area>*pixels){fprintf(stderr,"Native blur padded surface budget width=%d height=%d remaining=%llu\\n",w,h,(unsigned long long)*pixels);return NULL;}'
assert s.count(needle)==1
s=s.replace(needle,'''if(area>NATIVE_BLUR_MAX_AREA||area>*pixels){fprintf(stderr,"Native blur padded surface budget width=%d height=%d remaining=%llu\\n",w,h,(unsigned long long)*pixels);
        fprintf(stderr,"DIAGNOSTIC_BLUR_REFUSAL source=%dx%d sigma=%g radius=%d padded=%dx%d area=%llu perSurfaceCap=%u remaining=%llu\\n",sw,sh,sigma,radius,w,h,(unsigned long long)area,NATIVE_BLUR_MAX_AREA,(unsigned long long)*pixels);return NULL;}''')
p.write_text(s)
p=Path('linux/native/browser.c');s=p.read_text()
needle='        if(a->evidence&&r->surface&&display){r->display=g_strdup(display);'
assert s.count(needle)==1
s=s.replace(needle,'''        /* CI evidence-only: retain the actual rejected display list from
         * the fixed local owner fixture; do not modify replay or UI policy. */
        if(a->evidence&&r->error&&display&&strlen(display)<=MAX_DISPLAY){
            char*file=g_strdup_printf("%s/failed-%s-display.json",a->evidence,kind_name(c->type));
            g_file_set_contents(file,display,-1,NULL);g_free(file);
        }
''' + needle)
p.write_text(s)
