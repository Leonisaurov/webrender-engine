/* Script-disabled native Aurora host. The shared TypeScript engine makes ALL
 * HTML/CSS layout decisions; Cairo/Pango only consume its display list.
 * This deliberately bounded prototype accepts local fixture HTML, no network,
 * no page scripts, no host std/os QuickJS modules, and no silent paint fallback.
 */
#include <gtk/gtk.h>
#include <glib/gstdio.h>
#include <locale.h>
#include <json-glib/json-glib.h>
#include <pango/pangocairo.h>
#include <quickjs.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define AURORA_MAX_INPUT (8u*1024u*1024u)
#define MAX_DISPLAY (1024u*1024u)
#define MAX_COMMANDS 10000u

typedef struct ReplayMemo ReplayMemo;
typedef struct {
    JSRuntime *rt; JSContext *ctx; gint64 deadline; unsigned calls, requested;
    cairo_surface_t *surface;
    GMainLoop *loop; gboolean drawn,hard_refresh;
    GHashTable *images; gpointer browser; gint *cancel_epoch; gint epoch;
    uint64_t blur_work_remaining,crop_saved_pixels; unsigned crop_count; ReplayMemo *replay_memo;
} Host;

static int interrupted(JSContext *ctx, void *opaque) {
    (void)ctx; Host*h=opaque;return g_get_monotonic_time()>h->deadline || (h->cancel_epoch&&g_atomic_int_get(h->cancel_epoch)!=h->epoch);
}
/* The shared renderer already falls back when Intl.Segmenter is missing.
 * QuickJS-NG has no Intl object at all; provide only an empty host sentinel.
 * Page JavaScript environments are never initialized in this Linux prototype. */
