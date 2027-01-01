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
static cairo_surface_t* blur_surface(cairo_surface_t*source,double sigma,uint64_t*pixels,int*padding){
    if(cairo_surface_get_type(source)!=CAIRO_SURFACE_TYPE_IMAGE||cairo_image_surface_get_format(source)!=CAIRO_FORMAT_ARGB32||
       cairo_surface_status(source)!=CAIRO_STATUS_SUCCESS||sigma<=0||sigma>NATIVE_BLUR_MAX_SIGMA)return NULL;
    int sw=cairo_image_surface_get_width(source),sh=cairo_image_surface_get_height(source);
    BlurBox boxes[3]={{0,0},{0,0},{0,0}};int radius=0;
    if(sigma>=2){
        int d=(int)floor(sigma*3*sqrt(2*G_PI)/4+0.5);
        if(d&1){for(int i=0;i<3;i++)boxes[i]=(BlurBox){(d-1)/2,(d-1)/2};}
        else {boxes[0]=(BlurBox){d/2,d/2-1};boxes[1]=(BlurBox){d/2-1,d/2};boxes[2]=(BlurBox){d/2,d/2};}
        for(int i=0;i<3;i++)radius+=boxes[i].left;
    }else radius=(int)ceil(3*sigma);
    const int w=sw+2*radius,h=sh+2*radius;
    if(sw<1||sh<1||w>2048||h>2048||w<1||h<1)return NULL;
    uint64_t area=(uint64_t)w*h;
    /* Each of the two scratch blocks is <=8MiB, never cached or retained.
     * The padded Cairo result also consumes existing per-frame surface
     * budget, so repeated filtered commands cannot exceed that work bound.
     */
    if(area>NATIVE_BLUR_MAX_AREA||area>*pixels){fprintf(stderr,"Native blur padded surface budget width=%d height=%d remaining=%llu\n",w,h,(unsigned long long)*pixels);return NULL;}
    *pixels-=area;
    uint16_t*a=g_try_malloc0_n((gsize)area,4*sizeof(uint16_t)),*b=g_try_malloc_n((gsize)area,4*sizeof(uint16_t));
    if(!a||!b){g_free(a);g_free(b);return NULL;}
    cairo_surface_flush(source);unsigned char*source_bytes=cairo_image_surface_get_data(source);
    int stride=cairo_image_surface_get_stride(source);
    for(int y=0;y<sh;y++){
        const uint32_t*row=(const uint32_t*)(source_bytes+(size_t)y*stride);
        for(int x=0;x<sw;x++){uint32_t v=row[x];size_t k=((size_t)(y+radius)*w+x+radius)*4;
            for(int z=0;z<4;z++)a[k+z]=(uint16_t)(((v>>(z*8))&255u)*257u);}
    }
    if(sigma>=2){
        for(int axis=0;axis<2;axis++)for(int i=0;i<3;i++){
            blur_box_axis(a,b,w,h,axis==0,boxes[i]);uint16_t*t=a;a=b;b=t;
        }
    }else {
        double kernel[13],total=0;
        for(int i=-radius;i<=radius;i++){double k=exp(-((double)i*i)/(2*sigma*sigma));kernel[i+radius]=k;total+=k;}
        for(int i=0;i<2*radius+1;i++)kernel[i]/=total;
        blur_gaussian_axis(a,b,w,h,TRUE,kernel,radius);blur_gaussian_axis(b,a,w,h,FALSE,kernel,radius);
    }
    cairo_surface_t*out=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,w,h);
    if(cairo_surface_status(out)!=CAIRO_STATUS_SUCCESS){cairo_surface_destroy(out);g_free(a);g_free(b);return NULL;}
    cairo_surface_flush(out);unsigned char*d=cairo_image_surface_get_data(out);int ds=cairo_image_surface_get_stride(out);
    for(int y=0;y<h;y++){uint32_t*row=(uint32_t*)(d+(size_t)y*ds);
        for(int x=0;x<w;x++){size_t k=((size_t)y*w+x)*4;uint32_t alpha=(a[k+3]+128)/257;
            uint32_t v=alpha<<24;for(int z=0;z<3;z++)v|=MIN(alpha,(uint32_t)((a[k+z]+128)/257))<<(z*8);row[x]=v;}
    }
    cairo_surface_mark_dirty(out);g_free(a);g_free(b);*padding=radius;return out;
}
#endif
