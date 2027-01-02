#define _GNU_SOURCE
#include "render_host.h"
#include <stdint.h>
#include "http_host.h"
#include "guest-pilot.h"
#include "updater.h"
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
#include "media-lab/media-host.h"
#ifdef AURORA_MEDIA_PACKAGED
#include "media-worker.h"
typedef MediaWorker NormalMediaOwner;
#else
typedef MediaHost NormalMediaOwner;
#endif
#define NORMAL_MEDIA_IMAGE_ID "aurora-native-media-fixture"
typedef struct {char*document,*document_sha,*source,*manifest,*manifest_sha,*origin;gboolean audio_only;gint used;} NormalMediaPermission;
typedef struct {GThread*thread;gint stop,done;unsigned attempts;gint64 start;char*url,*document;char sha[65];gsize size;NetResponse*response;} NormalMediaJob;
#endif
#ifdef AURORA_EMBEDDED_BUNDLE
#include "embedded_bundle.h"
#include "embedded_bundle_validate.h"
#endif

#define AURORA_HOME "https://html.duckduckgo.com/html"
#ifdef AURORA_ENABLE_LUA_PILOT
int aurora_install_native_lua(JSContext *ctx, JSValueConst global);
static gint lua_pilot_counter=0;
/* Test admission binds URL, exact original body and authenticated embedded bytecode.
 * Even an altered loopback response or redirect cannot become executable. */
static const char *lua_pilot_url_hash(const char*effective){
    if(!effective)return NULL;
    const char *expected=NULL;
    if(!strcmp(effective,"http://127.0.0.1:4191/aurora-lua/first.html")||!strcmp(effective,"http://127.0.0.1:4191/aurora-lua/other.html")||!strcmp(effective,"http://127.0.0.1:4191/aurora-lua/replacement.html")||!strcmp(effective,"http://127.0.0.1:4191/aurora-lua/tampered.html"))expected="9ca1649157ac59c8102381ea91618f6cb571104e62f153dac8761229abccd614";
    else if(!strcmp(effective,"http://127.0.0.1:4191/aurora-lua/limit.html"))expected="d61948138c5d20a0804c44e7ce11b87ed541c8b0c735594d075327056fabc7ed";
    return expected;
}
static gboolean lua_pilot_fixture(const char*requested,const char*effective,const char*html,gsize length,gboolean redirected,gboolean posted,long status){
    if(redirected||posted||status!=200||strcmp(requested,effective))return FALSE;
    const char*expected=lua_pilot_url_hash(effective);
    if(!expected||length>16*1024)return FALSE;
    char*digest=g_compute_checksum_for_data(G_CHECKSUM_SHA256,(const guchar*)html,length);
    gboolean ok=!g_strcmp0(expected,digest);g_free(digest);return ok;
}
#endif
/* Compile gates only make the local authenticated fixture eligible. Consent
 * comes from a native control; automatic admission is explicit CI-only mode. */
static gboolean script_fixture_eligible(const char*url){
    if(!url)return FALSE;
    if(linux_pilot_url(url))return TRUE;
    char*ordinary_origin=linux_ordinary_local_origin(url);if(ordinary_origin){g_free(ordinary_origin);return TRUE;}
#ifdef AURORA_ENABLE_LUA_PILOT
    if(lua_pilot_url_hash(url))return TRUE;
#endif
    return FALSE;
}
static gboolean script_control_available(void){
#if defined(AURORA_ENABLE_JS1D_PILOT) || defined(AURORA_ENABLE_LUA_PILOT)
    return TRUE;
#else
    return FALSE;
#endif
}
static gboolean script_test_auto(const char*evidence){
#ifdef AURORA_SCRIPT_AUTOMATED_QUALIFICATION
    return evidence&&!g_strcmp0(g_getenv("AURORA_LINUX_PILOT_TEST_AUTO"),"1");
#else
    (void)evidence;return FALSE;
#endif
}

typedef struct { int id; gint64 due; } Timer;
typedef struct { int id; JSValue value; } Pending;
typedef struct { Host host; LinuxGuestPilot pilot;
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
    NormalMediaPermission*media_grant,*media_candidate,*media_owned_grant;NormalMediaOwner*media_owner;NormalMediaJob*media_job;JsonParser*media_manifest;gboolean media_closed;unsigned media_pulses,media_part_index;gsize media_cumulative;
#endif
 JSValue engine,svg_decoder,host_action; cairo_surface_t*last_surface; int32_t caret_timer; GArray *timers,*pending,*frames; GHashTable*terminal_images; GPtrArray*icon_urls; gboolean settle_queued; gint settle_epoch; unsigned settle_rounds; char *url,*title; gboolean response_post,ordinary_https_candidate; unsigned next_request,total_bytes; GString*network_log; gint64 last_frame_ms; int width,height,color_dark; gint lua_pilot_id; gboolean external_lua_admitted; char*document_hash; GHashTable*observed_scripts,*observed_resources,*granted_scripts,*granted_resources,*granted_script_hashes; } Page;
typedef struct { char*url; gboolean requires_repost; } HistoryEntry;
static void history_free(gpointer opaque){HistoryEntry*e=opaque;g_free(e->url);g_free(e);}
static HistoryEntry* history_entry(Page*p){HistoryEntry*e=g_new0(HistoryEntry,1);e->url=g_strdup(p->url);e->requires_repost=p->response_post;return e;}
static char* history_target(GPtrArray*history,int at,char**err){HistoryEntry*e=g_ptr_array_index(history,at);if(e->requires_repost){*err=g_strdup("Form result cannot be reloaded or restored without a new explicit submission");return NULL;}return g_strdup(e->url);}
typedef enum { NAV,BACK,FORWARD,RELOAD,HARD_RELOAD,TAP,SCROLL,KEY,TEXT,RESIZE,SETTLE,TIMER,FOCUS,BLUR,SELECT_ALL,COPY_SELECTION,CUT_QUERY,CUT_COMMIT,PASTE_TEXT,ICON_DECODE,COLOR_SCHEME,DEVTOOLS,CURSOR_QUERY,MOUSE_DOWN,MOUSE_MOVE,MOUSE_CANCEL,QUIT } Kind;
typedef enum { ICON_TABS,ICON_BACK,ICON_FORWARD,ICON_HOME,ICON_RELOAD,ICON_SEARCH,ICON_COUNT } ChromeIcon;
static const char*icon_names[]={"Tabs","Back","Forward","Home","Reload","Search"};
typedef struct { Kind type; gint epoch; guint64 document_id,focus_serial; int w,h; double x,y,dx,dy; char *text; NetResponse*icon_response; guint icon_index; gboolean script_opt_in,remote_admission; char*script_document_hash;
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
 NormalMediaPermission*media_grant;
#endif
 gboolean media_opt_in; GHashTable*script_sources,*script_resources,*script_hashes; } Command;
typedef struct App App;
typedef struct Shell Shell;
typedef struct {char*title,*url;} LocalSuggestion;
static void local_suggestion_free(gpointer opaque){LocalSuggestion*s=opaque;g_free(s->title);g_free(s->url);g_free(s);}
typedef struct {
    App*app; gint epoch; guint64 document_id; gboolean navigated,noop,loading; Kind action; cairo_surface_t *surface; char *url,*title,*error,*input,*display,*diagnostics; const char *error_stage; int history_index,history_count,w,h; unsigned commands,requests,images; gint64 elapsed_ms; gboolean clipboard_reply,clipboard_allowed; char *clipboard,*clipboard_token; guint64 focus_serial; gboolean holds_app,icon_reply,history_private; cairo_surface_t*icon_surface; char*devtools; char*cursor; char*dt_network,*dt_performance; gboolean script_consent_known,script_consent,media_eligible,media_active;
} Result;
struct App {
    GtkWidget *window,*area,*address,*status,*back,*forward,*reload_stop,*spinner,*page_title,*icons[ICON_COUNT];
    GMainLoop *loop; GAsyncQueue *queue; GThread *worker; cairo_surface_t *surface;
    GMutex resize_lock; Command *queued_resize,*queued_mouse_move;
    gboolean mouse_down; guint mouse_count; gint mouse_epoch; guint64 mouse_doc; gint64 mouse_allocation;
    guint resize_source; gint64 resize_first_us,resize_allocation_us; int resize_admitted_w,resize_admitted_h; gboolean resize_burst_admitted; int viewport_draw_w,viewport_draw_h,viewport_source_w,viewport_source_h; gboolean resize_unsupported;
    const char *bundle; const char *evidence; char *committed_url; gboolean busy,script_consent,script_document_valid,media_eligible,media_active;
    Shell*shell; GtkWidget*root,*bar,*bar_box,*footer,*toast,*toast_button,*error_popover,*error_detail,*tab_row,*tab_label,*tab_open,*tab_icon,*suggestion_popup,*suggestion_list,*suggestion_scroll; GPtrArray*suggestion_urls; guint suggestion_source,suggestion_probe_source,suggestion_probe_attempts; gboolean blank,suppress_suggestions; char*evidence_owned; guint tab_id; gint refs; gint64 started_us;
    GtkWidget *devtools_window,*devtools_list,*devtools_selected,*devtools_styles,*devtools_console,*devtools_up,*devtools_prev,*devtools_next; guint devtools_generation,devtools_target,devtools_parent,devtools_offset; guint64 devtools_serial; char*devtools_error;
    GtkWidget *devtools_panel,*context_menu,*context_inspect,*dt_book,*dt_dock,*dt_close,*dt_property,*dt_value,*dt_important,*dt_apply,*dt_status,*dt_network,*dt_performance; gboolean dt_highlight,dt_rebuilding; double dt_x,dt_y,dt_w,dt_h,context_x,context_y; guint64 context_document; gint context_epoch; int context_w,context_h; gint64 context_allocation_us;
    guint64 cursor_serial,cursor_inflight; gboolean cursor_inside; char cursor_name[32];
    gint epoch,color_dark,scheme_queued,remote_script_enabled; guint64 document_id,focus_serial; GCancellable*clipboard_cancel; int w,h; double mx,my; gboolean closing,smoke,drawn,smoke_chrome,smoke_reveal_sent,smoke_expect_icon,smoke_settings,smoke_resize,smoke_resize_sent; guint64 icon_loaded_doc; gint64 smoke_reveal_due; unsigned frames; int result_code;
};
struct Shell {
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
    NormalMediaPermission*media_permission;
#endif
    GtkWidget*window,*overlay,*stack,*sidebar,*tab_list,*tab_add,*tab_hide,*tab_hide_icon,*side_options[2];
    GMainLoop*loop; GPtrArray*tabs; App*active; LinuxUpdater updater; GThreadPool*icon_pool; GdkTexture*brand_icon; GPtrArray*local_history;
    GtkWidget*theme_options[3],*theme_status,*script_control,*remote_script_switch,*media_control; GSettings*desktop_settings; GDBusConnection*portal_bus; guint portal_subscription; int theme_mode,portal_scheme,effective_dark;
    const char*bundle,*evidence; guint next_tab,sidebar_probe_source,chrome_probe_source,chrome_hide_source,sidebar_hide_source,chrome_probe_attempts,sidebar_probe_attempts; gboolean closing,sidebar_pinned,sidebar_right,immersive,chrome_revealed,remote_scripts;
};
#define MAX_OPEN_TABS 8
enum { THEME_AUTO, THEME_LIGHT, THEME_DARK };
static const char*theme_values[]={"auto","light","dark"};
static App*app_ref(App*a){g_atomic_int_inc(&a->refs);return a;}
static void app_unref(App*a){if(g_atomic_int_dec_and_test(&a->refs)){g_free(a->committed_url);g_free(a->evidence_owned);g_free(a->devtools_error);if(a->footer)g_object_unref(a->footer);if(a->suggestion_urls)g_ptr_array_unref(a->suggestion_urls);g_mutex_clear(&a->resize_lock);g_free(a);}}
static void script_control_refresh(Shell*s);
static void suggestions_hide(App*a);
static void suggestions_queue(App*a);
static gboolean shell_address_focused(App*a);
static void activate(GtkEntry*entry,gpointer opaque);
static void shell_title(App*a){
    const char*title=gtk_label_get_text(GTK_LABEL(a->page_title));
    if(a->tab_label){gtk_label_set_text(GTK_LABEL(a->tab_label),title);gtk_widget_set_tooltip_text(a->tab_label,a->committed_url?a->committed_url:title);}
    if(a->shell->active==a){char*name=g_strdup_printf("Aurora — %s",title);gtk_window_set_title(GTK_WINDOW(a->window),name);g_free(name);}
}
static const char *kind_name(Kind type){static const char*names[]={"navigate","back","forward","reload","hard-reload","tap","scroll","key","text","resize","settle","timer","focus","blur","select-all","copy","cut-query","cut-commit","paste","icon-decode","color-scheme","devtools","cursor-query","mouse-down","mouse-move","mouse-cancel","quit"};return names[type];}
/* Exceptions may include author-controlled strings. Retain only recognized
 * error class/cause and locations in the trusted bundled engine. */
static char* safe_engine_error(JSContext*ctx,JSValueConst e){
    const char*s=JS_ToCString(ctx,e);const char*name="Engine error",*reason="Unclassified engine failure";
    const char*types[]={"InternalError","TypeError","RangeError","ReferenceError","SyntaxError","Error"};
    if(s){for(gsize i=0;i<G_N_ELEMENTS(types);i++)if(g_str_has_prefix(s,types[i])&&(s[strlen(types[i])]==':'||!s[strlen(types[i])])){name=types[i];break;}
        if(strstr(s,"stack overflow"))reason="Stack overflow";
        else if(strstr(s,"out of memory"))reason="Engine memory limit or allocation failure";
        else if(strstr(s,"interrupted"))reason="Engine execution interrupted (deadline or cancellation)";
        else if(strstr(s,"display list exceeds"))reason="Display list serialization limit exceeded";
        else if(strstr(s,"text budget"))reason="Native text measurement budget exceeded";
        else if(strstr(s,"text request size"))reason="Native text measurement request size exceeded";
        else if(strstr(s,"unsupported"))reason="Unsupported engine operation";
        /* These are exact, fixed policy strings from the trusted form
         * dispatcher. Do not expose arbitrary suffixes or page-supplied data. */
        const char*form_policy[]={"Native POST supports URL-encoded forms only","Native POST does not open other browsing contexts","Native POST file controls are unsupported","Native POST form entry budget exceeded","Native POST body budget exceeded"};
        if(g_str_has_prefix(s,"Error: "))for(gsize i=0;i<G_N_ELEMENTS(form_policy);i++)if(!strcmp(s+7,form_policy[i])){reason=form_policy[i];break;}
        JS_FreeCString(ctx,s);}
    GString*out=g_string_new(name);g_string_append_printf(out,": %s",reason);
    if(JS_IsObject(e)){JSValue v=JS_GetPropertyStr(ctx,e,"stack");if(!JS_IsException(v)){const char*stack=JS_ToCString(ctx,v);if(stack){const char*p=stack;for(int i=0;i<6&&(p=strstr(p,"aurora-engine.js:"));i++){p+=strlen("aurora-engine.js:");gsize len=strspn(p,"0123456789:");if(len&&len<=24)g_string_append_printf(out,"\n  aurora-engine.js:%.*s",(int)len,p);p+=len;}JS_FreeCString(ctx,stack);}}else{JSValue ex=JS_GetException(ctx);JS_FreeValue(ctx,ex);}JS_FreeValue(ctx,v);}
    return g_string_free(out,FALSE);
}
static char *js_error(JSContext*ctx){JSValue e=JS_GetException(ctx);char*r=safe_engine_error(ctx,e);JS_FreeValue(ctx,e);return r;}
static JSValue invoke(Page*p,const char *method,int argc,JSValue *args){
    JSContext*c=p->host.ctx;JSValue fn=JS_GetPropertyStr(c,p->engine,method);JSValue v=JS_Call(c,fn,p->engine,argc,args);
    JS_FreeValue(c,fn);for(int i=0;i<argc;i++)JS_FreeValue(c,args[i]);return v;
}
static char* js_string(JSContext*c,JSValue v){size_t n;const char*s=JS_ToCStringLen(c,&n,v);if(!s)return NULL;char*r=n<=MAX_DISPLAY?g_strndup(s,n):NULL;JS_FreeCString(c,s);return r;}
static char* linux_action(Page*p,const char*action,const char*payload,char**error){
    JSContext*c=p->host.ctx;JSValue args[]={JS_NewString(c,action),JS_NewString(c,payload?payload:"")};
    JSValue v=JS_Call(c,p->host_action,JS_UNDEFINED,2,args);JS_FreeValue(c,args[0]);JS_FreeValue(c,args[1]);
    if(JS_IsException(v)){char*message=js_error(c);if(error&&!*error)*error=message;else g_free(message);return NULL;}
    char*s=js_string(c,v);JS_FreeValue(c,v);return s;
}
static gboolean linux_flag(Page*p,const char*action){char*s=linux_action(p,action,NULL,NULL);gboolean yes=s&&!strcmp(s,"1");g_free(s);return yes;}
static int32_t linux_caret_timer(Page*p){char*s=linux_action(p,"caret",NULL,NULL),*end=NULL;gint64 n=s?g_ascii_strtoll(s,&end,10):0;gboolean ok=s&&end&&!*end&&n>0&&n<=G_MAXINT32;g_free(s);return ok?(int32_t)n:0;}
/* Decode a genuine SVG into an offscreen Cairo image by calling the same
 * Aurora SVG parser/painter. No browser engine or OS SVG renderer is used. */
static char* svg_descriptor(Page*p,NetResponse*r,gboolean*terminal,Host*h){
    *terminal=FALSE;
    JSContext*c=p->host.ctx;char*id=g_compute_checksum_for_data(G_CHECKSUM_SHA256,r->body->data,r->body->len);
    cairo_surface_t*cached=g_hash_table_lookup(h->images,id);
    if(cached){char*d=g_strdup_printf("{\"id\":\"%s\",\"width\":%d,\"height\":%d}",id,cairo_image_surface_get_width(cached),cairo_image_surface_get_height(cached));g_free(id);return d;}
    if(g_hash_table_size(h->images)>=IMAGE_MAX_COUNT||JS_IsUndefined(p->svg_decoder)||!g_utf8_validate((const char*)r->body->data,r->body->len,NULL)){*terminal=TRUE;g_free(id);return NULL;}
    JSValue in=JS_NewStringLen(c,(const char*)r->body->data,r->body->len),v=JS_Call(c,p->svg_decoder,JS_UNDEFINED,1,&in);JS_FreeValue(c,in);
    if(JS_IsException(v)){JSValue e=JS_GetException(c);JS_FreeValue(c,e);g_free(id);return NULL;}
    char*raw=js_string(c,v);JS_FreeValue(c,v);if(!raw){g_free(id);return NULL;}
    JsonParser*parser=json_parser_new();char*descriptor=NULL;
    if(json_parser_load_from_data(parser,raw,-1,NULL)&&JSON_NODE_HOLDS_OBJECT(json_parser_get_root(parser))){
        JsonObject*o=json_node_get_object(json_parser_get_root(parser));double width=num(o,"width",0),height=num(o,"height",0);
        JsonNode*n=json_object_get_member(o,"commands");
        if(width>=1&&height>=1&&width<=1024&&height<=1024&&floor(width)==width&&floor(height)==height&&n&&JSON_NODE_HOLDS_ARRAY(n)){
            if(!image_admit(h,(uint32_t)width,(uint32_t)height)){*terminal=TRUE;g_object_unref(parser);g_free(raw);g_free(id);return NULL;}
            cairo_surface_t*image=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,(int)width,(int)height);cairo_t*cr=cairo_create(image);
            gboolean ok=replay(cr,json_node_get_array(n),h)&&cairo_surface_status(image)==CAIRO_STATUS_SUCCESS;cairo_destroy(cr);
            if(ok){g_hash_table_insert(h->images,g_strdup(id),image);descriptor=g_strdup_printf("{\"id\":\"%s\",\"width\":%d,\"height\":%d}",id,(int)width,(int)height);}else cairo_surface_destroy(image);
        }
    }
    g_object_unref(parser);g_free(raw);g_free(id);return descriptor;
}
/* A bounded per-document resource receipt, never raw URLs, cookies or bodies. */
static void dt_network_receipt(Page*p,const char*kind,const char*method,NetResponse*r,gint64 started){
    if(!p->network_log||p->network_log->len>=24576)return;
    /* Only a tokenized media type (no parameters, URL, headers or payload) is
     * retained. The redirect flag is from the actual successful response. */
    char mime[80]="unavailable";
    if(r&&r->mime){size_t n=strcspn(r->mime,"; \t\r\n");gboolean safe=n>0&&n<sizeof(mime);gboolean slash=FALSE;
        for(size_t i=0;safe&&i<n;i++){unsigned char c=r->mime[i];if(c=='/')slash=TRUE;else if(!g_ascii_isalnum(c)&&c!='-'&&c!='.'&&c!='+'&&c!='_')safe=FALSE;}
        if(safe&&slash){memcpy(mime,r->mime,n);mime[n]=0;}
    }
    g_string_append_printf(p->network_log,"%s  %s  %ld  %u B  %lld ms | %s | %s\n",method,kind,r?r->status:0L,r?r->body->len:0u,(long long)((g_get_monotonic_time()-started)/1000),mime,r?(r->redirected?"yes":"no"):"unknown");
}
static JSValue request(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){
    (void)self;Page*p=((Host*)JS_GetContextOpaque(c))->browser;
    if(argc<3)return JS_ThrowTypeError(c,"Resource arguments");
    const char*url=JS_ToCString(c,argv[0]),*dest=JS_ToCString(c,argv[1]),*method=JS_ToCString(c,argv[2]);
    JSValue result=JS_UNDEFINED;NetResponse*r=NULL;char*err=NULL,*descriptor=NULL,*decoded=NULL;gsize decoded_len=0;gboolean image=FALSE,terminal=FALSE;
    gboolean scripted=p->lua_pilot_id||p->pilot.enabled;
    const char*script_hash=NULL,*script_mime=NULL,*script_language=NULL;
    const gboolean ordinary=scripted&&p->pilot.enabled&&p->pilot.ordinary_local;
    gboolean ordinary_script=FALSE,ordinary_resource=FALSE;char*resource_key=NULL;
    if(url&&dest&&strlen(url)<=4096&&strlen(dest)<=32)resource_key=g_strdup_printf("%s\n%s",dest,url);
    if(ordinary&&url&&dest&&method&&!strcmp(method,"GET")&&same_origin(p->url,url)){
        if(!strcmp(dest,"script")&&p->granted_scripts&&p->granted_script_hashes){script_language=g_hash_table_lookup(p->granted_scripts,url);script_hash=g_hash_table_lookup(p->granted_script_hashes,url);ordinary_script=script_hash&&script_language&&(!strcmp(script_language,"js")||!strcmp(script_language,"lua"));}
        else if(resource_key&&p->granted_resources&&(!strcmp(dest,"stylesheet")||!strcmp(dest,"image")||!strcmp(dest,"svg")))ordinary_resource=g_hash_table_contains(p->granted_resources,resource_key);
    }
    if(scripted&&p->pilot.enabled&&p->lua_pilot_id&&p->url&&!strcmp(p->url,EXTERNAL_POLYGLOT_FIXTURE)
       &&url&&dest&&method&&!strcmp(dest,"script")&&!strcmp(method,"GET")){
        if(!strcmp(url,EXTERNAL_JS)){script_hash="28610b16ff785b5c743d5c31ef68bd2ef20e2b80f50781e1ae614459e9ef79dd";script_mime="text/javascript";script_language="js";}
        else if(!strcmp(url,EXTERNAL_LUA)){script_hash="196d08d1def50c89a1886590400d25b3784130792584155310366b837eab0a82";script_mime="text/lua";script_language="lua";}
    }
    if(scripted&&!script_hash&&!ordinary_script&&!ordinary_resource){err=g_strdup("No unauthorized subresource or guest networking in local language pilot");goto done;}
    if(!url||!dest||!method||strcmp(method,"GET")|| (!script_hash&&!ordinary_script&&strcmp(dest,"stylesheet")&&strcmp(dest,"image")&&strcmp(dest,"svg"))){err=g_strdup("Resource kind not supported");goto done;}
    image=!strcmp(dest,"image");
    /* Only terminal decode/admission failures are memoized for this Page;
     * transient network responses and browser CORS fallback remain intact. */
    if(image&&g_hash_table_contains(p->terminal_images,url)){err=g_strdup("Image previously rejected in this document");goto done;}
    gint64 net_start=g_get_monotonic_time();r=(script_hash||ordinary_script||ordinary_resource)?fetch_url_bounded_policy(&p->host,url,FALSE,p->url,NULL,ordinary_resource?NET_LIMIT:16*1024,TRUE,TRUE,&err):fetch_url(&p->host,url,FALSE,p->url,NULL,&err);dt_network_receipt(p,dest,"GET",r,net_start);if(!r)goto done;
    if(!scripted&&p->pilot.document_origin&&p->observed_resources&&resource_key&&same_origin(p->url,url)&&!r->redirected&&g_hash_table_size(p->observed_resources)<NET_MAX_REQUESTS)g_hash_table_add(p->observed_resources,g_strdup(resource_key));
    if(r->body->len>NET_LIMIT_PAGE-p->total_bytes){err=g_strdup("Page byte budget exceeded");goto done;}p->total_bytes+=r->body->len;
    if(script_hash||ordinary_script){
        char*digest=g_compute_checksum_for_data(G_CHECKSUM_SHA256,r->body->data,r->body->len);
        gboolean mime_ok=ordinary_script?(!strcmp(script_language,"lua")?mime_type_is(r->mime,"text/lua"):(mime_type_is(r->mime,"text/javascript")||mime_type_is(r->mime,"application/javascript"))):mime_type_is(r->mime,script_mime);
        gboolean verified=r->status==200&&!r->redirected&&!strcmp(url,r->url)&&mime_ok&&
            !g_strcmp0(digest,script_hash)&&g_utf8_validate((const char*)r->body->data,r->body->len,NULL);
        if(verified&&ordinary_script&&!strcmp(script_language,"js")&&p->pilot.external_scripts)
            g_hash_table_replace(p->pilot.external_scripts,g_strdup(url),g_strdup(digest));
        g_free(digest);
        if(!verified){err=g_strdup("Admitted external script body or MIME refused");goto done;}
        if(!strcmp(script_language,"lua"))p->external_lua_admitted=TRUE;
        if(p->pilot.evidence){g_print("EXTERNAL_SCRIPT_ADMITTED language=%s bytes=%u\n",script_language,r->body->len);fflush(stdout);}
    }else if(image){descriptor=mime_type_is(r->mime,"image/svg+xml")?svg_descriptor(p,r,&terminal,&p->host):raster_descriptor(&p->host,r,&terminal);if(!descriptor){if(terminal&&g_hash_table_size(p->terminal_images)<NET_MAX_REQUESTS)g_hash_table_add(p->terminal_images,g_strdup(url));err=g_strdup("Unsupported or oversized image");goto done;}}
    else if(!strcmp(dest,"stylesheet")){decoded=decode_text(r->body->data,r->body->len,r->mime,FALSE,&decoded_len,&err);if(!decoded)goto done;}
    else if(!mime_type_is(r->mime,"image/svg+xml")||!g_utf8_validate((const char*)r->body->data,r->body->len,NULL)){err=g_strdup("SVG resource requires UTF-8 image/svg+xml");goto done;}
    result=JS_NewObject(c);JS_SetPropertyStr(c,result,"status",JS_NewInt32(c,(int)r->status));JS_SetPropertyStr(c,result,"statusText",JS_NewString(c,"OK"));
    JS_SetPropertyStr(c,result,"url",JS_NewString(c,r->url));JS_SetPropertyStr(c,result,"redirected",JS_NewBool(c,r->redirected));JS_SetPropertyStr(c,result,"type",JS_NewString(c,"basic"));
    JSValue headers=JS_NewObject(c);JS_SetPropertyStr(c,headers,"content-type",JS_NewString(c,r->mime));JS_SetPropertyStr(c,result,"headers",headers);
    JS_SetPropertyStr(c,result,"body",descriptor?JS_NewString(c,descriptor):JS_NewStringLen(c,decoded?decoded:(const char*)r->body->data,decoded?decoded_len:r->body->len));
done:
    if(url)JS_FreeCString(c,url);if(dest)JS_FreeCString(c,dest);if(method)JS_FreeCString(c,method);net_free(r);g_free(descriptor);g_free(decoded);g_free(resource_key);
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
/* Use the actual existing Android scheduler contract, but service a frame
 * only after bounded resource-job settlement, not a perpetual 60fps loop. */
static JSValue request_frame(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){
    (void)self;Page*p=((Host*)JS_GetContextOpaque(c))->browser;int32_t id;
    if(argc!=1||JS_ToInt32(c,&id,argv[0])||id<=0||p->frames->len>=128)return JS_ThrowRangeError(c,"Native frame budget");
    g_array_append_val(p->frames,id);return JS_UNDEFINED;
}
static JSValue cancel_frame(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){
    (void)self;Page*p=((Host*)JS_GetContextOpaque(c))->browser;int32_t id;
    if(argc!=1||JS_ToInt32(c,&id,argv[0]))return JS_ThrowTypeError(c,"Native frame ID");
    for(guint i=0;i<p->frames->len;i++)if(g_array_index(p->frames,int32_t,i)==id){g_array_remove_index(p->frames,i);break;}
    return JS_UNDEFINED;
}
static JSValue schedule_timer(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){
    (void)self;Page*p=((Host*)JS_GetContextOpaque(c))->browser;int32_t id,delay;
    if(argc<2||JS_ToInt32(c,&id,argv[0])||JS_ToInt32(c,&delay,argv[1])||p->timers->len>=256)return JS_ThrowRangeError(c,"Timer budget");
    /* The existing caret-only host keeps its delay cap. The admitted Lua VM
     * already applies the shared 60-second bound on one-shot timeouts. */
    Timer timer={id,g_get_monotonic_time()+1000LL*CLAMP(delay,1,p->lua_pilot_id?60000:(p->pilot.enabled?10000:1000))};g_array_append_val(p->timers,timer);return JS_UNDEFINED;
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
        if(state!=JS_PROMISE_FULFILLED){*error=safe_engine_error(c,v);JS_FreeValue(c,v);return JS_EXCEPTION;}}
    return v;
}
static JSValue native_pilot_eval(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){
    (void)self;Page*p=((Host*)JS_GetContextOpaque(c))->browser;
    return pilot_eval(&p->pilot,c,argc,argv);
}
static JSValue native_pilot_dispose(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){
    (void)self;(void)argv;Page*p=((Host*)JS_GetContextOpaque(c))->browser;
    if(argc!=0||!p->pilot.enabled||p->pilot.owner!=g_thread_self())return JS_ThrowTypeError(c,"Invalid Linux guest disposal");
    pilot_destroy_runtime(&p->pilot);return JS_UNDEFINED;
}
 #ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
