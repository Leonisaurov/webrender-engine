/* Bounded native Canvas2D image blur subset (software Cairo replay).
 * Gaussian std deviation in CSS device pixels. For sigma >= 2, the
 * Filter Effects 1 three-box approximation is used; smaller sigma uses
 * a normalized discrete Gaussian. Convolution is on premultiplied channels.
 * No URL filters, filter chains, scaling, rotation, crop or other effects.
 */
#ifndef AURORA_NATIVE_IMAGE_BLUR_H
#define AURORA_NATIVE_IMAGE_BLUR_H
#define NATIVE_BLUR_MAX_SIGMA 60.0
#define NATIVE_BLUR_MAX_AREA (1024u*1024u)
/* Non-distributed replay fixture may force smaller tiles to verify seams. */
#ifndef AURORA_BLUR_TEST_TILE_EDGE
#define AURORA_BLUR_TEST_TILE_EDGE 0
#endif
typedef struct { int left,right; } BlurBox;
static gboolean blur_sigma(JsonObject*o,double*value){
    JsonNode*n=json_object_get_member(o,"canvasFilter");
    if(!n||!JSON_NODE_HOLDS_VALUE(n)||json_node_get_value_type(n)!=G_TYPE_STRING)return FALSE;
    const char*raw=json_node_get_string(n);if(!raw||strlen(raw)>40||strncmp(raw,"blur(",5))return FALSE;
    const char*p=raw+5,*start=p;gboolean digit=FALSE;
    while(g_ascii_isdigit(*p)){digit=TRUE;p++;}
    if(*p=='.'){p++;while(g_ascii_isdigit(*p)){digit=TRUE;p++;}}
    if(!digit||strcmp(p,"px)"))return FALSE;
    char*end=NULL;double sigma=g_ascii_strtod(start,&end);
    if(end!=p||!isfinite(sigma)||sigma<0||sigma>NATIVE_BLUR_MAX_SIGMA)return FALSE;
    *value=sigma;return TRUE;
}
static gboolean blur_number(JsonNode*n,double*out){
    if(!n||!JSON_NODE_HOLDS_VALUE(n))return FALSE;
    GType t=json_node_get_value_type(n);if(t!=G_TYPE_DOUBLE&&t!=G_TYPE_INT64)return FALSE;
    double x=json_node_get_double(n);if(!isfinite(x)||fabs(x)>1000000)return FALSE;*out=x;return TRUE;
}
static gboolean blur_geometry(cairo_t*cr,JsonObject*o){
    const char*names[]={"x","y","width","height","canvasWidth","canvasHeight","sourceX","sourceY","sourceWidth","sourceHeight","alpha"};
    double v[G_N_ELEMENTS(names)];for(gsize i=0;i<G_N_ELEMENTS(names);i++)if(!blur_number(json_object_get_member(o,names[i]),&v[i]))return FALSE;
    const double x=v[0],y=v[1],w=v[2],h=v[3],cw=v[4],ch=v[5];
    JsonNode*child=json_object_get_member(o,"commands"),*tr=json_object_get_member(o,"transform"),*composite=json_object_get_member(o,"compositeOperation");
    if(tr){if(!JSON_NODE_HOLDS_ARRAY(tr))return FALSE;JsonArray*a=json_node_get_array(tr);if(json_array_get_length(a)!=6)return FALSE;
        for(guint i=0;i<6;i++){double q;if(!blur_number(json_array_get_element(a,i),&q))return FALSE;}}
    if(composite&&(!JSON_NODE_HOLDS_VALUE(composite)||json_node_get_value_type(composite)!=G_TYPE_STRING||strcmp(json_node_get_string(composite),"source-over")))return FALSE;
    cairo_matrix_t m;cairo_get_matrix(cr,&m);
    return child&&JSON_NODE_HOLDS_ARRAY(child)&&!json_object_has_member(o,"imageId")&&
        w>=1&&h>=1&&w<=2048&&h<=2048&&floor(w)==w&&floor(h)==h&&w==cw&&h==ch&&
        v[6]==0&&v[7]==0&&v[8]==w&&v[9]==h&&v[10]>=0&&v[10]<=1&&
        floor(x)==x&&floor(y)==y&&m.xx==1&&m.yy==1&&m.xy==0&&m.yx==0&&floor(m.x0)==m.x0&&floor(m.y0)==m.y0;
}
/* A channel has 16-bit intermediate precision. Three rolling box passes
 * use a normalized zero-extended kernel in each axis, without scanning the
 * full radius at every output pixel. The padding retains outside-image
 * samples needed by subsequent passes; caller's current clip is untouched.
 */
