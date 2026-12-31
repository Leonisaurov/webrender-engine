#include "render_host.h"
#include <stdint.h>
#include "http_host.h"

#define AURORA_HOME "https://html.duckduckgo.com/html"

typedef struct { int id; gint64 due; } Timer;
typedef struct { int id; JSValue value; } Pending;
typedef struct { Host host; JSValue engine,svg_decoder; GArray *timers,*pending; char *url; unsigned next_request,total_bytes; int width,height; } Page;
typedef enum { NAV,BACK,FORWARD,RELOAD,TAP,SCROLL,KEY,TEXT,RESIZE,QUIT } Kind;
typedef struct { Kind type; gint epoch; guint64 document_id; int w,h; double x,y,dx,dy; char *text; } Command;
typedef struct App App;
typedef struct {
    App*app; gint epoch; guint64 document_id; gboolean navigated,noop; Kind action; cairo_surface_t *surface; char *url,*error,*input,*display,*diagnostics; int history_index,history_count,w,h; unsigned commands,requests,images; gint64 elapsed_ms;
} Result;
struct App {
    GtkWidget *window,*area,*address,*status,*back,*forward;
    GMainLoop *loop; GAsyncQueue *queue; GThread *worker; cairo_surface_t *surface;
    const char *bundle; const char *evidence;
    gint epoch; guint64 document_id; int w,h; double mx,my; gboolean closing,smoke,drawn; unsigned frames; int result_code;
};
static const char *kind_name(Kind type){static const char*names[]={"navigate","back","forward","reload","tap","scroll","key","text","resize","quit"};return names[type];}
static char *js_error(JSContext*ctx){JSValue e=JS_GetException(ctx);const char*s=JS_ToCString(ctx,e);char*r=g_strdup(s?s:"Engine failure");if(s)JS_FreeCString(ctx,s);JS_FreeValue(ctx,e);return r;}
static JSValue invoke(Page*p,const char *method,int argc,JSValue *args){
    JSContext*c=p->host.ctx;JSValue fn=JS_GetPropertyStr(c,p->engine,method);JSValue v=JS_Call(c,fn,p->engine,argc,args);
    JS_FreeValue(c,fn);for(int i=0;i<argc;i++)JS_FreeValue(c,args[i]);return v;
}
static char* js_string(JSContext*c,JSValue v){size_t n;const char*s=JS_ToCStringLen(c,&n,v);if(!s)return NULL;char*r=n<=MAX_DISPLAY?g_strndup(s,n):NULL;JS_FreeCString(c,s);return r;}
/* Decode a genuine SVG into an offscreen Cairo image by calling the same
 * Aurora SVG parser/painter. No browser engine or OS SVG renderer is used. */