#include "normal-media.h"
#endif
static void page_free(Page*p){
    if(!p)return;Host*h=&p->host;
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
    if(p->media_grant)normal_media_close(p);media_permission_free(p->media_candidate);media_permission_free(p->media_owned_grant);
#endif
    guint pilot_id=p->pilot.serial,pilot_pending=p->timers->len;
    if(p->pilot.enabled)pilot_destroy_runtime(&p->pilot);
    if(h->ctx)JS_FreeValue(h->ctx,p->pilot.dispatch);
    if(p->lua_pilot_id&&h->ctx&&JS_IsObject(p->engine)){
        /* Dispose the RenderEngine and its native Lua module before freeing QuickJS.
         * Trusted teardown only; no pending guest callback is pumped. */
        h->deadline=g_get_monotonic_time()+1000000;if(h->cancel_epoch)h->epoch=g_atomic_int_get(h->cancel_epoch);
        guint prior=p->timers->len;JSValue closed=invoke(p,"close",0,NULL);gboolean ok=!JS_IsException(closed);
        if(!ok){char*reason=js_error(h->ctx);g_printerr("LUA_PILOT_CLOSE_ERROR %s\n",reason);g_free(reason);}
        JS_FreeValue(h->ctx,closed);
        g_print("LUA_PILOT_OWNER_RELEASE id=%d close_ok=%d timers_before=%u timers_after=%u\n",p->lua_pilot_id,ok,prior,p->timers->len);fflush(stdout);
    }
    if(h->ctx){for(guint i=0;i<p->pending->len;i++)JS_FreeValue(h->ctx,g_array_index(p->pending,Pending,i).value);JS_FreeValue(h->ctx,p->engine);JS_FreeValue(h->ctx,p->svg_decoder);JS_FreeValue(h->ctx,p->host_action);JS_FreeContext(h->ctx);}
    if(p->last_surface)cairo_surface_destroy(p->last_surface);if(h->rt){JS_FreeRuntime(h->rt);g_print("BUNDLE_PAGE_CONTEXT destroy=fresh\n");}if(h->images)g_hash_table_unref(h->images);if(p->terminal_images)g_hash_table_unref(p->terminal_images);if(p->icon_urls)g_ptr_array_unref(p->icon_urls);g_array_unref(p->pending);g_array_unref(p->timers);g_array_unref(p->frames);if(pilot_id&&p->pilot.evidence){g_print("JS1D_LINUX_OWNER_RELEASE id=%u prior_native_timers=%u owner_arrays_freed=1\n",pilot_id,pilot_pending);fflush(stdout);}g_free(p->url);g_free(p->title);g_free(p->document_hash);g_free(p->pilot.document_origin);if(p->pilot.external_scripts)g_hash_table_unref(p->pilot.external_scripts);if(p->observed_scripts)g_hash_table_unref(p->observed_scripts);if(p->observed_resources)g_hash_table_unref(p->observed_resources);if(p->granted_scripts)g_hash_table_unref(p->granted_scripts);if(p->granted_resources)g_hash_table_unref(p->granted_resources);if(p->granted_script_hashes)g_hash_table_unref(p->granted_script_hashes);if(p->network_log)g_string_free(p->network_log,TRUE);g_free(p);
}
static gboolean js_pilot_fixture(const char*url,const char*html,gsize len){
    const char*expected=NULL;
    if(!strcmp(url,"http://127.0.0.1:4189/aurora-js1d-linux/first.html"))expected="c1d6ecb674515e3afd89511f364505cc407fbc55422514afef7c09efbb3e9201";
    if(!strcmp(url,"http://127.0.0.1:4189/aurora-js1d-linux/other.html"))expected="fdf6f0d0fa94a9452e0b70028ce4ef03a8850e0ffd952d9f9b16262a8adc2d09";
    if(!strcmp(url,"http://127.0.0.1:4189/aurora-js1d-linux/replacement.html"))expected="db1303740aec827521c05d0233e790430dcbac12fb873203b479186739e3f944";
    if(!strcmp(url,"http://127.0.0.1:4189/aurora-js1d-linux/limit.html"))expected="7149f4add98721075b1f3d58c76db0b964f8d4800c2c53755eb8c130c6043857";
    if(!strcmp(url,"http://127.0.0.1:4189/aurora-js1d-linux/rejected-module.html"))expected="71baead5e4b06ba998bbc604d457cde79791ff7be3b657807dc5760b4d2050ac";
    if(linux_polyglot_url(url))expected=!strcmp(url,EXTERNAL_POLYGLOT_FIXTURE)?"ea55b9f035e5fe81241ed1b26e0d099731076686ba6608ef6ce867321168e2d5":"d1429289602d5f7d0c51f48c4fa3f6b903e6e1987f769e080d61377b31ba2bd5";
    if(!expected||len>16*1024)return FALSE;
    char*digest=g_compute_checksum_for_data(G_CHECKSUM_SHA256,(const guchar*)html,len);gboolean ok=!g_strcmp0(expected,digest);g_free(digest);return ok;
}
/* Native preflight for external scripts declared by the script-disabled document.
 * A later reload must match the exact digest. No guest exists during this read,
 * the old document epoch remains authoritative, and redirects are refused. */
static GHashTable* snapshot_external_script_hashes(Page*p,Command*c){
    GHashTable*hashes=g_hash_table_new_full(g_str_hash,g_str_equal,g_free,g_free);
    if(!c->script_sources||!p||p->pilot.enabled||p->lua_pilot_id)return hashes;
    GHashTableIter it;gpointer url,kind;g_hash_table_iter_init(&it,c->script_sources);
    gsize bytes=0;
    while(g_hash_table_iter_next(&it,&url,&kind)&&!cancelled(&p->host)){
        const char*src=url,*language=kind;gboolean lua=!strcmp(language,"lua");
        if((!lua&&strcmp(language,"js"))||!same_origin(p->url,src))continue;
        char*error=NULL;NetResponse*r=fetch_url_bounded_policy(&p->host,src,FALSE,p->url,NULL,16u*1024u,TRUE,TRUE,&error);
        gboolean mime=r&&(lua?mime_type_is(r->mime,"text/lua"):(mime_type_is(r->mime,"text/javascript")||mime_type_is(r->mime,"application/javascript")));
        if(r&&mime&&r->status==200&&!r->redirected&&!strcmp(src,r->url)&&r->body->len<=NET_LIMIT_PAGE-bytes&&g_utf8_validate((const char*)r->body->data,r->body->len,NULL)){
            bytes+=r->body->len;g_hash_table_insert(hashes,g_strdup(src),g_compute_checksum_for_data(G_CHECKSUM_SHA256,r->body->data,r->body->len));
        }
        net_free(r);g_free(error);
    }
    if(p->pilot.evidence){g_print("ORDINARY_SCRIPT_PREFLIGHT admitted=%u bytes=%zu\n",g_hash_table_size(hashes),bytes);fflush(stdout);}
    return hashes;
}
static Page *page_new(App*a,Command*cmd,const char*url,const char*post_body,const char*origin,char**error,char**display,const char**stage){
    char*html=NULL;
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
    g_autofree char*media_raw_digest=NULL;
#endif
    *stage="Network document request";gsize html_len=0;
    Page*p=g_new0(Page,1);Host*h=&p->host;p->engine=JS_UNDEFINED;p->svg_decoder=JS_UNDEFINED;p->host_action=JS_UNDEFINED;p->timers=g_array_new(FALSE,FALSE,sizeof(Timer));p->pending=g_array_new(FALSE,FALSE,sizeof(Pending));p->frames=g_array_new(FALSE,FALSE,sizeof(int32_t));
    p->pilot.dispatch=JS_UNDEFINED;p->pilot.host=h;p->pilot.owner=g_thread_self();p->pilot.evidence=a->evidence!=NULL;
    h->browser=p;h->hard_refresh=cmd->type==HARD_RELOAD;h->cancel_epoch=&a->epoch;h->epoch=cmd->epoch;h->deadline=g_get_monotonic_time()+18000000;
    h->images=g_hash_table_new_full(g_str_hash,g_str_equal,g_free,(GDestroyNotify)cairo_surface_destroy);
    p->terminal_images=g_hash_table_new_full(g_str_hash,g_str_equal,g_free,NULL);p->icon_urls=g_ptr_array_new_with_free_func(g_free);
    p->width=cmd->w;p->height=cmd->h;p->network_log=g_string_new("Method  Resource kind  Status  Bytes  Wall time\nStatus 0 means request failed; URLs/headers intentionally omitted.\n\n");
    gboolean consent=cmd->script_opt_in||script_test_auto(a->evidence);
    char*ordinary_origin=cmd->remote_admission?linux_ordinary_https_origin(url):linux_ordinary_local_origin(url);
    const gboolean ordinary_requested=cmd->script_opt_in&&cmd->script_document_hash&&ordinary_origin&&!post_body&&(!cmd->remote_admission||g_atomic_int_get(&a->remote_script_enabled));
    g_free(ordinary_origin);
    gboolean pilot_requested=consent&&!post_body&&(ordinary_requested||(cmd->script_opt_in?linux_pilot_url(url):linux_pilot_requested(url)));
    gint64 net_start=g_get_monotonic_time();NetResponse*r=pilot_requested?fetch_url_bounded(h,url,TRUE,url,NULL,NET_LIMIT,TRUE,error):fetch_url(h,url,TRUE,origin,post_body,error);dt_network_receipt(p,"document",post_body?"POST":"GET",r,net_start);if(!r)goto fail;
    if(a->evidence){char*mime=g_strescape(r->mime,NULL);g_print("DOCUMENT_RESPONSE status=%ld mime=%.200s bytes=%u\n",r->status,mime,r->body->len);g_free(mime);fflush(stdout);}
    *stage="Document decoding";html=decode_text(r->body->data,r->body->len,r->mime,TRUE,&html_len,error);
    if(!html){net_free(r);goto fail;}
    if(a->evidence){char*body=g_ascii_strdown(html,html_len);gboolean challenge=strstr(body,"bots use duckduckgo")||strstr(body,"complete the following challenge")||strstr(body,"anomaly-modal")||strstr(body,"our systems have detected unusual traffic")||strstr(body,"verify you are human");
        char*mime=g_strescape(r->mime,NULL);g_print("DOCUMENT_HTTP status=%ld bytes=%u challenge=%d\n",r->status,r->body->len,challenge);
        g_print("DOCUMENT_ENCODING mime=%.200s decoded=%zu method=%s\n",mime,html_len,r->response_post?"POST":"GET");g_free(mime);fflush(stdout);g_free(body);}
    p->total_bytes=r->body->len;p->url=g_strdup(r->url);p->response_post=r->response_post;
    p->document_hash=g_compute_checksum_for_data(G_CHECKSUM_SHA256,(const guchar*)html,html_len);
    p->pilot.document_origin=linux_ordinary_local_origin(p->url);
    if(!p->pilot.document_origin){p->pilot.document_origin=linux_ordinary_https_origin(p->url);p->ordinary_https_candidate=p->pilot.document_origin&&!r->redirected&&r->status==200&&!strcmp(url,p->url)&&!post_body;}
    p->pilot.remote_mode=cmd->remote_admission&&p->ordinary_https_candidate;
    p->observed_scripts=g_hash_table_new_full(g_str_hash,g_str_equal,g_free,g_free);
    p->observed_resources=g_hash_table_new_full(g_str_hash,g_str_equal,g_free,NULL);
    p->pilot.ordinary_local=ordinary_requested&&p->pilot.document_origin&&(!cmd->remote_admission||p->ordinary_https_candidate)&&!r->redirected&&r->status==200&&!strcmp(url,p->url)&&!g_strcmp0(cmd->script_document_hash,p->document_hash);
    p->pilot.enabled=pilot_requested&&!r->redirected&&r->status==200&&!strcmp(url,p->url)&&(p->pilot.ordinary_local||js_pilot_fixture(p->url,html,html_len));
    if(p->pilot.ordinary_local){
        p->granted_scripts=cmd->script_sources?g_hash_table_ref(cmd->script_sources):NULL;
        p->granted_resources=cmd->script_resources?g_hash_table_ref(cmd->script_resources):NULL;
        p->granted_script_hashes=cmd->script_hashes?g_hash_table_ref(cmd->script_hashes):NULL;
        p->pilot.external_scripts=g_hash_table_new_full(g_str_hash,g_str_equal,g_free,g_free);
    }
    if(a->evidence&&ordinary_requested){g_print("ORDINARY_SCRIPT_ADMISSION granted=%d document_match=%d origin_bound=%d\n",p->pilot.ordinary_local,!g_strcmp0(cmd->script_document_hash,p->document_hash),p->pilot.document_origin!=NULL);fflush(stdout);}
    p->pilot.document_url=p->url;
    if(p->pilot.enabled){
#ifdef AURORA_EMBEDDED_BUNDLE
        const char*mode=g_getenv("AURORA_NATIVE_BUNDLE_MODE");
        if((mode&&*mode&&strcmp(mode,"auto")&&strcmp(mode,"bytecode"))||
           !aurora_embedded_matches(a->bundle,strlen(a->bundle),aurora_embedded_bundle,sizeof aurora_embedded_bundle,aurora_embedded_source_sha,aurora_embedded_bytecode_sha)){
            *error=g_strdup("Linux JS-1D pilot requires source-matched trusted bytecode");net_free(r);goto fail;
        }
#else
        *error=g_strdup("Linux JS-1D pilot requires embedded trusted bytecode");net_free(r);goto fail;
#endif
    }
    if(a->evidence){g_print("JS1D_LINUX_POLICY enabled=%d\n",p->pilot.enabled);fflush(stdout);}
#ifdef AURORA_ENABLE_LUA_PILOT
    const gboolean lua_candidate=consent&&((p->pilot.enabled&&(linux_polyglot_url(p->url)||p->pilot.ordinary_local))||((cmd->script_opt_in||!g_strcmp0(g_getenv("AURORA_LINUX_LUA_PILOT"),"1"))&&lua_pilot_fixture(url,p->url,html,html_len,r->redirected,post_body!=NULL,r->status)));
#endif
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
    NormalMediaPermission*grant=cmd->media_grant?cmd->media_grant:a->shell->media_permission;
    gboolean media_document_candidate=normal_media_runtime_available(a->evidence)&&!r->redirected&&r->status==200&&!post_body&&!strcmp(url,r->url)&&!consent&&!p->pilot.enabled&&!g_atomic_int_get(&a->remote_script_enabled)&&g_str_has_prefix(url,"http://127.0.0.1:");
    media_raw_digest=media_document_candidate?g_compute_checksum_for_data(G_CHECKSUM_SHA256,r->body->data,r->body->len):NULL;
    const char*media_mode=g_getenv("AURORA_NATIVE_BUNDLE_MODE");
    gboolean media_bundle_ok=FALSE;
#ifdef AURORA_EMBEDDED_BUNDLE
    media_bundle_ok=(!media_mode||!*media_mode||!strcmp(media_mode,"auto")||!strcmp(media_mode,"bytecode"))&&aurora_embedded_matches(a->bundle,strlen(a->bundle),aurora_embedded_bundle,sizeof aurora_embedded_bundle,aurora_embedded_source_sha,aurora_embedded_bytecode_sha);
#endif
    if(grant&&media_bundle_ok&&!consent&&!p->pilot.enabled&&!g_atomic_int_get(&a->remote_script_enabled)&&!post_body&&!r->redirected&&r->status==200&&!strcmp(url,r->url)&&!strcmp(url,grant->document)&&media_digest(r->body->data,r->body->len,grant->document_sha)&&g_atomic_int_compare_and_exchange(&grant->used,0,1)){
        p->media_owned_grant=media_permission_copy(grant);p->media_grant=p->media_owned_grant;g_print("MEDIA_DOCUMENT_ADMITTED exact_document=1 same_origin=1 one_use=1\n");fflush(stdout);
    }
#endif
    *stage="Engine runtime initialization";h->rt=JS_NewRuntime();if(!h->rt){*error=g_strdup("Runtime allocation failed");net_free(r);goto fail;}
    JS_SetMemoryLimit(h->rt,192u*1024u*1024u);JS_SetMaxStackSize(h->rt,2u*1024u*1024u);JS_SetInterruptHandler(h->rt,interrupted,h);
    h->ctx=JS_NewContext(h->rt);if(!h->ctx){*error=g_strdup("Context allocation failed");net_free(r);goto fail;}JSContext*c=h->ctx;
    JS_SetContextOpaque(c,h);JSValue global=JS_GetGlobalObject(c);renderer_host_fallbacks(c,global);
    struct { const char*name;JSCFunction*func;int count; } funcs[]={
      {"__auroraNativeResourceRequest",request,3},{"__auroraNativeResourceStart",start_request,4},{"__auroraNativeResourcePoll",completed_request,1},{"__auroraNativeResourceCancel",cancel_request,1},
      {"__auroraNativeRequestFrame",request_frame,1},{"__auroraNativeCancelFrame",cancel_frame,1},{"__auroraNativeScheduleTimer",schedule_timer,3},{"__auroraNativeCancelTimer",cancel_timer,1},{"__auroraNativeTextMeasure",measure,1}};
    for(gsize i=0;i<G_N_ELEMENTS(funcs);i++)JS_SetPropertyStr(c,global,funcs[i].name,JS_NewCFunction(c,funcs[i].func,funcs[i].name,funcs[i].count));
    if(p->pilot.enabled){
        JS_SetPropertyStr(c,global,"__auroraNativeGuestEval",JS_NewCFunction(c,native_pilot_eval,"__auroraNativeGuestEval",4));
        JS_SetPropertyStr(c,global,"__auroraNativeGuestDispose",JS_NewCFunction(c,native_pilot_dispose,"__auroraNativeGuestDispose",0));
    }
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
    if(p->media_grant)JS_SetPropertyStr(c,global,"__auroraLinuxNativeMedia",JS_NewCFunction(c,native_normal_media,"nativeMedia",2));
#endif
    *stage="Trusted engine bundle evaluation";gint64 bundle_start=g_get_monotonic_time();
    const char *bundle_mode="source";size_t embedded_size=0;
#ifdef AURORA_EMBEDDED_BUNDLE
    embedded_size=sizeof aurora_embedded_bundle;
#endif
    JSValue eval;
#ifdef AURORA_EMBEDDED_BUNDLE
    const char*requested_bundle_mode=g_getenv("AURORA_NATIVE_BUNDLE_MODE");
    if(!requested_bundle_mode||!*requested_bundle_mode||!strcmp(requested_bundle_mode,"auto")||!strcmp(requested_bundle_mode,"bytecode")){
        gboolean valid=aurora_embedded_matches(a->bundle,strlen(a->bundle),aurora_embedded_bundle,sizeof aurora_embedded_bundle,aurora_embedded_source_sha,aurora_embedded_bytecode_sha);
        if(valid){
            JSValue obj=JS_ReadObject(c,aurora_embedded_bundle,sizeof aurora_embedded_bundle,JS_READ_OBJ_BYTECODE);
            if(!JS_IsException(obj)){
                bundle_mode="trusted-bytecode";
#ifdef AURORA_ENABLE_LUA_PILOT
                if(lua_candidate){
                    if(aurora_install_native_lua(c,global)<0){*error=g_strdup("Native Lua host installation failed");JS_FreeValue(c,obj);JS_FreeValue(c,global);net_free(r);goto fail;}
                    p->lua_pilot_id=g_atomic_int_add(&lua_pilot_counter,1)+1;
                }
#endif
                eval=JS_EvalFunction(c,obj); /* never retry after execution begins */
            }else if(p->pilot.enabled
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
                     ||p->media_grant
#endif
                    ){eval=JS_EXCEPTION;}else{
                JSValue ex=JS_GetException(c);JS_FreeValue(c,ex);
                eval=JS_Eval(c,a->bundle,strlen(a->bundle),"aurora-engine.js",JS_EVAL_TYPE_GLOBAL);
            }
        }else eval=JS_Eval(c,a->bundle,strlen(a->bundle),"aurora-engine.js",JS_EVAL_TYPE_GLOBAL);
    }else
#endif
        eval=JS_Eval(c,a->bundle,strlen(a->bundle),"aurora-engine.js",JS_EVAL_TYPE_GLOBAL);
#ifdef AURORA_EMBEDDED_BUNDLE
    if(a->evidence)g_print("BUNDLE_IDENTITY %s\n",aurora_embedded_identity);
#endif
    if(a->evidence){g_print("BUNDLE_EVAL mode=%s stage_us=%"G_GINT64_FORMAT" cache_compile_us=0 source_bytes=%zu bytecode_bytes=%zu\n",bundle_mode,g_get_monotonic_time()-bundle_start,strlen(a->bundle),embedded_size);g_print("BUNDLE_PAGE_CONTEXT create=fresh\n");fflush(stdout);}
    if(JS_IsException(eval)){*error=js_error(c);JS_FreeValue(c,global);net_free(r);goto fail;}JS_FreeValue(c,eval);
    p->pilot.dispatch=JS_GetPropertyStr(c,global,"__auroraLinuxPilotRpc");
    JSAtom pilot_atom=JS_NewAtom(c,"__auroraLinuxPilotRpc");JS_DeleteProperty(c,global,pilot_atom,0);JS_FreeAtom(c,pilot_atom);
    if(p->pilot.enabled&&!JS_IsFunction(c,p->pilot.dispatch)){*error=g_strdup("Linux pilot dispatcher unavailable");JS_FreeValue(c,global);net_free(r);goto fail;}
    if(!p->pilot.enabled){JS_FreeValue(c,p->pilot.dispatch);p->pilot.dispatch=JS_UNDEFINED;}
    p->engine=JS_GetPropertyStr(c,global,"AuroraAndroid");p->host_action=JS_GetPropertyStr(c,global,"__auroraLinuxHostAction");JSAtom host_atom=JS_NewAtom(c,"__auroraLinuxHostAction");JS_DeleteProperty(c,global,host_atom,0);JS_FreeAtom(c,host_atom);p->svg_decoder=JS_GetPropertyStr(c,global,"__auroraLinuxDecodeSvg");JSAtom svg_atom=JS_NewAtom(c,"__auroraLinuxDecodeSvg");JS_DeleteProperty(c,global,svg_atom,0);JS_FreeAtom(c,svg_atom);JS_FreeValue(c,global);
    p->color_dark=g_atomic_int_get(&a->color_dark);
    *stage="Engine color scheme";char*scheme=linux_action(p,"color-scheme",p->color_dark?"dark":"light",error);
    if(!scheme||strcmp(scheme,"{\"ok\":true,\"paint\":false}")){g_free(scheme);if(!*error)*error=g_strdup("Native color-scheme initialization failed");net_free(r);goto fail;}g_free(scheme);
    JSValue args[]={JS_NewStringLen(c,html,html_len),JS_NewInt32(c,p->width),JS_NewInt32(c,p->height),JS_NewString(c,p->url)};
    *stage="Engine document layout and paint";net_free(r);g_clear_pointer(&html,g_free);JSValue v=await_value(p,invoke(p,"load",4,args),error);if(JS_IsException(v))goto fail;
    *stage="Display list generation";*display=js_string(c,v);JS_FreeValue(c,v);if(!*display){*error=g_strdup("Invalid display list");goto fail;}
    JSValue d=invoke(p,"getModuleDiagnostics",0,NULL);
    JSValue e=JS_GetPropertyStr(c,d,"scriptEvaluations"),m=JS_GetPropertyStr(c,d,"moduleEvaluations");int32_t ev=-1,me=-1;JS_ToInt32(c,&ev,e);JS_ToInt32(c,&me,m);JS_FreeValue(c,e);JS_FreeValue(c,m);
    JSValue la=JS_GetPropertyStr(c,d,"luaActive"),lc=JS_GetPropertyStr(c,d,"luaExecutions"),lf=JS_GetPropertyStr(c,d,"luaFailures");int32_t lua_count=-1,lua_failures=-1;int lua_active=JS_ToBool(c,la);JS_ToInt32(c,&lua_count,lc);JS_ToInt32(c,&lua_failures,lf);JS_FreeValue(c,la);JS_FreeValue(c,lc);JS_FreeValue(c,lf);JS_FreeValue(c,d);
    if(a->evidence){g_print("LUA_PILOT_POLICY enabled=%d id=%d active=%d executions=%d failures=%d js=%d modules=%d\n",p->lua_pilot_id!=0,p->lua_pilot_id,lua_active,lua_count,lua_failures,ev,me);fflush(stdout);}
    const gboolean external_lua_not_executed=p->lua_pilot_id&&(p->pilot.ordinary_local||(!strcmp(p->url,EXTERNAL_POLYGLOT_FIXTURE)&&!p->external_lua_admitted))&&!lua_active&&lua_count==0&&lua_failures==0;
    if((p->lua_pilot_id&&(!lua_active||lua_count<1)&&!external_lua_not_executed)||(!p->lua_pilot_id&&(lua_active||lua_count||lua_failures))){*error=g_strdup("Native Lua pilot VM admission mismatch");g_clear_pointer(display,g_free);goto fail;}
    JSValue metaGlobal=JS_GetGlobalObject(c),titleFn=JS_GetPropertyStr(c,metaGlobal,"__auroraLinuxPageTitle"),titleValue=JS_Call(c,titleFn,JS_UNDEFINED,0,NULL);
    if(!JS_IsException(titleValue))p->title=js_string(c,titleValue);else {JSValue ex=JS_GetException(c);JS_FreeValue(c,ex);}
    JS_FreeValue(c,titleValue);JS_FreeValue(c,titleFn);
    if(p->pilot.document_origin&&!p->pilot.enabled&&!p->lua_pilot_id){
        JSValue fn=JS_GetPropertyStr(c,metaGlobal,"__auroraLinuxDeclaredScripts"),value=JS_Call(c,fn,JS_UNDEFINED,0,NULL);
        if(!JS_IsException(value)){
            char*raw=js_string(c,value);JsonParser*parser=json_parser_new();
            if(raw&&strlen(raw)<=65536&&json_parser_load_from_data(parser,raw,-1,NULL)&&JSON_NODE_HOLDS_ARRAY(json_parser_get_root(parser))){
                JsonArray*arr=json_node_get_array(json_parser_get_root(parser));
                for(guint i=0;i<MIN(16,json_array_get_length(arr));i++){
                    JsonNode*n=json_array_get_element(arr,i);if(!JSON_NODE_HOLDS_OBJECT(n))continue;
                    JsonObject*o=json_node_get_object(n);const char*src=str(o,"url",NULL),*language=str(o,"language",NULL);
                    if(!src||strlen(src)>2048||!language||(!g_str_equal(language,"js")&&!g_str_equal(language,"lua"))||!same_origin(p->url,src))continue;
                    const char*old_language=g_hash_table_lookup(p->observed_scripts,src);
                    g_hash_table_replace(p->observed_scripts,g_strdup(src),g_strdup(old_language&&strcmp(old_language,language)?"blocked":language));
                }
            }g_free(raw);g_object_unref(parser);
        }else{JSValue ex=JS_GetException(c);JS_FreeValue(c,ex);}
        JS_FreeValue(c,value);JS_FreeValue(c,fn);
        if(a->evidence){g_print("ORDINARY_SCRIPT_DECLARATIONS scripts=%u resources=%u\n",g_hash_table_size(p->observed_scripts),g_hash_table_size(p->observed_resources));fflush(stdout);}
    }
      #ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
    if(media_raw_digest&&!p->media_grant&&!p->pilot.enabled&&!p->lua_pilot_id){
        char*raw=linux_action(p,"media-declaration",NULL,NULL);
        p->media_candidate=media_permission_from_declaration(p->url,media_raw_digest,raw);
        g_free(raw);
    }
    #endif
    JSValue iconFn=JS_GetPropertyStr(c,metaGlobal,"__auroraLinuxPageIcons"),iconValue=JS_Call(c,iconFn,JS_UNDEFINED,0,NULL);
    if(!JS_IsException(iconValue)&&!p->pilot.enabled&&!p->lua_pilot_id){char*raw=js_string(c,iconValue);JsonParser*parser=json_parser_new();
        if(raw&&strlen(raw)<=24576&&json_parser_load_from_data(parser,raw,-1,NULL)&&JSON_NODE_HOLDS_OBJECT(json_parser_get_root(parser))){
            JsonObject*o=json_node_get_object(json_parser_get_root(parser));const char*baseRef=str(o,"base",NULL);char*base=baseRef&&strlen(baseRef)<=4096?g_uri_resolve_relative(p->url,baseRef,G_URI_FLAGS_ENCODED,NULL):NULL;
            if(!network_url(base)){g_free(base);base=g_strdup(p->url);}
            JsonNode*hrefs=json_object_get_member(o,"hrefs");if(hrefs&&JSON_NODE_HOLDS_ARRAY(hrefs)){
                JsonArray*arr=json_node_get_array(hrefs);for(guint i=0;i<json_array_get_length(arr)&&p->icon_urls->len<2;i++){
                    JsonNode*n=json_array_get_element(arr,i);const char*href=JSON_NODE_HOLDS_VALUE(n)&&json_node_get_value_type(n)==G_TYPE_STRING?json_node_get_string(n):NULL;
                    char*resolved=href&&strlen(href)<=4096?g_uri_resolve_relative(base,href,G_URI_FLAGS_ENCODED,NULL):NULL;
                    if(network_url(resolved)&&same_origin(p->url,resolved)&&!g_ptr_array_find_with_equal_func(p->icon_urls,resolved,g_str_equal,NULL))g_ptr_array_add(p->icon_urls,resolved);else g_free(resolved);
                }}
            g_free(base);}
        g_free(raw);g_object_unref(parser);
    }else if(JS_IsException(iconValue)){JSValue ex=JS_GetException(c);JS_FreeValue(c,ex);}
    JS_FreeValue(c,iconValue);JS_FreeValue(c,iconFn);JS_FreeValue(c,metaGlobal);
    if(!p->pilot.enabled&&!p->lua_pilot_id){
        /* The browser chrome may try the conventional favicon path after the
         * at-most-two declared same-origin candidates. Resolve against the
         * committed document, never its possibly foreign HTML <base>. This
         * uses the existing bounded worker, origin check, redirect and epoch
         * lifecycle; no page request budget or guest permission changes. */
        char*root_icon=g_uri_resolve_relative(p->url,"/favicon.ico",G_URI_FLAGS_ENCODED,NULL);
        if(network_url(root_icon)&&same_origin(p->url,root_icon)&&
           !g_ptr_array_find_with_equal_func(p->icon_urls,root_icon,g_str_equal,NULL))
            g_ptr_array_add(p->icon_urls,root_icon);
        else g_free(root_icon);
    }
    if((!p->pilot.enabled&&(ev||me))||(p->pilot.enabled&&(ev<0||me!=0))){
        *error=g_strdup("Page scripting policy was violated");g_clear_pointer(display,g_free);goto fail;
    }
    if(a->evidence){g_print("JS1D_LINUX_SCRIPT_COUNTS enabled=%d native_classic=%u module_refusals=%u host_classic=%d host_modules=%d\n",p->pilot.enabled,p->pilot.inline_evaluations,p->pilot.module_refusals,ev,me);fflush(stdout);}
    *stage=NULL;return p;
fail:g_free(html);page_free(p);return NULL;
}
static cairo_surface_t *raster(Page*p,const char*display,unsigned*commands){
    JsonParser*parser=json_parser_new();cairo_surface_t*image=NULL;
    gsize bytes=strlen(display);GError*parse_error=NULL;
    if(bytes>MAX_DISPLAY){fprintf(stderr,"Raster input exceeds display budget: %zu bytes\n",bytes);goto done;}
    if(!json_parser_load_from_data(parser,display,-1,&parse_error)){fprintf(stderr,"Raster JSON parse failed bytes=%zu reason=%s\n",bytes,parse_error?parse_error->message:"unknown");g_clear_error(&parse_error);goto done;}
    if(!JSON_NODE_HOLDS_ARRAY(json_parser_get_root(parser))){fprintf(stderr,"Raster expected array bytes=%zu\n",bytes);goto done;}
    JsonArray*a=json_node_get_array(json_parser_get_root(parser));*commands=json_array_get_length(a);
    image=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,p->width,p->height);cairo_t*cr=cairo_create(image);
    gboolean partial=linux_flag(p,"partial");
    if(partial){if(!p->last_surface||cairo_image_surface_get_width(p->last_surface)!=p->width||cairo_image_surface_get_height(p->last_surface)!=p->height){fprintf(stderr,"Native partial paint lacks compatible baseline\n");cairo_destroy(cr);cairo_surface_destroy(image);image=NULL;goto done;}
        cairo_set_operator(cr,CAIRO_OPERATOR_SOURCE);cairo_set_source_surface(cr,p->last_surface,0,0);cairo_paint(cr);cairo_set_operator(cr,CAIRO_OPERATOR_OVER);}
    gboolean ok=replay(cr,a,&p->host);cairo_destroy(cr);if(!ok||cairo_surface_status(image)!=CAIRO_STATUS_SUCCESS){cairo_surface_destroy(image);image=NULL;}else{if(p->last_surface)cairo_surface_destroy(p->last_surface);p->last_surface=cairo_surface_reference(image);}
