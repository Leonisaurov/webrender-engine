/* Narrow, default-off Linux JS-1D guest pilot. The transport and lifetime
 * follow android/runtime/native/quickjs_jni.c at d49916a77fc5d5df8939180f0e39a7c55dc14632;
 * the only native boundary is a bounded string RPC into the shared dispatcher.
 * No JSValue crosses runtime ownership. No std/os/module loader or JNI. */
#define PILOT_ORIGIN "http://127.0.0.1:4189"
#define PILOT_SRC_LIMIT (256u*1024u)
#define PILOT_BOOT_LIMIT (384u*1024u)
#define PILOT_RPC_LIMIT (16u*1024u)
#define PILOT_RESPONSE_LIMIT (64u*1024u)
#define PILOT_MEMORY_LIMIT (16u*1024u*1024u)
#define PILOT_STACK_LIMIT (512u*1024u)
#define PILOT_JOB_LIMIT 10000u
#define PILOT_EVAL_LIMIT 1024u
#define PILOT_PAGE_RPC_LIMIT 32768u

typedef struct {
    Host *host;
    GThread *owner;
    JSRuntime *runtime;
    JSContext *context;
    JSValue dispatch;
    const char *document_url;
    char *document_origin;
    GHashTable *external_scripts; /* approved source URL -> exact bytes SHA256 */
    gboolean ordinary_local,remote_mode;
    gint64 deadline;
    guint serial, evaluations, inline_evaluations, module_refusals, rpc_calls;
    guint64 request_bytes, response_bytes, eval_us;
    gboolean enabled, evidence, active, bootstrap_done, closed, interrupted, dispose_requested;
} LinuxGuestPilot;

static gint pilot_serial_counter;
/* Mixed-language fixture has one admission contract: both build/runtime
 * gates are mandatory, rather than allowing a partial language grant. */
#define POLYGLOT_FIXTURE PILOT_ORIGIN "/aurora-js1d-linux/polyglot.html"
#define EXTERNAL_POLYGLOT_FIXTURE PILOT_ORIGIN "/aurora-js1d-linux/external.html"
#define EXTERNAL_JS PILOT_ORIGIN "/aurora-js1d-linux/ext-js.js"
#define EXTERNAL_LUA PILOT_ORIGIN "/aurora-js1d-linux/ext-lua.lua"
/* First ordinary-content qualification is intentionally limited to literal
 * loopback HTTP(S), separate from the reserved pinned test origins. This is
 * not a persistent setting or permission for arbitrary remote execution. */
static char* linux_ordinary_local_origin(const char*url){
#if defined(AURORA_ENABLE_JS1D_PILOT) && defined(AURORA_ENABLE_LUA_PILOT)
    if(!network_url(url))return NULL;
    GUri*u=g_uri_parse(url,G_URI_FLAGS_ENCODED,NULL);if(!u)return NULL;
    const char*host=g_uri_get_host(u),*scheme=g_uri_get_scheme(u);int port=g_uri_get_port(u);
    char*result=NULL;
    if(host&&!strcmp(host,"127.0.0.1")&&scheme&&port>=1024&&port<=65535&&port!=4189&&port!=4191&&(!g_ascii_strcasecmp(scheme,"http")||!g_ascii_strcasecmp(scheme,"https")))
        result=g_strdup_printf("%s://127.0.0.1:%d",!g_ascii_strcasecmp(scheme,"https")?"https":"http",port);
    g_uri_unref(u);return result;
#else
    (void)url;return NULL;
#endif
}
/* A separate canonical origin policy for the eventual ordinary HTTPS mode.
 * It does not grant execution: admission still requires a confirmed document,
 * valid TLS, matching bytes, a bounded source inventory and a native approval.
 * HTTP remains limited to the separately validated literal loopback pilot. */