static void blur_box_axis(const uint16_t*src,uint16_t*dst,int w,int h,gboolean horizontal,BlurBox box){
    const int lines=horizontal?h:w,length=horizontal?w:h;
    const size_t step=horizontal?4:(size_t)w*4,line_step=horizontal?(size_t)w*4:4;
    const uint32_t divisor=(uint32_t)(box.left+box.right+1);
    for(int line=0;line<lines;line++){
        size_t base=(size_t)line*line_step;uint32_t sum[4]={0};
        for(int j=0;j<=box.right&&j<length;j++)for(int z=0;z<4;z++)sum[z]+=src[base+(size_t)j*step+z];
        for(int i=0;i<length;i++){
            const size_t out=base+(size_t)i*step;
            for(int z=0;z<4;z++)dst[out+z]=(uint16_t)((sum[z]+divisor/2)/divisor);
            int leaving=i-box.left,entering=i+box.right+1;
            if(leaving>=0)for(int z=0;z<4;z++)sum[z]-=src[base+(size_t)leaving*step+z];
            if(entering<length)for(int z=0;z<4;z++)sum[z]+=src[base+(size_t)entering*step+z];
        }
    }
}
static void blur_gaussian_axis(const uint16_t*src,uint16_t*dst,int w,int h,gboolean horizontal,const double*kernel,int radius){
    const int lines=horizontal?h:w,length=horizontal?w:h;
    const size_t step=horizontal?4:(size_t)w*4,line_step=horizontal?(size_t)w*4:4;
    for(int line=0;line<lines;line++)for(int i=0;i<length;i++){
        size_t base=(size_t)line*line_step;double sums[4]={0};
        for(int j=-radius;j<=radius;j++){
            int v=i+j;if(v<0||v>=length)continue;
            size_t k=base+(size_t)v*step;double weight=kernel[j+radius];
            for(int z=0;z<4;z++)sums[z]+=src[k+z]*weight;
        }
        size_t out=base+(size_t)i*step;
        for(int z=0;z<4;z++)dst[out+z]=(uint16_t)CLAMP(floor(sums[z]+0.5),0,65535);
    }
}
/* Output tiles are bounded by actual visible destination coverage, never
 * allocated as a giant padded canvas. Each tile samples a halo equal to the
 * total kernel support in both axes. Its central pixels therefore match the
 * original whole-padded convolution exactly, including tile boundaries.
 */