static char* svg_descriptor(Page*p,NetResponse*r){
    Host*h=&p->host;JSContext*c=h->ctx;char*id=g_compute_checksum_for_data(G_CHECKSUM_SHA256,r->body->data,r->body->len);
    cairo_surface_t*cached=g_hash_table_lookup(h->images,id);
    if(cached){char*d=g_strdup_printf("{\"id\":\"%s\",\"width\":%d,\"height\":%d}",id,cairo_image_surface_get_width(cached),cairo_image_surface_get_height(cached));g_free(id);return d;}
    if(g_hash_table_size(h->images)>=4||JS_IsUndefined(p->svg_decoder)||!g_utf8_validate((const char*)r->body->data,r->body->len,NULL)){g_free(id);return NULL;}
    JSValue in=JS_NewStringLen(c,(const char*)r->body->data,r->body->len),v=JS_Call(c,p->svg_decoder,JS_UNDEFINED,1,&in);JS_FreeValue(c,in);
    if(JS_IsException(v)){JSValue e=JS_GetException(c);JS_FreeValue(c,e);g_free(id);return NULL;}
    char*raw=js_string(c,v);JS_FreeValue(c,v);if(!raw){g_free(id);return NULL;}
    JsonParser*parser=json_parser_new();char*descriptor=NULL;
    if(json_parser_load_from_data(parser,raw,-1,NULL)&&JSON_NODE_HOLDS_OBJECT(json_parser_get_root(parser))){
        JsonObject*o=json_node_get_object(json_parser_get_root(parser));double width=num(o,"width",0),height=num(o,"height",0);
        JsonNode*n=json_object_get_member(o,"commands");
        if(width>=1&&height>=1&&width<=1024&&height<=1024&&floor(width)==width&&floor(height)==height&&n&&JSON_NODE_HOLDS_ARRAY(n)){
            cairo_surface_t*image=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,(int)width,(int)height);cairo_t*cr=cairo_create(image);
            gboolean ok=replay(cr,json_node_get_array(n),h)&&cairo_surface_status(image)==CAIRO_STATUS_SUCCESS;cairo_destroy(cr);
            if(ok){g_hash_table_insert(h->images,g_strdup(id),image);descriptor=g_strdup_printf("{\"id\":\"%s\",\"width\":%d,\"height\":%d}",id,(int)width,(int)height);}else cairo_surface_destroy(image);
        }
    }
    g_object_unref(parser);g_free(raw);g_free(id);return descriptor;
}
static JSValue request(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){
    (void)self;Page*p=((Host*)JS_GetContextOpaque(c))->browser;
    if(argc<3)return JS_ThrowTypeError(c,"Resource arguments");
    const char*url=JS_ToCString(c,argv[0]),*dest=JS_ToCString(c,argv[1]),*method=JS_ToCString(c,argv[2]);
    JSValue result=JS_UNDEFINED;NetResponse*r=NULL;char*err=NULL,*descriptor=NULL;
    if(!url||!dest||!method||strcmp(method,"GET")|| (strcmp(dest,"stylesheet")&&strcmp(dest,"image")&&strcmp(dest,"svg"))){err=g_strdup("Resource kind not supported");goto done;}
    r=fetch_url(&p->host,url,FALSE,p->url,&err);if(!r)goto done;
    if(r->body->len>NET_LIMIT_PAGE-p->total_bytes){err=g_strdup("Page byte budget exceeded");goto done;}p->total_bytes+=r->body->len;
    if(!strcmp(dest,"image")){descriptor=!g_ascii_strncasecmp(r->mime,"image/svg+xml",13)?svg_descriptor(p,r):png_descriptor(&p->host,r);if(!descriptor){err=g_strdup("Unsupported or oversized image");goto done;}}
    else if(!g_utf8_validate((const char*)r->body->data,r->body->len,NULL)){err=g_strdup("Text resource is not UTF-8");goto done;}
    else if(!strcmp(dest,"svg")&&g_ascii_strncasecmp(r->mime,"image/svg+xml",13)){err=g_strdup("SVG resource requires image/svg+xml");goto done;}
    result=JS_NewObject(c);JS_SetPropertyStr(c,result,"status",JS_NewInt32(c,(int)r->status));JS_SetPropertyStr(c,result,"statusText",JS_NewString(c,"OK"));
    JS_SetPropertyStr(c,result,"url",JS_NewString(c,r->url));JS_SetPropertyStr(c,result,"redirected",JS_NewBool(c,r->redirected));JS_SetPropertyStr(c,result,"type",JS_NewString(c,"basic"));
    JSValue headers=JS_NewObject(c);JS_SetPropertyStr(c,headers,"content-type",JS_NewString(c,r->mime));JS_SetPropertyStr(c,result,"headers",headers);
    JS_SetPropertyStr(c,result,"body",descriptor?JS_NewString(c,descriptor):JS_NewStringLen(c,(const char*)r->body->data,r->body->len));
done:
    if(url)JS_FreeCString(c,url);if(dest)JS_FreeCString(c,dest);if(method)JS_FreeCString(c,method);net_free(r);g_free(descriptor);
    if(err){JSValue e=JS_ThrowTypeError(c,"%s",err);g_free(err);return e;}return result;
}
static JSValue start_request(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){
    Page*p=((Host*)JS_GetContextOpaque(c))->browser;if(p->pending->len>=4)return JS_NewInt32(c,-1);
    JSValue v=request(c,self,argc,argv);if(JS_IsException(v))return v;
    Pending row={(int)++p->next_request,v};g_array_append_val(p->pending,row);return JS_NewInt32(c,row.id);
}
static JSValue completed_request(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){
    (void)self;Page*p=((Host*)JS_GetContextOpaque(c))->browser;int32_t id;
    if(argc!=1||JS_ToInt32(c,&id,argv[0]))return JS_ThrowTypeError(c,"Invalid request ID");
    for(guint i=0;i<p->pending->len;i++){Pending row=g_array_index(p->pending,Pending,i);if(row.id==id){g_array_remove_index(p->pending,i);return row.value;}}return JS_NULL;
}
static JSValue cancel_request(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){JSValue v=completed_request(c,self,argc,argv);if(JS_IsException(v))return v;JS_FreeValue(c,v);return JS_UNDEFINED;}
static JSValue schedule_timer(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){
    (void)self;Page*p=((Host*)JS_GetContextOpaque(c))->browser;int32_t id,delay;
    if(argc<2||JS_ToInt32(c,&id,argv[0])||JS_ToInt32(c,&delay,argv[1])||p->timers->len>=256)return JS_ThrowRangeError(c,"Timer budget");
    Timer timer={id,g_get_monotonic_time()+1000LL*CLAMP(delay,1,1000)};g_array_append_val(p->timers,timer);return JS_UNDEFINED;
}
static JSValue cancel_timer(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){
    (void)self;Page*p=((Host*)JS_GetContextOpaque(c))->browser;int32_t id;
    if(argc!=1||JS_ToInt32(c,&id,argv[0]))return JS_ThrowTypeError(c,"Timer ID");
    for(guint i=0;i<p->timers->len;i++)if(g_array_index(p->timers,Timer,i).id==id){g_array_remove_index(p->timers,i);break;}return JS_UNDEFINED;
}
static JSValue await_value(Page*p,JSValue v,char**error){
    JSContext*c=p->host.ctx;JSRuntime*rt=p->host.rt;
    for(unsigned count=0;JS_IsPromise(v)&&JS_PromiseState(c,v)==JS_PROMISE_PENDING;count++){
        if(count>=20000||cancelled(&p->host)){*error=g_strdup("Engine cancelled or task deadline exceeded");JS_FreeValue(c,v);return JS_EXCEPTION;}
        JSContext*job=NULL;int n=JS_ExecutePendingJob(rt,&job);
        if(n<0){*error=js_error(job?job:c);JS_FreeValue(c,v);return JS_EXCEPTION;}
        if(n)continue;
        if(!p->timers->len){*error=g_strdup("Engine promise requires unsupported host operation");JS_FreeValue(c,v);return JS_EXCEPTION;}
        guint i=0;for(guint j=1;j<p->timers->len;j++)if(g_array_index(p->timers,Timer,j).due<g_array_index(p->timers,Timer,i).due)i=j;
        Timer t=g_array_index(p->timers,Timer,i);gint64 diff=t.due-g_get_monotonic_time();if(diff>0){g_usleep(MIN(diff,10000));continue;}
        g_array_remove_index(p->timers,i);JSValue arg=JS_NewInt32(c,t.id),frame=invoke(p,"runScheduledTimer",1,&arg);
        if(JS_IsException(frame)){*error=js_error(c);JS_FreeValue(c,v);return JS_EXCEPTION;}JS_FreeValue(c,frame);
    }
    if(JS_IsException(v)){*error=js_error(c);return v;}
    if(JS_IsPromise(v)){JSPromiseStateEnum state=JS_PromiseState(c,v);JSValue settled=JS_PromiseResult(c,v);JS_FreeValue(c,v);v=settled;
        if(state!=JS_PROMISE_FULFILLED){*error=js_string(c,v);if(!*error)*error=g_strdup("Rejected engine task");JS_FreeValue(c,v);return JS_EXCEPTION;}}
    return v;
}
static void page_free(Page*p){
    if(!p)return;Host*h=&p->host;
    if(h->ctx){for(guint i=0;i<p->pending->len;i++)JS_FreeValue(h->ctx,g_array_index(p->pending,Pending,i).value);JS_FreeValue(h->ctx,p->engine);JS_FreeValue(h->ctx,p->svg_decoder);JS_FreeContext(h->ctx);}
    if(h->rt)JS_FreeRuntime(h->rt);if(h->images)g_hash_table_unref(h->images);g_array_unref(p->pending);g_array_unref(p->timers);g_free(p->url);g_free(p);
}
static Page *page_new(App*a,Command*cmd,const char*url,char**error,char**display){
    Page*p=g_new0(Page,1);Host*h=&p->host;p->engine=JS_UNDEFINED;p->svg_decoder=JS_UNDEFINED;p->timers=g_array_new(FALSE,FALSE,sizeof(Timer));p->pending=g_array_new(FALSE,FALSE,sizeof(Pending));
    h->browser=p;h->cancel_epoch=&a->epoch;h->epoch=cmd->epoch;h->deadline=g_get_monotonic_time()+18000000;
    h->images=g_hash_table_new_full(g_str_hash,g_str_equal,g_free,(GDestroyNotify)cairo_surface_destroy);
    p->width=cmd->w;p->height=cmd->h;
    NetResponse*r=fetch_url(h,url,TRUE,NULL,error);if(!r)goto fail;
    if(a->evidence){char*body=g_ascii_strdown((const char*)r->body->data,r->body->len);gboolean challenge=strstr(body,"bots use duckduckgo")||strstr(body,"complete the following challenge")||strstr(body,"anomaly-modal");g_print("DOCUMENT_HTTP status=%ld bytes=%u challenge=%d\n",r->status,r->body->len,challenge);fflush(stdout);g_free(body);}
    if(!g_utf8_validate((const char*)r->body->data,r->body->len,NULL)){*error=g_strdup("Document is not valid UTF-8");net_free(r);goto fail;}
    p->total_bytes=r->body->len;p->url=g_strdup(r->url);
    h->rt=JS_NewRuntime();if(!h->rt){*error=g_strdup("Runtime allocation failed");net_free(r);goto fail;}
    JS_SetMemoryLimit(h->rt,192u*1024u*1024u);JS_SetMaxStackSize(h->rt,2u*1024u*1024u);JS_SetInterruptHandler(h->rt,interrupted,h);
    h->ctx=JS_NewContext(h->rt);if(!h->ctx){*error=g_strdup("Context allocation failed");net_free(r);goto fail;}JSContext*c=h->ctx;
    JS_SetContextOpaque(c,h);JSValue global=JS_GetGlobalObject(c);renderer_host_fallbacks(c,global);
    struct { const char*name;JSCFunction*func;int count; } funcs[]={
      {"__auroraNativeResourceRequest",request,3},{"__auroraNativeResourceStart",start_request,4},{"__auroraNativeResourcePoll",completed_request,1},{"__auroraNativeResourceCancel",cancel_request,1},
      {"__auroraNativeScheduleTimer",schedule_timer,3},{"__auroraNativeCancelTimer",cancel_timer,1},{"__auroraNativeTextMeasure",measure,1}};
    for(gsize i=0;i<G_N_ELEMENTS(funcs);i++)JS_SetPropertyStr(c,global,funcs[i].name,JS_NewCFunction(c,funcs[i].func,funcs[i].name,funcs[i].count));
    JSValue eval=JS_Eval(c,a->bundle,strlen(a->bundle),"aurora-engine.js",JS_EVAL_TYPE_GLOBAL);
    if(JS_IsException(eval)){*error=js_error(c);JS_FreeValue(c,global);net_free(r);goto fail;}JS_FreeValue(c,eval);
    p->engine=JS_GetPropertyStr(c,global,"AuroraAndroid");p->svg_decoder=JS_GetPropertyStr(c,global,"__auroraLinuxDecodeSvg");JSAtom svg_atom=JS_NewAtom(c,"__auroraLinuxDecodeSvg");JS_DeleteProperty(c,global,svg_atom,0);JS_FreeAtom(c,svg_atom);JS_FreeValue(c,global);
    JSValue args[]={JS_NewStringLen(c,(const char*)r->body->data,r->body->len),JS_NewInt32(c,p->width),JS_NewInt32(c,p->height),JS_NewString(c,p->url)};
    net_free(r);JSValue v=await_value(p,invoke(p,"load",4,args),error);if(JS_IsException(v))goto fail;
    *display=js_string(c,v);JS_FreeValue(c,v);if(!*display){*error=g_strdup("Invalid display list");goto fail;}
    JSValue d=invoke(p,"getModuleDiagnostics",0,NULL);
    JSValue e=JS_GetPropertyStr(c,d,"scriptEvaluations"),m=JS_GetPropertyStr(c,d,"moduleEvaluations");int32_t ev=-1,me=-1;JS_ToInt32(c,&ev,e);JS_ToInt32(c,&me,m);JS_FreeValue(c,e);JS_FreeValue(c,m);JS_FreeValue(c,d);
    if(ev||me){*error=g_strdup("Page scripting is not disabled");g_clear_pointer(display,g_free);goto fail;}
    return p;
fail:page_free(p);return NULL;
}
static cairo_surface_t *raster(Page*p,const char*display,unsigned*commands){
    JsonParser*parser=json_parser_new();cairo_surface_t*image=NULL;
    gsize bytes=strlen(display);GError*parse_error=NULL;
    if(bytes>MAX_DISPLAY){fprintf(stderr,"Raster input exceeds display budget: %zu bytes\n",bytes);goto done;}
    if(!json_parser_load_from_data(parser,display,-1,&parse_error)){fprintf(stderr,"Raster JSON parse failed bytes=%zu reason=%s\n",bytes,parse_error?parse_error->message:"unknown");g_clear_error(&parse_error);goto done;}
    if(!JSON_NODE_HOLDS_ARRAY(json_parser_get_root(parser))){fprintf(stderr,"Raster expected array bytes=%zu\n",bytes);goto done;}
    JsonArray*a=json_node_get_array(json_parser_get_root(parser));*commands=json_array_get_length(a);
    image=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,p->width,p->height);cairo_t*cr=cairo_create(image);
    gboolean ok=replay(cr,a,&p->host);cairo_destroy(cr);if(!ok||cairo_surface_status(image)!=CAIRO_STATUS_SUCCESS){cairo_surface_destroy(image);image=NULL;}