static void renderer_host_fallbacks(JSContext*ctx,JSValueConst global){
    JSValue intl=JS_GetPropertyStr(ctx,global,"Intl");
    if(JS_IsUndefined(intl))JS_SetPropertyStr(ctx,global,"Intl",JS_NewObject(ctx));
    JS_FreeValue(ctx,intl);
}
static void exception(JSContext *ctx) {
    JSValue ex=JS_GetException(ctx);
    const char *s=JS_ToCString(ctx,ex);
    fprintf(stderr,"QuickJS exception: %s\n",s?s:"unknown");
    if(s)JS_FreeCString(ctx,s);
    JS_FreeValue(ctx,ex);
}
static const char *str(JsonObject *o,const char *k,const char *fallback) {
    JsonNode *n=json_object_get_member(o,k);
    return n && JSON_NODE_HOLDS_VALUE(n) && json_node_get_value_type(n)==G_TYPE_STRING ? json_node_get_string(n):fallback;
}
static double num(JsonObject *o,const char *k,double fallback) {
    JsonNode *n=json_object_get_member(o,k);
    if(!n || !JSON_NODE_HOLDS_VALUE(n))return fallback;
    GType t=json_node_get_value_type(n);
    if(t!=G_TYPE_DOUBLE && t!=G_TYPE_INT64)return fallback;
    double value=json_node_get_double(n);
    return isfinite(value)&&fabs(value)<=1000000?value:fallback;
}
static gboolean boolean(JsonObject *o,const char *k) {
    JsonNode*n=json_object_get_member(o,k);
    return n&&JSON_NODE_HOLDS_VALUE(n)&&json_node_get_value_type(n)==G_TYPE_BOOLEAN&&json_node_get_boolean(n);
}
static PangoFontDescription *font(JsonObject *o,gboolean draw) {
    PangoFontDescription *d=pango_font_description_new();
    const char *family=str(o,draw?"fontFamily":"family","sans-serif");
    char **parts=g_strsplit(family,",",2); char *first=g_strstrip(parts[0]);
    if(first[0]=='\''||first[0]=='"'){size_t n=strlen(first);if(n>=2&&first[n-1]==first[0]){first[n-1]=0;first++;}}
    pango_font_description_set_family(d,first);
    pango_font_description_set_absolute_size(d,CLAMP(num(o,draw?"fontSize":"size",16),1,512)*PANGO_SCALE);
    pango_font_description_set_weight(d,(PangoWeight)CLAMP(num(o,draw?"fontWeight":"weight",400),100,1000));
    const char *style=str(o,draw?"fontStyle":"style","normal");
    pango_font_description_set_style(d,!strcmp(style,"italic")?PANGO_STYLE_ITALIC:!strcmp(style,"oblique")?PANGO_STYLE_OBLIQUE:PANGO_STYLE_NORMAL);
    g_strfreev(parts);return d;
}
static void set_text(PangoLayout *layout,const char *text,double spacing) {
    pango_layout_set_text(layout,text,-1);
    PangoAttrList *attrs=pango_attr_list_new();
    if(spacing!=0)pango_attr_list_insert(attrs,pango_attr_letter_spacing_new((int)(CLAMP(spacing,-50,50)*PANGO_SCALE)));
    pango_layout_set_attributes(layout,attrs);pango_attr_list_unref(attrs);
}
static double width(PangoLayout *layout,const char *s,double spacing) {
    set_text(layout,s,spacing);int w,h;pango_layout_get_size(layout,&w,&h);return (double)w/PANGO_SCALE;
}
static JSValue measure(JSContext *ctx,JSValueConst self,int argc,JSValueConst *argv) {
    (void)self;
    Host *h=JS_GetContextOpaque(ctx);
    if(argc!=1||++h->calls>16384)return JS_ThrowRangeError(ctx,"text budget");
    size_t n;const char *s=JS_ToCStringLen(ctx,&n,argv[0]);if(!s)return JS_EXCEPTION;
    if(n>16384){JS_FreeCString(ctx,s);return JS_ThrowRangeError(ctx,"text request size");}
    JsonParser *parser=json_parser_new();
    gboolean ok=json_parser_load_from_data(parser,s,(gssize)n,NULL);JS_FreeCString(ctx,s);
    if(!ok||!JSON_NODE_HOLDS_OBJECT(json_parser_get_root(parser))){g_object_unref(parser);return JS_ThrowTypeError(ctx,"text request JSON");}
    JsonObject *o=json_node_get_object(json_parser_get_root(parser));
    PangoContext *pc=pango_font_map_create_context(pango_cairo_font_map_get_default());
    PangoLayout *layout=pango_layout_new(pc);PangoFontDescription *d=font(o,FALSE);
    pango_layout_set_font_description(layout,d);
    char buf[512];const char *kind=str(o,"kind","");
    if(!strcmp(kind,"measure")){
        g_snprintf(buf,sizeof buf,"{\"width\":%.6f}",width(layout,str(o,"text",""),num(o,"letterSpacing",0)));
    }else if(!strcmp(kind,"font")){
        PangoFontMetrics *m=pango_context_get_metrics(pc,d,NULL);
        double a=(double)pango_font_metrics_get_ascent(m)/PANGO_SCALE,b=(double)pango_font_metrics_get_descent(m)/PANGO_SCALE;
        set_text(layout,"x",0);PangoRectangle ink;pango_layout_get_extents(layout,&ink,NULL);
        double ds[10],max=0;for(int i=0;i<10;i++){char digit[2]={(char)('0'+i),0};ds[i]=width(layout,digit,0);max=fmax(max,ds[i]);}
        g_snprintf(buf,sizeof buf,"{\"ascent\":%.6f,\"descent\":%.6f,\"lineHeight\":%.6f,\"xHeight\":%.6f,\"tabularDigitAdvance\":%.6f,\"digitWidths\":[%.6f,%.6f,%.6f,%.6f,%.6f,%.6f,%.6f,%.6f,%.6f,%.6f]}",a,b,a+b,(double)ink.height/PANGO_SCALE,max,ds[0],ds[1],ds[2],ds[3],ds[4],ds[5],ds[6],ds[7],ds[8],ds[9]);
        pango_font_metrics_unref(m);
    }else g_strlcpy(buf,"{}",sizeof buf);
    pango_font_description_free(d);g_object_unref(layout);g_object_unref(pc);g_object_unref(parser);
    return JS_NewString(ctx,buf);
}
static JSValue blocked(JSContext *ctx,JSValueConst self,int argc,JSValueConst *argv){
    (void)self;(void)argc;(void)argv;Host*h=JS_GetContextOpaque(ctx);h->requested++;
    return JS_ThrowTypeError(ctx,"External resources disabled in Linux fixture prototype");
}
static gboolean rgba(const char*s,GdkRGBA*v){
    if(!strcmp(s,"transparent")){*v=(GdkRGBA){0,0,0,0};return TRUE;}
    return gdk_rgba_parse(v,s);
}
/* CanvasRecorder captures gradient coordinates in canvas space at creation.
 * For rect/text commands with a subsequent CTM, use that matrix as Cairo's
 * user-to-pattern map so already transformed endpoints are not transformed
 * twice. Path command coordinates are already in canvas space (identity CTM). */