typedef struct { int radius; double sigma; BlurBox boxes[3]; double kernel[13]; } NativeBlurPlan;
typedef struct { int x,y,w,h; } NativeBlurRect;
static NativeBlurPlan blur_plan(double sigma){
    NativeBlurPlan p={.sigma=sigma};
    if(sigma>=2){
        int d=(int)floor(sigma*3*sqrt(2*G_PI)/4+0.5);
        if(d&1){for(int i=0;i<3;i++)p.boxes[i]=(BlurBox){(d-1)/2,(d-1)/2};}
        else {p.boxes[0]=(BlurBox){d/2,d/2-1};p.boxes[1]=(BlurBox){d/2-1,d/2};p.boxes[2]=(BlurBox){d/2,d/2};}
        for(int i=0;i<3;i++)p.radius+=p.boxes[i].left;
    }else{
        p.radius=(int)ceil(3*sigma);double total=0;
        for(int i=-p.radius;i<=p.radius;i++){double k=exp(-((double)i*i)/(2*sigma*sigma));p.kernel[i+p.radius]=k;total+=k;}
        for(int i=0;i<2*p.radius+1;i++)p.kernel[i]/=total;
    }
    return p;
}
static NativeBlurRect blur_work_rect(NativeBlurRect tile,int sw,int sh,int r){
    int x0=MAX(-r,tile.x-r),y0=MAX(-r,tile.y-r);
    int x1=MIN(sw+r,tile.x+tile.w+r),y1=MIN(sh+r,tile.y+tile.h+r);
    return (NativeBlurRect){x0,y0,x1-x0,y1-y0};
}
static uint64_t blur_rect_area(NativeBlurRect rect){return rect.w>0&&rect.h>0?(uint64_t)rect.w*rect.h:0;}
static gboolean blur_work_admissible(NativeBlurRect work){
    uint64_t a=blur_rect_area(work);return a&&a<=NATIVE_BLUR_MAX_AREA&&work.w<=2048&&work.h<=2048;
}
static cairo_surface_t* blur_tile(cairo_surface_t*source,const NativeBlurPlan*p,NativeBlurRect tile,NativeBlurRect work){
    const int sw=cairo_image_surface_get_width(source),sh=cairo_image_surface_get_height(source);
    int w=work.w,h=work.h;uint64_t area=blur_rect_area(work);
    if(!blur_work_admissible(work))return NULL;
    uint16_t*a=g_try_malloc0_n((gsize)area,4*sizeof(uint16_t)),*b=g_try_malloc_n((gsize)area,4*sizeof(uint16_t));
    if(!a||!b){g_free(a);g_free(b);return NULL;}
    cairo_surface_flush(source);const unsigned char*source_bytes=cairo_image_surface_get_data(source);int stride=cairo_image_surface_get_stride(source);
    int sx0=MAX(0,work.x),sy0=MAX(0,work.y),sx1=MIN(sw,work.x+w),sy1=MIN(sh,work.y+h);
    for(int y=sy0;y<sy1;y++){
        const uint32_t*row=(const uint32_t*)(source_bytes+(size_t)y*stride);
        for(int x=sx0;x<sx1;x++){uint32_t v=row[x];size_t k=((size_t)(y-work.y)*w+x-work.x)*4;
            for(int z=0;z<4;z++)a[k+z]=(uint16_t)(((v>>(z*8))&255u)*257u);}
    }
    if(p->sigma>=2){
        for(int axis=0;axis<2;axis++)for(int i=0;i<3;i++){
            blur_box_axis(a,b,w,h,axis==0,p->boxes[i]);uint16_t*t=a;a=b;b=t;
        }
    }else {
        blur_gaussian_axis(a,b,w,h,TRUE,p->kernel,p->radius);blur_gaussian_axis(b,a,w,h,FALSE,p->kernel,p->radius);
    }
    cairo_surface_t*out=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,tile.w,tile.h);
    if(cairo_surface_status(out)!=CAIRO_STATUS_SUCCESS){cairo_surface_destroy(out);g_free(a);g_free(b);return NULL;}
    cairo_surface_flush(out);unsigned char*d=cairo_image_surface_get_data(out);int ds=cairo_image_surface_get_stride(out);
    const int dx=tile.x-work.x,dy=tile.y-work.y;
    for(int y=0;y<tile.h;y++){uint32_t*row=(uint32_t*)(d+(size_t)y*ds);
        for(int x=0;x<tile.w;x++){size_t k=((size_t)(y+dy)*w+x+dx)*4;uint32_t alpha=(a[k+3]+128)/257;
            uint32_t v=alpha<<24;for(int z=0;z<3;z++)v|=MIN(alpha,(uint32_t)((a[k+z]+128)/257))<<(z*8);row[x]=v;}
    }
    cairo_surface_mark_dirty(out);g_free(a);g_free(b);return out;
}
/* Plan all allocations before drawing. Preserve the existing per-frame
 * surface-pixel budget; tile output area is the actual allocated surface.
 * Separately bound the sum of scratch work areas by the same 16Mi-pixel
 * scale, preventing repeated overlapping halos from doing unbounded work.
 * No tile exceeds the existing 1Mi scratch area / 16MiB scratch-byte cap.
 */