done:g_object_unref(parser);return image;
}
static void free_command(Command*c){g_free(c->text);g_free(c);}
static void free_result(Result*r){if(r->surface)cairo_surface_destroy(r->surface);g_free(r->url);g_free(r->error);g_free(r->input);g_free(r->display);g_free(r->diagnostics);g_free(r);}
static gboolean publish_main(gpointer opaque){
    Result*r=opaque;App*a=r->app;
    if(a->closing||r->epoch!=g_atomic_int_get(&a->epoch)){if(a->evidence&&!a->closing){g_print("STALE_RESULT_DISCARDED action=%s\n",kind_name(r->action));fflush(stdout);}free_result(r);return G_SOURCE_REMOVE;}
    gtk_widget_set_sensitive(a->back,r->history_index>0);gtk_widget_set_sensitive(a->forward,r->history_index+1<r->history_count);
    if(r->noop){gtk_label_set_text(GTK_LABEL(a->status),"Ready");free_result(r);return G_SOURCE_REMOVE;}
    if(r->error){gtk_label_set_text(GTK_LABEL(a->status),r->error);if(a->evidence){g_print("ERROR action=%s %s\n",kind_name(r->action),r->error);fflush(stdout);}free_result(r);return G_SOURCE_REMOVE;}
    if(r->surface){a->document_id=r->document_id;if(a->surface)cairo_surface_destroy(a->surface);a->surface=cairo_surface_reference(r->surface);gtk_widget_queue_draw(a->area);a->frames++;}
    if(r->url&&r->navigated){gtk_editable_set_text(GTK_EDITABLE(a->address),r->url);if(a->evidence)g_print("ADDRESS %s\n",gtk_editable_get_text(GTK_EDITABLE(a->address)));}
    char*status=g_strdup_printf("%ux%u | %u commands | %u requests | %lld ms",(unsigned)r->w,(unsigned)r->h,r->commands,r->requests,(long long)r->elapsed_ms);gtk_label_set_text(GTK_LABEL(a->status),status);g_free(status);
    if(a->evidence&&r->surface){
        char*path=g_strdup_printf("%s/frame-%03u.png",a->evidence,a->frames);cairo_surface_write_to_png(r->surface,path);g_free(path);
        if(r->display){char*listpath=g_strdup_printf("%s/frame-%03u.json",a->evidence,a->frames);g_file_set_contents(listpath,r->display,-1,NULL);g_free(listpath);}
        if(r->diagnostics){g_print("PAGE_DIAGNOSTICS %s\n",r->diagnostics);}
        g_print("FRAME %u action=%s url=%s size=%dx%d commands=%u requests=%u images=%u history=%d/%d ms=%lld input=%s\n",a->frames,kind_name(r->action),r->url?r->url:"",r->w,r->h,r->commands,r->requests,r->images,r->history_index+1,r->history_count,(long long)r->elapsed_ms,r->input?r->input:"{}");fflush(stdout);
    }
    free_result(r);return G_SOURCE_REMOVE;
}
static void send_result(Result*r){GSource*s=g_idle_source_new();g_source_set_callback(s,publish_main,r,NULL);g_source_attach(s,g_main_context_default());g_source_unref(s);}
static char* navigation_target(char*display){
    char*nl=strchr(display,'\n');if(!nl||!strncmp(display,"null\n",5))return NULL;
    JsonParser*p=json_parser_new();char*target=NULL;if(json_parser_load_from_data(p,display,nl-display,NULL)){JsonNode*n=json_parser_get_root(p);if(JSON_NODE_HOLDS_VALUE(n)&&json_node_get_value_type(n)==G_TYPE_STRING)target=g_strdup(json_node_get_string(n));}g_object_unref(p);return target;
}
static gpointer worker(gpointer data){
    App*a=data;Page*p=NULL;GPtrArray*history=g_ptr_array_new_with_free_func(g_free);int at=-1;guint64 document_id=0;
    while(TRUE){
        Command*c=g_async_queue_pop(a->queue);if(c->type==QUIT){free_command(c);break;}
        if(c->epoch!=g_atomic_int_get(&a->epoch)){free_command(c);continue;}
        gboolean page_input=c->type==TAP||c->type==SCROLL||c->type==KEY||c->type==TEXT;
        if(page_input&&(!p||c->document_id!=document_id)){if(a->evidence){g_print("STALE_INPUT_DISCARDED action=%s\n",kind_name(c->type));fflush(stdout);}free_command(c);continue;}
        Result*r=g_new0(Result,1);r->app=a;r->epoch=c->epoch;r->action=c->type;gint64 start=g_get_monotonic_time();
        char*display=NULL,*target=NULL;gboolean changed_page=FALSE;int new_history=at;
        if(c->type==NAV)target=g_strdup(c->text);
        else if(c->type==BACK&&at>0){new_history=at-1;target=g_strdup(g_ptr_array_index(history,new_history));}
        else if(c->type==FORWARD&&at+1<(int)history->len){new_history=at+1;target=g_strdup(g_ptr_array_index(history,new_history));}
        else if(c->type==RELOAD&&at>=0)target=g_strdup(g_ptr_array_index(history,at));
        else if(c->type==BACK||c->type==FORWARD||c->type==RELOAD)r->noop=TRUE;
        else if(p&&(c->type==TAP||c->type==SCROLL||c->type==KEY||c->type==TEXT||c->type==RESIZE)){
            Host*h=&p->host;JSContext*ctx=h->ctx;h->epoch=c->epoch;h->deadline=g_get_monotonic_time()+5000000;h->calls=0;
            JSValue args[4];const char*method=NULL;int n=0;
            if(c->type==TAP){method="tapAt";args[0]=JS_NewFloat64(ctx,c->x);args[1]=JS_NewFloat64(ctx,c->y);n=2;}
            else if(c->type==SCROLL){method="scrollAt";args[0]=JS_NewFloat64(ctx,c->x);args[1]=JS_NewFloat64(ctx,c->y);args[2]=JS_NewFloat64(ctx,c->dx);args[3]=JS_NewFloat64(ctx,c->dy);n=4;}
            else if(c->type==RESIZE){method="setViewport";args[0]=JS_NewInt32(ctx,c->w);args[1]=JS_NewInt32(ctx,c->h);n=2;p->width=c->w;p->height=c->h;}
            else {method=c->type==KEY?"dispatchKey":"commitText";args[0]=JS_NewString(ctx,c->text);n=1;}
            JSValue v=await_value(p,invoke(p,method,n,args),&r->error);if(!JS_IsException(v)){display=js_string(ctx,v);JS_FreeValue(ctx,v);}
            if(c->type==TAP&&display){target=navigation_target(display);if(target){g_clear_pointer(&display,g_free);changed_page=TRUE;}
                else if(g_str_has_prefix(display,"null\n")){char*tail=g_strdup(display+5);g_free(display);display=tail;}}
            else if(c->type==KEY&&display){JSValue nav=invoke(p,"consumeNavigation",0,NULL);if(!JS_IsException(nav)){char*address=js_string(ctx,nav);if(address&&*address){target=address;changed_page=TRUE;g_clear_pointer(&display,g_free);}else g_free(address);JS_FreeValue(ctx,nav);}}

        }
        if(target){
            Page*next=page_new(a,c,target,&r->error,&display);
            if(next){r->surface=raster(next,display,&r->commands);if(!r->surface){g_clear_pointer(&r->error,g_free);r->error=g_strdup("Unsupported paint list");page_free(next);}
                else if(c->epoch!=g_atomic_int_get(&a->epoch)){page_free(next);g_clear_pointer(&r->error,g_free);r->error=g_strdup("Cancelled");cairo_surface_destroy(r->surface);r->surface=NULL;}
                else {page_free(p);p=next;document_id++;r->navigated=TRUE;
                    if(c->type==NAV||changed_page){while((int)history->len>at+1)g_ptr_array_remove_index(history,history->len-1);g_ptr_array_add(history,g_strdup(p->url));at++;if(history->len>64){g_ptr_array_remove_index(history,0);at--;}}
                    else {at=new_history;g_free(g_ptr_array_index(history,at));g_ptr_array_index(history,at)=g_strdup(p->url);}
                }}
        }else if(display&&p){r->surface=raster(p,display,&r->commands);if(!r->surface&&!r->error)r->error=g_strdup("Unsupported paint list");}
        if(p){r->url=g_strdup(p->url);r->requests=p->host.requested;r->images=g_hash_table_size(p->host.images);r->w=p->width;r->h=p->height;
            if(!r->error&&a->evidence){JSValue input=invoke(p,"textInputState",0,NULL);if(!JS_IsException(input)){r->input=js_string(p->host.ctx,input);JS_FreeValue(p->host.ctx,input);}}}
        if(a->evidence&&r->surface&&display){r->display=g_strdup(display);
            if(target&&p){JSContext*ctx=p->host.ctx;JSValue diag=JS_NewObject(ctx);
                const char*names[]={"getModuleDiagnostics","getStylesheetDiagnostics","getEngineFontDiagnostics","getPageErrors","getEngineWarnings"};
                for(gsize i=0;i<G_N_ELEMENTS(names);i++){JSValue v=invoke(p,names[i],0,NULL);if(JS_IsException(v)){JSValue e=JS_GetException(ctx);JS_FreeValue(ctx,e);}else JS_SetPropertyStr(ctx,diag,names[i],v);}
                JSValue v=JS_JSONStringify(ctx,diag,JS_UNDEFINED,JS_UNDEFINED);if(!JS_IsException(v))r->diagnostics=js_string(ctx,v);JS_FreeValue(ctx,v);JS_FreeValue(ctx,diag);
            }}
        r->document_id=document_id;r->history_index=at;r->history_count=(int)history->len;r->elapsed_ms=(g_get_monotonic_time()-start)/1000;
        if(r->surface||r->error||r->noop)send_result(r);else free_result(r);g_free(display);g_free(target);free_command(c);
    }
    page_free(p);g_ptr_array_unref(history);return NULL;
}
static void enqueue(App*a,Kind type,const char*text,double x,double y,double dx,double dy){
    gboolean nav=type==NAV||type==BACK||type==FORWARD||type==RELOAD;
    if(a->closing)return;
    if(g_async_queue_length(a->queue)>32){gtk_label_set_text(GTK_LABEL(a->status),"Input queue busy");return;}
    Command*c=g_new0(Command,1);c->type=type;c->document_id=a->document_id;c->w=a->w;c->h=a->h;c->text=g_strdup(text);c->x=x;c->y=y;c->dx=dx;c->dy=dy;
    if(nav){g_atomic_int_inc(&a->epoch);gtk_label_set_text(GTK_LABEL(a->status),"Loading...");}
    c->epoch=g_atomic_int_get(&a->epoch);g_async_queue_push(a->queue,c);
}
static void activate(GtkEntry*entry,gpointer opaque){App*a=opaque;const char*value=gtk_editable_get_text(GTK_EDITABLE(entry));
    if(value[0]=='?'&&value[1]==' '){char*query=g_strdup(value+2);g_strstrip(query);
        if(!*query||strlen(query)>1000){gtk_label_set_text(GTK_LABEL(a->status),"Enter a nonempty search of at most 1000 bytes");g_free(query);return;}
        char*encoded=g_uri_escape_string(query,NULL,FALSE);char*url=g_strdup_printf(AURORA_HOME "/?q=%s",encoded);enqueue(a,NAV,url,0,0,0,0);g_free(url);g_free(encoded);g_free(query);
    }else enqueue(a,NAV,value,0,0,0,0);
}
static void home(GtkButton*b,gpointer opaque){(void)b;enqueue(opaque,NAV,AURORA_HOME,0,0,0,0);}
static void go(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;activate(GTK_ENTRY(a->address),a);}
static void back(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;if(gtk_widget_get_sensitive(a->back))enqueue(a,BACK,NULL,0,0,0,0);}
static void forward(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;if(gtk_widget_get_sensitive(a->forward))enqueue(a,FORWARD,NULL,0,0,0,0);}
static void reload(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;if(a->document_id)enqueue(a,RELOAD,NULL,0,0,0,0);}
static void stop(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;g_atomic_int_inc(&a->epoch);gtk_label_set_text(GTK_LABEL(a->status),"Stopped");if(a->evidence){g_print("STOP_REQUESTED\n");fflush(stdout);}}
static void click(GtkGestureClick*g,int count,double x,double y,gpointer opaque){(void)g;(void)count;App*a=opaque;gtk_widget_grab_focus(a->area);enqueue(a,TAP,NULL,x,y,0,0);}
static void motion(GtkEventControllerMotion*c,double x,double y,gpointer opaque){(void)c;App*a=opaque;a->mx=x;a->my=y;}
static gboolean scroll(GtkEventControllerScroll*c,double dx,double dy,gpointer opaque){(void)c;App*a=opaque;enqueue(a,SCROLL,NULL,a->mx,a->my,dx*80,dy*80);return TRUE;}
static gboolean key(GtkEventControllerKey*c,guint val,guint code,GdkModifierType mods,gpointer opaque){
    (void)c;(void)code;App*a=opaque;if(mods&(GDK_CONTROL_MASK|GDK_ALT_MASK|GDK_SUPER_MASK))return FALSE;
    const char*name=NULL;switch(val){case GDK_KEY_BackSpace:name="Backspace";break;case GDK_KEY_Delete:name="Delete";break;case GDK_KEY_Return:name="Enter";break;case GDK_KEY_Tab:name="Tab";break;case GDK_KEY_Left:name="ArrowLeft";break;case GDK_KEY_Right:name="ArrowRight";break;case GDK_KEY_Up:name="ArrowUp";break;case GDK_KEY_Down:name="ArrowDown";break;case GDK_KEY_Home:name="Home";break;case GDK_KEY_End:name="End";break;}
    if(name){enqueue(a,KEY,name,0,0,0,0);return TRUE;}gunichar cp=gdk_keyval_to_unicode(val);if(cp&&g_unichar_isprint(cp)){char s[8]={0};g_unichar_to_utf8(cp,s);enqueue(a,TEXT,s,0,0,0,0);return TRUE;}return FALSE;
}
static gboolean global_keys(GtkEventControllerKey*c,guint val,guint code,GdkModifierType mods,gpointer opaque){
    (void)c;(void)code;App*a=opaque;
    if((mods&GDK_CONTROL_MASK)&&(val==GDK_KEY_q||val==GDK_KEY_Q)){a->closing=TRUE;g_atomic_int_inc(&a->epoch);g_main_loop_quit(a->loop);return TRUE;}
    if((mods&GDK_CONTROL_MASK)&&(val==GDK_KEY_l||val==GDK_KEY_L)){gtk_widget_grab_focus(a->address);gtk_editable_select_region(GTK_EDITABLE(a->address),0,-1);return TRUE;}
    if((mods&GDK_CONTROL_MASK)&&(val==GDK_KEY_r||val==GDK_KEY_R)){reload(NULL,a);return TRUE;}
    if((mods&GDK_ALT_MASK)&&val==GDK_KEY_Left){back(NULL,a);return TRUE;}
    if((mods&GDK_ALT_MASK)&&val==GDK_KEY_Right){forward(NULL,a);return TRUE;}
    if((mods&GDK_ALT_MASK)&&val==GDK_KEY_Home){home(NULL,a);return TRUE;}
    if(val==GDK_KEY_Escape){stop(NULL,a);return TRUE;}return FALSE;
}
static void resize(GtkDrawingArea*area,int w,int h,gpointer opaque){(void)area;App*a=opaque;if(w<100||h<100||w>2048||h>2048||(w==a->w&&h==a->h))return;a->w=w;a->h=h;enqueue(a,RESIZE,NULL,0,0,0,0);}
static void draw_browser(GtkDrawingArea*area,cairo_t*cr,int w,int h,gpointer opaque){App*a=opaque;
    if(a->surface){cairo_set_source_surface(cr,a->surface,0,0);cairo_paint(cr);if(!a->drawn){a->drawn=TRUE;graphene_rect_t bounds;
    if(gtk_widget_compute_bounds(GTK_WIDGET(area),a->window,&bounds))g_print("AREA %d %d %d %d\n",(int)bounds.origin.x,(int)bounds.origin.y,w,h);
    g_print("GTK_NATIVE_DRAW backend=%s\n",G_OBJECT_TYPE_NAME(gdk_display_get_default()));fflush(stdout);}}
}
static gboolean close_app(GtkWindow*w,gpointer opaque){(void)w;App*a=opaque;a->closing=TRUE;g_atomic_int_inc(&a->epoch);g_main_loop_quit(a->loop);return TRUE;}
static gboolean smoke_done(gpointer opaque){App*a=opaque;if(a->drawn){close_app(GTK_WINDOW(a->window),a);return G_SOURCE_REMOVE;}return G_SOURCE_CONTINUE;}
static gboolean smoke_deadline(gpointer opaque){App*a=opaque;if(!a->drawn)a->result_code=1;close_app(GTK_WINDOW(a->window),a);return G_SOURCE_REMOVE;}
static GtkWidget*button(GtkWidget*box,const char*label,GCallback fn,App*a){GtkWidget*b=gtk_button_new_with_label(label);g_signal_connect(b,"clicked",fn,a);gtk_box_append(GTK_BOX(box),b);return b;}
int main(int argc,char**argv){
    if(argc<2){fprintf(stderr,"usage: %s bundle.js [http(s)://url] [evidence-dir | --evidence-dir PATH] [--smoke]\n",argv[0]);return 2;}
    const char*initial=AURORA_HOME,*evidence=NULL;gboolean smoke=FALSE,explicit_url=FALSE;
    for(int i=2;i<argc;i++){
        if(!strcmp(argv[i],"--smoke"))smoke=TRUE;
        else if(!strcmp(argv[i],"--evidence-dir")&&i+1<argc&&!evidence)evidence=argv[++i];
        else if(argv[i][0]=='-'){fprintf(stderr,"Unknown option\n");return 2;}
        else if(!explicit_url){initial=argv[i];explicit_url=TRUE;}
        else if(!evidence)evidence=argv[i];else return 2;
    }
    char*bundle=NULL;gsize len;if(!read_bounded(argv[1],&bundle,&len,AURORA_MAX_INPUT))return 2;
    App a={.bundle=bundle,.evidence=evidence,.smoke=smoke,.w=640,.h=400,.mx=300,.my=200};
    if(a.evidence&&g_mkdir_with_parents(a.evidence,0700)){g_free(bundle);return 2;}
    if(curl_global_init(CURL_GLOBAL_DEFAULT)!=CURLE_OK){g_free(bundle);return 2;}gtk_init();setlocale(LC_NUMERIC,"C");a.queue=g_async_queue_new();a.loop=g_main_loop_new(NULL,FALSE);
    a.window=gtk_window_new();gtk_window_set_title(GTK_WINDOW(a.window),"Aurora Linux L1");gtk_window_set_default_size(GTK_WINDOW(a.window),640,451);
    GtkWidget*root=gtk_box_new(GTK_ORIENTATION_VERTICAL,0),*bar=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,2);
    a.back=button(bar,"Back",G_CALLBACK(back),&a);a.forward=button(bar,"Forward",G_CALLBACK(forward),&a);button(bar,"Home",G_CALLBACK(home),&a);button(bar,"Reload",G_CALLBACK(reload),&a);button(bar,"Stop",G_CALLBACK(stop),&a);
    a.address=gtk_entry_new();gtk_widget_set_hexpand(a.address,TRUE);gtk_editable_set_text(GTK_EDITABLE(a.address),initial);gtk_entry_set_placeholder_text(GTK_ENTRY(a.address),"HTTP(S) URL or ? search");g_signal_connect(a.address,"activate",G_CALLBACK(activate),&a);gtk_box_append(GTK_BOX(bar),a.address);button(bar,"Go",G_CALLBACK(go),&a);
    gtk_box_append(GTK_BOX(root),bar);a.area=gtk_drawing_area_new();gtk_widget_set_hexpand(a.area,TRUE);gtk_widget_set_vexpand(a.area,TRUE);gtk_widget_set_focusable(a.area,TRUE);
    gtk_drawing_area_set_draw_func(GTK_DRAWING_AREA(a.area),draw_browser,&a,NULL);g_signal_connect(a.area,"resize",G_CALLBACK(resize),&a);
    GtkGesture*gesture=gtk_gesture_click_new();g_signal_connect(gesture,"released",G_CALLBACK(click),&a);gtk_widget_add_controller(a.area,GTK_EVENT_CONTROLLER(gesture));
    GtkEventController*m=gtk_event_controller_motion_new();g_signal_connect(m,"motion",G_CALLBACK(motion),&a);gtk_widget_add_controller(a.area,m);
    GtkEventController*s=gtk_event_controller_scroll_new(GTK_EVENT_CONTROLLER_SCROLL_BOTH_AXES|GTK_EVENT_CONTROLLER_SCROLL_DISCRETE);g_signal_connect(s,"scroll",G_CALLBACK(scroll),&a);gtk_widget_add_controller(a.area,s);
    GtkEventController*k=gtk_event_controller_key_new();g_signal_connect(k,"key-pressed",G_CALLBACK(key),&a);gtk_widget_add_controller(a.area,k);
    gtk_box_append(GTK_BOX(root),a.area);a.status=gtk_label_new("Ready");gtk_box_append(GTK_BOX(root),a.status);gtk_window_set_child(GTK_WINDOW(a.window),root);
    GtkEventController*global=gtk_event_controller_key_new();gtk_event_controller_set_propagation_phase(global,GTK_PHASE_CAPTURE);g_signal_connect(global,"key-pressed",G_CALLBACK(global_keys),&a);gtk_widget_add_controller(a.window,global);
    g_signal_connect(a.window,"close-request",G_CALLBACK(close_app),&a);gtk_widget_set_sensitive(a.back,FALSE);gtk_widget_set_sensitive(a.forward,FALSE);
    a.worker=g_thread_new("aurora-engine-owner",worker,&a);gtk_window_present(GTK_WINDOW(a.window));enqueue(&a,NAV,initial,0,0,0,0);
    guint smoke_id=0,deadline_id=0;if(a.smoke){smoke_id=g_timeout_add(100,smoke_done,&a);deadline_id=g_timeout_add_seconds(25,smoke_deadline,&a);}
    g_main_loop_run(a.loop);
    if(smoke_id&&g_main_context_find_source_by_id(NULL,smoke_id))g_source_remove(smoke_id);if(deadline_id&&g_main_context_find_source_by_id(NULL,deadline_id))g_source_remove(deadline_id);
    a.closing=TRUE;g_atomic_int_inc(&a.epoch);Command*quit=g_new0(Command,1);quit->type=QUIT;g_async_queue_push(a.queue,quit);g_thread_join(a.worker);
    while(g_main_context_pending(NULL))g_main_context_iteration(NULL,FALSE);
    Command*left;while((left=g_async_queue_try_pop(a.queue)))free_command(left);g_async_queue_unref(a.queue);gtk_window_destroy(GTK_WINDOW(a.window));g_main_loop_unref(a.loop);
    if(a.surface)cairo_surface_destroy(a.surface);curl_global_cleanup();g_free(bundle);return a.result_code;
}