done:g_object_unref(parser);return image;
}
static void free_command(Command*c){if(!c)return;
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
 media_permission_free(c->media_grant);
#endif
 net_free(c->icon_response);g_free(c->text);g_free(c->script_document_hash);if(c->script_sources)g_hash_table_unref(c->script_sources);if(c->script_resources)g_hash_table_unref(c->script_resources);if(c->script_hashes)g_hash_table_unref(c->script_hashes);g_free(c);}
static void free_result(Result*r){if(r->surface)cairo_surface_destroy(r->surface);if(r->icon_surface)cairo_surface_destroy(r->icon_surface);g_free(r->url);g_free(r->title);g_free(r->error);g_free(r->input);g_free(r->display);g_free(r->diagnostics);g_free(r->clipboard);g_free(r->clipboard_token);g_free(r->devtools);g_free(r->dt_network);g_free(r->dt_performance);g_free(r->cursor);if(r->holds_app)app_unref(r->app);g_free(r);}

/* Favicon network I/O is never performed on the page's engine owner. The
 * job holds an independent queue reference and App epoch lifetime; only the
 * original document owner decodes bytes, including SVG with Aurora. */
typedef struct { App*a; GAsyncQueue*queue; char*url,*origin; gint epoch; guint64 document_id; guint index; gboolean hard; } IconJob;
static gboolean release_icon_app(gpointer opaque){app_unref(opaque);return G_SOURCE_REMOVE;}
static void icon_job_free(IconJob*j){g_async_queue_unref(j->queue);g_free(j->url);g_free(j->origin);g_idle_add(release_icon_app,j->a);g_free(j);}
static void icon_network_job(gpointer opaque,gpointer unused){
    (void)unused;IconJob*j=opaque;Host transport={.cancel_epoch=&j->a->epoch,.epoch=j->epoch,.deadline=g_get_monotonic_time()+1500000,.hard_refresh=j->hard};
    if(cancelled(&transport)){icon_job_free(j);return;}
    char*error=NULL;NetResponse*r=fetch_url_bounded(&transport,j->url,FALSE,j->origin,NULL,512u*1024u,TRUE,&error);
    if(j->a->evidence){char*digest=g_compute_checksum_for_string(G_CHECKSUM_SHA256,j->url,-1);g_print("TAB_ICON_FETCH id=%u document=%"G_GUINT64_FORMAT" index=%u hash=%s status=%ld bytes=%u\n",j->a->tab_id,j->document_id,j->index,digest,r?r->status:0,r?r->body->len:0);g_free(digest);fflush(stdout);}g_free(error);
    if(g_atomic_int_get(&j->a->epoch)==j->epoch){Command*c=g_new0(Command,1);c->type=ICON_DECODE;c->epoch=j->epoch;c->document_id=j->document_id;c->icon_index=j->index;c->icon_response=r;r=NULL;g_async_queue_push(j->queue,c);}
    net_free(r);icon_job_free(j);
}
static gboolean schedule_icon_fetch(App*a,Page*p,gint epoch,guint64 document_id,guint index){
    if(!a->shell->icon_pool||index>=p->icon_urls->len||g_thread_pool_unprocessed(a->shell->icon_pool)>=16||epoch!=g_atomic_int_get(&a->epoch))return FALSE;
    IconJob*j=g_new0(IconJob,1);j->a=app_ref(a);j->queue=g_async_queue_ref(a->queue);j->url=g_strdup(g_ptr_array_index(p->icon_urls,index));j->origin=g_strdup(p->url);j->epoch=epoch;j->document_id=document_id;j->index=index;j->hard=p->host.hard_refresh;
    GError*error=NULL;if(!g_thread_pool_push(a->shell->icon_pool,j,&error)){g_clear_error(&error);icon_job_free(j);return FALSE;}return TRUE;
}
static cairo_surface_t* decode_tab_icon(Page*p,NetResponse*r,gint epoch){
    if(!r)return NULL;
    Host isolated={.images=g_hash_table_new_full(g_str_hash,g_str_equal,g_free,(GDestroyNotify)cairo_surface_destroy)};
    p->host.epoch=epoch;p->host.deadline=g_get_monotonic_time()+1500000;p->host.calls=0;
    gboolean terminal=FALSE;char*desc=mime_type_is(r->mime,"image/svg+xml")?svg_descriptor(p,r,&terminal,&isolated):raster_descriptor(&isolated,r,&terminal);
    cairo_surface_t*scaled=NULL;
    if(desc){char*id=g_compute_checksum_for_data(G_CHECKSUM_SHA256,r->body->data,r->body->len);cairo_surface_t*raw=g_hash_table_lookup(isolated.images,id);g_free(id);
        if(raw){int w=cairo_image_surface_get_width(raw),h=cairo_image_surface_get_height(raw);double ratio=32.0/MAX(w,h);
            scaled=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,32,32);cairo_t*cr=cairo_create(scaled);cairo_translate(cr,(32-w*ratio)/2,(32-h*ratio)/2);cairo_scale(cr,ratio,ratio);
            cairo_set_source_surface(cr,raw,0,0);cairo_pattern_set_filter(cairo_get_source(cr),CAIRO_FILTER_BILINEAR);cairo_paint(cr);cairo_destroy(cr);cairo_surface_flush(scaled);
            if(cairo_surface_status(scaled)!=CAIRO_STATUS_SUCCESS){cairo_surface_destroy(scaled);scaled=NULL;}
        }}
    g_free(desc);g_hash_table_unref(isolated.images);return scaled;
}
static void tab_icon_fallback(App*a){
    if(!a->tab_icon)return;
    if(a->shell->brand_icon)gtk_image_set_from_paintable(GTK_IMAGE(a->tab_icon),GDK_PAINTABLE(a->shell->brand_icon));
    else gtk_image_set_from_icon_name(GTK_IMAGE(a->tab_icon),"text-html-symbolic");
    gtk_image_set_pixel_size(GTK_IMAGE(a->tab_icon),16);
}
static void tab_icon_publish(App*a,Result*r){
    if(r->document_id!=a->document_id)return;
    if(r->icon_surface){a->icon_loaded_doc=r->document_id;cairo_surface_flush(r->icon_surface);int stride=cairo_image_surface_get_stride(r->icon_surface);
        GBytes*bytes=g_bytes_new(cairo_image_surface_get_data(r->icon_surface),(gsize)stride*32);
        GdkTexture*texture=gdk_memory_texture_new(32,32,GDK_MEMORY_B8G8R8A8_PREMULTIPLIED,bytes,stride);
        gtk_image_set_from_paintable(GTK_IMAGE(a->tab_icon),GDK_PAINTABLE(texture));gtk_image_set_pixel_size(GTK_IMAGE(a->tab_icon),16);g_object_unref(texture);g_bytes_unref(bytes);
        if(a->evidence){char*path=g_strdup_printf("%s/tab-icon-%"G_GUINT64_FORMAT".png",a->evidence,r->document_id);cairo_surface_write_to_png(r->icon_surface,path);g_free(path);}
    }else tab_icon_fallback(a);
    if(a->evidence){g_print("TAB_ICON id=%u document=%"G_GUINT64_FORMAT" status=%s\n",a->tab_id,r->document_id,r->icon_surface?"loaded":"fallback");fflush(stdout);}
}

/* Session-local navigation metadata only: never remember a credential URL,
 * query/fragment, POST result, or an unsubmitted address draft. */
static void record_local_history(App*a,const char*url,const char*title,gboolean private_result){
    if(private_result||!network_url(url)||strlen(url)>1024||!g_utf8_validate(url,-1,NULL))return;
    GUri*u=g_uri_parse(url,G_URI_FLAGS_ENCODED,NULL);if(!u)return;
    gboolean safe=!g_uri_get_query(u)&&!g_uri_get_fragment(u)&&!g_uri_get_userinfo(u);g_uri_unref(u);if(!safe)return;
    GPtrArray*history=a->shell->local_history;
    for(guint i=0;i<history->len;i++){LocalSuggestion*entry=g_ptr_array_index(history,i);if(!strcmp(entry->url,url)){g_ptr_array_remove_index(history,i);break;}}
    LocalSuggestion*entry=g_new0(LocalSuggestion,1);entry->url=g_strdup(url);const char*label=title&&*title&&g_utf8_validate(title,-1,NULL)?title:url;entry->title=g_utf8_substring(label,0,MIN(g_utf8_strlen(label,-1),120));g_ptr_array_insert(history,0,entry);
    if(history->len>64)g_ptr_array_remove_index(history,history->len-1);
}
static void suggestions_hide(App*a){
    if(a->suggestion_source){g_source_remove(a->suggestion_source);a->suggestion_source=0;}if(a->suggestion_probe_source){g_source_remove(a->suggestion_probe_source);a->suggestion_probe_source=0;}
    if(a->suggestion_popup){gboolean mapped=gtk_widget_get_mapped(a->suggestion_popup);gtk_popover_popdown(GTK_POPOVER(a->suggestion_popup));if(mapped&&a->evidence){g_print("LOCAL_SUGGESTIONS_CLOSED id=%u\n",a->tab_id);fflush(stdout);}}
    if(a->suggestion_list)gtk_list_box_unselect_all(GTK_LIST_BOX(a->suggestion_list));
}
static void suggestions_clear(App*a){
    GtkWidget*child;while((child=gtk_widget_get_first_child(a->suggestion_list)))gtk_list_box_remove(GTK_LIST_BOX(a->suggestion_list),child);
    g_ptr_array_set_size(a->suggestion_urls,0);
}
static gboolean suggestion_match(const char*query,const char*title,const char*url){
    if(!*query)return TRUE;
    char*t=g_utf8_casefold(title,-1),*u=g_utf8_casefold(url,-1);gboolean ok=strstr(t,query)||strstr(u,query);g_free(t);g_free(u);return ok;
}
static void suggestion_add(App*a,const char*query,const char*title,const char*url,const char*kind){
    if(a->suggestion_urls->len>=6||!suggestion_match(query,title,url))return;
    for(guint i=0;i<a->suggestion_urls->len;i++)if(!strcmp(g_ptr_array_index(a->suggestion_urls,i),url))return;
    GtkWidget*row=gtk_list_box_row_new(),*box=gtk_box_new(GTK_ORIENTATION_VERTICAL,1);gtk_widget_set_focusable(row,FALSE);
    GtkWidget*name=gtk_label_new(title),*address=gtk_label_new(url),*tag=gtk_label_new(kind);
    GtkWidget*heading=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,5);gtk_widget_set_hexpand(name,TRUE);gtk_label_set_xalign(GTK_LABEL(name),0);gtk_label_set_ellipsize(GTK_LABEL(name),PANGO_ELLIPSIZE_END);gtk_label_set_max_width_chars(GTK_LABEL(name),32);
    gtk_widget_add_css_class(tag,"suggestion-kind");gtk_box_append(GTK_BOX(heading),name);gtk_box_append(GTK_BOX(heading),tag);gtk_box_append(GTK_BOX(box),heading);
    gtk_label_set_xalign(GTK_LABEL(address),0);gtk_label_set_ellipsize(GTK_LABEL(address),PANGO_ELLIPSIZE_END);gtk_label_set_max_width_chars(GTK_LABEL(address),48);gtk_widget_add_css_class(address,"suggestion-url");gtk_box_append(GTK_BOX(box),address);
    gtk_list_box_row_set_child(GTK_LIST_BOX_ROW(row),box);gtk_list_box_append(GTK_LIST_BOX(a->suggestion_list),row);g_ptr_array_add(a->suggestion_urls,g_strdup(url));
}
static gboolean suggestions_probe(gpointer opaque){
    App*a=opaque;if(a->closing||!a->suggestion_popup||!gtk_widget_get_visible(a->suggestion_popup)){a->suggestion_probe_source=0;return G_SOURCE_REMOVE;}
    GtkNative*native=gtk_widget_get_native(a->suggestion_popup);GdkSurface*surface=native?gtk_native_get_surface(native):NULL;
    if(!gtk_widget_get_mapped(a->suggestion_popup)||!surface){if(++a->suggestion_probe_attempts<40)return G_SOURCE_CONTINUE;a->suggestion_probe_source=0;return G_SOURCE_REMOVE;}
    a->suggestion_probe_source=0;double tx=0,ty=0;gtk_native_get_surface_transform(native,&tx,&ty);int sx=0,sy=0;
    if(GDK_IS_POPUP(surface)){sx=gdk_popup_get_position_x(GDK_POPUP(surface));sy=gdk_popup_get_position_y(GDK_POPUP(surface));}
    for(guint i=0;i<a->suggestion_urls->len;i++){GtkListBoxRow*row=gtk_list_box_get_row_at_index(GTK_LIST_BOX(a->suggestion_list),(int)i);graphene_rect_t r;
        if(row&&gtk_widget_compute_bounds(GTK_WIDGET(row),GTK_WIDGET(native),&r)&&r.size.width>0&&r.size.height>0)
            g_print("LOCAL_SUGGESTION_BOUNDS id=%u index=%u %d %d %d %d\n",a->tab_id,i,(int)(sx+r.origin.x-tx),(int)(sy+r.origin.y-ty),(int)r.size.width,(int)r.size.height);}
    fflush(stdout);return G_SOURCE_REMOVE;
}
static gboolean suggestions_rebuild(gpointer opaque){
    App*a=opaque;a->suggestion_source=0;
    if(a->closing||a->shell->active!=a||!a->shell->chrome_revealed||!shell_address_focused(a)){suggestions_hide(a);return G_SOURCE_REMOVE;}
    const char*text=gtk_editable_get_text(GTK_EDITABLE(a->address));if(strlen(text)>256||!g_utf8_validate(text,-1,NULL)||text[0]=='?'||strchr(text,'@')){suggestions_hide(a);return G_SOURCE_REMOVE;}
    char*query=g_utf8_casefold(text,-1);g_strstrip(query);suggestions_clear(a);
    GPtrArray*history=a->shell->local_history;
    for(guint i=0;i<history->len&&a->suggestion_urls->len<6;i++){LocalSuggestion*s=g_ptr_array_index(history,i);suggestion_add(a,query,s->title,s->url,"History");}
    const char*popular[][2]={{"DuckDuckGo","https://html.duckduckgo.com/html"},{"Wikipedia","https://www.wikipedia.org/"},{"Google","https://www.google.com/"},{"GitHub","https://github.com/"},{"MDN Web Docs","https://developer.mozilla.org/"},{"OpenStreetMap","https://www.openstreetmap.org/"}};
    for(guint i=0;i<G_N_ELEMENTS(popular)&&a->suggestion_urls->len<6;i++)suggestion_add(a,query,popular[i][0],popular[i][1],"Popular");
    g_free(query);
    if(a->suggestion_urls->len){gtk_list_box_unselect_all(GTK_LIST_BOX(a->suggestion_list));gtk_popover_popup(GTK_POPOVER(a->suggestion_popup));if(a->evidence){a->suggestion_probe_attempts=0;a->suggestion_probe_source=g_timeout_add(80,suggestions_probe,a);}}
    else suggestions_hide(a);
    if(a->evidence){g_print("LOCAL_SUGGESTIONS id=%u count=%u\n",a->tab_id,a->suggestion_urls->len);fflush(stdout);}return G_SOURCE_REMOVE;
}
static void suggestions_queue(App*a){
    if(!a->suggestion_popup||a->suppress_suggestions)return;suggestions_hide(a);
    if(!a->closing&&a->shell->active==a&&a->shell->chrome_revealed&&shell_address_focused(a))a->suggestion_source=g_timeout_add(120,suggestions_rebuild,a);
}
static void suggestion_changed(GtkEditable*entry,gpointer opaque){(void)entry;suggestions_queue(opaque);}
static void suggestion_accept(App*a,int index,gboolean navigate){
    if(index<0||(guint)index>=a->suggestion_urls->len)return;
    char*url=g_strdup(g_ptr_array_index(a->suggestion_urls,index));suggestions_hide(a);a->suppress_suggestions=TRUE;
    gtk_editable_set_text(GTK_EDITABLE(a->address),url);gtk_editable_set_position(GTK_EDITABLE(a->address),-1);a->suppress_suggestions=FALSE;
    gtk_widget_grab_focus(a->address);
    if(a->evidence){g_print("LOCAL_SUGGESTION_ACCEPT id=%u index=%d navigate=%d\n",a->tab_id,index,navigate);fflush(stdout);}
    if(navigate)activate(GTK_ENTRY(a->address),a);g_free(url);
}
static void suggestion_activated(GtkListBox*box,GtkListBoxRow*row,gpointer opaque){(void)box;suggestion_accept(opaque,gtk_list_box_row_get_index(row),TRUE);}
static gboolean suggestion_key(GtkEventControllerKey*c,guint key,guint code,GdkModifierType mods,gpointer opaque){
    (void)c;(void)code;App*a=opaque;if(mods&(GDK_CONTROL_MASK|GDK_ALT_MASK|GDK_SUPER_MASK)||!gtk_widget_get_mapped(a->suggestion_popup))return FALSE;
    GtkListBox*list=GTK_LIST_BOX(a->suggestion_list);GtkListBoxRow*row=gtk_list_box_get_selected_row(list);int index=row?gtk_list_box_row_get_index(row):-1;
    if(key==GDK_KEY_Down||key==GDK_KEY_Up){
        int count=(int)a->suggestion_urls->len;if(!count)return FALSE;
        index=key==GDK_KEY_Down?(index+1)%count:(index<0?count-1:(index+count-1)%count);
        GtkListBoxRow*selected=gtk_list_box_get_row_at_index(list,index);gtk_list_box_select_row(list,selected);
        graphene_rect_t bounds;if(selected&&gtk_widget_compute_bounds(GTK_WIDGET(selected),a->suggestion_list,&bounds)){
            GtkAdjustment*adj=gtk_scrolled_window_get_vadjustment(GTK_SCROLLED_WINDOW(a->suggestion_scroll));double pos=gtk_adjustment_get_value(adj),page=gtk_adjustment_get_page_size(adj);
            if(bounds.origin.y<pos)gtk_adjustment_set_value(adj,bounds.origin.y);else if(bounds.origin.y+bounds.size.height>pos+page)gtk_adjustment_set_value(adj,bounds.origin.y+bounds.size.height-page);
        }
        if(a->evidence){g_print("LOCAL_SUGGESTION_SELECTED id=%u index=%d\n",a->tab_id,index);fflush(stdout);}return TRUE;
    }
    if(index>=0&&(key==GDK_KEY_Return||key==GDK_KEY_KP_Enter||(key==GDK_KEY_Tab&&!(mods&GDK_SHIFT_MASK)))){suggestion_accept(a,index,key!=GDK_KEY_Tab);return TRUE;}
    return FALSE;
}
static void suggestions_init(App*a){
    a->suggestion_urls=g_ptr_array_new_with_free_func(g_free);a->suggestion_popup=gtk_popover_new();
    gtk_widget_set_parent(a->suggestion_popup,a->address);gtk_popover_set_position(GTK_POPOVER(a->suggestion_popup),GTK_POS_BOTTOM);gtk_popover_set_autohide(GTK_POPOVER(a->suggestion_popup),FALSE);gtk_popover_set_has_arrow(GTK_POPOVER(a->suggestion_popup),FALSE);gtk_widget_set_focusable(a->suggestion_popup,FALSE);
    a->suggestion_list=gtk_list_box_new();gtk_widget_set_focusable(a->suggestion_list,FALSE);gtk_widget_set_name(a->suggestion_list,"aurora-suggestions");gtk_widget_set_size_request(a->suggestion_list,280,-1);
    gtk_list_box_set_selection_mode(GTK_LIST_BOX(a->suggestion_list),GTK_SELECTION_SINGLE);gtk_list_box_set_activate_on_single_click(GTK_LIST_BOX(a->suggestion_list),TRUE);a->suggestion_scroll=gtk_scrolled_window_new();gtk_widget_set_focusable(a->suggestion_scroll,FALSE);gtk_scrolled_window_set_policy(GTK_SCROLLED_WINDOW(a->suggestion_scroll),GTK_POLICY_NEVER,GTK_POLICY_AUTOMATIC);
    gtk_scrolled_window_set_min_content_width(GTK_SCROLLED_WINDOW(a->suggestion_scroll),280);gtk_scrolled_window_set_max_content_height(GTK_SCROLLED_WINDOW(a->suggestion_scroll),240);gtk_scrolled_window_set_propagate_natural_height(GTK_SCROLLED_WINDOW(a->suggestion_scroll),TRUE);
    gtk_scrolled_window_set_child(GTK_SCROLLED_WINDOW(a->suggestion_scroll),a->suggestion_list);gtk_popover_set_child(GTK_POPOVER(a->suggestion_popup),a->suggestion_scroll);
    g_signal_connect(a->suggestion_list,"row-activated",G_CALLBACK(suggestion_activated),a);g_signal_connect(a->address,"changed",G_CALLBACK(suggestion_changed),a);
    GtkEventController*key=gtk_event_controller_key_new();gtk_event_controller_set_propagation_phase(key,GTK_PHASE_CAPTURE);g_signal_connect(key,"key-pressed",G_CALLBACK(suggestion_key),a);gtk_widget_add_controller(a->address,key);
}
static void shell_show_sidebar(Shell*s,gboolean show);
static void updater_suggestions_hide(GtkWidget*w,gpointer opaque){(void)w;Shell*s=opaque;if(s->active)suggestions_hide(s->active);s->sidebar_pinned=FALSE;shell_show_sidebar(s,FALSE);}
static void show_error_detail(GtkButton*b,gpointer opaque){(void)b; App*a=opaque; if(a->error_popover){gtk_popover_popup(GTK_POPOVER(a->error_popover));if(a->evidence){g_print("ERROR_DETAIL_OPENED\n");fflush(stdout);}}}
#include "cursor_ui.h"
static void chrome_status(App*a,const char*state,const char*message,const char*details){
    if(!strcmp(state,"loading")||!strcmp(state,"stopped")||!strcmp(state,"error"))cursor_reset(a);
    a->busy=!strcmp(state,"loading");
    if(a->reload_stop){g_object_set_data(G_OBJECT(a->reload_stop),"aurora-loading",GINT_TO_POINTER(a->busy));
        gtk_widget_set_sensitive(a->reload_stop,a->busy||a->document_id>0);
        gtk_widget_set_tooltip_text(a->reload_stop,a->busy?"Stop loading (Esc)":"Reload (Ctrl+R)");
        gtk_accessible_update_property(GTK_ACCESSIBLE(a->reload_stop),GTK_ACCESSIBLE_PROPERTY_LABEL,a->busy?"Stop loading":"Reload",-1);
        gtk_widget_queue_draw(a->icons[ICON_RELOAD]);}
    if(a->evidence)g_print("RELOAD_CONTROL mode=%s sensitive=%d\n",a->busy?"stop":"reload",gtk_widget_get_sensitive(a->reload_stop));
    gtk_widget_set_opacity(a->spinner,a->busy?1.0:0.0);
    if(a->busy)gtk_spinner_start(GTK_SPINNER(a->spinner));else gtk_spinner_stop(GTK_SPINNER(a->spinner));
    const char*classes[]={"ready","loading","error","stopped"};
    for(gsize i=0;i<G_N_ELEMENTS(classes);i++)gtk_widget_remove_css_class(a->status,classes[i]);
    gtk_widget_add_css_class(a->status,state);gtk_label_set_text(GTK_LABEL(a->status),message);
    if(a->toast){gboolean failed=!strcmp(state,"error");gtk_label_set_text(GTK_LABEL(a->toast),message);gtk_widget_set_visible(a->toast_button,strcmp(state,"ready")!=0);gtk_widget_set_can_target(a->toast_button,failed);gtk_widget_set_focusable(a->toast_button,failed);if(!failed)gtk_popover_popdown(GTK_POPOVER(a->error_popover));gtk_label_set_text(GTK_LABEL(a->error_detail),failed?(details?details:message):"");gtk_widget_set_tooltip_text(a->toast_button,failed?"Click for failure details":NULL);for(gsize i=0;i<G_N_ELEMENTS(classes);i++)gtk_widget_remove_css_class(a->toast,classes[i]);gtk_widget_add_css_class(a->toast,state);}
    gtk_widget_set_tooltip_text(a->status,details?details:message);
    if(a->evidence){if(a->tab_id>1||a->shell->tabs->len>1)g_print("TAB_STATUS id=%u state=%s\n",a->tab_id,state);g_print("CHROME_STATUS %s %s\n",state,gtk_label_get_text(GTK_LABEL(a->status)));fflush(stdout);}
}
static void enqueue(App*a,Kind type,const char*text,double x,double y,double dx,double dy);
/* GTK-owned delay only; discrete input flushes it before entering the owner queue. */
/* An unbroken physical resize burst has one bounded first admission and
 * one trailing final admission. While the worker is busy, the latest
 * adjacent queued command is replaceable, never an extra viewport job.
 * The first deadline and final quiet interval are both <=120ms; an
 * explicit input barrier flushes the latest geometry immediately. */