static gboolean draw_blurred_image(cairo_t*cr,cairo_surface_t*source,double x,double y,double sigma,double alpha,uint64_t*pixels,uint64_t*work_budget){
    if(cairo_surface_get_type(source)!=CAIRO_SURFACE_TYPE_IMAGE||cairo_image_surface_get_format(source)!=CAIRO_FORMAT_ARGB32||
       cairo_surface_status(source)!=CAIRO_STATUS_SUCCESS||sigma<=0||sigma>NATIVE_BLUR_MAX_SIGMA)return FALSE;
    int sw=cairo_image_surface_get_width(source),sh=cairo_image_surface_get_height(source);
    if(sw<1||sh<1||sw>2048||sh>2048)return FALSE;
    NativeBlurPlan p=blur_plan(sigma);int r=p.radius;double cx0,cy0,cx1,cy1;cairo_clip_extents(cr,&cx0,&cy0,&cx1,&cy1);
    if(!isfinite(cx0)||!isfinite(cy0)||!isfinite(cx1)||!isfinite(cy1))return FALSE;
    int x0=(int)CLAMP(floor(cx0-x),-r,sw+r),y0=(int)CLAMP(floor(cy0-y),-r,sh+r);
    int x1=(int)CLAMP(ceil(cx1-x),-r,sw+r),y1=(int)CLAMP(ceil(cy1-y),-r,sh+r);
    NativeBlurRect visible={x0,y0,x1-x0,y1-y0};
    uint64_t area=blur_rect_area(visible);if(!area)return TRUE;
    int tw=visible.w,th=visible.h;
    if(!blur_work_admissible(blur_work_rect(visible,sw,sh,r))){
        /* Prefer a tall strip when the full visible-height halo fits. A
         * 512-row fallback keeps even the maximum blur support bounded.
         */
        int full_height=MIN(sh+2*r,th+2*r);
        if(full_height>2048||((int)(NATIVE_BLUR_MAX_AREA/full_height)-2*r)<1)th=MIN(th,512);
        int work_height=MIN(sh+2*r,th+2*r);
        int width_limit=MIN(2048,(int)(NATIVE_BLUR_MAX_AREA/work_height))-2*r;
        if(width_limit<1||work_height>2048)return FALSE;
        tw=MIN(tw,width_limit);
    }
    if(AURORA_BLUR_TEST_TILE_EDGE>0){tw=MIN(tw,AURORA_BLUR_TEST_TILE_EDGE);th=MIN(th,AURORA_BLUR_TEST_TILE_EDGE);}
    uint64_t total_work=0;
    for(int yb=0;yb<visible.h;yb+=th)for(int xb=0;xb<visible.w;xb+=tw){
        NativeBlurRect tile={visible.x+xb,visible.y+yb,MIN(tw,visible.w-xb),MIN(th,visible.h-yb)};
        NativeBlurRect work=blur_work_rect(tile,sw,sh,r);
        if(!blur_work_admissible(work))return FALSE;total_work+=blur_rect_area(work);
        if(total_work>*work_budget||area>*pixels){
            fprintf(stderr,"Native blur tile budget output=%llu work=%llu surfaceRemaining=%llu workRemaining=%llu\n",(unsigned long long)area,(unsigned long long)total_work,(unsigned long long)*pixels,(unsigned long long)*work_budget);return FALSE;
        }
    }
    *pixels-=area;*work_budget-=total_work;
    for(int yb=0;yb<visible.h;yb+=th)for(int xb=0;xb<visible.w;xb+=tw){
        NativeBlurRect tile={visible.x+xb,visible.y+yb,MIN(tw,visible.w-xb),MIN(th,visible.h-yb)};
        cairo_surface_t*filtered=blur_tile(source,&p,tile,blur_work_rect(tile,sw,sh,r));if(!filtered)return FALSE;
        cairo_save(cr);cairo_rectangle(cr,x+tile.x,y+tile.y,tile.w,tile.h);cairo_clip(cr);
        cairo_set_source_surface(cr,filtered,x+tile.x,y+tile.y);cairo_pattern_set_filter(cairo_get_source(cr),CAIRO_FILTER_NEAREST);
        cairo_paint_with_alpha(cr,alpha);cairo_restore(cr);cairo_surface_destroy(filtered);
        if(cairo_status(cr)!=CAIRO_STATUS_SUCCESS)return FALSE;
    }
    return TRUE;
}
#endif