static char* linux_ordinary_https_origin(const char*url){
#if defined(AURORA_ENABLE_JS1D_PILOT) && defined(AURORA_ENABLE_LUA_PILOT)
    if(!network_url(url)||strchr(url,'\\'))return NULL;
    GUri*u=g_uri_parse(url,G_URI_FLAGS_ENCODED,NULL);if(!u)return NULL;
    const char*host=g_uri_get_host(u),*scheme=g_uri_get_scheme(u);
    int port=g_uri_get_port(u);char*result=NULL;
    if(!host||!scheme||g_ascii_strcasecmp(scheme,"https")||port==0||port>65535||strchr(host,'%')||strchr(host,':')||g_hostname_is_ip_address(host))goto done;
    /* Require an ASCII DNS authority, removing ambiguities between the native
     * URI parser and the guest URL implementation. Internationalized names
     * can use the canonical A-label supplied by the browser's URL parser. */
    if(strlen(host)>253||!strchr(host,'.')||host[strlen(host)-1]=='.')goto done;
    char**labels=g_strsplit(host,".",-1);
    gboolean valid=TRUE;
    for(guint i=0;labels[i];i++){
        const char*l=labels[i];gsize n=strlen(l);
        if(!n||n>63||!g_ascii_isalnum(l[0])||!g_ascii_isalnum(l[n-1])){valid=FALSE;break;}
        for(gsize j=0;j<n;j++)if(!g_ascii_isalnum(l[j])&&l[j]!='-'){valid=FALSE;break;}
        if(!valid)break;
    }
    g_strfreev(labels);
    if(valid){char*lower=g_ascii_strdown(host,-1);result=port<0||port==443?g_strdup_printf("https://%s",lower):g_strdup_printf("https://%s:%d",lower,port);g_free(lower);}
done:
    g_uri_unref(u);return result;
#else
    (void)url;return NULL;
#endif
}
static gboolean linux_polyglot_url(const char *url) {
#if defined(AURORA_ENABLE_JS1D_PILOT) && defined(AURORA_ENABLE_LUA_PILOT)
    return url&&(!strcmp(url,POLYGLOT_FIXTURE)||!strcmp(url,EXTERNAL_POLYGLOT_FIXTURE));
#else
    (void)url;return FALSE;
#endif
}
static gboolean linux_pilot_url(const char *url) {
    if(linux_polyglot_url(url))return TRUE;
#ifdef AURORA_ENABLE_JS1D_PILOT
    if(!url)return FALSE;
    const char *fixtures[]={
        PILOT_ORIGIN "/aurora-js1d-linux/first.html",
        PILOT_ORIGIN "/aurora-js1d-linux/other.html",
        PILOT_ORIGIN "/aurora-js1d-linux/replacement.html",
        PILOT_ORIGIN "/aurora-js1d-linux/limit.html",
        PILOT_ORIGIN "/aurora-js1d-linux/rejected-module.html"
    };
    for(gsize i=0;i<G_N_ELEMENTS(fixtures);i++)if(!strcmp(url,fixtures[i]))return TRUE;
#else
    (void)url;
#endif
    return FALSE;
}
/* Existing automated harnesses must still explicitly select both flags. */
static gboolean linux_pilot_requested(const char *url) {
    if(!linux_pilot_url(url)||g_strcmp0(g_getenv("AURORA_LINUX_JS1D_PILOT"),"1"))return FALSE;
    return !linux_polyglot_url(url)||!g_strcmp0(g_getenv("AURORA_LINUX_LUA_PILOT"),"1");
}
static gboolean pilot_cancelled(LinuxGuestPilot*p){
    return !p||!p->enabled||p->closed||p->dispose_requested||
        g_get_monotonic_time()>=p->deadline||cancelled(p->host);
}
static int pilot_interrupt(JSContext*ctx,void*opaque){
    (void)ctx;LinuxGuestPilot*p=opaque;
    if(pilot_cancelled(p)){p->interrupted=TRUE;return 1;}return 0;
}
static void pilot_clear_exception(JSContext*c){JSValue e=JS_GetException(c);JS_FreeValue(c,e);}
static JSValue pilot_error_result(JSContext*c,const char*message){
    JSValue out=JS_NewObject(c);
    if(JS_IsException(out))return out;
    if(JS_DefinePropertyValueStr(c,out,"__auroraGuestError",JS_NewString(c,message),JS_PROP_CONFIGURABLE)<0){
        JS_FreeValue(c,out);return JS_EXCEPTION;
    }
    return out;
}
static void pilot_destroy_runtime(LinuxGuestPilot*p){
    if(p->active){p->dispose_requested=TRUE;return;}
    if(p->runtime){
        if(p->context)JS_FreeContext(p->context);
        JS_FreeRuntime(p->runtime);
        p->context=NULL;p->runtime=NULL;
        if(p->evidence){g_print("JS1D_LINUX_DESTROY id=%u evals=%u rpc=%u request_bytes=%"G_GUINT64_FORMAT" response_bytes=%"G_GUINT64_FORMAT" eval_us=%"G_GUINT64_FORMAT"\n",p->serial,p->evaluations,p->rpc_calls,p->request_bytes,p->response_bytes,p->eval_us);fflush(stdout);}
    }
    p->closed=TRUE;
}
static JSValue pilot_rpc(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){
    (void)self;
    LinuxGuestPilot*p=JS_GetContextOpaque(c);
    if(!p||p->context!=c||p->owner!=g_thread_self()||!p->active||pilot_cancelled(p))
        return JS_ThrowInternalError(c,"Linux guest RPC is unavailable");
    if(++p->rpc_calls>PILOT_PAGE_RPC_LIMIT){p->interrupted=TRUE;return JS_ThrowRangeError(c,"Linux guest page RPC budget exceeded");}
    if(argc!=1||!JS_IsString(argv[0]))return JS_ThrowTypeError(c,"Guest RPC expects one JSON string");
    size_t n=0;const char*bytes=JS_ToCStringLen2(c,&n,argv[0],0);
    if(!bytes)return JS_EXCEPTION;
    if(!n||n>PILOT_RPC_LIMIT){JS_FreeCString(c,bytes);return JS_ThrowRangeError(c,"Guest RPC request exceeds limit");}
    p->request_bytes+=n;
    JSContext*h=p->host->ctx;
    JSValue request=JS_NewStringLen(h,bytes,n);JS_FreeCString(c,bytes);
    if(JS_IsException(request)){pilot_clear_exception(h);return JS_ThrowInternalError(c,"Guest RPC request copy failed");}
    /* A reentrant host geometry/layout operation is bound by both the original
     * host task and the active guest deadline, never a longer deadline. */
    gint64 original=p->host->deadline;p->host->deadline=MIN(original,p->deadline);
    JSValue response=JS_Call(h,p->dispatch,JS_UNDEFINED,1,&request);
    p->host->deadline=original;JS_FreeValue(h,request);
    if(JS_IsException(response)){pilot_clear_exception(h);return JS_ThrowInternalError(c,"Guest RPC host dispatch failed");}
    if(pilot_cancelled(p)){p->interrupted=TRUE;JS_FreeValue(h,response);return JS_ThrowInternalError(c,"Guest RPC deadline exceeded");}
    if(!JS_IsString(response)){JS_FreeValue(h,response);return JS_ThrowTypeError(c,"Guest RPC response is not a string");}
    size_t m=0;const char*out=JS_ToCStringLen2(h,&m,response,0);JS_FreeValue(h,response);
    if(!out){pilot_clear_exception(h);return JS_ThrowInternalError(c,"Guest RPC response copy failed");}
    if(m>PILOT_RESPONSE_LIMIT){JS_FreeCString(h,out);return JS_ThrowRangeError(c,"Guest RPC response exceeds limit");}
    p->response_bytes+=m;
    JSValue result=JS_NewStringLen(c,out,m);JS_FreeCString(h,out);return result;
}
static gboolean pilot_create_runtime(LinuxGuestPilot*p){
    if(p->runtime||p->closed||!JS_IsFunction(p->host->ctx,p->dispatch))return FALSE;
    p->serial=(guint)g_atomic_int_add(&pilot_serial_counter,1)+1;
    p->runtime=JS_NewRuntime();if(!p->runtime)return FALSE;
    JS_SetMemoryLimit(p->runtime,PILOT_MEMORY_LIMIT);JS_SetMaxStackSize(p->runtime,PILOT_STACK_LIMIT);
    JS_SetInterruptHandler(p->runtime,pilot_interrupt,p);
    p->context=JS_NewContext(p->runtime);
    if(!p->context){pilot_destroy_runtime(p);return FALSE;}
    JS_SetContextOpaque(p->context,p);
    /* Deliberately leave module loader/dynamic-import host callbacks absent. */
    JSValue global=JS_GetGlobalObject(p->context);
    JSValue rpc=JS_NewCFunction(p->context,pilot_rpc,"__auroraGuestRpc",1);
    if(JS_IsException(global)||JS_IsException(rpc)){
        pilot_clear_exception(p->context);JS_FreeValue(p->context,global);JS_FreeValue(p->context,rpc);
        pilot_destroy_runtime(p);return FALSE;
    }
    int status=JS_DefinePropertyValueStr(p->context,global,"__auroraGuestRpc",rpc,JS_PROP_CONFIGURABLE|JS_PROP_WRITABLE);
    JS_FreeValue(p->context,global);
    if(status<0){pilot_clear_exception(p->context);pilot_destroy_runtime(p);return FALSE;}
    if(p->evidence){g_print("JS1D_LINUX_CREATE id=%u memory_limit=%u stack_limit=%u\n",p->serial,PILOT_MEMORY_LIMIT,PILOT_STACK_LIMIT);fflush(stdout);}
    return TRUE;
}
static JSValue pilot_eval(LinuxGuestPilot*p,JSContext*c,int argc,JSValueConst*argv){
    if(!p->enabled||p->owner!=g_thread_self()||p->host->ctx!=c||p->closed||p->active||cancelled(p->host))
        return pilot_error_result(c,"Isolated Linux guest unavailable");
    if(argc!=4||!JS_IsString(argv[0])||!JS_IsString(argv[1])||!JS_IsBool(argv[2])||!JS_IsString(argv[3]))
        return pilot_error_result(c,"Invalid isolated Linux guest arguments");
    if(JS_ToBool(c,argv[2])>0){p->module_refusals++;return pilot_error_result(c,"Linux pilot modules are unavailable");}
    size_t n=0,f=0,o=0;
    const char*src=JS_ToCStringLen2(c,&n,argv[0],0);
    const char*filename=JS_ToCStringLen2(c,&f,argv[1],0);
    const char*origin=JS_ToCStringLen2(c,&o,argv[3],0);
    JSValue reply=JS_UNDEFINED;
    const char*error=NULL;
    if(!src||!filename||!origin){pilot_clear_exception(c);error="Guest argument conversion failed";goto cleanup;}
    const char*expected_origin=p->ordinary_local?p->document_origin:PILOT_ORIGIN;
    if(!expected_origin||!f||f>2048||memchr(filename,0,f)||o!=strlen(expected_origin)||memcmp(origin,expected_origin,o)){
        error="Invalid Linux pilot origin or filename";goto cleanup;
    }
    gboolean bootstrap=!strcmp(filename,"<aurora-android-bootstrap>");
    gboolean callback=!strcmp(filename,"<aurora-event>")||!strcmp(filename,"<timer>");
    gboolean external_ok=!p->ordinary_local&&!strcmp(p->document_url,EXTERNAL_POLYGLOT_FIXTURE)&&!strcmp(filename,EXTERNAL_JS);
    if(p->ordinary_local&&!bootstrap&&!callback&&p->external_scripts){
        const char*expected=g_hash_table_lookup(p->external_scripts,filename);
        if(expected&&n<=16u*1024u){
            char*digest=g_compute_checksum_for_data(G_CHECKSUM_SHA256,(const guchar*)src,n);
            external_ok=!g_strcmp0(expected,digest);g_free(digest);
        }
    }
    if((!p->bootstrap_done&&!bootstrap)||(p->bootstrap_done&&bootstrap)||(!bootstrap&&!callback&&strcmp(filename,p->document_url)&&!external_ok)){
        error="Linux pilot accepts only its trusted bootstrap, inline fixture and bounded callbacks";goto cleanup;
    }
    if(n>(bootstrap?PILOT_BOOT_LIMIT:PILOT_SRC_LIMIT)){
        error="Linux guest script exceeds source limit";goto cleanup;
    }
    if(p->evaluations>=PILOT_EVAL_LIMIT){pilot_destroy_runtime(p);error="Linux guest document evaluation limit exceeded";goto cleanup;}
    gint64 started=g_get_monotonic_time();p->deadline=MIN(p->host->deadline,started+(bootstrap?2000000:250000));
    if(!p->runtime&&!pilot_create_runtime(p)){error="Linux guest runtime allocation failed";goto cleanup;}
    p->active=TRUE;p->interrupted=FALSE;p->dispose_requested=FALSE;
    p->evaluations++;if(!bootstrap&&!callback)p->inline_evaluations++;
    JSValue value=JS_Eval(p->context,src,n,filename,JS_EVAL_TYPE_GLOBAL);
    gboolean failed=JS_IsException(value);
    if(failed)pilot_clear_exception(p->context);
    JS_FreeValue(p->context,value);
    unsigned jobs=0;
    /* Preserve JS-1A exception checkpoint semantics: ordinary callback errors
     * do not cancel jobs already queued by that task. */
    while(JS_IsJobPending(p->runtime)&&jobs<PILOT_JOB_LIMIT&&!p->interrupted){
        if(pilot_cancelled(p)){p->interrupted=TRUE;break;}
        JSContext*job=NULL;int status=JS_ExecutePendingJob(p->runtime,&job);jobs++;
        if(status<0){failed=TRUE;if(job)pilot_clear_exception(job);else pilot_clear_exception(p->context);}
        if(!status)break;
    }
    gboolean pending=JS_IsJobPending(p->runtime);
    if(pilot_cancelled(p))p->interrupted=TRUE;
    gint64 elapsed=g_get_monotonic_time()-started;p->eval_us+=(guint64)MAX(elapsed,0);
    JSMemoryUsage usage;JS_ComputeMemoryUsage(p->runtime,&usage);
    gboolean fatal=p->interrupted||pending||p->dispose_requested||(bootstrap&&failed);
    if(p->evidence){
        g_print("JS1D_LINUX_EVAL id=%u kind=%s elapsed_us=%"G_GINT64_FORMAT" jobs=%u pending=%d result=%s used=%"G_GINT64_FORMAT" allocated=%"G_GINT64_FORMAT"\n",
            p->serial,bootstrap?"bootstrap":callback?(!strcmp(filename,"<timer>")?"timer":"event"):"inline",elapsed,jobs,pending,
            fatal?"fatal":failed?"exception":"ok",(gint64)usage.memory_used_size,(gint64)usage.malloc_size);fflush(stdout);
    }
    p->active=FALSE;
    if(fatal){
        error=p->interrupted?"Linux guest script exceeded execution budget":pending?"Linux guest exceeded pending-job limit":"Linux guest bootstrap or disposal failed";
        pilot_destroy_runtime(p);
    }else if(failed)error="Linux guest script threw an exception";
    else if(bootstrap)p->bootstrap_done=TRUE;
cleanup:
    if(src)JS_FreeCString(c,src);if(filename)JS_FreeCString(c,filename);if(origin)JS_FreeCString(c,origin);
    if(error)reply=pilot_error_result(c,error);
    return reply;
}