#define RESIZE_FIRST_QUIET_US 48000
#define RESIZE_MAX_QUIET_US 120000
static void resize_cancel(App*a){
    if(a->resize_source){g_source_remove(a->resize_source);a->resize_source=0;}
    a->resize_first_us=0;a->resize_burst_admitted=FALSE;a->resize_admitted_w=0;a->resize_admitted_h=0;
}
static gboolean resize_needs_admit(App*a){return !a->resize_burst_admitted||a->w!=a->resize_admitted_w||a->h!=a->resize_admitted_h;}
static void resize_admit(App*a,const char*stage){
    a->resize_burst_admitted=TRUE;a->resize_admitted_w=a->w;a->resize_admitted_h=a->h;
    if(a->evidence){g_print("RESIZE_BURST_ADMIT stage=%s size=%dx%d time_us=%lld first_us=%lld latest_us=%lld\n",stage,a->w,a->h,(long long)g_get_monotonic_time(),(long long)a->resize_first_us,(long long)a->resize_allocation_us);fflush(stdout);}
    enqueue(a,RESIZE,NULL,0,0,0,0);
}
static void resize_flush(App*a){
    if(!a->resize_source)return;
    gboolean needs=resize_needs_admit(a);resize_cancel(a);
    if(needs&&!a->closing){resize_admit(a,"barrier");resize_cancel(a);}
}
static gboolean resize_timeout(gpointer opaque){
    App*a=opaque;a->resize_source=0;
    if(a->closing){resize_cancel(a);return G_SOURCE_REMOVE;}
    if(!a->resize_burst_admitted){
        resize_admit(a,"first");
        gint64 remaining=RESIZE_MAX_QUIET_US-(g_get_monotonic_time()-a->resize_allocation_us);
        if(remaining>0){
            a->resize_source=g_timeout_add((guint)MAX(1,(remaining+999)/1000),resize_timeout,a);
            return G_SOURCE_REMOVE;
        }
    }else if(resize_needs_admit(a))resize_admit(a,"final");
    resize_cancel(a);return G_SOURCE_REMOVE;
}
static void resize_replace_adjacent(App*a){
    g_mutex_lock(&a->resize_lock);
    Command*latest=a->queued_resize;
    if(latest&&latest->epoch==g_atomic_int_get(&a->epoch)){
        latest->w=a->w;latest->h=a->h;latest->document_id=a->document_id;latest->focus_serial=a->focus_serial;
        a->resize_admitted_w=a->w;a->resize_admitted_h=a->h;
        if(a->evidence){g_print("RESIZE_BURST_REPLACE id=%u size=%dx%d\n",a->tab_id,a->w,a->h);fflush(stdout);}
    }
    g_mutex_unlock(&a->resize_lock);
}
/* A provisional frame is not a hit-test map for the new viewport. */
static gboolean resize_preview_pending(App*a){int w=gtk_widget_get_width(a->area),h=gtk_widget_get_height(a->area);return w>2048||h>2048||(a->surface&&(w!=cairo_image_surface_get_width(a->surface)||h!=cairo_image_surface_get_height(a->surface)));}
static void shell_show_chrome(Shell*s,gboolean show);
#include "devtools_ui.h"
static gboolean publish_main(gpointer opaque){
    Result*r=opaque;App*a=r->app;
    if(r->action==CURSOR_QUERY){cursor_publish(a,r);free_result(r);return G_SOURCE_REMOVE;}
    if(a->closing||r->epoch!=g_atomic_int_get(&a->epoch)){if(a->evidence&&!a->closing){g_print("STALE_RESULT_DISCARDED action=%s\n",kind_name(r->action));fflush(stdout);}free_result(r);return G_SOURCE_REMOVE;}
    if(r->action==DEVTOOLS){
        if(context_publish(a,r)){free_result(r);return G_SOURCE_REMOVE;}
        if(r->surface&&r->document_id==a->document_id&&r->focus_serial==a->devtools_serial&&devtools_opened(a)){
            if(a->surface)cairo_surface_destroy(a->surface);a->surface=cairo_surface_reference(r->surface);gtk_widget_queue_draw(a->area);
            if(a->evidence){g_print("DEVTOOLS_EDIT_FRAME\n");char*path=g_strdup_printf("%s/devtools-edit.png",a->evidence);cairo_surface_write_to_png(r->surface,path);g_free(path);fflush(stdout);}
        }
        devtools_publish(a,r);free_result(r);return G_SOURCE_REMOVE;
    }
    if(r->icon_reply){tab_icon_publish(a,r);free_result(r);return G_SOURCE_REMOVE;}
    if(r->clipboard_reply){
        gboolean valid=r->clipboard_allowed&&r->clipboard&&r->document_id==a->document_id&&r->focus_serial==a->focus_serial&&gtk_widget_has_focus(a->area);
        if(valid){gdk_clipboard_set_text(gtk_widget_get_clipboard(a->area),r->clipboard);if(r->clipboard_token)enqueue(a,CUT_COMMIT,r->clipboard_token,0,0,0,0);}
        if(a->evidence){g_print("CLIPBOARD action=%s accepted=%d bytes=%zu\n",kind_name(r->action),valid,valid?strlen(r->clipboard):0ul);fflush(stdout);}
        if(!r->surface&&!r->error){free_result(r);return G_SOURCE_REMOVE;}
    }
    if(r->script_consent_known){a->media_eligible=r->media_eligible;a->media_active=r->media_active;a->script_consent=r->script_consent;a->script_document_valid=r->navigated;script_control_refresh(a->shell);}
    if(r->loading){chrome_status(a,"loading","Loading…",NULL);free_result(r);return G_SOURCE_REMOVE;}
    gtk_widget_set_sensitive(a->back,r->history_index>0);gtk_widget_set_sensitive(a->forward,r->history_index+1<r->history_count);
    if(r->noop){chrome_status(a,"ready","Ready",NULL);free_result(r);return G_SOURCE_REMOVE;}
    if(r->error){const char*stage=r->error_stage?r->error_stage:"Browser action";gboolean network=!strcmp(stage,"Network document request");char*detail=g_strdup_printf("Aurora browser diagnostic\nStage: %s\nAction: %s\nCause: %.800s\nThe page may be compatible with other browsers.",stage,kind_name(r->action),r->error);g_free(a->devtools_error);a->devtools_error=g_strdup(detail);chrome_status(a,"error",r->error,detail);gtk_label_set_text(GTK_LABEL(a->toast),network?"Network request failed — details":"Aurora could not complete the action — details");if(a->evidence){g_print("ERROR action=%s %s\nERROR_STAGE %s\n",kind_name(r->action),r->error,stage);fflush(stdout);}g_free(detail);free_result(r);return G_SOURCE_REMOVE;}
    if(r->surface&&a->document_id!=r->document_id){devtools_close(a);g_clear_pointer(&a->devtools_error,g_free);}
    if(r->surface){a->document_id=r->document_id;if(a->surface)cairo_surface_destroy(a->surface);a->surface=cairo_surface_reference(r->surface);gtk_widget_queue_draw(a->area);a->frames++;}
    if(r->url&&r->navigated){
        suggestions_hide(a);g_free(a->committed_url);a->committed_url=g_strdup(r->url);a->blank=FALSE;a->icon_loaded_doc=0;tab_icon_fallback(a);
        a->suppress_suggestions=TRUE;gtk_editable_set_text(GTK_EDITABLE(a->address),r->url);a->suppress_suggestions=FALSE;gtk_widget_set_tooltip_text(a->address,r->url);
        const char*title=r->title&&*r->title?r->title:"Untitled document";record_local_history(a,r->url,title,r->history_private);
        gtk_label_set_text(GTK_LABEL(a->page_title),title);gtk_widget_set_tooltip_text(a->page_title,title);
        shell_title(a);
        if(a->evidence){g_print("ADDRESS %s\n",gtk_editable_get_text(GTK_EDITABLE(a->address)));g_print("PAGE_TITLE %s\n",gtk_label_get_text(GTK_LABEL(a->page_title)));}
    }
    char*status=g_strdup_printf("Ready · %ux%u · %lld ms",(unsigned)r->w,(unsigned)r->h,(long long)r->elapsed_ms);char*detail=g_strdup_printf("%s | %u commands | %u requests",status,r->commands,r->requests);chrome_status(a,"ready",status,detail);g_free(status);g_free(detail);if(r->script_consent_known)script_control_refresh(a->shell);
    if(r->surface&&!resize_preview_pending(a)&&devtools_opened(a)&&(r->action==SCROLL||r->action==RESIZE||r->action==SETTLE))devtools_highlight_node(a,a->devtools_target);
    if(r->surface&&(r->navigated||r->action==SCROLL||r->action==RESIZE||r->action==SETTLE||r->action==COLOR_SCHEME)&&!resize_preview_pending(a)){if(r->action==RESIZE)cursor_reset(a);cursor_refresh(a);}
    if(a->evidence&&r->surface){
        g_print("TAB_FRAME id=%u frame=%u action=%s url=%s history=%d/%d input=%s\n",a->tab_id,a->frames,kind_name(r->action),r->url?r->url:"",r->history_index+1,r->history_count,r->input?r->input:"{}");
        char*path=g_strdup_printf("%s/frame-%03u.png",a->evidence,a->frames);cairo_surface_write_to_png(r->surface,path);g_free(path);
        if(r->display){char*listpath=g_strdup_printf("%s/frame-%03u.json",a->evidence,a->frames);g_file_set_contents(listpath,r->display,-1,NULL);g_free(listpath);}
        if(r->diagnostics){g_print("PAGE_DIAGNOSTICS %s\n",r->diagnostics);}
        g_print("FRAME %u action=%s url=%s size=%dx%d commands=%u requests=%u images=%u history=%d/%d ms=%lld input=%s\n",a->frames,kind_name(r->action),r->url?r->url:"",r->w,r->h,r->commands,r->requests,r->images,r->history_index+1,r->history_count,(long long)r->elapsed_ms,r->input?r->input:"{}");fflush(stdout);
    }
    free_result(r);return G_SOURCE_REMOVE;
}
static void send_result(Result*r){app_ref(r->app);r->holds_app=TRUE;GSource*s=g_idle_source_new();g_source_set_callback(s,publish_main,r,NULL);g_source_attach(s,g_main_context_default());g_source_unref(s);}
static char* navigation_target(char*display){
    char*nl=strchr(display,'\n');if(!nl||!strncmp(display,"null\n",5))return NULL;
    JsonParser*p=json_parser_new();char*target=NULL;if(json_parser_load_from_data(p,display,nl-display,NULL)){JsonNode*n=json_parser_get_root(p);if(JSON_NODE_HOLDS_VALUE(n)&&json_node_get_value_type(n)==G_TYPE_STRING)target=g_strdup(json_node_get_string(n));}g_object_unref(p);return target;
}
/* Drain exactly once after real TAP/KEY; never expose the body in evidence
 * or history. The JS carrier is privileged and still independently checked. */