static gboolean gradient_color(cairo_t*cr,JsonObject*o){
    JsonNode*n=json_object_get_member(o,"gradient");if(!n||!JSON_NODE_HOLDS_OBJECT(n))return FALSE;
    JsonObject*g=json_node_get_object(n);const char*type=str(g,"type","");
    JsonNode*an=json_object_get_member(g,"args"),*sn=json_object_get_member(g,"stops");
    if(!an||!sn||!JSON_NODE_HOLDS_ARRAY(an)||!JSON_NODE_HOLDS_ARRAY(sn))return FALSE;
    JsonArray*a=json_node_get_array(an),*stops=json_node_get_array(sn);
    gboolean linear=!strcmp(type,"linear"),radial=!strcmp(type,"radial");unsigned len=json_array_get_length(a),count=json_array_get_length(stops);
    if((!linear&&!radial)||(linear&&len!=4)||(radial&&len!=6)||count>256)return FALSE;
    double v[6]={0};for(unsigned i=0;i<len;i++){v[i]=json_array_get_double_element(a,i);if(!isfinite(v[i])||fabs(v[i])>1000000)return FALSE;}
    if(radial&&(v[2]<0||v[5]<0))return FALSE;
    if(!count||(linear&&v[0]==v[2]&&v[1]==v[3])||(radial&&v[0]==v[3]&&v[1]==v[4]&&v[2]==v[5])){
        cairo_set_source_rgba(cr,0,0,0,0);return TRUE;
    }
    cairo_pattern_t*p=linear?cairo_pattern_create_linear(v[0],v[1],v[2],v[3]):cairo_pattern_create_radial(v[0],v[1],v[2],v[3],v[4],v[5]);
    gboolean ok=TRUE;double last=-1,alpha=CLAMP(num(o,"alpha",1),0,1);
    for(unsigned i=0;i<count;i++){
        JsonNode*s=json_array_get_element(stops,i);if(!JSON_NODE_HOLDS_OBJECT(s)){ok=FALSE;break;}
        JsonObject*stop=json_node_get_object(s);double offset=num(stop,"offset",-1);GdkRGBA c;
        if(offset<0||offset>1||offset<last||!rgba(str(stop,"color",""),&c)){ok=FALSE;break;}last=offset;
        cairo_pattern_add_color_stop_rgba(p,offset,c.red,c.green,c.blue,c.alpha*alpha);
        if(count==1){cairo_pattern_add_color_stop_rgba(p,0,c.red,c.green,c.blue,c.alpha*alpha);cairo_pattern_add_color_stop_rgba(p,1,c.red,c.green,c.blue,c.alpha*alpha);}
    }
    cairo_matrix_t current;cairo_get_matrix(cr,&current);cairo_pattern_set_matrix(p,&current);
    cairo_pattern_set_extend(p,CAIRO_EXTEND_PAD);
    ok=ok&&cairo_pattern_status(p)==CAIRO_STATUS_SUCCESS;if(ok)cairo_set_source(cr,p);cairo_pattern_destroy(p);return ok;
}
static gboolean color(cairo_t *cr,JsonObject *o) {
    if(json_object_has_member(o,"pattern"))return FALSE;
    if(json_object_has_member(o,"gradient"))return gradient_color(cr,o);
    GdkRGBA v;if(!rgba(str(o,"color","#000"),&v))return FALSE;
    cairo_set_source_rgba(cr,v.red,v.green,v.blue,v.alpha*CLAMP(num(o,"alpha",1),0,1));return TRUE;
}
static void rectangle(cairo_t *cr,JsonObject *o) {
    cairo_rectangle(cr,num(o,"x",0),num(o,"y",0),num(o,"width",0),num(o,"height",0));
}
static gboolean path(cairo_t *cr,JsonObject *o) {
    JsonNode *n=json_object_get_member(o,"segments");if(!n||!JSON_NODE_HOLDS_ARRAY(n))return FALSE;
    JsonArray *a=json_node_get_array(n);if(json_array_get_length(a)>10000)return FALSE;
    cairo_new_path(cr);
    for(guint i=0;i<json_array_get_length(a);i++){
        JsonNode *sn=json_array_get_element(a,i);if(!JSON_NODE_HOLDS_ARRAY(sn))return FALSE;
        JsonArray *s=json_node_get_array(sn);guint len=json_array_get_length(s);if(!len)return FALSE;
        const char *op=json_array_get_string_element(s,0);if(!op)return FALSE;
        double p[6]={0};if(len>7)return FALSE;
        for(guint j=1;j<len;j++){p[j-1]=json_array_get_double_element(s,j);if(!isfinite(p[j-1])||fabs(p[j-1])>1000000){fprintf(stderr,"Path coordinate rejected segment=%u component=%u value=%g\n",i,j,p[j-1]);return FALSE;}}
        if(!strcmp(op,"M")&&len==3)cairo_move_to(cr,p[0],p[1]);
        else if(!strcmp(op,"L")&&len==3)cairo_line_to(cr,p[0],p[1]);
        else if(!strcmp(op,"C")&&len==7)cairo_curve_to(cr,p[0],p[1],p[2],p[3],p[4],p[5]);
        else if(!strcmp(op,"Q")&&len==5){double x,y;cairo_get_current_point(cr,&x,&y);cairo_curve_to(cr,x+2*(p[0]-x)/3,y+2*(p[1]-y)/3,p[2]+2*(p[0]-p[2])/3,p[3]+2*(p[1]-p[3])/3,p[2],p[3]);}
        else if(!strcmp(op,"Z")&&len==1)cairo_close_path(cr);else {fprintf(stderr,"Path segment unsupported op=%s len=%u\n",op,len);return FALSE;}
    }return TRUE;
}
/* Shared painter encodes one-axis overflow clipping as a finite 2,000,000
 * pixel sentinel rectangle. During scrolling that translated rectangle may
 * extend just past the generic ±1,000,000 geometry limit. Recognize only that
 * exact axis-aligned rectangle shape, then intersect with Cairo's existing
 * viewport clip before submitting any coordinates. No broader path limit. */
