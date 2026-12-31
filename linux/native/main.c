/* Script-disabled native Aurora host. The shared TypeScript engine makes ALL
 * HTML/CSS layout decisions; Cairo/Pango only consume its display list.
 * This deliberately bounded prototype accepts local fixture HTML, no network,
 * no page scripts, no host std/os QuickJS modules, and no silent paint fallback.
 */
#include <gtk/gtk.h>
#include <glib/gstdio.h>
#include <json-glib/json-glib.h>
#include <pango/pangocairo.h>
#include <quickjs.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define AURORA_MAX_INPUT (8u*1024u*1024u)
#define MAX_DISPLAY (1024u*1024u)
#define MAX_COMMANDS 10000u

typedef struct {
    JSRuntime *rt; JSContext *ctx; gint64 deadline; unsigned calls, requested;
    cairo_surface_t *surface;
    GMainLoop *loop; gboolean drawn;
} Host;

static int interrupted(JSContext *ctx, void *opaque) {
    (void)ctx; return g_get_monotonic_time() > ((Host *)opaque)->deadline;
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
static gboolean color(cairo_t *cr,JsonObject *o) {
    if(json_object_has_member(o,"gradient")||json_object_has_member(o,"pattern"))return FALSE;
    const char *s=str(o,"color","#000");GdkRGBA v;
    if(!strcmp(s,"transparent"))v=(GdkRGBA){0,0,0,0};
    else if(!gdk_rgba_parse(&v,s))return FALSE;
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
        for(guint j=1;j<len;j++){p[j-1]=json_array_get_double_element(s,j);if(!isfinite(p[j-1])||fabs(p[j-1])>1000000)return FALSE;}
        if(!strcmp(op,"M")&&len==3)cairo_move_to(cr,p[0],p[1]);
        else if(!strcmp(op,"L")&&len==3)cairo_line_to(cr,p[0],p[1]);
        else if(!strcmp(op,"C")&&len==7)cairo_curve_to(cr,p[0],p[1],p[2],p[3],p[4],p[5]);
        else if(!strcmp(op,"Q")&&len==5){double x,y;cairo_get_current_point(cr,&x,&y);cairo_curve_to(cr,x+2*(p[0]-x)/3,y+2*(p[1]-y)/3,p[2]+2*(p[0]-p[2])/3,p[3]+2*(p[1]-p[3])/3,p[2],p[3]);}
        else if(!strcmp(op,"Z")&&len==1)cairo_close_path(cr);else return FALSE;
    }return TRUE;
}
static gboolean transform(cairo_t*cr,JsonObject*o){
    JsonNode*n=json_object_get_member(o,"transform");if(!n)return TRUE;
    if(!JSON_NODE_HOLDS_ARRAY(n))return FALSE;
    JsonArray*a=json_node_get_array(n);if(json_array_get_length(a)!=6)return FALSE;
    double v[6];for(int i=0;i<6;i++){v[i]=json_array_get_double_element(a,i);if(!isfinite(v[i])||fabs(v[i])>1000000)return FALSE;}
    cairo_matrix_t m;cairo_matrix_init(&m,v[0],v[1],v[2],v[3],v[4],v[5]);cairo_transform(cr,&m);return TRUE;
}
static gboolean replay(cairo_t *cr,JsonArray *a){
    if(json_array_get_length(a)>MAX_COMMANDS)return FALSE;
    unsigned depth=0;
    for(guint i=0;i<json_array_get_length(a);i++){
        JsonNode*n=json_array_get_element(a,i);if(!JSON_NODE_HOLDS_OBJECT(n))return FALSE;
        JsonObject*o=json_node_get_object(n);const char*op=str(o,"op","");
        if(!strcmp(op,"save")){if(++depth>128)return FALSE;cairo_save(cr);continue;}
        if(!strcmp(op,"restore")){if(!depth)return FALSE;depth--;cairo_restore(cr);continue;}
        if(!strcmp(op,"clip")){if(!path(cr,o))return FALSE;cairo_set_fill_rule(cr,!strcmp(str(o,"fillRule",""),"evenodd")?CAIRO_FILL_RULE_EVEN_ODD:CAIRO_FILL_RULE_WINDING);cairo_clip(cr);continue;}
        cairo_save(cr);gboolean ok=transform(cr,o);
        if(json_object_has_member(o,"canvasFilter")||num(o,"shadowBlur",0)!=0||num(o,"shadowOffsetX",0)!=0||num(o,"shadowOffsetY",0)!=0)ok=FALSE;
        if(strcmp(str(o,"compositeOperation","source-over"),"source-over")&&strcmp(str(o,"compositeOperation","source-over"),""))ok=FALSE;
        if(ok&&!strcmp(op,"clear")){
            cairo_set_operator(cr,CAIRO_OPERATOR_CLEAR);rectangle(cr,o);cairo_fill(cr);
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
            }else ok=FALSE;
        }else ok=FALSE;
        cairo_restore(cr);
        if(!ok||cairo_status(cr)!=CAIRO_STATUS_SUCCESS){fprintf(stderr,"Unsupported or malformed paint command %u: %s\n",i,op);return FALSE;}
    }
    return depth==0;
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
int main(int argc,char**argv){
    if(argc!=7){fprintf(stderr,"usage: %s bundle.js page.html width height output.png --headless|--window|--window-smoke\n",argv[0]);return 2;}
    int w=atoi(argv[3]),height=atoi(argv[4]);if(w<1||height<1||w>2048||height>2048)return 2;
    gboolean window=strcmp(argv[6],"--headless")!=0,smoke=!strcmp(argv[6],"--window-smoke");
    if(window&&!smoke&&strcmp(argv[6],"--window"))return 2;
    Host h={0};char *bundle=NULL,*html=NULL;gsize bs=0,hs=0;int rc=1;JsonParser*parser=NULL;JSValue engine=JS_UNDEFINED,global=JS_UNDEFINED,result=JS_UNDEFINED;
    if(!read_bounded(argv[1],&bundle,&bs,AURORA_MAX_INPUT)||!read_bounded(argv[2],&html,&hs,256*1024))goto done;
    h.rt=JS_NewRuntime();if(!h.rt)goto done;
    JS_SetMemoryLimit(h.rt,192u*1024u*1024u);JS_SetMaxStackSize(h.rt,2u*1024u*1024u);
    h.deadline=g_get_monotonic_time()+20000000;JS_SetInterruptHandler(h.rt,interrupted,&h);h.ctx=JS_NewContext(h.rt);if(!h.ctx)goto done;
    JS_SetContextOpaque(h.ctx,&h);global=JS_GetGlobalObject(h.ctx);
    const char*names[]={"__auroraNativeResourceRequest","__auroraNativeResourceStart","__auroraNativeResourcePoll","__auroraNativeResourceCancel"};
    for(size_t i=0;i<G_N_ELEMENTS(names);i++)JS_SetPropertyStr(h.ctx,global,names[i],JS_NewCFunction(h.ctx,blocked,names[i],4));
    JS_SetPropertyStr(h.ctx,global,"__auroraNativeTextMeasure",JS_NewCFunction(h.ctx,measure,"measure",1));
    JSValue loaded=JS_Eval(h.ctx,bundle,bs,"aurora-engine.js",JS_EVAL_TYPE_GLOBAL);
    if(JS_IsException(loaded)){exception(h.ctx);goto done;}JS_FreeValue(h.ctx,loaded);
    engine=JS_GetPropertyStr(h.ctx,global,"AuroraAndroid");
    JSValue fn=JS_GetPropertyStr(h.ctx,engine,"load");
    JSValue args[]={JS_NewStringLen(h.ctx,html,hs),JS_NewInt32(h.ctx,w),JS_NewInt32(h.ctx,height),JS_NewString(h.ctx,"https://aurora.local/fixture.html")};
    result=JS_Call(h.ctx,fn,engine,4,args);for(int i=0;i<4;i++)JS_FreeValue(h.ctx,args[i]);JS_FreeValue(h.ctx,fn);
    if(JS_IsException(result)){exception(h.ctx);goto done;}
    for(int i=0;JS_IsPromise(result)&&JS_PromiseState(h.ctx,result)==JS_PROMISE_PENDING;i++){
        JSContext*job=NULL;if(i>=20000||g_get_monotonic_time()>h.deadline){fprintf(stderr,"Promise budget exceeded\n");goto done;}
        int job_result=JS_ExecutePendingJob(h.rt,&job);
        if(job_result<0){exception(job?job:h.ctx);goto done;}
        if(!job_result){fprintf(stderr,"Unsettled host-dependent promise\n");goto done;}
    }
    if(JS_IsPromise(result)){
        JSPromiseStateEnum state=JS_PromiseState(h.ctx,result);
        JSValue settled=JS_PromiseResult(h.ctx,result);JS_FreeValue(h.ctx,result);result=settled;
        if(state!=JS_PROMISE_FULFILLED){const char*s=JS_ToCString(h.ctx,result);fprintf(stderr,"Aurora load rejected: %s\n",s?s:"unknown");if(s)JS_FreeCString(h.ctx,s);goto done;}
    }
    size_t dl;const char*display=JS_ToCStringLen(h.ctx,&dl,result);if(!display)goto done;
    parser=json_parser_new();gboolean parsed=dl<=MAX_DISPLAY&&json_parser_load_from_data(parser,display,(gssize)dl,NULL);
    if(parsed){char *json_path=g_strconcat(argv[5],".json",NULL);parsed=g_file_set_contents(json_path,display,(gssize)dl,NULL);g_free(json_path);}
    JS_FreeCString(h.ctx,display);
    if(!parsed||!JSON_NODE_HOLDS_ARRAY(json_parser_get_root(parser))||h.requested){fprintf(stderr,"Display list invalid or external resource requested\n");goto done;}
    JsonArray*a=json_node_get_array(json_parser_get_root(parser));if(!json_array_get_length(a)||!h.calls)goto done;
    if(window)gtk_init();
    h.surface=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,w,height);cairo_t*cr=cairo_create(h.surface);
    gboolean painted=replay(cr,a);cairo_destroy(cr);
    if(!painted||cairo_surface_write_to_png(h.surface,argv[5])!=CAIRO_STATUS_SUCCESS)goto done;
    JSValue diagfn=JS_GetPropertyStr(h.ctx,engine,"getModuleDiagnostics"),diag=JS_Call(h.ctx,diagfn,engine,0,NULL);JS_FreeValue(h.ctx,diagfn);
    JSValue evals=JS_GetPropertyStr(h.ctx,diag,"scriptEvaluations"),modules=JS_GetPropertyStr(h.ctx,diag,"moduleEvaluations"),tags=JS_GetPropertyStr(h.ctx,diag,"scriptTags");int32_t ev=-1,me=-1,ta=-1;
    JS_ToInt32(h.ctx,&ev,evals);JS_ToInt32(h.ctx,&me,modules);JS_ToInt32(h.ctx,&ta,tags);JS_FreeValue(h.ctx,evals);JS_FreeValue(h.ctx,modules);JS_FreeValue(h.ctx,tags);JS_FreeValue(h.ctx,diag);
    if(ev||me||ta<0){fprintf(stderr,"Script isolation assertion failed\n");goto done;}
    printf("NATIVE_AURORA_FRAME commands=%u pangoCalls=%u externalRequests=%u scriptTags=%d scriptEvaluations=%d moduleEvaluations=%d size=%dx%d\n",json_array_get_length(a),h.calls,h.requested,ta,ev,me,w,height);
    if(window){
        GtkWidget*win=gtk_window_new(),*area=gtk_drawing_area_new();h.loop=g_main_loop_new(NULL,FALSE);
        gtk_window_set_title(GTK_WINDOW(win),"Aurora Linux | native prototype");
        gtk_window_set_default_size(GTK_WINDOW(win),w,height);
        gtk_window_set_resizable(GTK_WINDOW(win),FALSE);
        gtk_drawing_area_set_content_width(GTK_DRAWING_AREA(area),w);gtk_drawing_area_set_content_height(GTK_DRAWING_AREA(area),height);
        gtk_drawing_area_set_draw_func(GTK_DRAWING_AREA(area),draw,&h,NULL);gtk_window_set_child(GTK_WINDOW(win),area);
        g_signal_connect(win,"close-request",G_CALLBACK(close_window),&h);
        gtk_window_present(GTK_WINDOW(win));if(smoke)g_timeout_add(1000,timeout_window,&h);
        g_main_loop_run(h.loop);gtk_window_destroy(GTK_WINDOW(win));g_main_loop_unref(h.loop);
        if(!h.drawn)goto done;
    }
    rc=0;
done:
    if(h.ctx){JS_FreeValue(h.ctx,result);JS_FreeValue(h.ctx,engine);JS_FreeValue(h.ctx,global);JS_FreeContext(h.ctx);}
    if(h.rt)JS_FreeRuntime(h.rt);
    if(h.surface)cairo_surface_destroy(h.surface);
    if(parser)g_object_unref(parser);
    g_free(bundle);g_free(html);return rc;
}