static gboolean take_form_post(Page*p,char**target,char**body,char**error){
    JSContext*c=p->host.ctx;JSValue global=JS_GetGlobalObject(c),fn=JS_GetPropertyStr(c,global,"__auroraLinuxTakeFormPost"),v=JS_Call(c,fn,JS_UNDEFINED,0,NULL);
    JS_FreeValue(c,fn);JS_FreeValue(c,global);
    if(JS_IsException(v)){char*msg=js_error(c);JS_FreeValue(c,v);if(!*error)*error=msg;else g_free(msg);return FALSE;}
    char*raw=js_string(c,v);JS_FreeValue(c,v);
    if(!raw){if(!*error)*error=g_strdup("Native form carrier invalid");return FALSE;}
    if(!*raw){g_free(raw);return FALSE;}
    JsonParser*parser=json_parser_new();gboolean ok=FALSE;
    if(strlen(raw)<=POST_BODY_LIMIT+8192&&json_parser_load_from_data(parser,raw,-1,NULL)&&JSON_NODE_HOLDS_OBJECT(json_parser_get_root(parser))){
        JsonObject*o=json_node_get_object(json_parser_get_root(parser));JsonNode*u=json_object_get_member(o,"url"),*b=json_object_get_member(o,"body");
        if(json_object_get_size(o)==2&&u&&b&&JSON_NODE_HOLDS_VALUE(u)&&JSON_NODE_HOLDS_VALUE(b)&&json_node_get_value_type(u)==G_TYPE_STRING&&json_node_get_value_type(b)==G_TYPE_STRING){
            const char*url=json_node_get_string(u),*data=json_node_get_string(b);
            if(network_url(url)&&post_body_valid(data)){*target=g_strdup(url);*body=g_strdup(data);ok=TRUE;}
        }
    }
    if(!ok&&!*error)*error=g_strdup("Native POST carrier refused");g_object_unref(parser);g_free(raw);return ok;
}
static char* settle_page(Page*p,gint epoch,gboolean evidence,char**error){
    Host*h=&p->host;JSRuntime*rt=h->rt;JSContext*c=h->ctx;
    h->epoch=epoch;h->deadline=g_get_monotonic_time()+5000000;h->calls=0;
    unsigned jobs=0;
    while(JS_IsJobPending(rt)){
        if(jobs>=2048||cancelled(h)){*error=g_strdup("Native resource settlement cancelled or budget exceeded");return NULL;}
        JSContext*ctx=NULL;int n=JS_ExecutePendingJob(rt,&ctx);
        if(n<0){*error=js_error(ctx?ctx:c);return NULL;}
        if(!n)break;jobs++;
    }
    if(cancelled(h)){*error=g_strdup("Native resource settlement cancelled");return NULL;}
    char*display=NULL;
    if(jobs&&p->frames->len){
        int32_t id=g_array_index(p->frames,int32_t,0);g_array_remove_index(p->frames,0);
        JSValue args[]={JS_NewInt32(c,id),JS_NewFloat64(c,g_get_real_time()/1000.0)};
        JSValue frame=await_value(p,invoke(p,"runScheduledFrame",2,args),error);
        if(!JS_IsException(frame)){display=js_string(c,frame);JS_FreeValue(c,frame);if(display&&!strcmp(display,"null"))g_clear_pointer(&display,g_free);}
    }
    if(evidence&&jobs){g_print("RESOURCE_SETTLEMENT jobs=%u repaint=%d requests=%u images=%u\n",jobs,display!=NULL,h->requested,g_hash_table_size(h->images));fflush(stdout);}
    return display;
}
static char* native_frame(Page*p,char**error){
    if(!p->frames->len)return NULL;JSContext*c=p->host.ctx;
    int32_t id=g_array_index(p->frames,int32_t,0);g_array_remove_index(p->frames,0);
    JSValue args[]={JS_NewInt32(c,id),JS_NewFloat64(c,g_get_real_time()/1000.0)};
    JSValue v=await_value(p,invoke(p,"runScheduledFrame",2,args),error);
    if(JS_IsException(v))return NULL;char*s=js_string(c,v);JS_FreeValue(c,v);if(s&&!strcmp(s,"null"))g_clear_pointer(&s,g_free);return s;
}
static gint eligible_timer_index(Page*p){
    gint selected=-1;gint64 earliest=G_MAXINT64;
    for(guint i=0;i<p->timers->len;i++){Timer t=g_array_index(p->timers,Timer,i);if((p->lua_pilot_id||(p->pilot.enabled&&!p->pilot.closed)||t.id==p->caret_timer)&&t.due<earliest){selected=(gint)i;earliest=t.due;}}
    return selected;
}
static gint64 next_timer_due(Page*p){gint i=eligible_timer_index(p);return i>=0?g_array_index(p->timers,Timer,i).due:G_MAXINT64;}
static char* native_timers(Page*p,gint epoch,char**error){
    Host*h=&p->host;JSContext*c=h->ctx;h->epoch=epoch;h->deadline=g_get_monotonic_time()+2000000;h->calls=0;
    char*display=NULL;
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
    if(p->media_grant&&!p->media_closed){if(!normal_media_poll(p)){*error=g_strdup("Approved media fragment refused");return NULL;}p->media_pulses++;char*reply=linux_action(p,"media-pulse","",error);g_free(reply);if(error&&*error)return NULL;}
#endif
    /* Ordinary pages remain caret-only. Only the authenticated local Lua
     * fixture can schedule a document-owned task, and only one due task is
     * dispatched per worker iteration. Existing epoch/job/deadline caps hold. */
    gint i=eligible_timer_index(p);
    if(i>=0){
        Timer timer=g_array_index(p->timers,Timer,i);
        if(timer.due<=g_get_monotonic_time()&&!cancelled(h)){
            g_array_remove_index(p->timers,i);JSValue arg=JS_NewInt32(c,timer.id),v=await_value(p,invoke(p,"runScheduledTimer",1,&arg),error);
            if(JS_IsException(v))return NULL;char*s=js_string(c,v);JS_FreeValue(c,v);
            if(s&&strcmp(s,"null"))display=s;else g_free(s);
        }
    }
    for(unsigned jobs=0;JS_IsJobPending(h->rt);jobs++){
        if(jobs>=2048||cancelled(h)){g_free(display);*error=g_strdup("Native scheduled task budget exceeded");return NULL;}
        JSContext*job=NULL;int n=JS_ExecutePendingJob(h->rt,&job);if(n<0){g_free(display);*error=js_error(job?job:c);return NULL;}if(!n)break;
    }
    char*frame=native_frame(p,error);if(frame){g_free(display);display=frame;}return display;
}
static char* native_control(Page*p,Command*c,Result*r){
    Host*h=&p->host;h->epoch=c->epoch;h->deadline=g_get_monotonic_time()+2000000;h->calls=0;
    const char*action=c->type==MOUSE_CANCEL?"mouse-cancel":c->type==MOUSE_DOWN||c->type==MOUSE_MOVE||c->type==TAP?"mouse":c->type==KEY?"modified-key":c->type==FOCUS?"focus":c->type==BLUR?"blur":c->type==SELECT_ALL?"select":c->type==COPY_SELECTION?"copy":c->type==CUT_QUERY?"cut-query":c->type==CUT_COMMIT?"cut-commit":"paste";
    char*response=linux_action(p,action,c->text,&r->error);gboolean paint=(c->type==FOCUS||c->type==BLUR)&&response&&!strcmp(response,"1");
    if(c->type==COPY_SELECTION||c->type==CUT_QUERY)r->clipboard_reply=TRUE;
    if(response&&response[0]=='{'){
        JsonParser*parser=json_parser_new();
        if(json_parser_load_from_data(parser,response,-1,NULL)&&JSON_NODE_HOLDS_OBJECT(json_parser_get_root(parser))){
            JsonObject*o=json_node_get_object(json_parser_get_root(parser));paint=boolean(o,"paint");
            if(r->clipboard_reply&&boolean(o,"ok")){
                const char*value=str(o,"text",NULL),*token=str(o,"token",NULL);
                if(value&&*value&&strlen(value)<=16384&&g_utf8_validate(value,-1,NULL)&&(c->type!=CUT_QUERY||(token&&*token&&strlen(token)<=32))){
                    r->clipboard=g_strdup(value);r->clipboard_token=g_strdup(token);r->clipboard_allowed=TRUE;
                }
            }
        }
        g_object_unref(parser);
    }
    /* L19's native selection splits physical mouse tasks through this
     * control path rather than tapAt. The authenticated Lua adapter queues
     * host microtasks; settle those before this task's paint, just as the
     * shared tapAt path does. Keep the existing host deadline and job bound,
     * and never pump timers here. */
    if(p->lua_pilot_id&&paint&&!r->error&&
       (c->type==MOUSE_DOWN||c->type==MOUSE_MOVE||c->type==TAP||c->type==KEY)){
        unsigned jobs=0;
        while(JS_IsJobPending(h->rt)){
            if(jobs>=2048||cancelled(h)){r->error=g_strdup("Native input microtask checkpoint cancelled or budget exceeded");break;}
            JSContext*job=NULL;int n=JS_ExecutePendingJob(h->rt,&job);
            if(n<0){r->error=js_error(job?job:h->ctx);break;}
            if(!n)break;jobs++;
        }
        if(!r->error&&cancelled(h))r->error=g_strdup("Native input microtask checkpoint cancelled");
    }
    g_free(response);return paint&&!r->error?native_frame(p,&r->error):NULL;
}
static gpointer worker(gpointer data){
    App*a=data;Page*p=NULL;GPtrArray*history=g_ptr_array_new_with_free_func(history_free);int at=-1;guint64 document_id=0;
    while(TRUE){
        Command*c=NULL;
        gboolean media_tick=FALSE;
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
        media_tick=p&&p->media_grant&&!p->media_closed&&((!p->media_owner&&p->media_pulses<25)||p->media_job||normal_media_owner_playing(p->media_owner)||p->frames->len);
#endif
        if(p&&(media_tick||next_timer_due(p)!=G_MAXINT64)&&p->host.epoch==g_atomic_int_get(&a->epoch)){
            gint64 wait=media_tick?40000:MAX(1,next_timer_due(p)-g_get_monotonic_time());c=g_async_queue_timeout_pop(a->queue,(guint64)wait);
            if(!c){c=g_new0(Command,1);c->type=TIMER;c->epoch=p->host.epoch;c->document_id=document_id;}
        }else c=g_async_queue_pop(a->queue);
        /* Synchronize handoff of the last adjacent resize before reading any
         * command fields. GTK may still be updating a pending resize. */
        g_mutex_lock(&a->resize_lock);if(a->queued_resize==c)a->queued_resize=NULL;if(a->queued_mouse_move==c)a->queued_mouse_move=NULL;g_mutex_unlock(&a->resize_lock);
        if(c->type==QUIT){free_command(c);break;}
        if(c->type==CURSOR_QUERY){Result*r=g_new0(Result,1);r->app=a;r->action=CURSOR_QUERY;r->epoch=c->epoch;r->document_id=document_id;r->focus_serial=c->focus_serial;if(p&&c->epoch==g_atomic_int_get(&a->epoch)&&c->document_id==document_id){p->host.deadline=g_get_monotonic_time()+200000;p->host.epoch=c->epoch;p->host.calls=0;r->cursor=linux_action(p,"cursor",c->text,NULL);}send_result(r);free_command(c);continue;}
        if(c->type==COLOR_SCHEME)g_atomic_int_set(&a->scheme_queued,0);
        if(c->epoch!=g_atomic_int_get(&a->epoch)){if(c->type==SETTLE&&p&&c->document_id==document_id&&p->settle_epoch==c->epoch)p->settle_queued=FALSE;free_command(c);continue;}
        if(c->type==ICON_DECODE){
            if(p&&c->document_id==document_id){
                cairo_surface_t*icon=decode_tab_icon(p,c->icon_response,c->epoch);
                if(c->epoch==g_atomic_int_get(&a->epoch)){
                    if(!icon&&schedule_icon_fetch(a,p,c->epoch,document_id,c->icon_index+1)){free_command(c);continue;}
                    Result*r=g_new0(Result,1);r->app=a;r->epoch=c->epoch;r->document_id=document_id;r->icon_reply=TRUE;r->icon_surface=icon;icon=NULL;send_result(r);
                }
                if(icon)cairo_surface_destroy(icon);
            }
            free_command(c);continue;
        }
        if(c->type==DEVTOOLS){Result*r=g_new0(Result,1);r->app=a;r->epoch=c->epoch;r->document_id=document_id;r->action=DEVTOOLS;r->focus_serial=c->focus_serial;
            if(p&&c->document_id==document_id){
                p->host.deadline=g_get_monotonic_time()+2000000;p->host.epoch=c->epoch;p->host.calls=0;
                r->devtools=linux_action(p,"devtools",c->text,NULL);
                if(r->devtools&&strstr(r->devtools,"\"edited\":true")){
                    char*display=native_frame(p,&r->error);if(display){r->surface=raster(p,display,&r->commands);g_free(display);}
                    if(!r->surface){gboolean dom_edit=r->devtools&&strstr(r->devtools,"\"domEdited\":true");g_free(r->devtools);r->devtools=g_strdup(dom_edit?"{\"editError\":\"Local DOM changed, but repaint unavailable; reload to restore\",\"domEditError\":true}":"{\"editError\":\"CSS applied, but repaint unavailable\"}");}
                }
                if(!r->devtools||!strstr(r->devtools,"\"highlightOnly\":true")){
                    JSMemoryUsage mem;JS_ComputeMemoryUsage(p->host.rt,&mem);
                    r->dt_network=g_strdup_printf("Native HTTP attempts: %u (including redirects)\nAdmitted body bytes: %u\n\n%s",p->host.requested,p->total_bytes,p->network_log?p->network_log->str:"");
                    r->dt_performance=g_strdup_printf("Last native action to raster result: %lld ms\nViewport: %d × %d CSS px\nQuickJS runtime used memory: %lld bytes\nQuickJS allocations: %lld bytes\nDecoded image cache entries: %u\n\nNo sampling profiler or guest debugger is enabled.",(long long)p->last_frame_ms,p->width,p->height,(long long)mem.memory_used_size,(long long)mem.malloc_size,g_hash_table_size(p->host.images));
                }
            }
            send_result(r);free_command(c);continue;
        }
        gboolean page_input=c->type==TAP||c->type==MOUSE_DOWN||c->type==MOUSE_MOVE||c->type==MOUSE_CANCEL||c->type==SCROLL||c->type==KEY||c->type==TEXT||c->type==TIMER||c->type==FOCUS||c->type==BLUR||c->type==SELECT_ALL||c->type==COPY_SELECTION||c->type==CUT_QUERY||c->type==CUT_COMMIT||c->type==PASTE_TEXT;
        if(c->type==SETTLE&&(!p||c->document_id!=document_id)){free_command(c);continue;}
        if(c->type==RESIZE&&p&&p->width==c->w&&p->height==c->h&&p->last_surface&&cairo_image_surface_get_width(p->last_surface)==c->w&&cairo_image_surface_get_height(p->last_surface)==c->h){free_command(c);continue;}
        if(p&&c->type!=SETTLE)p->settle_rounds=0;
        if(page_input&&(!p||c->document_id!=document_id)){if(a->evidence){g_print("STALE_INPUT_DISCARDED action=%s\n",kind_name(c->type));fflush(stdout);}free_command(c);continue;}
        if(p&&(c->type==MOUSE_DOWN||c->type==MOUSE_MOVE||(c->type==TAP&&c->text))&&(p->width!=c->w||p->height!=c->h)){linux_action(p,"mouse-cancel",NULL,NULL);if(a->evidence){g_print("STALE_MOUSE_VIEWPORT_REFUSED action=%s\n",kind_name(c->type));fflush(stdout);}free_command(c);continue;}
        Result*r=g_new0(Result,1);r->app=a;r->epoch=c->epoch;r->action=c->type;r->focus_serial=c->focus_serial;gint64 start=g_get_monotonic_time();
        char*display=NULL,*target=NULL,*post_body=NULL;gboolean changed_page=FALSE;int new_history=at;gint64 resize_eval_us=0;
        if(p&&!p->pilot.remote_mode&&(c->type==NAV||c->type==BACK||c->type==FORWARD||c->type==RELOAD||c->type==HARD_RELOAD)){p->host.epoch=c->epoch;p->host.deadline=g_get_monotonic_time()+2000000;p->host.calls=0;char*cancel=linux_action(p,"mouse-cancel",NULL,NULL);g_free(cancel);}
        if(c->type==NAV)target=g_strdup(c->text);
        else if(c->type==BACK&&at>0){new_history=at-1;target=history_target(history,new_history,&r->error);}
        else if(c->type==FORWARD&&at+1<(int)history->len){new_history=at+1;target=history_target(history,new_history,&r->error);}
        else if((c->type==RELOAD||c->type==HARD_RELOAD)&&at>=0)target=history_target(history,at,&r->error);
        else if(c->type==BACK||c->type==FORWARD||c->type==RELOAD||c->type==HARD_RELOAD)r->noop=TRUE;
        else if(p&&c->type==COLOR_SCHEME){
            int desired=g_atomic_int_get(&a->color_dark);
            if(p->color_dark!=desired){Host*h=&p->host;h->epoch=c->epoch;h->deadline=g_get_monotonic_time()+5000000;h->calls=0;
                char*response=linux_action(p,"color-scheme",desired?"dark":"light",&r->error);
                if(response&&!strcmp(response,"{\"ok\":true,\"paint\":true}")){p->color_dark=desired;display=native_frame(p,&r->error);}
                else if(!r->error)r->error=g_strdup("Native color-scheme update failed");g_free(response);
            }
        }
        else if(p&&c->type==SETTLE){p->settle_queued=FALSE;p->settle_rounds++;display=settle_page(p,c->epoch,a->evidence!=NULL,&r->error);}
        else if(p&&c->type==TIMER)display=native_timers(p,c->epoch,&r->error);
        else if(p&&(c->type==MOUSE_DOWN||c->type==MOUSE_MOVE||c->type==MOUSE_CANCEL||c->type==FOCUS||c->type==BLUR||c->type==SELECT_ALL||c->type==COPY_SELECTION||c->type==CUT_QUERY||c->type==CUT_COMMIT||c->type==PASTE_TEXT))display=native_control(p,c,r);
        else if(p&&(c->type==TAP||c->type==SCROLL||c->type==KEY||c->type==TEXT||c->type==RESIZE)){
            Host*h=&p->host;JSContext*ctx=h->ctx;h->epoch=c->epoch;h->deadline=g_get_monotonic_time()+5000000;h->calls=0;
            JSValue args[4];const char*method=NULL;int n=0;
            if(c->type==TAP&&c->text){display=native_control(p,c,r);}
            else if(c->type==KEY&&c->dx!=0){display=native_control(p,c,r);}
            else if(c->type==TAP){method="tapAt";args[0]=JS_NewFloat64(ctx,c->x);args[1]=JS_NewFloat64(ctx,c->y);n=2;}
            else if(c->type==SCROLL){method="scrollAt";args[0]=JS_NewFloat64(ctx,c->x);args[1]=JS_NewFloat64(ctx,c->y);args[2]=JS_NewFloat64(ctx,c->dx);args[3]=JS_NewFloat64(ctx,c->dy);n=4;}
            else if(c->type==RESIZE){method="setViewport";args[0]=JS_NewInt32(ctx,c->w);args[1]=JS_NewInt32(ctx,c->h);n=2;p->width=c->w;p->height=c->h;}
            else {method=c->type==KEY?"dispatchKey":"commitText";args[0]=JS_NewString(ctx,c->text);n=1;}
            if(method){JSValue v=await_value(p,invoke(p,method,n,args),&r->error);if(!JS_IsException(v)){display=js_string(ctx,v);JS_FreeValue(ctx,v);}}
            if(c->type==RESIZE)resize_eval_us=g_get_monotonic_time()-start;
            if(c->type==TAP&&display&&!c->text){target=navigation_target(display);if(target){g_clear_pointer(&display,g_free);changed_page=TRUE;}
                else if(g_str_has_prefix(display,"null\n")){char*tail=g_strdup(display+5);g_free(display);display=tail;}}
            else if((c->type==KEY||(c->type==TAP&&c->text))&&!r->error){JSValue nav=invoke(p,"consumeNavigation",0,NULL);if(!JS_IsException(nav)){char*address=js_string(ctx,nav);if(address&&*address){target=address;changed_page=TRUE;g_clear_pointer(&display,g_free);}else g_free(address);JS_FreeValue(ctx,nav);}}

            if(c->type==TAP||c->type==KEY){
                char*post_target=NULL;
                if(take_form_post(p,&post_target,&post_body,&r->error)){
                    if(target||r->error){if(!r->error)r->error=g_strdup("Conflicting navigation carrier");g_free(post_target);g_clear_pointer(&target,g_free);g_clear_pointer(&post_body,g_free);}
                    else {target=post_target;changed_page=TRUE;g_clear_pointer(&display,g_free);}
                }
            }
        }
        #ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
        if(p&&p->media_grant&&!p->media_closed&&((target&&!r->error)||c->type==NAV||c->type==BACK||c->type==FORWARD||c->type==RELOAD||c->type==HARD_RELOAD))normal_media_close(p);
        #endif
        if((!target||r->error)&&p&&(p->pilot.enabled||p->lua_pilot_id)&&!script_test_auto(a->evidence)
           &&(c->type==NAV||c->type==BACK||c->type==FORWARD||c->type==RELOAD||c->type==HARD_RELOAD)){
            page_free(p);p=NULL;r->script_consent_known=TRUE;r->script_consent=FALSE;
        }
        if(target&&!r->error){
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
            if(c->media_opt_in&&c->type==RELOAD&&p&&c->document_id==document_id&&p->media_candidate&&!p->pilot.enabled&&!p->lua_pilot_id&&!g_atomic_int_get(&a->remote_script_enabled)&&!strcmp(target,p->url))c->media_grant=media_permission_copy(p->media_candidate);
#endif
            /* The approval is bound to the currently committed document and
             * exact reload URL. A stale native command cannot grant another
             * document. Revoke prior guest ownership before network I/O, even
             * if the new navigation fails or is cancelled. */
            c->script_opt_in=c->script_opt_in&&c->type==RELOAD&&p&&c->document_id==document_id&&c->text&&!strcmp(c->text,p->url)&&!strcmp(target,p->url)&&script_fixture_eligible(target);
            if(c->script_opt_in&&p&&p->pilot.document_origin&&p->document_hash){
                c->script_document_hash=g_strdup(p->document_hash);
                c->script_sources=p->observed_scripts?g_hash_table_ref(p->observed_scripts):NULL;
                c->script_resources=p->observed_resources?g_hash_table_ref(p->observed_resources):NULL;
                c->script_hashes=snapshot_external_script_hashes(p,c);
            }
            char*post_origin=post_body&&p?g_strdup(p->url):NULL;
            if(p&&(p->pilot.enabled||p->lua_pilot_id)&&!script_test_auto(a->evidence)){
                page_free(p);p=NULL;r->script_consent_known=TRUE;r->script_consent=FALSE;
            }
            if(c->type==TAP||c->type==KEY){Result*loading=g_new0(Result,1);loading->app=a;loading->epoch=c->epoch;loading->loading=TRUE;send_result(loading);}
            Page*next=page_new(a,c,target,post_body,post_origin,&r->error,&display,&r->error_stage);g_free(post_origin);
            /* Persistent permission is only a native session preference. Each
             * ordinary HTTPS navigation still starts in the disabled renderer,
             * builds its own fresh inventory, and binds the second load to the
             * exact document and source bytes. No old Page authority is reused. */
            if(next
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
               &&!next->media_grant
#endif
               &&next->ordinary_https_candidate&&!next->pilot.enabled&&!next->lua_pilot_id&&!post_body&&g_atomic_int_get(&a->remote_script_enabled)&&c->epoch==g_atomic_int_get(&a->epoch)){
                c->script_opt_in=TRUE;c->remote_admission=TRUE;
                g_clear_pointer(&c->script_document_hash,g_free);c->script_document_hash=g_strdup(next->document_hash);
                if(c->script_sources)g_hash_table_unref(c->script_sources);c->script_sources=g_hash_table_ref(next->observed_scripts);
                if(c->script_resources)g_hash_table_unref(c->script_resources);c->script_resources=g_hash_table_ref(next->observed_resources);
                if(c->script_hashes)g_hash_table_unref(c->script_hashes);
                next->host.deadline=MIN(next->host.deadline,g_get_monotonic_time()+2000000);
                c->script_hashes=snapshot_external_script_hashes(next,c);
                if(g_atomic_int_get(&a->remote_script_enabled)&&c->epoch==g_atomic_int_get(&a->epoch)){
                    char*second_display=NULL,*second_error=NULL;const char*second_stage=NULL;
                    Page*scripted=page_new(a,c,target,NULL,NULL,&second_error,&second_display,&second_stage);
                    if(scripted&&scripted->pilot.enabled&&scripted->pilot.remote_mode){page_free(next);next=scripted;g_free(display);display=second_display;second_display=NULL;}
                    else if(scripted)page_free(scripted);
                    g_free(second_display);g_free(second_error);
                }
            }
            if(next){r->surface=raster(next,display,&r->commands);if(!r->surface){r->error_stage="Native display list replay";g_clear_pointer(&r->error,g_free);r->error=g_strdup("Unsupported paint list");page_free(next);}
                else if(c->epoch!=g_atomic_int_get(&a->epoch)){page_free(next);g_clear_pointer(&r->error,g_free);r->error=g_strdup("Cancelled");cairo_surface_destroy(r->surface);r->surface=NULL;}
                else {page_free(p);p=next;document_id++;r->navigated=TRUE;r->script_consent_known=TRUE;r->script_consent=p->pilot.enabled||p->lua_pilot_id;
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
                    r->media_eligible=p->media_candidate!=NULL;r->media_active=p->media_grant&&!p->media_closed;
#endif
                    if(c->type==NAV||changed_page){while((int)history->len>at+1)g_ptr_array_remove_index(history,history->len-1);g_ptr_array_add(history,history_entry(p));at++;if(history->len>64){g_ptr_array_remove_index(history,0);at--;}}
                    else {at=new_history;history_free(g_ptr_array_index(history,at));g_ptr_array_index(history,at)=history_entry(p);}
                }}
        }else if(display&&p){r->surface=raster(p,display,&r->commands);if(!r->surface&&!r->error){r->error_stage="Native display list replay";r->error=g_strdup("Unsupported paint list");}}
        if(c->type==RESIZE&&a->evidence&&resize_eval_us){g_print("RESIZE_WORK size=%dx%d engine_us=%lld replay_us=%lld\n",c->w,c->h,(long long)resize_eval_us,(long long)(g_get_monotonic_time()-start-resize_eval_us));fflush(stdout);}
        if(p){r->url=g_strdup(p->url);r->title=g_strdup(p->title);r->history_private=p->response_post;r->requests=p->host.requested;r->images=g_hash_table_size(p->host.images);r->w=p->width;r->h=p->height;
            if(!r->error){p->caret_timer=linux_caret_timer(p);if(a->evidence){if(linux_flag(p,"is-password"))r->input=linux_action(p,"state",NULL,NULL);else{JSValue input=invoke(p,"textInputState",0,NULL);if(!JS_IsException(input)){r->input=js_string(p->host.ctx,input);JS_FreeValue(p->host.ctx,input);}}}}}
        if(a->evidence&&r->surface&&display){r->display=g_strdup(display);
            if((target||(p&&p->lua_pilot_id))&&p){JSContext*ctx=p->host.ctx;JSValue diag=JS_NewObject(ctx);
                const char*names[]={"getModuleDiagnostics","getStylesheetDiagnostics","getEngineFontDiagnostics","getPageErrors","getEngineWarnings"};
                for(gsize i=0;i<G_N_ELEMENTS(names);i++){JSValue v=invoke(p,names[i],0,NULL);if(JS_IsException(v)){JSValue e=JS_GetException(ctx);JS_FreeValue(ctx,e);}else JS_SetPropertyStr(ctx,diag,names[i],v);}
                JSValue v=JS_JSONStringify(ctx,diag,JS_UNDEFINED,JS_UNDEFINED);if(!JS_IsException(v))r->diagnostics=js_string(ctx,v);JS_FreeValue(ctx,v);JS_FreeValue(ctx,diag);
            }}
        r->document_id=document_id;r->history_index=at;r->history_count=(int)history->len;r->elapsed_ms=(g_get_monotonic_time()-start)/1000;if(p&&r->surface)p->last_frame_ms=r->elapsed_ms;
        gboolean queue_icon=p&&r->navigated&&p->icon_urls->len>0;gboolean may_settle=p&&!r->error&&c->epoch==g_atomic_int_get(&a->epoch)&&JS_IsJobPending(p->host.rt);
        if(r->surface||r->error||r->noop||r->clipboard_reply)send_result(r);else free_result(r);
        if(may_settle&&!p->settle_queued&&p->settle_rounds<4){
            Command*settle=g_new0(Command,1);settle->type=SETTLE;settle->epoch=c->epoch;settle->document_id=document_id;settle->w=p->width;settle->h=p->height;
            p->settle_queued=TRUE;p->settle_epoch=c->epoch;g_async_queue_push(a->queue,settle);
        }
        if(queue_icon)schedule_icon_fetch(a,p,c->epoch,document_id,0);
        g_free(display);g_free(target);g_free(post_body);free_command(c);
    }
    page_free(p);g_ptr_array_unref(history);return NULL;
}
static void enqueue(App*a,Kind type,const char*text,double x,double y,double dx,double dy){
    gboolean nav=type==NAV||type==BACK||type==FORWARD||type==RELOAD||type==HARD_RELOAD;
    if(a->closing)return;
    if(nav){a->mouse_down=FALSE;resize_cancel(a);}else if(type!=RESIZE)resize_flush(a);
    if(type!=RESIZE&&type!=MOUSE_CANCEL&&!(type==TAP&&text)&&g_async_queue_length(a->queue)>32){chrome_status(a,"error","Input queue busy",NULL);return;}
    if(type!=CUT_COMMIT){a->focus_serial++;if(a->clipboard_cancel){g_cancellable_cancel(a->clipboard_cancel);g_clear_object(&a->clipboard_cancel);}}
    Command*c=g_new0(Command,1);c->type=type;c->document_id=a->document_id;c->focus_serial=a->focus_serial;c->w=a->w;c->h=a->h;c->text=g_strdup(text);c->media_opt_in=type==RELOAD&&text&&!strcmp(text,"@native-media-enable")&&a->media_eligible&&!a->media_active;c->script_opt_in=type==RELOAD&&text&&a->committed_url&&!strcmp(text,a->committed_url)&&!a->script_consent&&script_fixture_eligible(text);c->x=x;c->y=y;c->dx=dx;c->dy=dy;
    if(type==DEVTOOLS)a->devtools_serial=c->focus_serial;
    if(nav){
        devtools_close(a);
        gboolean address_ui=shell_address_focused(a)||(a->suggestion_popup&&gtk_widget_get_mapped(a->suggestion_popup));
        suggestions_hide(a);
        if(address_ui&&!a->blank&&a->shell->active==a){gtk_widget_grab_focus(a->area);shell_show_chrome(a->shell,FALSE);}
        g_atomic_int_inc(&a->epoch);a->script_consent=FALSE;a->script_document_valid=FALSE;a->media_eligible=FALSE;a->media_active=FALSE;chrome_status(a,"loading","Loading…",NULL);script_control_refresh(a->shell);
    }
    c->epoch=g_atomic_int_get(&a->epoch);
    g_mutex_lock(&a->resize_lock);
    if(type==RESIZE&&a->queued_resize&&a->queued_resize->epoch==c->epoch){
        /* Consecutive GTK geometry events need only the newest viewport. A
         * queued input/navigation command is a barrier; never move a resize
         * across a user action. The worker clears this pointer before reading. */
        Command*latest=a->queued_resize;latest->w=c->w;latest->h=c->h;
        latest->document_id=c->document_id;latest->focus_serial=c->focus_serial;
        if(a->evidence){g_print("RESIZE_COALESCED id=%u size=%dx%d\n",a->tab_id,c->w,c->h);fflush(stdout);}
        g_mutex_unlock(&a->resize_lock);free_command(c);return;
    }
    if(type==MOUSE_MOVE&&a->queued_mouse_move&&a->queued_mouse_move->epoch==c->epoch&&a->queued_mouse_move->document_id==c->document_id){Command*latest=a->queued_mouse_move;g_free(latest->text);latest->text=g_strdup(c->text);latest->focus_serial=c->focus_serial;latest->x=c->x;latest->y=c->y;g_mutex_unlock(&a->resize_lock);free_command(c);return;}
    a->queued_resize=type==RESIZE?c:NULL;a->queued_mouse_move=type==MOUSE_MOVE?c:NULL;
    /* One geometry command is admitted even when input is saturated; otherwise
     * the final GTK allocation can be lost forever. Later adjacent geometry
     * updates replace this command, not grow the queue. */
    if(type==RESIZE&&a->evidence){g_print("RESIZE_QUEUED id=%u size=%dx%d\n",a->tab_id,c->w,c->h);fflush(stdout);}
    g_async_queue_push(a->queue,c);g_mutex_unlock(&a->resize_lock);
}
static gboolean bare_https(const char*value){
    if(!*value||strpbrk(value," \t\r\n@")||strstr(value,"://"))return FALSE;
    const char*end=strpbrk(value,"/?#");char*authority=end?g_strndup(value,end-value):g_strdup(value);
    char*port=strchr(authority,':');gboolean port_ok=TRUE;
    if(port){*port++=0;port_ok=*port!=0;for(const char*p=port;*p;p++)if(!g_ascii_isdigit(*p))port_ok=FALSE;}
    gboolean host_ok=(!strcmp(authority,"localhost")||strchr(authority,'.'))&&*authority;
    g_free(authority);return host_ok&&port_ok;
}
static void activate(GtkEntry*entry,gpointer opaque){App*a=opaque;suggestions_hide(a);char*value=g_strdup(gtk_editable_get_text(GTK_EDITABLE(entry)));
    if(a->evidence){char*hash=g_compute_checksum_for_string(G_CHECKSUM_SHA256,value,-1);g_print("ADDRESS_SUBMIT_SHA256 id=%u bytes=%zu digest=%s\n",a->tab_id,strlen(value),hash);g_free(hash);fflush(stdout);}
    g_strstrip(value);
    if(value[0]=='?'&&value[1]==' '){char*query=g_strdup(value+2);g_strstrip(query);
        if(!*query||strlen(query)>1000){chrome_status(a,"error","Enter a nonempty search of at most 1000 bytes",NULL);g_free(query);g_free(value);return;}
        char*encoded=g_uri_escape_string(query,NULL,FALSE);char*url=g_strdup_printf(AURORA_HOME "/?q=%s",encoded);enqueue(a,NAV,url,0,0,0,0);g_free(url);g_free(encoded);g_free(query);
    }else if(bare_https(value)){char*url=g_strdup_printf("https://%s",value);enqueue(a,NAV,url,0,0,0,0);g_free(url);}
    else if(*value)enqueue(a,NAV,value,0,0,0,0);
    else chrome_status(a,"error","Enter an HTTP(S) URL or ? search",NULL);
    if(a->busy){gtk_widget_grab_focus(a->area);shell_show_chrome(a->shell,FALSE);}
    g_free(value);
}
static void search_mode(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;
    gtk_editable_set_text(GTK_EDITABLE(a->address),"? ");gtk_widget_grab_focus(a->address);gtk_editable_set_position(GTK_EDITABLE(a->address),-1);
    if(a->evidence){g_print("SEARCH_EDIT_READY %s\n",gtk_editable_get_text(GTK_EDITABLE(a->address)));fflush(stdout);}
}
/* The magnifier focuses the search draft; Enter is the sole submit action. */
static void search_button(GtkButton*b,gpointer opaque){App*a=opaque;const char*value=gtk_editable_get_text(GTK_EDITABLE(a->address));
    if(value[0]=='?'&&value[1]==' '){gtk_widget_grab_focus(a->address);gtk_editable_set_position(GTK_EDITABLE(a->address),-1);suggestions_queue(a);return;}
    search_mode(b,a);
}
static void home(GtkButton*b,gpointer opaque){(void)b;enqueue(opaque,NAV,AURORA_HOME,0,0,0,0);}
static void back(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;if(gtk_widget_get_sensitive(a->back))enqueue(a,BACK,NULL,0,0,0,0);}
static void forward(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;if(gtk_widget_get_sensitive(a->forward))enqueue(a,FORWARD,NULL,0,0,0,0);}
static void reload(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;if(a->document_id)enqueue(a,RELOAD,NULL,0,0,0,0);}
static void hard_reload(App*a){if(a->document_id)enqueue(a,HARD_RELOAD,NULL,0,0,0,0);}
static void stop(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;g_atomic_int_inc(&a->epoch);chrome_status(a,"stopped","Stopped",NULL);if(a->evidence){g_print("STOP_REQUESTED\n");fflush(stdout);}}
static void reload_or_stop(GtkButton*b,gpointer opaque){App*a=opaque;if(a->busy)stop(b,a);else reload(b,a);}
static gboolean mouse_geometry_valid(App*a){
    return !a->closing&&a->shell->active==a&&!resize_preview_pending(a)&&a->mouse_epoch==g_atomic_int_get(&a->epoch)&&a->mouse_doc==a->document_id&&a->mouse_allocation==a->resize_allocation_us;
}
static void mouse_cancel(App*a){
    if(!a->mouse_down)return;a->mouse_down=FALSE;
    enqueue(a,MOUSE_CANCEL,NULL,0,0,0,0);
}
static void mouse_dispatch(App*a,Kind type,const char*phase,double x,double y,GdkModifierType mods){
    char a_x[G_ASCII_DTOSTR_BUF_SIZE],a_y[G_ASCII_DTOSTR_BUF_SIZE];
    g_ascii_formatd(a_x,sizeof a_x,"%.4f",CLAMP(x,-4096,4096));g_ascii_formatd(a_y,sizeof a_y,"%.4f",CLAMP(y,-4096,4096));
    char*payload=g_strdup_printf("%s,%s,%s,%u,%d",phase,a_x,a_y,a->mouse_count,(mods&GDK_SHIFT_MASK)!=0);
    enqueue(a,type,payload,x,y,0,0);g_free(payload);
}
static void pressed(GtkGestureClick*g,int count,double x,double y,gpointer opaque){
    App*a=opaque;if(a->context_menu)g_object_set_data(G_OBJECT(a->context_menu),"context-pending",NULL);
    if(resize_preview_pending(a)){resize_flush(a);if(a->evidence){g_print("RESIZE_PREVIEW_INPUT_REFUSED action=tap\n");fflush(stdout);}return;}
    mouse_cancel(a);gtk_widget_grab_focus(a->area);
    a->mouse_down=TRUE;a->mouse_count=CLAMP(count,1,2);a->mouse_epoch=g_atomic_int_get(&a->epoch);a->mouse_doc=a->document_id;a->mouse_allocation=a->resize_allocation_us;
    mouse_dispatch(a,MOUSE_DOWN,"down",x,y,gtk_event_controller_get_current_event_state(GTK_EVENT_CONTROLLER(g)));
}
static void click(GtkGestureClick*g,int count,double x,double y,gpointer opaque){
    (void)count;App*a=opaque;
    if(!a->mouse_down)return;
    if(!mouse_geometry_valid(a)){mouse_cancel(a);if(a->evidence){g_print("RESIZE_PREVIEW_INPUT_REFUSED action=tap\n");fflush(stdout);}return;}
    a->mouse_down=FALSE;mouse_dispatch(a,TAP,"up",x,y,gtk_event_controller_get_current_event_state(GTK_EVENT_CONTROLLER(g)));
}
static void unpaired_release(GtkGestureClick*g,double x,double y,guint button,GdkEventSequence*sequence,gpointer opaque){(void)sequence;if(button==1)click(g,1,x,y,opaque);}
static void motion(GtkEventControllerMotion*c,double x,double y,gpointer opaque){
    App*a=opaque;a->mx=x;a->my=y;a->cursor_inside=TRUE;
    if(a->mouse_down){GdkModifierType mods=gtk_event_controller_get_current_event_state(GTK_EVENT_CONTROLLER(c));if(!mouse_geometry_valid(a)||!(mods&GDK_BUTTON1_MASK))mouse_cancel(a);else mouse_dispatch(a,MOUSE_MOVE,"move",x,y,mods);}
    if(resize_preview_pending(a)){cursor_apply(a,"wait");return;}cursor_refresh(a);
}
static void cursor_leave(GtkEventControllerMotion*c,gpointer opaque){(void)c;App*a=opaque;a->cursor_inside=FALSE;cursor_reset(a);}
static gboolean scroll(GtkEventControllerScroll*c,double dx,double dy,gpointer opaque){(void)c;App*a=opaque;if(resize_preview_pending(a)){resize_flush(a);if(a->evidence){g_print("RESIZE_PREVIEW_INPUT_REFUSED action=scroll\n");fflush(stdout);}return TRUE;}enqueue(a,SCROLL,NULL,a->mx,a->my,dx*80,dy*80);return TRUE;}
static gboolean key(GtkEventControllerKey*c,guint val,guint code,GdkModifierType mods,gpointer opaque){
    (void)c;(void)code;App*a=opaque;if(mods&(GDK_CONTROL_MASK|GDK_ALT_MASK|GDK_SUPER_MASK))return FALSE;
    const char*name=NULL;switch(val){case GDK_KEY_space:name=" ";break;case GDK_KEY_BackSpace:name="Backspace";break;case GDK_KEY_Delete:name="Delete";break;case GDK_KEY_Return:name="Enter";break;case GDK_KEY_Tab:name="Tab";break;case GDK_KEY_Left:name="ArrowLeft";break;case GDK_KEY_Right:name="ArrowRight";break;case GDK_KEY_Up:name="ArrowUp";break;case GDK_KEY_Down:name="ArrowDown";break;case GDK_KEY_Home:name="Home";break;case GDK_KEY_End:name="End";break;}
    if(name){gboolean shift=(mods&GDK_SHIFT_MASK)&&(!strncmp(name,"Arrow",5)||!strcmp(name,"Home")||!strcmp(name,"End")||!strcmp(name,"Tab"));enqueue(a,KEY,name,0,0,shift?1:0,0);return TRUE;}gunichar cp=gdk_keyval_to_unicode(val);if(cp&&g_unichar_isprint(cp)){char s[8]={0};g_unichar_to_utf8(cp,s);enqueue(a,TEXT,s,0,0,0,0);return TRUE;}return FALSE;
}
typedef struct {App*a;GCancellable*cancel;gint epoch;guint64 document_id,focus_serial;} NativePaste;
static void clipboard_text_ready(GObject*object,GAsyncResult*result,gpointer opaque){
    NativePaste*p=opaque;App*a=p->a;GError*error=NULL;char*text=gdk_clipboard_read_text_finish(GDK_CLIPBOARD(object),result,&error);
    gboolean valid=!a->closing&&!g_cancellable_is_cancelled(p->cancel)&&!error&&text&&strlen(text)<=16384&&g_utf8_validate(text,-1,NULL)&&g_utf8_strlen(text,-1)<=4096&&
        p->epoch==g_atomic_int_get(&a->epoch)&&p->document_id==a->document_id&&p->focus_serial==a->focus_serial&&gtk_widget_has_focus(a->area);
    if(a->clipboard_cancel==p->cancel)g_clear_object(&a->clipboard_cancel);
    if(valid)enqueue(a,PASTE_TEXT,text,0,0,0,0);
    if(a->evidence&&!a->closing){g_print("CLIPBOARD action=paste accepted=%d bytes=%zu\n",valid,valid?strlen(text):0ul);fflush(stdout);}
    g_free(text);g_clear_error(&error);g_object_unref(p->cancel);app_unref(a);g_free(p);
}
static void native_paste(App*a){
    if(a->clipboard_cancel){g_cancellable_cancel(a->clipboard_cancel);g_clear_object(&a->clipboard_cancel);}
    a->focus_serial++;a->clipboard_cancel=g_cancellable_new();NativePaste*p=g_new0(NativePaste,1);p->a=app_ref(a);p->cancel=g_object_ref(a->clipboard_cancel);p->epoch=g_atomic_int_get(&a->epoch);p->document_id=a->document_id;p->focus_serial=a->focus_serial;
    gdk_clipboard_read_text_async(gtk_widget_get_clipboard(a->area),p->cancel,clipboard_text_ready,p);
}
static void page_focus_enter(GtkEventControllerFocus*c,gpointer opaque){(void)c;App*a=opaque;suggestions_hide(a);enqueue(a,FOCUS,NULL,0,0,0,0);}
static void page_focus_leave(GtkEventControllerFocus*c,gpointer opaque){(void)c;App*a=opaque;mouse_cancel(a);enqueue(a,BLUR,NULL,0,0,0,0);}
static void window_focus_changed(GObject*object,GParamSpec*pspec,gpointer opaque){(void)pspec;Shell*shell=opaque;App*a=shell->active;if(!a)return;if(!gtk_window_is_active(GTK_WINDOW(object)))enqueue(a,BLUR,NULL,0,0,0,0);else if(gtk_widget_has_focus(a->area))enqueue(a,FOCUS,NULL,0,0,0,0);}
static void shell_new_tab(Shell*s,const char*initial);
static void shell_close_tab(Shell*s,App*a);
static void shell_cycle_tabs(Shell*s,gboolean previous);
static void shell_show_sidebar(Shell*s,gboolean show);
static void shell_set_immersive(Shell*s,gboolean enabled);
static void shell_show_chrome(Shell*s,gboolean show);
static gboolean shell_address_focused(App*a){
    GtkWidget*f=gtk_window_get_focus(GTK_WINDOW(a->window));return f&&(f==a->address||gtk_widget_is_ancestor(f,a->address));
}
/* Keyboard invocation must expose the entry synchronously; pointer reveals
 * retain their animation. GtkEntry may delegate actual focus to a GtkText child. */