static gboolean axis_clip_sentinel(cairo_t*cr,JsonObject*o){
    JsonNode*n=json_object_get_member(o,"segments");if(!n||!JSON_NODE_HOLDS_ARRAY(n))return FALSE;
    JsonArray*a=json_node_get_array(n);if(json_array_get_length(a)!=5)return FALSE;
    double x[4],y[4],minx=G_MAXDOUBLE,miny=G_MAXDOUBLE,maxx=-G_MAXDOUBLE,maxy=-G_MAXDOUBLE;
    for(int i=0;i<5;i++){
        JsonNode*sn=json_array_get_element(a,i);if(!JSON_NODE_HOLDS_ARRAY(sn))return FALSE;
        JsonArray*s=json_node_get_array(sn);unsigned len=json_array_get_length(s);if(len!=(i==4?1:3))return FALSE;
        const char*op=json_array_get_string_element(s,0);if(!op||strcmp(op,i==0?"M":i==4?"Z":"L"))return FALSE;
        if(i<4){x[i]=json_array_get_double_element(s,1);y[i]=json_array_get_double_element(s,2);
            if(!isfinite(x[i])||!isfinite(y[i])||fabs(x[i])>10000000||fabs(y[i])>10000000)return FALSE;
            minx=fmin(minx,x[i]);maxx=fmax(maxx,x[i]);miny=fmin(miny,y[i]);maxy=fmax(maxy,y[i]);}
    }
    for(int i=0;i<4;i++){int j=(i+1)%4;gboolean samex=x[i]==x[j],samey=y[i]==y[j];if(samex==samey)return FALSE;}
    double w=maxx-minx,h=maxy-miny;gboolean sentinel_x=fabs(w-2000000)<.001&&h>0&&h<=1000000;
    gboolean sentinel_y=fabs(h-2000000)<.001&&w>0&&w<=1000000;
    if(sentinel_x==sentinel_y)return FALSE;
    double x0,y0,x1,y1;cairo_clip_extents(cr,&x0,&y0,&x1,&y1);
    x0=fmax(minx,x0);y0=fmax(miny,y0);x1=fmin(maxx,x1);y1=fmin(maxy,y1);
    if(!isfinite(x0)||!isfinite(y0)||!isfinite(x1)||!isfinite(y1))return FALSE;
    cairo_new_path(cr);if(x1>x0&&y1>y0)cairo_rectangle(cr,x0,y0,x1-x0,y1-y0);
    cairo_clip(cr);
    fprintf(stderr,"Axis clip sentinel intersected axis=%s viewport-bounded\n",sentinel_x?"x":"y");
    return cairo_status(cr)==CAIRO_STATUS_SUCCESS;
}
static gboolean transform(cairo_t*cr,JsonObject*o){
    JsonNode*n=json_object_get_member(o,"transform");if(!n)return TRUE;
    if(!JSON_NODE_HOLDS_ARRAY(n))return FALSE;
    JsonArray*a=json_node_get_array(n);if(json_array_get_length(a)!=6)return FALSE;
    double v[6];for(int i=0;i<6;i++){v[i]=json_array_get_double_element(a,i);if(!isfinite(v[i])||fabs(v[i])>1000000)return FALSE;}
    cairo_matrix_t m;cairo_matrix_init(&m,v[0],v[1],v[2],v[3],v[4],v[5]);cairo_transform(cr,&m);return TRUE;
}
/* Offscreen canvases are emitted as nested display lists by the same shared
 * CanvasRecorder, including native Aurora's own rasterized SVG. They are
 * replayed into bounded Cairo surfaces, not decoded by another browser. */
/* Repeated CSS image backgrounds arrive as a rect with a CanvasPattern
 * source (often another bounded renderer display list). Preserve transform
 * and repeat axes; no fallback that silently omits the image. */
#include "image_blur.h"
#include "image_mask.h"
#include "image_memo.h"
/* Restrict source replay to an exact integer contained crop, plus one
 * source pixel of bilinear sampling halo on every available edge. The
 * original canvas coordinate system is retained by the offscreen CTM.
 * Never store a cropped raster as a complete immutable source. */