static void shell_address_focus(Shell*s,App*a,gboolean select){
    gtk_revealer_set_transition_duration(GTK_REVEALER(a->bar),0);shell_show_chrome(s,TRUE);
    gtk_window_set_focus(GTK_WINDOW(s->window),a->address);gtk_widget_grab_focus(a->address);
    if(select)gtk_editable_select_region(GTK_EDITABLE(a->address),0,-1);if(a->blank)suggestions_queue(a);
    gtk_revealer_set_transition_duration(GTK_REVEALER(a->bar),180);
    if(s->evidence){int start=0,end=0;gtk_editable_get_selection_bounds(GTK_EDITABLE(a->address),&start,&end);g_print("ADDRESS_FOCUS id=%u accepted=%d selected=%d length=%ld\n",a->tab_id,shell_address_focused(a),ABS(end-start),(long)g_utf8_strlen(gtk_editable_get_text(GTK_EDITABLE(a->address)),-1));fflush(stdout);}
}
static gboolean popup_browser_key(GtkEventControllerKey*c,guint val,guint code,GdkModifierType mods,gpointer opaque){
    (void)c;(void)code;Shell*s=opaque;
    if((mods&GDK_CONTROL_MASK)&&(val==GDK_KEY_q||val==GDK_KEY_Q)){gtk_menu_button_popdown(GTK_MENU_BUTTON(s->updater.button));s->closing=TRUE;g_main_loop_quit(s->loop);return TRUE;}
    if((mods&GDK_CONTROL_MASK)&&(mods&GDK_SHIFT_MASK)&&(val==GDK_KEY_u||val==GDK_KEY_U)){update_start(&s->updater,TRUE);return TRUE;}
    return FALSE;
}
static gboolean global_keys(GtkEventControllerKey*c,guint val,guint code,GdkModifierType mods,gpointer opaque){
    (void)c;(void)code;Shell*s=opaque;App*a=s->active;if(!a)return FALSE;
    if((mods&GDK_CONTROL_MASK)&&(val==GDK_KEY_t||val==GDK_KEY_T)){shell_new_tab(s,NULL);return TRUE;}
    if((mods&GDK_CONTROL_MASK)&&(val==GDK_KEY_w||val==GDK_KEY_W)){shell_close_tab(s,a);return TRUE;}
    if((mods&GDK_CONTROL_MASK)&&(val==GDK_KEY_Tab||val==GDK_KEY_ISO_Left_Tab)){shell_cycle_tabs(s,(mods&GDK_SHIFT_MASK)!=0);return TRUE;}
    if((mods&GDK_CONTROL_MASK)&&(val==GDK_KEY_b||val==GDK_KEY_B)){s->sidebar_pinned=!s->sidebar_pinned;shell_show_sidebar(s,s->sidebar_pinned);return TRUE;}
    if(val==GDK_KEY_F12||((mods&GDK_CONTROL_MASK)&&(mods&GDK_SHIFT_MASK)&&(val==GDK_KEY_i||val==GDK_KEY_I))){devtools_open(a);return TRUE;}
    if(val==GDK_KEY_F11){shell_set_immersive(s,!s->immersive);return TRUE;}
    if((mods&GDK_CONTROL_MASK)&&(val==GDK_KEY_q||val==GDK_KEY_Q)){s->closing=TRUE;g_main_loop_quit(s->loop);return TRUE;}
    if((mods&GDK_CONTROL_MASK)&&(val==GDK_KEY_l||val==GDK_KEY_L)){shell_address_focus(s,a,TRUE);return TRUE;}
    if((mods&GDK_CONTROL_MASK)&&(mods&GDK_SHIFT_MASK)&&(val==GDK_KEY_u||val==GDK_KEY_U)){suggestions_hide(a);shell_show_chrome(s,TRUE);update_start(&s->updater,TRUE);return TRUE;}
    if((mods&GDK_CONTROL_MASK)&&(val==GDK_KEY_k||val==GDK_KEY_K)){shell_address_focus(s,a,FALSE);search_mode(NULL,a);return TRUE;}
    if(val==GDK_KEY_F6){shell_address_focus(s,a,TRUE);return TRUE;}
    if(((mods&GDK_CONTROL_MASK)&&(val==GDK_KEY_r||val==GDK_KEY_R)&&(mods&GDK_SHIFT_MASK))||((mods&GDK_CONTROL_MASK)&&val==GDK_KEY_F5)){hard_reload(a);return TRUE;}
    if(((mods&GDK_CONTROL_MASK)&&(val==GDK_KEY_r||val==GDK_KEY_R))||val==GDK_KEY_F5){reload(NULL,a);return TRUE;}
    if((mods&GDK_CONTROL_MASK)&&!(mods&(GDK_ALT_MASK|GDK_SUPER_MASK|GDK_SHIFT_MASK))&&gtk_widget_has_focus(a->area)){
        if(val==GDK_KEY_a||val==GDK_KEY_A){enqueue(a,SELECT_ALL,NULL,0,0,0,0);return TRUE;}
        if(val==GDK_KEY_c||val==GDK_KEY_C){enqueue(a,COPY_SELECTION,NULL,0,0,0,0);return TRUE;}
        if(val==GDK_KEY_x||val==GDK_KEY_X){enqueue(a,CUT_QUERY,NULL,0,0,0,0);return TRUE;}
        if(val==GDK_KEY_v||val==GDK_KEY_V){native_paste(a);return TRUE;}
    }
    if((mods&GDK_ALT_MASK)&&val==GDK_KEY_Left){back(NULL,a);return TRUE;}
    if((mods&GDK_ALT_MASK)&&val==GDK_KEY_Right){forward(NULL,a);return TRUE;}
    if((mods&GDK_ALT_MASK)&&val==GDK_KEY_Home){home(NULL,a);return TRUE;}
    if(val==GDK_KEY_Escape){if(a->suggestion_popup&&gtk_widget_get_mapped(a->suggestion_popup)){suggestions_hide(a);return TRUE;}if(s->updater.reveal_source||gtk_widget_get_mapped(s->updater.popover)){if(s->updater.reveal_source){g_source_remove(s->updater.reveal_source);s->updater.reveal_source=0;}if(s->updater.busy)update_cancel(&s->updater);gtk_menu_button_popdown(GTK_MENU_BUTTON(s->updater.button));shell_show_chrome(s,FALSE);return TRUE;}
        if(s->immersive){shell_set_immersive(s,FALSE);return TRUE;}if(gtk_revealer_get_reveal_child(GTK_REVEALER(s->sidebar))){s->sidebar_pinned=FALSE;shell_show_sidebar(s,FALSE);gtk_widget_grab_focus(a->area);return TRUE;}
        if(s->chrome_revealed){if(a->committed_url)gtk_editable_set_text(GTK_EDITABLE(a->address),a->committed_url);gtk_widget_grab_focus(a->area);shell_show_chrome(s,FALSE);if(!a->busy)return TRUE;}
        if(a->busy)stop(NULL,a);else if(a->committed_url){gtk_editable_set_text(GTK_EDITABLE(a->address),a->committed_url);gtk_widget_grab_focus(a->area);}return TRUE;}return FALSE;
}
static void resize(GtkDrawingArea*area,int w,int h,gpointer opaque){
    App*a=opaque;if(a->closing||w<100||h<100)return;
    if(a->mouse_down&&(w!=a->w||h!=a->h))mouse_cancel(a);
    if(w>2048||h>2048){resize_cancel(a);if(!a->resize_unsupported&&a->evidence){g_print("RESIZE_UNSUPPORTED size=%dx%d max=2048\n",w,h);fflush(stdout);}a->resize_unsupported=TRUE;gtk_widget_queue_draw(GTK_WIDGET(area));return;}
    gboolean was_unsupported=a->resize_unsupported;a->resize_unsupported=FALSE;
    if(w==a->w&&h==a->h){if(was_unsupported){gtk_widget_queue_draw(GTK_WIDGET(area));cursor_reset(a);cursor_refresh(a);}return;}
    a->dt_highlight=FALSE;a->w=w;a->h=h;a->resize_allocation_us=g_get_monotonic_time();if(a->cursor_inside)cursor_apply(a,"wait");
    gtk_widget_queue_draw(GTK_WIDGET(area));
    if(!a->surface||!a->document_id){resize_cancel(a);enqueue(a,RESIZE,NULL,0,0,0,0);return;}
    /* Preview is live for every allocation. A long-running reflow must
     * not start another obsolete viewport merely because the initial
     * debounce deadline expired; after the first admission, wait for the
     * bounded quiet interval or explicit input barrier. */
    if(!a->resize_first_us)a->resize_first_us=a->resize_allocation_us;
    if(a->resize_source){g_source_remove(a->resize_source);a->resize_source=0;}
    if(a->evidence){g_print("RESIZE_ALLOCATION id=%u size=%dx%d time_us=%lld\n",a->tab_id,w,h,(long long)a->resize_allocation_us);fflush(stdout);}
    if(a->resize_burst_admitted){
        resize_replace_adjacent(a);
        a->resize_source=g_timeout_add(RESIZE_MAX_QUIET_US/1000,resize_timeout,a);
    }else{
        gint64 remaining=RESIZE_MAX_QUIET_US-(a->resize_allocation_us-a->resize_first_us);
        if(remaining<=0){resize_timeout(a);return;}
        guint delay=(guint)MAX(1,MIN(RESIZE_FIRST_QUIET_US/1000,(remaining+999)/1000));
        a->resize_source=g_timeout_add(delay,resize_timeout,a);
    }
}
static void draw_browser(GtkDrawingArea*area,cairo_t*cr,int w,int h,gpointer opaque){App*a=opaque;
    if(a->surface){
    int sw=cairo_image_surface_get_width(a->surface),sh=cairo_image_surface_get_height(a->surface);
    gboolean preview=sw>0&&sh>0&&w>=100&&h>=100&&w<=2048&&h<=2048&&(w!=sw||h!=sh);
    cairo_save(cr);
    if(preview){double scale=MAX((double)w/sw,(double)h/sh);cairo_scale(cr,scale,scale);}
    cairo_set_source_surface(cr,a->surface,0,0);if(preview)cairo_pattern_set_filter(cairo_get_source(cr),CAIRO_FILTER_BILINEAR);
    cairo_paint(cr);cairo_restore(cr);if(!preview&&w==sw&&h==sh&&w<=2048&&h<=2048&&a->dt_highlight){cairo_save(cr);cairo_rectangle(cr,0,0,w,h);cairo_clip(cr);cairo_set_source_rgba(cr,0.30,0.65,1.0,.24);cairo_rectangle(cr,a->dt_x,a->dt_y,a->dt_w,a->dt_h);cairo_fill_preserve(cr);cairo_set_source_rgba(cr,.3,.7,1,1);cairo_set_line_width(cr,1.5);cairo_stroke(cr);cairo_restore(cr);}
    if(a->evidence&&(w!=a->viewport_draw_w||h!=a->viewport_draw_h||sw!=a->viewport_source_w||sh!=a->viewport_source_h)){
        a->viewport_draw_w=w;a->viewport_draw_h=h;a->viewport_source_w=sw;a->viewport_source_h=sh;
        g_print("GTK_VIEWPORT_DRAW size=%dx%d surface=%dx%d preview=%d elapsed_us=%lld\n",w,h,sw,sh,preview,(long long)(a->resize_allocation_us?g_get_monotonic_time()-a->resize_allocation_us:0));fflush(stdout);
    }
    if(!a->drawn){a->drawn=TRUE;graphene_rect_t bounds;
    if(gtk_widget_compute_bounds(GTK_WIDGET(area),a->window,&bounds))g_print("AREA %d %d %d %d\n",(int)bounds.origin.x,(int)bounds.origin.y,w,h);
    g_print("GTK_NATIVE_DRAW backend=%s\n",G_OBJECT_TYPE_NAME(gdk_display_get_default()));
    if(a->evidence)g_print("STARTUP_FIRST_DRAW_MS %lld\n",(long long)((g_get_monotonic_time()-a->started_us)/1000));fflush(stdout);}}
    if(w>2048||h>2048){cairo_save(cr);cairo_set_source_rgb(cr,.10,.15,.23);cairo_rectangle(cr,0,0,w,48);cairo_fill(cr);cairo_set_source_rgb(cr,.96,.95,.9);cairo_select_font_face(cr,"sans-serif",CAIRO_FONT_SLANT_NORMAL,CAIRO_FONT_WEIGHT_NORMAL);cairo_set_font_size(cr,16);cairo_move_to(cr,18,29);cairo_show_text(cr,"Viewport exceeds 2048 x 2048 limit; restore window to continue.");cairo_restore(cr);}
}
static gboolean close_app(GtkWindow*w,gpointer opaque){(void)w;Shell*s=opaque;s->closing=TRUE;g_main_loop_quit(s->loop);return TRUE;}
/* Actual GTK widget rendering through the active native GSK renderer. This is
 * a widget-tree capture, not a compositor screenshot; useful on headless Wayland. */
static gboolean capture_chrome(App*a){
    if(!a->evidence)return TRUE;
    int w=gtk_widget_get_width(a->window),h=gtk_widget_get_height(a->window);if(w<=0||h<=0)return FALSE;
    GdkPaintable*p=gtk_widget_paintable_new(a->window);GtkSnapshot*s=gtk_snapshot_new();
    gdk_paintable_snapshot(p,GDK_SNAPSHOT(s),w,h);GskRenderNode*n=gtk_snapshot_free_to_node(s);
    gboolean ok=FALSE;
    if(n){GskRenderer*r=gtk_native_get_renderer(GTK_NATIVE(a->window));graphene_rect_t bounds=GRAPHENE_RECT_INIT(0,0,w,h);
        GdkTexture*t=r?gsk_renderer_render_texture(r,n,&bounds):NULL;
        if(t){char*path=g_build_filename(a->evidence,"gtk-widget.png",NULL);ok=gdk_texture_save_to_png(t,path);g_free(path);g_object_unref(t);}gsk_render_node_unref(n);}
    g_object_unref(p);
    if(ok){g_print("GTK_WIDGET_CAPTURE backend=%s size=%dx%d\n",G_OBJECT_TYPE_NAME(gdk_display_get_default()),w,h);fflush(stdout);}
    return ok;
}
/* The compositor may not have published a nonempty widget paintable on the first draw.
 * Retry only the actual widget capture, never synthesize a screenshot; the existing deadline
 * fails explicitly if no authentic capture is available. */
#ifdef AURORA_UPDATE_TESTING
static gboolean capture_settings(App*a){
    GtkWidget*w=a->shell->updater.popover;if(!gtk_widget_get_mapped(w))return FALSE;
    int width=gtk_widget_get_width(w),height=gtk_widget_get_height(w);if(width<=0||height<=0)return FALSE;
    GdkPaintable*p=gtk_widget_paintable_new(w);GtkSnapshot*s=gtk_snapshot_new();gdk_paintable_snapshot(p,GDK_SNAPSHOT(s),width,height);
    GskRenderNode*n=gtk_snapshot_free_to_node(s);GskRenderer*r=gtk_native_get_renderer(GTK_NATIVE(w));gboolean ok=FALSE;
    if(n){graphene_rect_t bounds=GRAPHENE_RECT_INIT(0,0,width,height);GdkTexture*t=r?gsk_renderer_render_texture(r,n,&bounds):NULL;if(t){char*path=g_build_filename(a->evidence,"gtk-settings.png",NULL);ok=gdk_texture_save_to_png(t,path);g_free(path);g_object_unref(t);}gsk_render_node_unref(n);}g_object_unref(p);
    if(ok){g_print("GTK_SETTINGS_CAPTURE backend=%s size=%dx%d\n",G_OBJECT_TYPE_NAME(gdk_display_get_default()),width,height);fflush(stdout);}return ok;
}
#endif
static gboolean smoke_done(gpointer opaque){App*a=opaque;
#ifdef AURORA_UPDATE_TESTING
    if(a->smoke_resize){if(!a->drawn)return G_SOURCE_CONTINUE;if(!a->smoke_resize_sent){a->smoke_resize_sent=TRUE;gtk_window_maximize(GTK_WINDOW(a->window));return G_SOURCE_CONTINUE;}if(!gtk_window_is_maximized(GTK_WINDOW(a->window))||a->w<=640||a->h<=400||resize_preview_pending(a))return G_SOURCE_CONTINUE;if(capture_chrome(a)){g_print("GTK_MAXIMIZE_SMOKE_OK backend=%s size=%dx%d\n",G_OBJECT_TYPE_NAME(gdk_display_get_default()),a->w,a->h);fflush(stdout);close_app(GTK_WINDOW(a->window),a->shell);return G_SOURCE_REMOVE;}return G_SOURCE_CONTINUE;}
    if(a->drawn&&a->smoke_chrome){if(!a->smoke_reveal_sent){a->smoke_reveal_sent=TRUE;a->smoke_reveal_due=g_get_monotonic_time()+420000;shell_show_chrome(a->shell,TRUE);if(!a->smoke_settings){a->shell->sidebar_pinned=TRUE;shell_show_sidebar(a->shell,TRUE);}return G_SOURCE_CONTINUE;}if((a->smoke_expect_icon&&a->icon_loaded_doc!=a->document_id)||g_get_monotonic_time()<a->smoke_reveal_due||!gtk_revealer_get_child_revealed(GTK_REVEALER(a->bar))||(!a->smoke_settings&&!gtk_revealer_get_child_revealed(GTK_REVEALER(a->shell->sidebar)))||a->shell->chrome_probe_source||a->shell->sidebar_probe_source)return G_SOURCE_CONTINUE;}
#endif
    #ifdef AURORA_UPDATE_TESTING
    if(a->drawn&&a->smoke_settings){LinuxUpdater*u=&a->shell->updater;if(!gtk_widget_get_mapped(u->popover)){/* Headless Weston has no seat/pointer serial; capture only the actual Wayland nonmodal popup geometry. Normal settings remain modal. */if(!g_strcmp0(G_OBJECT_TYPE_NAME(gdk_display_get_default()),"GdkWaylandDisplay")){gtk_popover_set_autohide(GTK_POPOVER(u->popover),FALSE);if(a->evidence){g_print("WAYLAND_SETTINGS_CAPTURE passive-no-input-seat modal-user-input=unverified\n");fflush(stdout);}}gtk_menu_button_popup(GTK_MENU_BUTTON(u->button));return G_SOURCE_CONTINUE;}if(u->popup_source||!capture_settings(a))return G_SOURCE_CONTINUE;}
    #endif
    if(a->drawn&&capture_chrome(a)){close_app(GTK_WINDOW(a->window),a->shell);return G_SOURCE_REMOVE;}return G_SOURCE_CONTINUE;}
static gboolean smoke_deadline(gpointer opaque){App*a=opaque;a->result_code=1;g_printerr("SMOKE_CAPTURE_DEADLINE drawn=%d\n",a->drawn);close_app(GTK_WINDOW(a->window),a->shell);return G_SOURCE_REMOVE;}
static void label_accessible(GtkWidget*w,const char*label){gtk_accessible_update_property(GTK_ACCESSIBLE(w),GTK_ACCESSIBLE_PROPERTY_LABEL,label,-1);}
/* Native vectors avoid missing symbolic-icon assets on minimal GTK installs. */
static void draw_chrome_icon(GtkDrawingArea*area,cairo_t*cr,int w,int h,gpointer opaque){
    ChromeIcon icon=(ChromeIcon)GPOINTER_TO_INT(opaque);GtkWidget*parent=gtk_widget_get_parent(GTK_WIDGET(area));
    gboolean enabled=parent&&gtk_widget_is_sensitive(parent);
    cairo_set_source_rgb(cr,enabled?220/255.0:104/255.0,enabled?231/255.0:124/255.0,enabled?246/255.0:150/255.0);
    double scale=MIN(w,h)/18.0;cairo_translate(cr,(w-18*scale)/2,(h-18*scale)/2);cairo_scale(cr,scale,scale);
    cairo_set_line_width(cr,1.8);cairo_set_line_cap(cr,CAIRO_LINE_CAP_ROUND);cairo_set_line_join(cr,CAIRO_LINE_JOIN_ROUND);
    switch(icon){
    case ICON_TABS:cairo_rectangle(cr,3,5,12,10);cairo_move_to(cr,6,2.5);cairo_line_to(cr,15,2.5);cairo_move_to(cr,6,8);cairo_line_to(cr,6,12);break;
    case ICON_BACK:cairo_move_to(cr,11.5,3.5);cairo_line_to(cr,5.5,9);cairo_line_to(cr,11.5,14.5);break;
    case ICON_FORWARD:cairo_move_to(cr,6.5,3.5);cairo_line_to(cr,12.5,9);cairo_line_to(cr,6.5,14.5);break;
    case ICON_HOME:cairo_move_to(cr,2.5,8);cairo_line_to(cr,9,2.5);cairo_line_to(cr,15.5,8);
        cairo_move_to(cr,4.5,7);cairo_line_to(cr,4.5,15);cairo_line_to(cr,7.5,15);cairo_line_to(cr,7.5,10.5);
        cairo_line_to(cr,10.5,10.5);cairo_line_to(cr,10.5,15);cairo_line_to(cr,13.5,15);cairo_line_to(cr,13.5,7);break;
    case ICON_RELOAD:
        if(parent&&GPOINTER_TO_INT(g_object_get_data(G_OBJECT(parent),"aurora-loading"))){cairo_move_to(cr,4.5,4.5);cairo_line_to(cr,13.5,13.5);cairo_move_to(cr,13.5,4.5);cairo_line_to(cr,4.5,13.5);}
        else {cairo_arc(cr,9,9,5.6,.25,5.65);cairo_move_to(cr,14.8,3.3);cairo_line_to(cr,14.8,7);cairo_line_to(cr,11.1,7);}break;
    case ICON_SEARCH:cairo_arc(cr,7.5,7.5,4.6,0,2*G_PI);cairo_move_to(cr,11,11);cairo_line_to(cr,15.5,15.5);break;
    default:return;
    }
    cairo_stroke(cr);
}
static void icon_sensitivity(GObject*button,GParamSpec*spec,gpointer area){(void)button;(void)spec;gtk_widget_queue_draw(GTK_WIDGET(area));}
static GtkWidget*button(GtkWidget*box,ChromeIcon icon,const char*label,const char*tip,GCallback fn,App*a){
    GtkWidget*b=gtk_button_new(),*drawing=gtk_drawing_area_new();a->icons[icon]=drawing;
    gtk_drawing_area_set_content_width(GTK_DRAWING_AREA(drawing),18);gtk_drawing_area_set_content_height(GTK_DRAWING_AREA(drawing),18);
    gtk_drawing_area_set_draw_func(GTK_DRAWING_AREA(drawing),draw_chrome_icon,GINT_TO_POINTER(icon),NULL);
    gtk_button_set_child(GTK_BUTTON(b),drawing);label_accessible(b,label);gtk_widget_set_tooltip_text(b,tip);
    g_signal_connect(b,"notify::sensitive",G_CALLBACK(icon_sensitivity),drawing);g_signal_connect(b,"clicked",fn,a);gtk_box_append(GTK_BOX(box),b);return b;
}
static void style_chrome(void){
    GtkSettings*settings=gtk_settings_get_default();if(settings)g_object_set(settings,"gtk-application-prefer-dark-theme",TRUE,NULL);
    const char*css=
      "window.aurora-window { background: #101827; color: #e4edf9; }"
      "#aurora-toolbar { background: #172337; padding: 4px 6px; border:1px solid #40536b; border-radius:12px; box-shadow:0 4px 14px rgba(0,0,0,0.32); }"
      "#aurora-toolbar button { min-width: 18px; min-height: 27px; padding: 1px 1px; border: 1px solid transparent; border-radius: 6px; color: #dce7f6; background: transparent; box-shadow: none; }"
      "#aurora-toolbar button:hover { background: #283a52; }"
      "#aurora-toolbar button.window-close:hover { background:#8b3946; color:white; }"
      "#aurora-toolbar button:focus-visible { outline: 2px solid #7ee5c5; outline-offset: -2px; }"
      "#aurora-toolbar button:disabled { color: #687c96; background: transparent; }"
      "#aurora-toolbar entry { min-height: 27px; padding: 0 7px; border-radius: 7px; border: 1px solid #40536b; background: #0d1725; color: #e4edf9; box-shadow: none; }"
      "#aurora-toolbar entry:focus-within { border-color: #7ee5c5; box-shadow: none; }"
      "#aurora-toolbar entry selection { background: #2b7469; color: #ffffff; }"
      "#aurora-footer { background: #172337; color: #b6c9e1; padding: 0 5px; }"
      "#aurora-footer label { font-size: 11px; }"
      "#aurora-footer .ready { color: #a6dfcf; }"
      "#aurora-footer .loading { color: #f2ca80; }"
      "#aurora-footer .error { color: #ffabaa; }"
      "#aurora-footer .stopped { color: #f2ca80; }"
      "#aurora-updates button { min-height:27px; min-width:18px; padding:1px 1px; border-radius:7px; font-size:15px; background:transparent; color:#deebf9; box-shadow:none; border:1px solid transparent; }"
      "#aurora-updates.update-available button { background: #255e50; color: #e2fff1; border-color: #66c7a7; }"
      "#aurora-sidebar { background: #101c2b; color:#dce7f6; padding: 10px 10px; border: 1px solid #40536b; border-radius: 14px; box-shadow:0 4px 14px rgba(0,0,0,0.36); }"
      "#aurora-sidebar button.new-tab { background:#21344a; color:#e2edf9; font-weight:600; padding:8px 10px; }"
      "#aurora-sidebar button.new-tab:hover { background:#304963; }"
      "#aurora-sidebar button.tab-close { padding:4px 8px; color:#a6bace; }"
      "#aurora-sidebar button.sidebar-collapse { padding:5px; border:1px solid #40536b; color:#a6bace; }"
      "#aurora-sidebar button { background: transparent; color:#dce7f6; border: 0; border-radius: 8px; box-shadow: none; padding: 5px 7px; }"
      "#aurora-devtools { background: #172337; border:1px solid #40536b; border-radius:10px; padding:6px; color:#e4edf9; }"
      ".dom-tree-surface {background:#172337;border-radius:6px;color:#e4edf9;}"
      ".dom-tree-surface .dom-tree-row {border-radius:4px;color:#e4edf9;}"
      ".dom-tree-surface .dom-node,.dom-tree-surface .dom-disclosure,.dom-tree-surface .dom-page {padding:2px 5px;min-height:24px;border:0;box-shadow:none;background:transparent;color:#e4edf9;}"
      ".dom-tree-surface .dom-tree-selected {background:#29415d;}"
      ".dom-tree-surface .dom-node:hover,.dom-tree-surface .dom-disclosure:hover,.dom-tree-surface .dom-page:hover {background:#354d68;}"
      ".dom-tree-surface.dom-tree-light {background:#f6f8fb;color:#243447;}"
      ".dom-tree-surface.dom-tree-light .dom-tree-row {color:#243447;}"
      ".dom-tree-surface.dom-tree-light .dom-tree-selected {background:#dbeafe;}"
      ".dom-tree-surface.dom-tree-light .dom-node,.dom-tree-surface.dom-tree-light .dom-disclosure,.dom-tree-surface.dom-tree-light .dom-page {color:#243447;}"
      ".dom-tree-surface.dom-tree-light .dom-node:hover,.dom-tree-surface.dom-tree-light .dom-disclosure:hover,.dom-tree-surface.dom-tree-light .dom-page:hover {background:#e2e8f0;}"
      "#aurora-sidebar button:hover, #aurora-sidebar .aurora-tab:hover { background: #283a52; }"
      "#aurora-sidebar button:focus-visible { outline:2px solid #7ee5c5; outline-offset:-2px; }"
      "#aurora-sidebar .aurora-tab { padding: 2px; border:1px solid transparent; border-radius:9px; }"
      "#aurora-sidebar .aurora-tab.selected { background:#254b45; color:#e2fff1; border-color:#497f71; }"
      "#aurora-sidebar .tab-favicon { color:#7ee5c5; background:#1b3542; border-radius:6px; font-size:12px; }"
      "popover#aurora-context-menu > contents { background:#172337; border:1px solid #40536b; border-radius:10px; padding:3px; box-shadow:none; }"
      "popover#aurora-context-menu.opaque-corners, popover#aurora-context-menu.opaque-corners > contents { background:#172337; border-radius:0; }"
      "popover#aurora-settings-popover > contents { background: transparent; border:0; padding:0; box-shadow:none; }"
      "popover#aurora-settings-popover.opaque-corners, popover#aurora-settings-popover.opaque-corners > contents { background:#172337; border-radius:0; box-shadow:none; }"
      "#aurora-settings.opaque-corners { border-radius:0; }"
      "#aurora-settings { background:#172337; color:#e4edf9; padding:6px; border:1px solid #40536b; border-radius:12px; }"
      "#aurora-settings .title-3 { font-size:15px; font-weight:600; }"
      "#aurora-settings button.settings-row { background:#21344a; color:#e4edf9; }"
      "#aurora-settings button.settings-row:hover { background:#304963; }"
      "#aurora-settings button { min-height:24px; padding:3px 8px; border-radius:7px; }"
      "#aurora-settings .settings-heading { font-weight:600; color:#e4edf9; }"
      "#aurora-settings .settings-description { font-size:11px; color:#a6bace; }"
      "#aurora-settings button:checked { background:#24584d; color:#e2fff1; }"
      "#aurora-settings separator { background:#40536b; margin:1px 0; }"
      "#aurora-navigation-toast { background:#172337; color:#e4edf9; padding:7px 12px; border:1px solid #40536b; border-radius:12px; font-size:12px; }"
      "#aurora-navigation-toast.error { color:#ffabaa; }"
      "#aurora-suggestions { background:#172337; color:#e4edf9; padding:5px; border-radius:12px; }"
      "#aurora-suggestions row { padding:7px 9px; border-radius:8px; }"
      "#aurora-suggestions row:selected { background:#24584d; color:#e2fff1; }"
      "#aurora-suggestions .suggestion-url, #aurora-suggestions .suggestion-kind { color:#a6bace; font-size:11px; }";
    GtkCssProvider*p=gtk_css_provider_new();gtk_css_provider_load_from_data(p,css,-1);
    gtk_style_context_add_provider_for_display(gdk_display_get_default(),GTK_STYLE_PROVIDER(p),GTK_STYLE_PROVIDER_PRIORITY_APPLICATION);g_object_unref(p);
}

/* Evidence coordinates come from the live GTK widget hierarchy, not the
 * authored layout's assumed row or header heights. */

static gboolean shell_probe_sidebar(gpointer opaque){
    Shell*s=opaque;
    if(s->closing||!gtk_revealer_get_reveal_child(GTK_REVEALER(s->sidebar))){s->sidebar_probe_source=0;return G_SOURCE_REMOVE;}
    graphene_rect_t r;gboolean ready=gtk_revealer_get_child_revealed(GTK_REVEALER(s->sidebar))&&gtk_widget_get_mapped(s->tab_add)&&gtk_widget_compute_bounds(s->tab_add,s->window,&r)&&r.origin.x>=0&&r.origin.y>=0;
    if(!ready){if(++s->sidebar_probe_attempts<40)return G_SOURCE_CONTINUE;s->sidebar_probe_source=0;g_printerr("SIDEBAR_PROBE_TIMEOUT\n");return G_SOURCE_REMOVE;}
    s->sidebar_probe_source=0;
    for(guint i=0;i<s->tabs->len;i++){App*a=g_ptr_array_index(s->tabs,i);
        if(gtk_widget_get_mapped(a->tab_open)&&gtk_widget_compute_bounds(a->tab_open,s->window,&r))
            g_print("TAB_OPEN_BOUNDS id=%u %d %d %d %d\n",a->tab_id,(int)r.origin.x,(int)r.origin.y,(int)r.size.width,(int)r.size.height);}
    if(gtk_widget_compute_bounds(s->tab_add,s->window,&r))g_print("TAB_ADD_BOUNDS %d %d %d %d\n",(int)r.origin.x,(int)r.origin.y,(int)r.size.width,(int)r.size.height);
    if(gtk_widget_compute_bounds(s->tab_hide,s->window,&r))g_print("TAB_HIDE_BOUNDS %d %d %d %d\n",(int)r.origin.x,(int)r.origin.y,(int)r.size.width,(int)r.size.height);
    fflush(stdout);return G_SOURCE_REMOVE;
}
static void shell_show_sidebar(Shell*s,gboolean show){
    if(show){if(s->updater.reveal_source){g_source_remove(s->updater.reveal_source);s->updater.reveal_source=0;}if(s->updater.popover&&gtk_widget_get_mapped(s->updater.popover))gtk_menu_button_popdown(GTK_MENU_BUTTON(s->updater.button));}
    gboolean changed=gtk_revealer_get_reveal_child(GTK_REVEALER(s->sidebar))!=show;
    if(show&&s->active)gtk_widget_set_margin_top(s->sidebar,s->chrome_revealed?56:8);
    gtk_widget_set_can_target(s->sidebar,show);gtk_revealer_set_reveal_child(GTK_REVEALER(s->sidebar),show);
    if(changed&&s->evidence){g_print("TAB_SIDEBAR_VISIBLE %d\n",show);fflush(stdout);}
    if(s->evidence){if(s->sidebar_probe_source){g_source_remove(s->sidebar_probe_source);s->sidebar_probe_source=0;}if(show){s->sidebar_probe_attempts=0;s->sidebar_probe_source=g_timeout_add(90,shell_probe_sidebar,s);}}
}
static void toggle_sidebar(GtkButton*button,gpointer opaque){(void)button;Shell*s=opaque;s->sidebar_pinned=!s->sidebar_pinned;shell_show_sidebar(s,s->sidebar_pinned);}
static void hide_sidebar(GtkButton*b,gpointer opaque){(void)b;Shell*s=opaque;s->sidebar_pinned=FALSE;shell_show_sidebar(s,FALSE);if(s->active)gtk_widget_grab_focus(s->active->area);}
static char*sidebar_file(void){return g_build_filename(g_get_user_config_dir(),"aurora-linux","sidebar-position",NULL);}
static void draw_sidebar_collapse(GtkDrawingArea*area,cairo_t*cr,int width,int height,gpointer opaque){
    (void)area;Shell*s=opaque;double scale=MIN(width,height)/18.0;cairo_translate(cr,(width-18*scale)/2,(height-18*scale)/2);cairo_scale(cr,scale,scale);
    cairo_set_source_rgb(cr,181/255.0,199/255.0,221/255.0);cairo_set_line_width(cr,1.6);cairo_set_line_join(cr,CAIRO_LINE_JOIN_ROUND);cairo_set_line_cap(cr,CAIRO_LINE_CAP_ROUND);
    cairo_rectangle(cr,2.5,3,13,12);double divider=s->sidebar_right?10:8;cairo_move_to(cr,divider,3);cairo_line_to(cr,divider,15);
    if(s->sidebar_right){cairo_move_to(cr,5,6);cairo_line_to(cr,8,9);cairo_line_to(cr,5,12);}else{cairo_move_to(cr,13,6);cairo_line_to(cr,10,9);cairo_line_to(cr,13,12);}cairo_stroke(cr);
}
static void sidebar_apply(Shell*s){
    gtk_widget_set_halign(s->sidebar,s->sidebar_right?GTK_ALIGN_END:GTK_ALIGN_START);
    gtk_revealer_set_transition_type(GTK_REVEALER(s->sidebar),s->sidebar_right?GTK_REVEALER_TRANSITION_TYPE_SLIDE_LEFT:GTK_REVEALER_TRANSITION_TYPE_SLIDE_RIGHT);
    if(s->tab_hide_icon)gtk_widget_queue_draw(s->tab_hide_icon);
    if(s->evidence){g_print("TAB_SIDEBAR side=%s\n",s->sidebar_right?"right":"left");fflush(stdout);}
}
static void sidebar_load(Shell*s){
    char*path=sidebar_file(),*value=NULL;gsize n=0;
    if(g_file_test(path,G_FILE_TEST_IS_REGULAR)&&read_bounded(path,&value,&n,16))s->sidebar_right=n==5&&!memcmp(value,"right",5);
    g_free(value);g_free(path);
}
static void shell_side(GtkCheckButton*button,gpointer opaque){
    Shell*s=opaque;if(s->closing||!gtk_check_button_get_active(button))return;
    gboolean right=button==GTK_CHECK_BUTTON(s->side_options[1]);if(s->sidebar_right==right)return;
    s->sidebar_right=right;sidebar_apply(s);
    char*path=sidebar_file(),*dir=g_path_get_dirname(path);GError*error=NULL;
    if(g_mkdir_with_parents(dir,0700)||!g_file_set_contents_full(path,right?"right":"left",-1,G_FILE_SET_CONTENTS_CONSISTENT|G_FILE_SET_CONTENTS_DURABLE,0600,&error)){
        gtk_widget_set_tooltip_text(GTK_WIDGET(button),"No se pudo guardar la posición");g_clear_error(&error);
    }g_free(dir);g_free(path);
}
static void toolbar_tabs(GtkButton*b,gpointer opaque){App*a=opaque;toggle_sidebar(b,a->shell);}


static gboolean shell_probe_chrome(gpointer opaque){
    Shell*s=opaque;if(s->closing||!s->chrome_revealed||!s->active){s->chrome_probe_source=0;return G_SOURCE_REMOVE;}
    App*a=s->active;graphene_rect_t bounds;int width=gtk_widget_get_width(a->window),height=gtk_widget_get_height(a->window);
    gboolean ready=gtk_revealer_get_child_revealed(GTK_REVEALER(a->bar));
    for(int i=0;i<ICON_COUNT&&ready;i++)ready=a->icons[i]&&gtk_widget_get_mapped(a->icons[i])&&gtk_widget_compute_bounds(a->icons[i],a->window,&bounds)&&bounds.origin.x>=0&&bounds.origin.y>=0&&bounds.origin.x+bounds.size.width<=width&&bounds.origin.y+bounds.size.height<=height;
    if(ready&&s->updater.button)ready=gtk_widget_get_mapped(s->updater.button)&&gtk_widget_compute_bounds(s->updater.button,a->window,&bounds)&&bounds.origin.x>=0&&bounds.origin.y>=0&&bounds.origin.x+bounds.size.width<=width&&bounds.origin.y+bounds.size.height<=height;
    if(!ready){if(++s->chrome_probe_attempts<40)return G_SOURCE_CONTINUE;s->chrome_probe_source=0;g_printerr("CHROME_PROBE_TIMEOUT\n");return G_SOURCE_REMOVE;}
    s->chrome_probe_source=0;
    for(int i=0;i<ICON_COUNT;i++)if(gtk_widget_compute_bounds(a->icons[i],a->window,&bounds))
        g_print("CHROME_ICON %s %d %d %d %d\n",i==ICON_RELOAD&&a->busy?"Stop":icon_names[i],(int)bounds.origin.x,(int)bounds.origin.y,(int)bounds.size.width,(int)bounds.size.height);
    if(s->updater.button&&gtk_widget_compute_bounds(s->updater.button,a->window,&bounds))
        g_print("CHROME_UPDATE_BUTTON %d %d %d %d\n",(int)bounds.origin.x,(int)bounds.origin.y,(int)bounds.size.width,(int)bounds.size.height);
    g_print("CHROME_VIEWPORT id=%u size=%dx%d\n",a->tab_id,gtk_widget_get_width(a->area),gtk_widget_get_height(a->area));fflush(stdout);return G_SOURCE_REMOVE;
}
static void shell_show_chrome(Shell*s,gboolean show){
    gboolean changed=s->chrome_revealed!=show;s->chrome_revealed=show;if(!s->active)return;if(!show)suggestions_hide(s->active);
    if(s->chrome_hide_source){g_source_remove(s->chrome_hide_source);s->chrome_hide_source=0;}
    gtk_widget_set_can_target(s->active->bar,show);gtk_revealer_set_reveal_child(GTK_REVEALER(s->active->bar),show);
    if(s->active->toast)gtk_widget_set_margin_top(s->active->toast_button,show?58:8);
    if(gtk_revealer_get_reveal_child(GTK_REVEALER(s->sidebar)))gtk_widget_set_margin_top(s->sidebar,show?56:8);
    if(s->evidence&&changed){g_print("CHROME_REVEALED %d\n",show);fflush(stdout);}
    if(s->evidence){if(s->chrome_probe_source){g_source_remove(s->chrome_probe_source);s->chrome_probe_source=0;}if(show){s->chrome_probe_attempts=0;s->chrome_probe_source=g_timeout_add(90,shell_probe_chrome,s);}}
}
static void shell_update_dismiss(gpointer opaque){Shell*s=opaque;if(s->active){gtk_widget_grab_focus(s->active->area);shell_show_chrome(s,FALSE);}}
static void shell_update_sidebar(gpointer opaque){Shell*s=opaque;if(s->active){s->sidebar_pinned=TRUE;shell_show_sidebar(s,TRUE);gtk_widget_grab_focus(s->active->area);}}
static void shell_update_reveal(gpointer opaque){Shell*s=opaque;if(!s->active)return;suggestions_hide(s->active);
    gtk_revealer_set_transition_duration(GTK_REVEALER(s->active->bar),0);shell_show_chrome(s,TRUE);gtk_revealer_set_transition_duration(GTK_REVEALER(s->active->bar),180);
}
static void shell_set_immersive(Shell*s,gboolean enabled){
    s->immersive=enabled;if(enabled)gtk_window_fullscreen(GTK_WINDOW(s->window));else gtk_window_unfullscreen(GTK_WINDOW(s->window));
    s->sidebar_pinned=FALSE;shell_show_sidebar(s,FALSE);shell_show_chrome(s,FALSE);
    if(s->evidence){g_print("IMMERSIVE mode=%d\n",enabled);fflush(stdout);}
}
static gboolean shell_hide_chrome_after(gpointer opaque){
    Shell*s=opaque;s->chrome_hide_source=0;
    if(!s->closing&&s->active&&!s->active->blank&&!shell_address_focused(s->active)&&!(s->updater.popover&&gtk_widget_get_mapped(s->updater.popover)))shell_show_chrome(s,FALSE);
    return G_SOURCE_REMOVE;
}
static gboolean shell_hide_sidebar_after(gpointer opaque){
    Shell*s=opaque;s->sidebar_hide_source=0;if(!s->closing&&!s->sidebar_pinned)shell_show_sidebar(s,FALSE);return G_SOURCE_REMOVE;
}
static void shell_edge(GtkEventControllerMotion*controller,double x,double y,gpointer opaque){
    (void)controller;Shell*s=opaque;int width=gtk_widget_get_width(s->overlay);double side=s->sidebar_right?width-x:x;
    gboolean shown=gtk_revealer_get_reveal_child(GTK_REVEALER(s->sidebar));
    if(!s->sidebar_pinned){
        if(side<=7){if(s->sidebar_hide_source){g_source_remove(s->sidebar_hide_source);s->sidebar_hide_source=0;}if(!shown)shell_show_sidebar(s,TRUE);}
        else if(shown&&side>255&&!s->sidebar_hide_source)s->sidebar_hide_source=g_timeout_add(320,shell_hide_sidebar_after,s);
        else if(side<=255&&s->sidebar_hide_source){g_source_remove(s->sidebar_hide_source);s->sidebar_hide_source=0;}
    }
    if(y<=7){if(!s->chrome_revealed)shell_show_chrome(s,TRUE);else if(s->chrome_hide_source){g_source_remove(s->chrome_hide_source);s->chrome_hide_source=0;}}
    else if(y>65&&s->chrome_revealed&&!s->chrome_hide_source)s->chrome_hide_source=g_timeout_add(400,shell_hide_chrome_after,s);
    else if(y<=65&&s->chrome_hide_source){g_source_remove(s->chrome_hide_source);s->chrome_hide_source=0;}
}
static void shell_edge_leave(GtkEventControllerMotion*c,gpointer opaque){
    (void)c;Shell*s=opaque;if(s->chrome_revealed&&!s->chrome_hide_source)s->chrome_hide_source=g_timeout_add(400,shell_hide_chrome_after,s);
    if(!s->sidebar_pinned&&gtk_revealer_get_reveal_child(GTK_REVEALER(s->sidebar))&&!s->sidebar_hide_source)s->sidebar_hide_source=g_timeout_add(320,shell_hide_sidebar_after,s);
}
static void shell_move_updater(Shell*s,App*a){
    GtkWidget*w=s->updater.button;if(!w)return;GtkWidget*parent=gtk_widget_get_parent(w);
    if(parent==a->bar_box)return;
    gtk_menu_button_popdown(GTK_MENU_BUTTON(w));g_object_ref(w);if(parent)gtk_box_remove(GTK_BOX(parent),w);
    gtk_box_insert_child_after(GTK_BOX(a->bar_box),w,gtk_widget_get_parent(a->icons[ICON_SEARCH]));g_object_unref(w);
}
static void shell_activate(Shell*s,App*a){
    if(!a||a->closing||s->active==a)return;
    if(s->active){mouse_cancel(s->active);s->active->cursor_inside=FALSE;cursor_reset(s->active);devtools_close(s->active);suggestions_hide(s->active);enqueue(s->active,BLUR,NULL,0,0,0,0);gtk_widget_remove_css_class(s->active->tab_row,"selected");gtk_revealer_set_reveal_child(GTK_REVEALER(s->active->bar),FALSE);}
    s->active=a;cursor_reset(a);gtk_stack_set_visible_child(GTK_STACK(s->stack),a->root);gtk_widget_add_css_class(a->tab_row,"selected");shell_move_updater(s,a);
    shell_show_chrome(s,s->chrome_revealed||a->blank);shell_title(a);script_control_refresh(s);
    if(a->blank)shell_address_focus(s,a,TRUE);else gtk_widget_grab_focus(a->area);
    if(s->evidence){g_print("TAB_ACTIVATED id=%u count=%u url=%s title=%s\n",a->tab_id,s->tabs->len,a->committed_url?a->committed_url:"",gtk_label_get_text(GTK_LABEL(a->page_title)));fflush(stdout);}
}
static void shell_tab_clicked(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;shell_activate(a->shell,a);}
static void shell_tab_closed(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;shell_close_tab(a->shell,a);}
static void shell_add_clicked(GtkButton*b,gpointer opaque){(void)b;shell_new_tab(opaque,NULL);}
static void app_stop(App*a){
    if(a->closing)return;resize_cancel(a);devtools_close(a);a->closing=TRUE;if(a->context_menu){gtk_widget_unparent(a->context_menu);a->context_menu=NULL;}if(a->error_popover){gtk_widget_unparent(a->error_popover);a->error_popover=NULL;}suggestions_hide(a);if(a->suggestion_popup){gtk_widget_unparent(a->suggestion_popup);a->suggestion_popup=NULL;a->suggestion_list=NULL;}
    if(a->clipboard_cancel){g_cancellable_cancel(a->clipboard_cancel);g_clear_object(&a->clipboard_cancel);}
    g_atomic_int_inc(&a->epoch);Command*quit=g_new0(Command,1);quit->type=QUIT;g_async_queue_push_front(a->queue,quit);
    g_thread_join(a->worker);a->worker=NULL;
    a->queued_resize=NULL;a->queued_mouse_move=NULL;Command*left;while((left=g_async_queue_try_pop(a->queue)))free_command(left);g_async_queue_unref(a->queue);a->queue=NULL;
    if(a->surface){cairo_surface_destroy(a->surface);a->surface=NULL;}
}
static void shell_close_tab(Shell*s,App*a){
    guint at=0;if(!g_ptr_array_find(s->tabs,a,&at)||a->closing)return;
    if(s->tabs->len==1){shell_new_tab(s,NULL);if(s->tabs->len==1)return;}
    if(s->active==a){App*next=g_ptr_array_index(s->tabs,at+1<s->tabs->len?at+1:at-1);shell_activate(s,next);}
    app_stop(a);gtk_stack_remove(GTK_STACK(s->stack),a->root);gtk_box_remove(GTK_BOX(s->tab_list),a->tab_row);
    g_ptr_array_remove_index(s->tabs,at);
    if(s->evidence){g_print("TAB_CLOSED id=%u count=%u\n",a->tab_id,s->tabs->len);fflush(stdout);}
    app_unref(a);
}
static void shell_cycle_tabs(Shell*s,gboolean previous){
    guint at=0;if(s->tabs->len<2||!g_ptr_array_find(s->tabs,s->active,&at))return;
    guint next=previous?(at+s->tabs->len-1)%s->tabs->len:(at+1)%s->tabs->len;
    shell_activate(s,g_ptr_array_index(s->tabs,next));
}
static void shell_minimize(GtkButton*b,gpointer opaque){(void)b;Shell*s=opaque;gtk_window_minimize(GTK_WINDOW(s->window));}
static void shell_maximize(GtkButton*b,gpointer opaque){(void)b;Shell*s=opaque;if(s->immersive){shell_set_immersive(s,FALSE);return;}if(gtk_window_is_maximized(GTK_WINDOW(s->window)))gtk_window_unmaximize(GTK_WINDOW(s->window));else gtk_window_maximize(GTK_WINDOW(s->window));}
static void shell_close_window(GtkButton*b,gpointer opaque){(void)b;Shell*s=opaque;gtk_window_close(GTK_WINDOW(s->window));}
static void shell_new_tab(Shell*s,const char*initial){
    if(s->closing)return;
    if(s->tabs->len>=MAX_OPEN_TABS){if(s->active)chrome_status(s->active,"error","Maximum 8 open tabs; close one first",NULL);return;}
    App*a=g_new0(App,1);a->refs=1;a->color_dark=s->effective_dark;g_atomic_int_set(&a->remote_script_enabled,s->remote_scripts);a->shell=s;a->window=s->window;a->loop=s->loop;a->bundle=s->bundle;a->tab_id=++s->next_tab;a->w=s->active?s->active->w:640;a->h=s->active?s->active->h:400;a->mx=300;a->my=200;a->started_us=g_get_monotonic_time();
    if(s->evidence){if(a->tab_id==1)a->evidence=s->evidence;else{a->evidence_owned=g_strdup_printf("%s/tab-%u",s->evidence,a->tab_id);if(!g_mkdir_with_parents(a->evidence_owned,0700))a->evidence=a->evidence_owned;}}
    a->blank=initial==NULL;g_mutex_init(&a->resize_lock);a->queue=g_async_queue_new_full((GDestroyNotify)free_command);
    GtkWidget*root=a->root=gtk_overlay_new(),*bar=a->bar_box=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,1);gtk_widget_set_name(bar,"aurora-toolbar");
    button(bar,ICON_TABS,"Tabs","Tabs (Ctrl+B)",G_CALLBACK(toolbar_tabs),a);
    a->back=button(bar,ICON_BACK,"Back","Back (Alt+Left)",G_CALLBACK(back),a);
    a->forward=button(bar,ICON_FORWARD,"Forward","Forward (Alt+Right)",G_CALLBACK(forward),a);
    button(bar,ICON_HOME,"Home","Home (Alt+Home)",G_CALLBACK(home),a);
    a->reload_stop=button(bar,ICON_RELOAD,"Reload","Reload (Ctrl+R)",G_CALLBACK(reload_or_stop),a);
    a->address=gtk_entry_new();gtk_widget_set_hexpand(a->address,TRUE);gtk_editable_set_width_chars(GTK_EDITABLE(a->address),8);label_accessible(a->address,"Address or search");
    gtk_editable_set_text(GTK_EDITABLE(a->address),initial?initial:"");gtk_entry_set_placeholder_text(GTK_ENTRY(a->address),"Address or ? search");gtk_widget_set_tooltip_text(a->address,"HTTP(S) address, or ? followed by a search");
    g_signal_connect(a->address,"activate",G_CALLBACK(activate),a);gtk_box_append(GTK_BOX(bar),a->address);suggestions_init(a);
    button(bar,ICON_SEARCH,"Search","Search (Ctrl+K) · Enter to open",G_CALLBACK(search_button),a);
    GtkWidget*minimize=gtk_button_new_with_label("−"),*maximize=gtk_button_new_with_label("□"),*close_window=gtk_button_new_with_label("×");
    label_accessible(minimize,"Minimize window");label_accessible(maximize,"Maximize or restore window");label_accessible(close_window,"Close window");
    gtk_widget_set_tooltip_text(minimize,"Minimize");gtk_widget_set_tooltip_text(maximize,"Maximize or restore (F11 fullscreen)");gtk_widget_set_tooltip_text(close_window,"Close Aurora (Ctrl+Q)");gtk_widget_add_css_class(close_window,"window-close");
    g_signal_connect(minimize,"clicked",G_CALLBACK(shell_minimize),s);g_signal_connect(maximize,"clicked",G_CALLBACK(shell_maximize),s);g_signal_connect(close_window,"clicked",G_CALLBACK(shell_close_window),s);
    gtk_box_append(GTK_BOX(bar),minimize);gtk_box_append(GTK_BOX(bar),maximize);gtk_box_append(GTK_BOX(bar),close_window);
    GtkWidget*handle=gtk_window_handle_new();gtk_window_handle_set_child(GTK_WINDOW_HANDLE(handle),bar);
    a->bar=gtk_revealer_new();gtk_revealer_set_transition_duration(GTK_REVEALER(a->bar),180);gtk_revealer_set_transition_type(GTK_REVEALER(a->bar),GTK_REVEALER_TRANSITION_TYPE_CROSSFADE);gtk_revealer_set_child(GTK_REVEALER(a->bar),handle);
    gtk_widget_set_halign(a->bar,GTK_ALIGN_FILL);gtk_widget_set_valign(a->bar,GTK_ALIGN_START);gtk_widget_set_margin_start(a->bar,8);gtk_widget_set_margin_end(a->bar,8);gtk_widget_set_margin_top(a->bar,7);
    a->area=gtk_drawing_area_new();gtk_widget_set_hexpand(a->area,TRUE);gtk_widget_set_vexpand(a->area,TRUE);gtk_widget_set_focusable(a->area,TRUE);
    GtkEventController*focus=gtk_event_controller_focus_new();g_signal_connect(focus,"enter",G_CALLBACK(page_focus_enter),a);g_signal_connect(focus,"leave",G_CALLBACK(page_focus_leave),a);gtk_widget_add_controller(a->area,focus);
    gtk_drawing_area_set_draw_func(GTK_DRAWING_AREA(a->area),draw_browser,a,NULL);g_signal_connect(a->area,"resize",G_CALLBACK(resize),a);
    GtkGesture*gesture=gtk_gesture_click_new();gtk_gesture_single_set_button(GTK_GESTURE_SINGLE(gesture),1);g_signal_connect(gesture,"pressed",G_CALLBACK(pressed),a);g_signal_connect(gesture,"released",G_CALLBACK(click),a);g_signal_connect(gesture,"unpaired-release",G_CALLBACK(unpaired_release),a);gtk_widget_add_controller(a->area,GTK_EVENT_CONTROLLER(gesture));
    a->context_menu=gtk_popover_new();gtk_widget_set_name(a->context_menu,"aurora-context-menu");gtk_popover_set_has_arrow(GTK_POPOVER(a->context_menu),FALSE);gtk_widget_set_parent(a->context_menu,a->area);g_signal_connect(a->context_menu,"closed",G_CALLBACK(context_closed),a);
    GtkGesture*right=gtk_gesture_click_new();gtk_gesture_single_set_button(GTK_GESTURE_SINGLE(right),3);g_signal_connect(right,"released",G_CALLBACK(context_click),a);gtk_widget_add_controller(a->area,GTK_EVENT_CONTROLLER(right));
    GtkEventController*m=gtk_event_controller_motion_new();g_signal_connect(m,"motion",G_CALLBACK(motion),a);g_signal_connect(m,"enter",G_CALLBACK(motion),a);g_signal_connect(m,"leave",G_CALLBACK(cursor_leave),a);gtk_widget_add_controller(a->area,m);
    GtkEventController*scroll_event=gtk_event_controller_scroll_new(GTK_EVENT_CONTROLLER_SCROLL_BOTH_AXES|GTK_EVENT_CONTROLLER_SCROLL_DISCRETE);g_signal_connect(scroll_event,"scroll",G_CALLBACK(scroll),a);gtk_widget_add_controller(a->area,scroll_event);
    GtkEventController*k=gtk_event_controller_key_new();g_signal_connect(k,"key-pressed",G_CALLBACK(key),a);gtk_widget_add_controller(a->area,k);
    gtk_overlay_set_child(GTK_OVERLAY(root),a->area);gtk_overlay_add_overlay(GTK_OVERLAY(root),a->bar);gtk_overlay_set_measure_overlay(GTK_OVERLAY(root),a->bar,FALSE);
    a->toast=gtk_label_new("");gtk_label_set_ellipsize(GTK_LABEL(a->toast),PANGO_ELLIPSIZE_END);gtk_label_set_max_width_chars(GTK_LABEL(a->toast),48);
    a->toast_button=gtk_button_new();gtk_button_set_child(GTK_BUTTON(a->toast_button),a->toast);gtk_button_set_has_frame(GTK_BUTTON(a->toast_button),FALSE);gtk_widget_set_name(a->toast_button,"aurora-navigation-toast");gtk_widget_set_halign(a->toast_button,GTK_ALIGN_CENTER);gtk_widget_set_valign(a->toast_button,GTK_ALIGN_START);gtk_widget_set_margin_top(a->toast_button,8);gtk_widget_set_can_target(a->toast_button,FALSE);
    a->error_popover=gtk_popover_new();gtk_widget_set_parent(a->error_popover,a->toast_button);gtk_popover_set_position(GTK_POPOVER(a->error_popover),GTK_POS_BOTTOM);
    a->error_detail=gtk_label_new("");gtk_label_set_selectable(GTK_LABEL(a->error_detail),TRUE);gtk_label_set_wrap(GTK_LABEL(a->error_detail),TRUE);gtk_label_set_max_width_chars(GTK_LABEL(a->error_detail),52);gtk_label_set_xalign(GTK_LABEL(a->error_detail),0);GtkWidget*detail_box=gtk_box_new(GTK_ORIENTATION_VERTICAL,8),*close_detail=gtk_button_new_with_label("Close details");gtk_box_append(GTK_BOX(detail_box),a->error_detail);gtk_box_append(GTK_BOX(detail_box),close_detail);g_signal_connect_swapped(close_detail,"clicked",G_CALLBACK(gtk_popover_popdown),a->error_popover);gtk_popover_set_child(GTK_POPOVER(a->error_popover),detail_box);
    g_signal_connect(a->toast_button,"clicked",G_CALLBACK(show_error_detail),a);gtk_overlay_add_overlay(GTK_OVERLAY(root),a->toast_button);gtk_overlay_set_measure_overlay(GTK_OVERLAY(root),a->toast_button,FALSE);gtk_widget_set_visible(a->toast_button,FALSE);
    GtkWidget*footer=a->footer=g_object_ref_sink(gtk_box_new(GTK_ORIENTATION_HORIZONTAL,5)); /* navigation status model, never a visible strip */
    a->page_title=gtk_label_new(initial?"Loading":"New tab");gtk_widget_set_hexpand(a->page_title,TRUE);gtk_label_set_xalign(GTK_LABEL(a->page_title),0);gtk_label_set_ellipsize(GTK_LABEL(a->page_title),PANGO_ELLIPSIZE_END);gtk_label_set_width_chars(GTK_LABEL(a->page_title),3);
    a->spinner=gtk_spinner_new();gtk_widget_set_size_request(a->spinner,14,14);gtk_widget_set_opacity(a->spinner,0);
    a->status=gtk_label_new("Ready");gtk_label_set_xalign(GTK_LABEL(a->status),1);gtk_label_set_ellipsize(GTK_LABEL(a->status),PANGO_ELLIPSIZE_END);gtk_label_set_max_width_chars(GTK_LABEL(a->status),35);gtk_label_set_width_chars(GTK_LABEL(a->status),8);label_accessible(a->status,"Navigation status");
    gtk_box_append(GTK_BOX(footer),a->page_title);

    gtk_box_append(GTK_BOX(footer),a->spinner);gtk_box_append(GTK_BOX(footer),a->status);
    GtkWidget*row=a->tab_row=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,1);gtk_widget_add_css_class(row,"aurora-tab");
    GtkWidget*open=a->tab_open=gtk_button_new();gtk_widget_set_hexpand(open,TRUE);gtk_button_set_has_frame(GTK_BUTTON(open),FALSE);
    a->tab_label=gtk_label_new(initial?"Loading":"New tab");gtk_label_set_xalign(GTK_LABEL(a->tab_label),0);gtk_label_set_ellipsize(GTK_LABEL(a->tab_label),PANGO_ELLIPSIZE_END);gtk_label_set_max_width_chars(GTK_LABEL(a->tab_label),23);
    GtkWidget*label_box=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,7);GtkWidget*site_icon=a->tab_icon=gtk_image_new();gtk_widget_set_size_request(site_icon,18,18);gtk_widget_add_css_class(site_icon,"tab-favicon");tab_icon_fallback(a);gtk_box_append(GTK_BOX(label_box),site_icon);gtk_widget_set_hexpand(a->tab_label,TRUE);gtk_box_append(GTK_BOX(label_box),a->tab_label);gtk_button_set_child(GTK_BUTTON(open),label_box);g_signal_connect(open,"clicked",G_CALLBACK(shell_tab_clicked),a);gtk_box_append(GTK_BOX(row),open);
    GtkWidget*close=gtk_button_new_with_label("×");gtk_button_set_has_frame(GTK_BUTTON(close),FALSE);gtk_widget_add_css_class(close,"tab-close");label_accessible(close,"Close tab");gtk_widget_set_tooltip_text(close,"Close tab (Ctrl+W)");g_signal_connect(close,"clicked",G_CALLBACK(shell_tab_closed),a);gtk_box_append(GTK_BOX(row),close);
    gtk_box_append(GTK_BOX(s->tab_list),row);gtk_stack_add_child(GTK_STACK(s->stack),root);
    gtk_widget_set_sensitive(a->back,FALSE);gtk_widget_set_sensitive(a->forward,FALSE);gtk_widget_set_sensitive(a->reload_stop,FALSE);
    g_ptr_array_add(s->tabs,a);a->worker=g_thread_new("aurora-engine-owner",worker,a);shell_activate(s,a);
    if(s->evidence){g_print("TAB_CREATED id=%u count=%u\n",a->tab_id,s->tabs->len);fflush(stdout);}
    if(initial)enqueue(a,NAV,initial,0,0,0,0);else{chrome_status(a,"ready","Ready · enter an address",NULL);if(s->tabs->len>1)shell_show_sidebar(s,TRUE);}
}
/* Browser chrome has its own palette. This preference exclusively controls
 * the guest CSS media environment, not the host display or a website toggle. */