typedef struct{int x,y,w,h;} NativeSourceCrop;
static NativeSourceCrop native_source_crop(int cw,int ch,double sx,double sy,double sw,double sh,gboolean filtered,gboolean masked){
    NativeSourceCrop whole={0,0,cw,ch};
    if(filtered||masked||sx<0||sy<0||sw<1||sh<1||floor(sx)!=sx||floor(sy)!=sy||floor(sw)!=sw||floor(sh)!=sh||
       sx+sw>cw||sy+sh>ch)return whole;
    int x=MAX(0,(int)sx-1),y=MAX(0,(int)sy-1);
    int right=MIN(cw,(int)(sx+sw)+1),bottom=MIN(ch,(int)(sy+sh)+1);
    NativeSourceCrop crop={x,y,right-x,bottom-y};
    if((uint64_t)crop.w*crop.h*4>(uint64_t)cw*ch)return whole;
    return crop;
}
static gboolean replay_level(cairo_t*,JsonArray*,Host*,unsigned,unsigned*,uint64_t*);
static gboolean matrix_field(JsonObject*o,const char*name,cairo_matrix_t*m){
    JsonNode*n=json_object_get_member(o,name);if(!n||!JSON_NODE_HOLDS_ARRAY(n))return FALSE;
    JsonArray*a=json_node_get_array(n);if(json_array_get_length(a)!=6)return FALSE;
    double v[6];for(int i=0;i<6;i++){v[i]=json_array_get_double_element(a,i);if(!isfinite(v[i])||fabs(v[i])>1000000)return FALSE;}
    cairo_matrix_init(m,v[0],v[1],v[2],v[3],v[4],v[5]);return TRUE;
}
static cairo_surface_t *pattern_image(JsonObject*o,Host*h,unsigned level,unsigned*commands,uint64_t*pixels){
    const char*id=str(o,"imageId","");JsonNode*n=json_object_get_member(o,"commands");
    double w=num(o,"width",0),height=num(o,"height",0);
    if(w<1||height<1||w>2048||height>2048||floor(w)!=w||floor(height)!=height)return NULL;
    if(*id&&!n){cairo_surface_t*s=h->images?g_hash_table_lookup(h->images,id):NULL;return s?cairo_surface_reference(s):NULL;}
    if(*id||!n||!JSON_NODE_HOLDS_ARRAY(n)||level>=6)return NULL;
    uint64_t area=(uint64_t)w*(uint64_t)height;if(area>*pixels)return NULL;*pixels-=area;
    cairo_surface_t*s=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,(int)w,(int)height);cairo_t*c=cairo_create(s);
    gboolean ok=replay_level(c,json_node_get_array(n),h,level+1,commands,pixels)&&cairo_surface_status(s)==CAIRO_STATUS_SUCCESS;cairo_destroy(c);
    if(!ok){cairo_surface_destroy(s);return NULL;}return s;
}
static gboolean pattern_rect(cairo_t*cr,JsonObject*o,Host*h,unsigned level,unsigned*commands,uint64_t*pixels){
    JsonNode*n=json_object_get_member(o,"pattern");if(!n||!JSON_NODE_HOLDS_OBJECT(n))return FALSE;
    JsonObject*p=json_node_get_object(n);const char*repeat=str(p,"repetition","");
    gboolean rx=!strcmp(repeat,"repeat-x"),ry=!strcmp(repeat,"repeat-y"),both=!strcmp(repeat,"repeat"),none=!strcmp(repeat,"no-repeat");
    if(!rx&&!ry&&!both&&!none)return FALSE;
    cairo_matrix_t forward,inv;if(!matrix_field(p,"transform",&forward))return FALSE;inv=forward;
    if(cairo_matrix_invert(&inv)!=CAIRO_STATUS_SUCCESS)return FALSE;
    cairo_surface_t*image=pattern_image(p,h,level,commands,pixels);if(!image)return FALSE;
    double w=cairo_image_surface_get_width(image),ht=cairo_image_surface_get_height(image);
    if(w!=num(p,"width",0)||ht!=num(p,"height",0)){cairo_surface_destroy(image);return FALSE;}
    rectangle(cr,o);cairo_clip(cr);
    if(rx||ry){
        /* Cairo repeat is both-axis; clip to exactly one tile along the
         * non-repeating pattern-space axis, transformed to user space. */
        double x0,y0,x1,y1;cairo_clip_extents(cr,&x0,&y0,&x1,&y1);
        double px[4]={x0,x1,x1,x0},py[4]={y0,y0,y1,y1};
        double minx=G_MAXDOUBLE,maxx=-G_MAXDOUBLE,miny=G_MAXDOUBLE,maxy=-G_MAXDOUBLE;
        for(int i=0;i<4;i++){cairo_matrix_transform_point(&inv,&px[i],&py[i]);minx=fmin(minx,px[i]);maxx=fmax(maxx,px[i]);miny=fmin(miny,py[i]);maxy=fmax(maxy,py[i]);}
        if(!isfinite(minx)||!isfinite(maxx)||!isfinite(miny)||!isfinite(maxy)||fabs(minx)>1000000||fabs(maxx)>1000000||fabs(miny)>1000000||fabs(maxy)>1000000){cairo_surface_destroy(image);return FALSE;}
        if(rx){miny=0;maxy=ht;}else{minx=0;maxx=w;}
        double ux[4]={minx,maxx,maxx,minx},uy[4]={miny,miny,maxy,maxy};cairo_new_path(cr);
        for(int i=0;i<4;i++){cairo_matrix_transform_point(&forward,&ux[i],&uy[i]);if(i)cairo_line_to(cr,ux[i],uy[i]);else cairo_move_to(cr,ux[i],uy[i]);}
        cairo_close_path(cr);cairo_clip(cr);
    }
    cairo_pattern_t*pat=cairo_pattern_create_for_surface(image);cairo_pattern_set_matrix(pat,&inv);
    cairo_pattern_set_extend(pat,none?CAIRO_EXTEND_NONE:CAIRO_EXTEND_REPEAT);cairo_pattern_set_filter(pat,CAIRO_FILTER_BILINEAR);
    gboolean ok=cairo_pattern_status(pat)==CAIRO_STATUS_SUCCESS;if(ok){cairo_set_source(cr,pat);cairo_paint_with_alpha(cr,CLAMP(num(o,"alpha",1),0,1));}
    cairo_pattern_destroy(pat);cairo_surface_destroy(image);return ok;
}
static gboolean replay_level(cairo_t *cr,JsonArray *a,Host *host,unsigned level,unsigned *commands,uint64_t *pixels){
    guint ncommands=json_array_get_length(a);
    if(level>6||ncommands>*commands){fprintf(stderr,"Replay command/depth budget level=%u count=%u remaining=%u\n",level,ncommands,*commands);return FALSE;}
    *commands-=ncommands;
    unsigned depth=0;
    for(guint i=0;i<json_array_get_length(a);i++){
        JsonNode*n=json_array_get_element(a,i);if(!JSON_NODE_HOLDS_OBJECT(n)){fprintf(stderr,"Replay non-object at level=%u index=%u\n",level,i);return FALSE;}
        JsonObject*o=json_node_get_object(n);const char*op=str(o,"op","");
        if(!strcmp(op,"save")){if(++depth>128){fprintf(stderr,"Replay save overflow level=%u index=%u\n",level,i);return FALSE;}cairo_save(cr);continue;}
        if(!strcmp(op,"restore")){if(!depth){fprintf(stderr,"Replay restore underflow level=%u index=%u\n",level,i);return FALSE;}depth--;cairo_restore(cr);continue;}
        if(!strcmp(op,"clip")){if(axis_clip_sentinel(cr,o))continue;if(!path(cr,o)){fprintf(stderr,"Replay invalid clip level=%u index=%u\n",level,i);return FALSE;}cairo_set_fill_rule(cr,!strcmp(str(o,"fillRule",""),"evenodd")?CAIRO_FILL_RULE_EVEN_ODD:CAIRO_FILL_RULE_WINDING);cairo_clip(cr);continue;}
        cairo_save(cr);gboolean ok=transform(cr,o);
        gboolean filtered=json_object_has_member(o,"canvasFilter");double sigma=0;
        if(filtered&&(!ok||strcmp(op,"image")||!blur_sigma(o,&sigma)||!blur_geometry(cr,o))){
            fprintf(stderr,"Native blur refused: requires single bounded blur(px), source-over full nested image and integer unit geometry\n");ok=FALSE;
        }
        if(num(o,"shadowBlur",0)!=0||num(o,"shadowOffsetX",0)!=0||num(o,"shadowOffsetY",0)!=0)ok=FALSE;
        const char*composite=str(o,"compositeOperation","source-over");gboolean destination_in=!strcmp(composite,"destination-in");
        if(destination_in){if(!ok||strcmp(op,"image")||!mask_geometry(cr,o))ok=FALSE;}
        else if(strcmp(composite,"source-over")&&*composite)ok=FALSE;
        if(ok&&!strcmp(op,"clear")){
            cairo_set_operator(cr,CAIRO_OPERATOR_CLEAR);rectangle(cr,o);cairo_fill(cr);
        }else if(ok&&!strcmp(op,"rect")&&json_object_has_member(o,"pattern")){
            ok=pattern_rect(cr,o,host,level,commands,pixels);
        }else if(ok&&color(cr,o)){
            if(!strcmp(op,"rect")){rectangle(cr,o);cairo_fill(cr);}
            else if(!strcmp(op,"line")){cairo_move_to(cr,num(o,"x1",0),num(o,"y1",0));cairo_line_to(cr,num(o,"x2",0),num(o,"y2",0));cairo_set_line_width(cr,fmax(num(o,"width",1),0.01));cairo_stroke(cr);}
            else if(!strcmp(op,"path")){
                ok=path(cr,o);if(ok&&!strcmp(str(o,"mode",""),"fill")){cairo_set_fill_rule(cr,!strcmp(str(o,"fillRule",""),"evenodd")?CAIRO_FILL_RULE_EVEN_ODD:CAIRO_FILL_RULE_WINDING);cairo_fill(cr);}
                else if(ok&&!strcmp(str(o,"mode",""),"stroke")){cairo_set_line_width(cr,fmax(num(o,"width",1),0.01));cairo_stroke(cr);}else ok=FALSE;
            }else if(!strcmp(op,"text")){
                PangoLayout*l=pango_cairo_create_layout(cr);PangoFontDescription*d=font(o,TRUE);pango_layout_set_font_description(l,d);
                double w=width(l,str(o,"text",""),num(o,"letterSpacing",0)), x=num(o,"x",0),y=num(o,"y",0);const char*align=str(o,"align","left");
                if(!strcmp(align,"center"))x-=w/2;else if(!strcmp(align,"right")||!strcmp(align,"end"))x-=w;
                const char*base=str(o,"baseline","alphabetic");int lw,lh;pango_layout_get_size(l,&lw,&lh);
                if(!strcmp(base,"alphabetic"))y-=(double)pango_layout_get_baseline(l)/PANGO_SCALE;
                else if(!strcmp(base,"middle"))y-=(double)lh/(2*PANGO_SCALE);
                else if(!strcmp(base,"bottom")||!strcmp(base,"ideographic"))y-=(double)lh/PANGO_SCALE;
                else if(strcmp(base,"top")&&strcmp(base,"hanging"))ok=FALSE;
                if(ok){cairo_move_to(cr,x,y);if(boolean(o,"textStroke")){pango_cairo_layout_path(cr,l);cairo_set_line_width(cr,fmax(num(o,"strokeWidth",1),0.01));cairo_stroke(cr);}else pango_cairo_show_layout(cr,l);}
                pango_font_description_free(d);g_object_unref(l);
            }else if(!strcmp(op,"image")){
                const char*id=str(o,"imageId","");cairo_surface_t*img=host->images?g_hash_table_lookup(host->images,id):NULL;
                double x=num(o,"x",0),y=num(o,"y",0),w=num(o,"width",0),h=num(o,"height",0),sx=num(o,"sourceX",0),sy=num(o,"sourceY",0),sw=num(o,"sourceWidth",0),sh=num(o,"sourceHeight",0);
                cairo_surface_t*owned=NULL;NativeSourceCrop crop={0};JsonNode*child=json_object_get_member(o,"commands");
                if(child&&JSON_NODE_HOLDS_ARRAY(child)&&!*id){
                    double cw=num(o,"canvasWidth",0),ch=num(o,"canvasHeight",0);
                    uint64_t area=0;
                    if(cw>=1&&ch>=1&&cw<=2048&&ch<=2048&&floor(cw)==cw&&floor(ch)==ch)area=(uint64_t)cw*(uint64_t)ch;
                    if(!area||level>=6)ok=FALSE;
                    else{
                        ReplayMemo*m=host->replay_memo;RasterMemoEntry*e=memo_source(m,child,(int)cw,(int)ch);
                        owned=memo_take(m,e,level,commands,&ok);
                        if(owned)img=owned;
                        else if(ok){
                            crop=native_source_crop((int)cw,(int)ch,sx,sy,sw,sh,filtered,destination_in);
                            uint64_t actual=(uint64_t)crop.w*crop.h;
                            if(actual>*pixels)ok=FALSE;
                            else{
                                *pixels-=actual;unsigned before=*commands;
                                owned=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,crop.w,crop.h);
                                cairo_t*offscreen=cairo_create(owned);cairo_translate(offscreen,-crop.x,-crop.y);
                                ok=replay_level(offscreen,json_node_get_array(child),host,level+1,commands,pixels)&&cairo_surface_status(owned)==CAIRO_STATUS_SUCCESS;
                                cairo_destroy(offscreen);
                                if(ok){img=owned;
                                    if(actual==area){if(e&&before-*commands==e->commands)memo_store(m,e,owned);}
                                    else{host->crop_saved_pixels+=area-actual;host->crop_count++;}
                                }
                            }
                        }else ok=FALSE;
                    }
                    if(!ok)fprintf(stderr,"Native nested image admission refused level=%u area=%llu pixelsRemaining=%llu depthBudget=%d\n",level,(unsigned long long)area,(unsigned long long)*pixels,level>=6);
                }else if(child)ok=FALSE;
                if(!img||w<=0||h<=0||sw<=0||sh<=0)ok=FALSE;
                if(ok&&destination_in){ok=draw_destination_in(cr,o,img,pixels);}
                else if(ok&&filtered&&sigma>0){
                    ok=draw_blurred_image(cr,img,x,y,sigma,CLAMP(num(o,"alpha",1),0,1),pixels,&host->blur_work_remaining);
                }else if(ok){cairo_rectangle(cr,x,y,w,h);cairo_clip(cr);cairo_translate(cr,x,y);cairo_scale(cr,w/sw,h/sh);cairo_set_source_surface(cr,img,crop.x-sx,crop.y-sy);
                    cairo_pattern_set_filter(cairo_get_source(cr),json_object_has_member(o,"imageSmoothingEnabled")&&!boolean(o,"imageSmoothingEnabled")?CAIRO_FILTER_NEAREST:CAIRO_FILTER_BILINEAR);
                    cairo_paint_with_alpha(cr,CLAMP(num(o,"alpha",1),0,1));}
                if(owned)cairo_surface_destroy(owned);
                if(!ok)fprintf(stderr,"Image metadata: id=%s nested=%d canvas=%gx%g source=%gx%g target=%gx%g\n",*id?"external":"absent",child!=NULL,num(o,"canvasWidth",0),num(o,"canvasHeight",0),sw,sh,w,h);
            }else ok=FALSE;
        }else ok=FALSE;
        cairo_restore(cr);
        if(!ok||cairo_status(cr)!=CAIRO_STATUS_SUCCESS){JsonNode*gn=json_object_get_member(o,"gradient");if(gn&&JSON_NODE_HOLDS_OBJECT(gn))fprintf(stderr,"Gradient metadata: type=%s\n",str(json_node_get_object(gn),"type","unknown"));fprintf(stderr,"Unsupported or malformed paint command %u: %s [pattern=%d gradient=%d filter=%d shadow=%g composite=%s]\n",i,op,json_object_has_member(o,"pattern"),json_object_has_member(o,"gradient"),json_object_has_member(o,"canvasFilter"),num(o,"shadowBlur",0),str(o,"compositeOperation","source-over"));return FALSE;}
    }
    if(depth)fprintf(stderr,"Replay unbalanced save depth level=%u depth=%u\n",level,depth);
    return depth==0;
}
static gboolean replay(cairo_t *cr,JsonArray *a,Host *host){
    unsigned commands=MAX_COMMANDS;uint64_t pixels=16u*1024u*1024u;host->blur_work_remaining=16u*1024u*1024u;host->crop_count=0;host->crop_saved_pixels=0;
    ReplayMemo memo={0};memo_prepare(&memo,a);host->replay_memo=&memo;
    gboolean ok=replay_level(cr,a,host,0,&commands,&pixels);host->replay_memo=NULL;
    if(g_getenv("AURORA_NATIVE_REPLAY_DIAGNOSTICS"))fprintf(stderr,"NATIVE_REPLAY_MEMO hits=%u savedPixels=%llu peakRetainedPixels=%llu evictions=%u logicalCharged=%u cropCount=%u cropSavedPixels=%llu pixelsRemaining=%llu blurWorkRemaining=%llu success=%d\n",memo.hits,(unsigned long long)memo.saved_pixels,(unsigned long long)memo.peak,memo.evictions,memo.logical_charged,host->crop_count,(unsigned long long)host->crop_saved_pixels,(unsigned long long)pixels,(unsigned long long)host->blur_work_remaining,ok);
    if(memo.entries)g_hash_table_unref(memo.entries);return ok;
}
static gboolean read_bounded(const char*name,char**data,gsize*len,gsize max){
    GStatBuf st;if(g_stat(name,&st)||st.st_size<0||(gsize)st.st_size>max||!g_file_get_contents(name,data,len,NULL)||*len>max){fprintf(stderr,"Cannot read bounded input %s\n",name);return FALSE;}return TRUE;
}
static void draw(GtkDrawingArea*area,cairo_t*cr,int width,int height,gpointer opaque){
    (void)area;(void)width;(void)height;Host*h=opaque;cairo_set_source_surface(cr,h->surface,0,0);cairo_paint(cr);
    if(!h->drawn){h->drawn=TRUE;g_print("GTK_DRAW_CALLBACK_OK\n");}
}
static gboolean timeout_window(gpointer opaque){Host*h=opaque;g_main_loop_quit(h->loop);return G_SOURCE_REMOVE;}
static gboolean close_window(GtkWindow*win,gpointer opaque){(void)win;Host*h=opaque;g_main_loop_quit(h->loop);return TRUE;}