static char*theme_file(void){return g_build_filename(g_get_user_config_dir(),"aurora-linux","color-scheme",NULL);}
static void theme_load(Shell*s){
    char*path=theme_file(),*data=NULL;gsize length=0;s->theme_mode=THEME_AUTO;
    if(g_file_test(path,G_FILE_TEST_IS_REGULAR)&&read_bounded(path,&data,&length,16)){
        if(length==4&&!memcmp(data,"dark",4))s->theme_mode=THEME_DARK;
        else if(length==5&&!memcmp(data,"light",5))s->theme_mode=THEME_LIGHT;
    }
    g_free(data);g_free(path);
}
static gboolean theme_save(int mode){
    char*path=theme_file(),*dir=g_path_get_dirname(path);GError*error=NULL;
    gboolean ok=!g_mkdir_with_parents(dir,0700)&&g_file_set_contents_full(path,theme_values[mode],-1,G_FILE_SET_CONTENTS_CONSISTENT|G_FILE_SET_CONTENTS_DURABLE,0600,&error);
    if(error)g_clear_error(&error);g_free(dir);g_free(path);return ok;
}
static void theme_apply(Shell*s){
    gboolean dark=FALSE;const char*source="default-light";
    if(s->theme_mode!=THEME_AUTO){dark=s->theme_mode==THEME_DARK;source="explicit";}
    else if(s->portal_scheme==1||s->portal_scheme==2){dark=s->portal_scheme==1;source="portal";}
    else if(s->desktop_settings){char*value=g_settings_get_string(s->desktop_settings,"color-scheme");dark=!strcmp(value,"prefer-dark");source="desktop";g_free(value);}
    if(s->theme_status){char*detail=g_strdup_printf("%s · %s",dark?"Oscuro":"Claro",s->theme_mode==THEME_AUTO?"sistema":"manual");gtk_label_set_text(GTK_LABEL(s->theme_status),detail);g_free(detail);}
    if(s->evidence){g_print("GUEST_THEME mode=%s effective=%s source=%s\n",theme_values[s->theme_mode],dark?"dark":"light",source);fflush(stdout);}
    if(s->effective_dark==dark)return;s->effective_dark=dark;
    /* Coalesce global preference changes per tab, independent of page input.
     * A navigation reads the latest value before load, and an already-running
     * navigation receives the queued preference update after it commits. */
    for(guint i=0;s->tabs&&i<s->tabs->len;i++){
        App*a=g_ptr_array_index(s->tabs,i);g_atomic_int_set(&a->color_dark,dark);
        if(a->closing||!g_atomic_int_compare_and_exchange(&a->scheme_queued,0,1))continue;
        Command*c=g_new0(Command,1);c->type=COLOR_SCHEME;c->epoch=g_atomic_int_get(&a->epoch);
        g_mutex_lock(&a->resize_lock);a->queued_resize=NULL;g_async_queue_push(a->queue,c);g_mutex_unlock(&a->resize_lock);
    }
}
static void theme_desktop_changed(GSettings*settings,gchar*key,gpointer opaque){(void)settings;(void)key;Shell*s=opaque;if(!s->closing)theme_apply(s);}
static int theme_portal_value(GVariant*value){
    GVariant*v=g_variant_ref(value);while(g_variant_is_of_type(v,G_VARIANT_TYPE_VARIANT)){GVariant*child=g_variant_get_variant(v);g_variant_unref(v);v=child;}
    guint32 result=g_variant_is_of_type(v,G_VARIANT_TYPE_UINT32)?g_variant_get_uint32(v):0;g_variant_unref(v);return result<=2?(int)result:0;
}
static void theme_portal_changed(GDBusConnection*bus,const gchar*sender,const gchar*path,const gchar*interface,const gchar*signal,GVariant*params,gpointer opaque){
    (void)bus;(void)sender;(void)path;(void)interface;(void)signal;Shell*s=opaque;
    if(s->closing||!g_variant_is_of_type(params,G_VARIANT_TYPE("(ssv)")))return;
    const char*group,*key;GVariant*v;g_variant_get(params,"(&s&sv)",&group,&key,&v);
    if(!strcmp(group,"org.freedesktop.appearance")&&!strcmp(key,"color-scheme")){s->portal_scheme=theme_portal_value(v);theme_apply(s);}g_variant_unref(v);
}
static void theme_init(Shell*s){
    theme_load(s);GSettingsSchemaSource*schemas=g_settings_schema_source_get_default();GSettingsSchema*schema=schemas?g_settings_schema_source_lookup(schemas,"org.gnome.desktop.interface",TRUE):NULL;
    if(schema){if(g_settings_schema_has_key(schema,"color-scheme")){s->desktop_settings=g_settings_new_full(schema,NULL,NULL);g_signal_connect(s->desktop_settings,"changed::color-scheme",G_CALLBACK(theme_desktop_changed),s);}g_settings_schema_unref(schema);}
    s->portal_bus=g_bus_get_sync(G_BUS_TYPE_SESSION,NULL,NULL);
    if(s->portal_bus){
        s->portal_subscription=g_dbus_connection_signal_subscribe(s->portal_bus,"org.freedesktop.portal.Desktop","org.freedesktop.portal.Settings","SettingChanged","/org/freedesktop/portal/desktop",NULL,G_DBUS_SIGNAL_FLAGS_NONE,theme_portal_changed,s,NULL);
        GVariant*r=g_dbus_connection_call_sync(s->portal_bus,"org.freedesktop.portal.Desktop","/org/freedesktop/portal/desktop","org.freedesktop.portal.Settings","Read",g_variant_new("(ss)","org.freedesktop.appearance","color-scheme"),G_VARIANT_TYPE("(v)"),G_DBUS_CALL_FLAGS_NO_AUTO_START,500,NULL,NULL);
        if(r){GVariant*v=g_variant_get_child_value(r,0);s->portal_scheme=theme_portal_value(v);g_variant_unref(v);g_variant_unref(r);}
    }
    theme_apply(s);
}
static void theme_changed(GtkCheckButton*button,gpointer opaque){
    Shell*s=opaque;if(!gtk_check_button_get_active(button)||s->closing)return;
    for(int i=0;i<3;i++)if(s->theme_options[i]==GTK_WIDGET(button)&&s->theme_mode!=i){
        s->theme_mode=i;gboolean saved=theme_save(i);theme_apply(s);
        if(!saved)gtk_label_set_text(GTK_LABEL(s->theme_status),"No se pudo guardar");
        return;
    }
}
static void settings_devtools(GtkButton*b,gpointer opaque){Shell*s=opaque;gtk_menu_button_popdown(GTK_MENU_BUTTON(s->updater.button));devtools_open_clicked(b,s);}
static void script_control_refresh(Shell*s){
    if(!s)return;
    App*a=s->active;
    if(s->media_control){gboolean eligible=a&&a->document_id&&!a->busy&&!a->script_consent&&!s->remote_scripts&&(a->media_eligible||a->media_active);gtk_widget_set_sensitive(s->media_control,eligible);gtk_button_set_label(GTK_BUTTON(s->media_control),a&&a->media_active?"Desactivar multimedia experimental":"Activar multimedia local (experimental)");if(s->evidence&&a){g_print("MEDIA_CONTROL_STATE eligible=%d active=%d\n",eligible,a->media_active);fflush(stdout);}}
    if(!s->script_control)return;
    gboolean eligible=a&&a->document_id&&a->script_document_valid&&!a->busy&&script_fixture_eligible(a->committed_url);
    gtk_widget_set_sensitive(s->script_control,eligible);
    gtk_button_set_label(GTK_BUTTON(s->script_control),a&&a->script_consent?"Revocar scripts de esta página":"Ejecutar scripts locales una vez (experimental)");
    if(s->evidence&&a){g_print("SCRIPT_CONTROL_STATE tab=%u document=%"G_GUINT64_FORMAT" eligible=%d granted=%d\n",a->tab_id,a->document_id,eligible,a->script_consent);fflush(stdout);}
}
static void script_control_clicked(GtkButton*b,gpointer opaque){
    (void)b;Shell*s=opaque;App*a=s->active;
    if(!a||!a->document_id||!a->script_document_valid||a->busy||!script_fixture_eligible(a->committed_url))return;
    gboolean revoke=a->script_consent;
    char*grant=revoke?NULL:g_strdup(a->committed_url);
    gtk_menu_button_popdown(GTK_MENU_BUTTON(s->updater.button));
    if(s->evidence){g_print("SCRIPT_CONTROL_ACTION tab=%u document=%"G_GUINT64_FORMAT" grant=%d\n",a->tab_id,a->document_id,!revoke);fflush(stdout);}
    enqueue(a,RELOAD,grant,0,0,0,0);g_free(grant);
}
/* Session preference is initially OFF. Turning it OFF invalidates pending
 * workers before enqueueing a native navigation command; queue saturation
 * cannot postpone revocation. A fresh document is built without guest code. */
static void remote_scripts_changed(GtkCheckButton*b,gpointer opaque){
    Shell*s=opaque;gboolean enabled=gtk_check_button_get_active(b);if(s->closing||enabled==s->remote_scripts)return;
    s->remote_scripts=enabled;
    for(guint i=0;i<s->tabs->len;i++){
        App*a=g_ptr_array_index(s->tabs,i);g_atomic_int_set(&a->remote_script_enabled,enabled);
        if(a->closing)continue;
        if(enabled&&a->media_active){enqueue(a,RELOAD,NULL,0,0,0,0);continue;}
        char*origin=linux_ordinary_https_origin(a->committed_url);gboolean affected=origin!=NULL||a->busy;g_free(origin);
        if(!affected||enabled)continue;
        g_atomic_int_inc(&a->epoch);a->script_consent=FALSE;a->script_document_valid=FALSE;resize_cancel(a);devtools_close(a);
        Command*c=g_new0(Command,1);c->type=RELOAD;c->epoch=g_atomic_int_get(&a->epoch);c->document_id=a->document_id;c->w=a->w;c->h=a->h;
        g_mutex_lock(&a->resize_lock);a->queued_resize=NULL;a->queued_mouse_move=NULL;g_async_queue_push_front(a->queue,c);g_mutex_unlock(&a->resize_lock);
        chrome_status(a,"loading","Reloading with experimental HTTPS scripts disabled…",NULL);
    }
    if(s->evidence){g_print("REMOTE_SCRIPT_SWITCH enabled=%d\n",enabled);fflush(stdout);}
    script_control_refresh(s);
}
static void media_control_clicked(GtkButton*b,gpointer opaque){
    (void)b;Shell*s=opaque;App*a=s->active;
    if(!a||a->busy||!a->document_id||a->script_consent||s->remote_scripts||(!a->media_active&&!a->media_eligible))return;
    gboolean enable=!a->media_active;
    gtk_menu_button_popdown(GTK_MENU_BUTTON(s->updater.button));
    if(s->evidence){g_print("MEDIA_CONTROL_ACTION enable=%d document=%"G_GUINT64_FORMAT"\n",enable,a->document_id);fflush(stdout);}
    enqueue(a,RELOAD,enable?"@native-media-enable":NULL,0,0,0,0);
}
static void settings_probe(gpointer opaque){
    Shell*s=opaque;LinuxUpdater*u=&s->updater;
    if(!gtk_widget_get_mapped(u->preferences))return;
    script_control_refresh(s);
    if(s->script_control&&gtk_widget_get_mapped(s->script_control))update_widget_bounds(u,s->script_control,"SCRIPT_CONTROL_BOUNDS");
    if(s->remote_script_switch&&gtk_widget_get_mapped(s->remote_script_switch))update_widget_bounds(u,s->remote_script_switch,"REMOTE_SCRIPT_SWITCH_BOUNDS");
    if(s->media_control&&gtk_widget_get_mapped(s->media_control))update_widget_bounds(u,s->media_control,"MEDIA_CONTROL_BOUNDS");
    for(int i=0;i<3;i++)if(gtk_widget_get_mapped(s->theme_options[i])){char*tag=g_strdup_printf("GUEST_THEME_BOUNDS mode=%s",theme_values[i]);update_widget_bounds(u,s->theme_options[i],tag);g_free(tag);}
    for(int i=0;i<2;i++)if(gtk_widget_get_mapped(s->side_options[i]))update_widget_bounds(u,s->side_options[i],i?"TAB_SIDE_BOUNDS right":"TAB_SIDE_BOUNDS left");
}
static void shell_setup_preferences(Shell*s){
    GtkWidget*box=s->updater.preferences;
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
    if(normal_media_runtime_available(s->evidence)){s->media_control=gtk_button_new_with_label("Activar multimedia local (experimental)");gtk_widget_add_css_class(s->media_control,"settings-row");gtk_widget_set_tooltip_text(s->media_control,"Solo esta página local y su recurso declarado. Desactivado por defecto; se revoca al navegar o recargar. No admite sitios remotos ni scripts simultáneos.");gtk_widget_set_sensitive(s->media_control,FALSE);g_signal_connect(s->media_control,"clicked",G_CALLBACK(media_control_clicked),s);gtk_box_append(GTK_BOX(box),s->media_control);}
#endif
    if(script_control_available()&&!script_test_auto(s->evidence)){
        s->script_control=gtk_button_new_with_label("Ejecutar scripts locales una vez");
        gtk_widget_add_css_class(s->script_control,"settings-row");
        gtk_widget_set_tooltip_text(s->script_control,"Experimental: página local actual; permiso por documento, se revoca al navegar o recargar.");
        gtk_widget_set_sensitive(s->script_control,FALSE);
        g_signal_connect(s->script_control,"clicked",G_CALLBACK(script_control_clicked),s);
        gtk_box_append(GTK_BOX(box),s->script_control);
#if defined(AURORA_ENABLE_JS1D_PILOT) && defined(AURORA_ENABLE_LUA_PILOT)
        s->remote_script_switch=gtk_check_button_new_with_label("Permitir scripts HTTPS (experimental)");
        gtk_widget_set_tooltip_text(s->remote_script_switch,"Off by default. Explicit session opt-in for subsequent HTTPS navigations only. Limited JS/Lua; no guest networking, modules, or storage. Turn off to cancel and revoke every HTTPS document.");
        g_signal_connect(s->remote_script_switch,"toggled",G_CALLBACK(remote_scripts_changed),s);
        gtk_box_append(GTK_BOX(box),s->remote_script_switch);
#endif
    }
    GtkWidget*theme_title=gtk_label_new("Tema de páginas");gtk_label_set_xalign(GTK_LABEL(theme_title),0);gtk_widget_add_css_class(theme_title,"settings-heading");gtk_widget_set_tooltip_text(theme_title,"Esquema CSS del sitio, no el aspecto de Aurora");gtk_box_append(GTK_BOX(box),theme_title);
    GtkWidget*theme_row=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,8);const char*theme_labels[]={"Auto","Claro","Oscuro"};
    for(int i=0;i<3;i++){GtkWidget*b=s->theme_options[i]=gtk_check_button_new_with_label(theme_labels[i]);if(i)gtk_check_button_set_group(GTK_CHECK_BUTTON(b),GTK_CHECK_BUTTON(s->theme_options[0]));gtk_box_append(GTK_BOX(theme_row),b);gtk_check_button_set_active(GTK_CHECK_BUTTON(b),i==s->theme_mode);g_signal_connect(b,"toggled",G_CALLBACK(theme_changed),s);}
    gtk_box_append(GTK_BOX(box),theme_row);s->theme_status=gtk_label_new("");gtk_label_set_xalign(GTK_LABEL(s->theme_status),0);gtk_widget_add_css_class(s->theme_status,"settings-description");gtk_box_append(GTK_BOX(box),s->theme_status);theme_apply(s);
    gtk_box_append(GTK_BOX(box),gtk_separator_new(GTK_ORIENTATION_HORIZONTAL));
    GtkWidget*side_title=gtk_label_new("Barra lateral de pestañas");gtk_label_set_xalign(GTK_LABEL(side_title),0);gtk_widget_add_css_class(side_title,"settings-heading");gtk_box_append(GTK_BOX(box),side_title);
    GtkWidget*side_row=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,6);GtkWidget*placement=gtk_label_new("Colocación:");gtk_box_append(GTK_BOX(side_row),placement);const char*side_labels[]={"Izquierda","Derecha"};
    for(int i=0;i<2;i++){GtkWidget*b=s->side_options[i]=gtk_check_button_new_with_label(side_labels[i]);if(i)gtk_check_button_set_group(GTK_CHECK_BUTTON(b),GTK_CHECK_BUTTON(s->side_options[0]));gtk_box_append(GTK_BOX(side_row),b);gtk_check_button_set_active(GTK_CHECK_BUTTON(b),i==s->sidebar_right);g_signal_connect(b,"toggled",G_CALLBACK(shell_side),s);}
    gtk_box_append(GTK_BOX(box),side_row);
    gtk_box_append(GTK_BOX(box),gtk_separator_new(GTK_ORIENTATION_HORIZONTAL));
    gtk_box_append(GTK_BOX(box),s->updater.updates_tab);
    GtkWidget*devtools=gtk_button_new_with_label("Herramientas de desarrollo (F12)");gtk_widget_add_css_class(devtools,"settings-row");gtk_widget_set_tooltip_text(devtools,"Open DevTools");g_signal_connect(devtools,"clicked",G_CALLBACK(settings_devtools),s);gtk_box_append(GTK_BOX(box),devtools);
    s->updater.settings_probe=settings_probe;s->updater.settings_data=s;
}
static void shell_construct(Shell*s){
    s->tabs=g_ptr_array_new();s->local_history=g_ptr_array_new_with_free_func(local_suggestion_free);GError*icon_error=NULL;s->icon_pool=g_thread_pool_new(icon_network_job,NULL,2,FALSE,&icon_error);if(icon_error){g_printerr("Favicon worker unavailable\n");g_clear_error(&icon_error);}
    /* Trusted Aurora chrome asset only; site SVG uses Aurora's own decoder. */
    GdkPixbufLoader*loader=gdk_pixbuf_loader_new_with_type("svg",NULL);if(loader){gdk_pixbuf_loader_set_size(loader,32,32);if(gdk_pixbuf_loader_write(loader,(const guchar*)desktop_logo,strlen(desktop_logo),NULL)&&gdk_pixbuf_loader_close(loader,NULL)){GdkPixbuf*pix=gdk_pixbuf_loader_get_pixbuf(loader);if(pix)s->brand_icon=gdk_texture_new_for_pixbuf(pix);}g_object_unref(loader);}
    s->overlay=gtk_overlay_new();s->stack=gtk_stack_new();
    gtk_stack_set_transition_type(GTK_STACK(s->stack),GTK_STACK_TRANSITION_TYPE_NONE);gtk_stack_set_hhomogeneous(GTK_STACK(s->stack),FALSE);gtk_stack_set_vhomogeneous(GTK_STACK(s->stack),FALSE);gtk_overlay_set_child(GTK_OVERLAY(s->overlay),s->stack);
    gtk_widget_set_hexpand(s->stack,TRUE);gtk_widget_set_vexpand(s->stack,TRUE);
    s->sidebar=gtk_revealer_new();gtk_widget_set_halign(s->sidebar,GTK_ALIGN_START);gtk_widget_set_valign(s->sidebar,GTK_ALIGN_FILL);
    gtk_widget_set_margin_start(s->sidebar,8);gtk_widget_set_margin_end(s->sidebar,8);gtk_widget_set_margin_top(s->sidebar,8);gtk_widget_set_margin_bottom(s->sidebar,8);gtk_revealer_set_transition_duration(GTK_REVEALER(s->sidebar),180);gtk_revealer_set_transition_type(GTK_REVEALER(s->sidebar),GTK_REVEALER_TRANSITION_TYPE_SLIDE_RIGHT);
    GtkWidget*panel=gtk_box_new(GTK_ORIENTATION_VERTICAL,8);gtk_widget_set_name(panel,"aurora-sidebar");gtk_widget_set_size_request(panel,225,-1);
    GtkWidget*head=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,5);
    s->tab_add=gtk_button_new_with_label("+  Nueva pestaña");gtk_widget_set_hexpand(s->tab_add,TRUE);gtk_widget_add_css_class(s->tab_add,"new-tab");label_accessible(s->tab_add,"New tab");gtk_widget_set_tooltip_text(s->tab_add,"New tab (Ctrl+T)");g_signal_connect(s->tab_add,"clicked",G_CALLBACK(shell_add_clicked),s);gtk_box_append(GTK_BOX(head),s->tab_add);
    s->tab_hide=gtk_button_new();s->tab_hide_icon=gtk_drawing_area_new();gtk_drawing_area_set_content_width(GTK_DRAWING_AREA(s->tab_hide_icon),18);gtk_drawing_area_set_content_height(GTK_DRAWING_AREA(s->tab_hide_icon),18);gtk_drawing_area_set_draw_func(GTK_DRAWING_AREA(s->tab_hide_icon),draw_sidebar_collapse,s,NULL);gtk_button_set_child(GTK_BUTTON(s->tab_hide),s->tab_hide_icon);gtk_widget_add_css_class(s->tab_hide,"sidebar-collapse");label_accessible(s->tab_hide,"Hide sidebar");gtk_widget_set_tooltip_text(s->tab_hide,"Ocultar barra de pestañas (Ctrl+B)");g_signal_connect(s->tab_hide,"clicked",G_CALLBACK(hide_sidebar),s);gtk_box_append(GTK_BOX(head),s->tab_hide);gtk_box_append(GTK_BOX(panel),head);
    GtkWidget*scroll=gtk_scrolled_window_new();gtk_widget_set_vexpand(scroll,TRUE);gtk_scrolled_window_set_policy(GTK_SCROLLED_WINDOW(scroll),GTK_POLICY_NEVER,GTK_POLICY_AUTOMATIC);
    s->tab_list=gtk_box_new(GTK_ORIENTATION_VERTICAL,3);gtk_scrolled_window_set_child(GTK_SCROLLED_WINDOW(scroll),s->tab_list);gtk_box_append(GTK_BOX(panel),scroll);
    gtk_revealer_set_child(GTK_REVEALER(s->sidebar),panel);gtk_overlay_add_overlay(GTK_OVERLAY(s->overlay),s->sidebar);gtk_overlay_set_measure_overlay(GTK_OVERLAY(s->overlay),s->sidebar,FALSE);sidebar_load(s);sidebar_apply(s);shell_show_sidebar(s,FALSE);
    GtkEventController*m=gtk_event_controller_motion_new();gtk_event_controller_set_propagation_phase(m,GTK_PHASE_CAPTURE);g_signal_connect(m,"motion",G_CALLBACK(shell_edge),s);g_signal_connect(m,"leave",G_CALLBACK(shell_edge_leave),s);gtk_widget_add_controller(s->overlay,m);
    gtk_window_set_child(GTK_WINDOW(s->window),s->overlay);
}
int main(int argc,char**argv){
#ifdef AURORA_MEDIA_PACKAGED
    if(argc==2&&!strcmp(argv[1],"--native-media-worker"))return media_worker_main();
#endif
    gint64 started_us=g_get_monotonic_time();
    if(argc==2&&!strcmp(argv[1],"--identity")){g_print("%s\n",AURORA_BINARY_IDENTITY);return 0;}
#ifdef AURORA_MEDIA_PACKAGED
    if(argc==2&&!strcmp(argv[1],"--media-capability")){puts("AURORA-NATIVE-MEDIA-V1|contained-local-beta|END");return 0;}
#endif
    if(argc==2&&!strcmp(argv[1],"--version")){g_print("Aurora Linux %s versionCode=%d arch=%s source=%s\n",AURORA_LINUX_VERSION_NAME,AURORA_LINUX_VERSION_CODE,AURORA_LINUX_ARCH,AURORA_SOURCE_SHA);return 0;}
    if(argc<2){fprintf(stderr,"usage: %s bundle.js [http(s)://url] [evidence-dir | --evidence-dir PATH] [--smoke] [--no-update-check]\n",argv[0]);return 2;}
    const char*initial=AURORA_HOME,*evidence=NULL,*update_feed=AURORA_LINUX_UPDATE_ORIGIN AURORA_LINUX_UPDATE_PATH,*update_origin=AURORA_LINUX_UPDATE_ORIGIN,*test_ca=NULL;
    gboolean smoke=FALSE,explicit_url=FALSE,no_update=FALSE;
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
    const char*media_spec=NULL;NormalMediaPermission*media_permission=NULL;
#endif
#ifdef AURORA_UPDATE_TESTING
    char*owned_origin=NULL;gboolean test_feed=FALSE,test_chrome=FALSE,test_icon=FALSE,test_settings=FALSE,test_resize=FALSE;
#endif
    for(int i=2;i<argc;i++){
        if(!strcmp(argv[i],"--smoke"))smoke=TRUE;
        else if(!strcmp(argv[i],"--no-update-check"))no_update=TRUE;
#if defined(AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT) && !defined(AURORA_MEDIA_PACKAGED)
        else if(!strcmp(argv[i],"--experimental-media-spec")&&i+1<argc&&!media_spec)media_spec=argv[++i];
#endif
#ifdef AURORA_UPDATE_TESTING
        else if(!strcmp(argv[i],"--smoke-resize")){smoke=TRUE;test_resize=TRUE;}
        else if(!strcmp(argv[i],"--smoke-chrome")){smoke=TRUE;test_chrome=TRUE;}
        else if(!strcmp(argv[i],"--smoke-chrome-icon")){smoke=TRUE;test_chrome=TRUE;test_icon=TRUE;}
        else if(!strcmp(argv[i],"--smoke-settings")){smoke=TRUE;test_chrome=TRUE;test_settings=TRUE;}
        else if(!strcmp(argv[i],"--update-test-feed")&&i+1<argc&&!test_feed){update_feed=argv[++i];test_feed=TRUE;owned_origin=update_test_origin(update_feed);if(!owned_origin){fprintf(stderr,"Invalid loopback TLS update test feed\n");return 2;}update_origin=owned_origin;}
        else if(!strcmp(argv[i],"--update-test-ca")&&i+1<argc&&!test_ca)test_ca=argv[++i];
#endif
        else if(!strcmp(argv[i],"--evidence-dir")&&i+1<argc&&!evidence)evidence=argv[++i];
        else if(argv[i][0]=='-'){fprintf(stderr,"Unknown option\n");return 2;}
        else if(!explicit_url){initial=argv[i];explicit_url=TRUE;}
        else if(!evidence)evidence=argv[i];else return 2;
    }
#ifdef AURORA_UPDATE_TESTING
    if(test_ca&&!test_feed){fprintf(stderr,"Test CA requires a loopback test feed\n");g_free(owned_origin);return 2;}
#endif
    char*bundle=NULL;gsize len;if(!read_bounded(argv[1],&bundle,&len,AURORA_MAX_INPUT))return 2;
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
    if(media_spec){
        if(smoke||!evidence||g_strcmp0(g_getenv("AURORA_LINUX_MEDIA_LAB"),"1")||!(media_permission=media_permission_load(media_spec))||!explicit_url||strcmp(initial,media_permission->document)){
            media_permission_free(media_permission);g_free(bundle);fprintf(stderr,"Explicit matching normal-media document/spec and diagnostic output required\n");return 2;
        }no_update=TRUE;
    }
#endif
    Shell s={.bundle=bundle,.evidence=evidence};
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
    s.media_permission=media_permission;
#endif
    if(s.evidence)g_print("BROWSER_IDENTITY %s\n",AURORA_BINARY_IDENTITY);
    if(s.evidence&&g_mkdir_with_parents(s.evidence,0700)){g_free(bundle);return 2;}
    if(curl_global_init(CURL_GLOBAL_DEFAULT)!=CURLE_OK){g_free(bundle);return 2;}g_set_prgname(DESKTOP_ID);g_set_application_name("Aurora");gtk_init();setlocale(LC_NUMERIC,"C");s.loop=g_main_loop_new(NULL,FALSE);
    style_chrome();s.window=gtk_window_new();gtk_window_set_icon_name(GTK_WINDOW(s.window),DESKTOP_ICON_NAME);gtk_widget_add_css_class(s.window,"aurora-window");gtk_window_set_title(GTK_WINDOW(s.window),"Aurora — Loading");gtk_window_set_decorated(GTK_WINDOW(s.window),FALSE);
    theme_init(&s);shell_construct(&s);shell_new_tab(&s,initial);App*a=app_ref(s.active);a->smoke=smoke;a->started_us=started_us;
#ifdef AURORA_UPDATE_TESTING
    a->smoke_chrome=test_chrome;a->smoke_expect_icon=test_icon;a->smoke_settings=test_settings;a->smoke_resize=test_resize;
#endif
    update_init(&s.updater,a->bar_box,!smoke&&!no_update,s.evidence!=NULL,update_origin,update_feed,test_ca,argv[1],initial,s.evidence);shell_setup_preferences(&s);
    gtk_box_reorder_child_after(GTK_BOX(a->bar_box),s.updater.button,gtk_widget_get_parent(a->icons[ICON_SEARCH]));s.updater.reveal=shell_update_reveal;s.updater.dismiss=shell_update_dismiss;s.updater.sidebar=shell_update_sidebar;s.updater.reveal_data=&s;g_signal_connect(s.updater.popover,"map",G_CALLBACK(updater_suggestions_hide),&s);
#ifdef AURORA_UPDATE_TESTING
    g_free(owned_origin);
#endif
    gtk_window_set_default_size(GTK_WINDOW(s.window),640,400);
    if(s.evidence)g_print("CHROME_DIMENSIONS toolbar=0 footer=0 overlay=1\n");
    GtkEventController*global=gtk_event_controller_key_new();gtk_event_controller_set_propagation_phase(global,GTK_PHASE_CAPTURE);g_signal_connect(global,"key-pressed",G_CALLBACK(global_keys),&s);gtk_widget_add_controller(s.window,global);
    GtkEventController*popup_quit=gtk_event_controller_key_new();gtk_event_controller_set_propagation_phase(popup_quit,GTK_PHASE_CAPTURE);g_signal_connect(popup_quit,"key-pressed",G_CALLBACK(popup_browser_key),&s);gtk_widget_add_controller(s.updater.popover,popup_quit);
    g_signal_connect(s.window,"close-request",G_CALLBACK(close_app),&s);g_signal_connect(s.window,"notify::is-active",G_CALLBACK(window_focus_changed),&s);
    gtk_window_present(GTK_WINDOW(s.window));
    guint smoke_id=0,deadline_id=0;if(a->smoke){smoke_id=g_timeout_add(100,smoke_done,a);deadline_id=g_timeout_add_seconds(25,smoke_deadline,a);}
    g_main_loop_run(s.loop);
    if(smoke_id&&g_main_context_find_source_by_id(NULL,smoke_id))g_source_remove(smoke_id);if(deadline_id&&g_main_context_find_source_by_id(NULL,deadline_id))g_source_remove(deadline_id);
    s.closing=TRUE;if(s.portal_subscription)g_dbus_connection_signal_unsubscribe(s.portal_bus,s.portal_subscription);g_clear_object(&s.portal_bus);g_clear_object(&s.desktop_settings);if(s.sidebar_probe_source)g_source_remove(s.sidebar_probe_source);if(s.chrome_probe_source)g_source_remove(s.chrome_probe_source);if(s.chrome_hide_source)g_source_remove(s.chrome_hide_source);if(s.sidebar_hide_source)g_source_remove(s.sidebar_hide_source);int result_code=smoke?a->result_code:0;for(guint i=0;i<s.tabs->len;i++)app_stop(g_ptr_array_index(s.tabs,i));
    if(s.icon_pool){g_thread_pool_free(s.icon_pool,FALSE,TRUE);s.icon_pool=NULL;}
    update_shutdown(&s.updater);while(g_main_context_pending(NULL))g_main_context_iteration(NULL,FALSE);
    gtk_window_destroy(GTK_WINDOW(s.window));for(guint i=0;i<s.tabs->len;i++)app_unref(g_ptr_array_index(s.tabs,i));g_ptr_array_unref(s.tabs);g_ptr_array_unref(s.local_history);app_unref(a);g_clear_object(&s.brand_icon);
    g_main_loop_unref(s.loop);curl_global_cleanup();g_free(bundle);
#ifdef AURORA_ENABLE_NATIVE_MEDIA_EXPERIMENT
    media_permission_free(media_permission);
#endif
    return result_code;
}
