/* Privileged Linux update check. No guest JS, cookies, proxy environment,
 * redirect handling, automatic installation or automatic execution. */
#include "version.h"
#define UPDATE_MANIFEST_LIMIT (32u*1024u)
#define UPDATE_ARCHIVE_LIMIT (50LL*1024*1024)
#define UPDATE_NOTES_LIMIT 768u

typedef enum { UPDATE_UNCHECKED, UPDATE_CHECKING, UPDATE_NEW, UPDATE_CURRENT,
    UPDATE_OLDER, UPDATE_INVALID, UPDATE_OFFLINE, UPDATE_CANCELLED, UPDATE_MANAGING, UPDATE_INSTALLING, UPDATE_INSTALLED, UPDATE_MANAGED_ERROR } UpdateDisposition;
typedef struct {
    gint64 code,size;
    char *name,*url,*sha256,*source,*notes;
} UpdateManifest;
typedef struct DesktopIntegration DesktopIntegration;
typedef enum { OP_CHECK, OP_BOOTSTRAP, OP_INSTALL, OP_ROLLBACK } UpdateOperation;
typedef struct {
    GtkWidget *button,*popover,*summary,*details,*digest,*link,*check,*cancel,*manage,*install,*restart,*rollback,*progress,*managed_label,*desktop_button,*settings_stack,*preferences,*updates_tab,*back,*title,*actions,*outer,*appearance_scroll,*updates_scroll;
    DesktopIntegration*desktop;
    GThread *worker;
    guint auto_source,popup_source,progress_source,reveal_source;
    void (*reveal)(gpointer); void (*dismiss)(gpointer); void (*sidebar)(gpointer); gpointer reveal_data;
    void (*settings_probe)(gpointer); gpointer settings_data;
    gint cancelled,progress_value;
    gboolean busy,closing,evidence,automatic,restart_pending;
    char *origin,*feed,*ca,*bundle,*root,*initial,*evidence_path;
    UpdateDisposition state;
    UpdateManifest *manifest;
    char *reason;
} LinuxUpdater;
typedef struct {
    LinuxUpdater *updater;
    UpdateDisposition disposition;
    UpdateManifest *manifest;
    char *reason;
    gboolean manual,committed;
    UpdateOperation operation;
    gint64 elapsed_ms;
} UpdateResult;
typedef struct { LinuxUpdater *owner; GByteArray *body; gboolean too_large; } UpdateTransfer;

static void update_manifest_free(UpdateManifest*m){
    if(!m)return;
    g_free(m->name);g_free(m->url);g_free(m->sha256);g_free(m->source);g_free(m->notes);g_free(m);
}
static void update_result_free(gpointer opaque){
    UpdateResult*r=opaque;update_manifest_free(r->manifest);g_free(r->reason);g_free(r);
}
static const char* update_state_name(UpdateDisposition s){
    static const char* names[]={"unchecked","checking","new","current","older","invalid","offline","cancelled","managing","installing","installed","managed-error"};
    return names[s];
}
static gboolean update_hex(const char*s,gsize len){
    if(!s||strlen(s)!=len)return FALSE;
    gboolean nonzero=FALSE;for(gsize i=0;i<len;i++){if(!g_ascii_isdigit(s[i])&&(s[i]<'a'||s[i]>'f'))return FALSE;if(s[i]!='0')nonzero=TRUE;}
    return nonzero;
}
static gboolean update_safe_notes(const char*s){
    if(!s||strlen(s)>UPDATE_NOTES_LIMIT||!g_utf8_validate(s,-1,NULL))return FALSE;
    for(const char*p=s;*p;p=g_utf8_next_char(p)){
        gunichar c=g_utf8_get_char(p);
        if((g_unichar_iscntrl(c)&&c!='\n'&&c!='\t')||(c>=0x202a&&c<=0x202e)||(c>=0x2066&&c<=0x2069))return FALSE;
    }
    return TRUE;
}
static gboolean update_version_name(const char*s){
    if(!s||!*s||strlen(s)>32)return FALSE;
    unsigned dots=0;gboolean digit=FALSE;
    for(const char*p=s;*p;p++){
        if(g_ascii_isdigit(*p)){digit=TRUE;continue;}
        if(*p!='.'||!digit||dots>=2)return FALSE;
        dots++;digit=FALSE;
    }
    return digit&&dots==2;
}
#include "managed_update.h"
#include "desktop_integration.h"
static gboolean update_popup_bounds(gpointer opaque);
/* Strict, flat schema lexical gate. Older JSON-GLib versions accept comments
 * or duplicate keys; scan this deliberately tiny format before asking the
 * established JSON parser to decode its scalar values. No nested allocation,
 * non-JSON escapes, escaped field names, comments or trailing data. */
static void update_skip(const guint8**p,const guint8*end){
    while(*p<end&&(**p==' '||**p=='\t'||**p=='\r'||**p=='\n'))(*p)++;
}
static gboolean update_string_token(const guint8**p,const guint8*end,gboolean key){
    if(*p>=end||*(*p)++!='"')return FALSE;
    while(*p<end){
        guint8 c=*(*p)++;
        if(c=='"')return TRUE;if(c<0x20)return FALSE;
        if(c=='\\'){
            if(key||*p>=end)return FALSE;c=*(*p)++;
            if(c=='u'){
                if((gsize)(end-*p)<4)return FALSE;
                unsigned v=0;for(int i=0;i<4;i++){int n=g_ascii_xdigit_value((*p)[i]);if(n<0)return FALSE;v=v*16+(unsigned)n;}
                if(!v)return FALSE;*p+=4; /* Embedded NUL must never truncate a URL or hash. */
            }else if(!strchr("\"\\/bfnrt",c))return FALSE;
        }
    }
    return FALSE;
}
static gboolean update_flat_json(const guint8*data,gsize n){
    if(!data||!n||n>UPDATE_MANIFEST_LIMIT||!g_utf8_validate((const char*)data,n,NULL))return FALSE;
    const guint8*p=data,*end=data+n;GHashTable*seen=g_hash_table_new_full(g_str_hash,g_str_equal,g_free,NULL);
    gboolean valid=FALSE;unsigned count=0;
    update_skip(&p,end);if(p==end||*p++!='{')goto done;
    while(TRUE){
        update_skip(&p,end);if(p==end||*p!='"'||count>=10)goto done;
        const guint8*start=p+1;
        if(!update_string_token(&p,end,TRUE))goto done;
        char*key=g_strndup((const char*)start,p-start-1);
        if(g_hash_table_contains(seen,key)){g_free(key);goto done;}g_hash_table_add(seen,key);count++;
        update_skip(&p,end);if(p==end||*p++!=':')goto done;update_skip(&p,end);if(p==end)goto done;
        if(*p=='"'){if(!update_string_token(&p,end,FALSE))goto done;}
        else{
            if(!g_ascii_isdigit(*p))goto done;
            if(*p=='0'){p++;if(p<end&&g_ascii_isdigit(*p))goto done;}
            else {unsigned digits=0;do{p++;if(++digits>10)goto done;}while(p<end&&g_ascii_isdigit(*p));}
        }
        update_skip(&p,end);if(p==end)goto done;
        if(*p=='}'){p++;update_skip(&p,end);valid=count==10&&p==end;goto done;}
        if(*p++!=',')goto done;
    }
done:g_hash_table_unref(seen);return valid;
}
static const char* update_json_string(JsonObject*o,const char*key){
    JsonNode*n=json_object_get_member(o,key);
    return n&&JSON_NODE_HOLDS_VALUE(n)&&json_node_get_value_type(n)==G_TYPE_STRING?json_node_get_string(n):NULL;
}
static gboolean update_json_integer(JsonObject*o,const char*key,gint64*out){
    JsonNode*n=json_object_get_member(o,key);
    if(!n||!JSON_NODE_HOLDS_VALUE(n)||json_node_get_value_type(n)!=G_TYPE_INT64)return FALSE;
    *out=json_node_get_int(n);return TRUE;
}
static UpdateManifest* update_parse_manifest(const guint8*data,gsize len,const char*origin){
    if(!update_flat_json(data,len))return NULL;
    JsonParser*parser=json_parser_new();UpdateManifest*m=NULL;
    if(!json_parser_load_from_data(parser,(const char*)data,len,NULL)||!JSON_NODE_HOLDS_OBJECT(json_parser_get_root(parser)))goto done;
    JsonObject*o=json_node_get_object(json_parser_get_root(parser));
    gint64 schema=0,code=0,size=0;
    if(json_object_get_size(o)!=10||!update_json_integer(o,"schema",&schema)||schema!=1||
        !update_json_integer(o,"versionCode",&code)||code<1||code>G_MAXINT32||
        !update_json_integer(o,"size",&size)||size<1||size>UPDATE_ARCHIVE_LIMIT)goto done;
    const char*platform=update_json_string(o,"platform"),*arch=update_json_string(o,"arch"),
        *name=update_json_string(o,"versionName"),*sha=update_json_string(o,"sha256"),
        *source=update_json_string(o,"sourceRevision"),*url=update_json_string(o,"url"),*notes=update_json_string(o,"notes");
    if(g_strcmp0(platform,"linux")||g_strcmp0(arch,AURORA_LINUX_ARCH)||!update_version_name(name)||
       !update_hex(sha,64)||!update_hex(source,40)||!url||!update_safe_notes(notes))goto done;
    char*expected=g_strdup_printf("%s%s%"G_GINT64_FORMAT".tar.gz",origin,AURORA_LINUX_ARCHIVE_PREFIX,code);
    gboolean trusted=!strcmp(url,expected);g_free(expected);if(!trusted)goto done;
    m=g_new0(UpdateManifest,1);m->code=code;m->size=size;m->name=g_strdup(name);m->sha256=g_strdup(sha);
    m->source=g_strdup(source);m->url=g_strdup(url);m->notes=g_strdup(notes);
done:g_object_unref(parser);return m;
}
static size_t update_write(char*p,size_t size,size_t members,void*opaque){
    UpdateTransfer*t=opaque;if(size&&members>G_MAXSIZE/size)return 0;gsize n=size*members;
    if(n>UPDATE_MANIFEST_LIMIT-t->body->len){t->too_large=TRUE;return 0;}
    if(g_atomic_int_get(&t->owner->cancelled))return 0;
    g_byte_array_append(t->body,(const guint8*)p,(guint)n);return n;
}
static int update_progress(void*opaque,curl_off_t a,curl_off_t b,curl_off_t c,curl_off_t d){
    (void)a;(void)b;(void)c;(void)d;
    return g_atomic_int_get(&((LinuxUpdater*)opaque)->cancelled)!=0;
}
static void update_fetch(UpdateResult*r){
    LinuxUpdater*u=r->updater;
    if(strcmp(AURORA_LINUX_ARCH,"x86_64")){r->disposition=UPDATE_INVALID;r->reason=g_strdup("Arquitectura no admitida por el actualizador.");return;}
    CURL*c=curl_easy_init();if(!c){r->disposition=UPDATE_OFFLINE;r->reason=g_strdup("No se pudo iniciar la conexión.");return;}
    UpdateTransfer t={u,g_byte_array_new(),FALSE};
    curl_easy_setopt(c,CURLOPT_URL,u->feed);curl_easy_setopt(c,CURLOPT_PROTOCOLS_STR,"https");
    curl_easy_setopt(c,CURLOPT_FOLLOWLOCATION,0L);curl_easy_setopt(c,CURLOPT_SSL_VERIFYPEER,1L);curl_easy_setopt(c,CURLOPT_SSL_VERIFYHOST,2L);
    curl_easy_setopt(c,CURLOPT_PROXY,"");curl_easy_setopt(c,CURLOPT_NOSIGNAL,1L);curl_easy_setopt(c,CURLOPT_NETRC,CURL_NETRC_IGNORED);
    curl_easy_setopt(c,CURLOPT_CONNECTTIMEOUT_MS,2000L);curl_easy_setopt(c,CURLOPT_TIMEOUT_MS,5000L);
    curl_easy_setopt(c,CURLOPT_MAXFILESIZE_LARGE,(curl_off_t)UPDATE_MANIFEST_LIMIT);
    curl_easy_setopt(c,CURLOPT_USERAGENT,"Aurora-Linux-Updater");
    curl_easy_setopt(c,CURLOPT_ACCEPT_ENCODING,"");curl_easy_setopt(c,CURLOPT_WRITEFUNCTION,update_write);curl_easy_setopt(c,CURLOPT_WRITEDATA,&t);
    curl_easy_setopt(c,CURLOPT_NOPROGRESS,0L);curl_easy_setopt(c,CURLOPT_XFERINFOFUNCTION,update_progress);curl_easy_setopt(c,CURLOPT_XFERINFODATA,u);
#ifdef AURORA_UPDATE_TESTING
    if(u->ca)curl_easy_setopt(c,CURLOPT_CAINFO,u->ca);
#endif
    CURLcode code=curl_easy_perform(c);long status=0;char*mime=NULL;
    curl_easy_getinfo(c,CURLINFO_RESPONSE_CODE,&status);curl_easy_getinfo(c,CURLINFO_CONTENT_TYPE,&mime);
    if(u->progress_source){g_source_remove(u->progress_source);u->progress_source=0;}
    if(r->committed)u->restart_pending=TRUE;
    if(!r->committed&&g_atomic_int_get(&u->cancelled)){r->disposition=UPDATE_CANCELLED;r->reason=g_strdup("Comprobación cancelada.");}
    else if(t.too_large||code==CURLE_FILESIZE_EXCEEDED){r->disposition=UPDATE_INVALID;r->reason=g_strdup("Manifiesto demasiado grande.");}
    else if(code!=CURLE_OK){r->disposition=UPDATE_OFFLINE;r->reason=g_strdup_printf("No se pudo conectar de forma segura (%s).",curl_easy_strerror(code));}
    else if(status>=300&&status<400){r->disposition=UPDATE_INVALID;r->reason=g_strdup("Redirección del manifiesto rechazada.");}
    else if(status!=200){r->disposition=UPDATE_OFFLINE;r->reason=g_strdup_printf("El servidor de versiones no está disponible (HTTP %ld).",status);}
    else if(!mime_type_is(mime,"application/json")){r->disposition=UPDATE_INVALID;r->reason=g_strdup("Tipo de manifiesto incorrecto.");}
    else{
        r->manifest=update_parse_manifest(t.body->data,t.body->len,u->origin);
        if(!r->manifest){r->disposition=UPDATE_INVALID;r->reason=g_strdup("Manifiesto de actualización inválido.");}
        else if(r->manifest->code>AURORA_LINUX_VERSION_CODE)r->disposition=UPDATE_NEW;
        else if(r->manifest->code==AURORA_LINUX_VERSION_CODE)r->disposition=UPDATE_CURRENT;
        else r->disposition=UPDATE_OLDER;
    }
    curl_easy_cleanup(c);g_byte_array_unref(t.body);
}
static void update_render(LinuxUpdater*u){
    gint64 previous=0,current=managed_active(u->root,&previous);
    gboolean running=current==AURORA_LINUX_VERSION_CODE&&managed_running_path(u->root,u->bundle,current);
    gboolean pending=u->restart_pending||(current>0&&!running);
    gtk_widget_set_visible(u->manage,!running&&!pending&&!u->busy);
    gtk_widget_set_visible(u->install,running&&!u->busy&&u->state==UPDATE_NEW&&!pending);
    gtk_widget_set_visible(u->restart,pending&&!u->busy);
    gtk_widget_set_visible(u->rollback,running&&previous>0&&previous!=current&&!u->busy&&!pending);
    gtk_widget_set_visible(u->desktop_button,running&&!u->busy&&!pending);
    gtk_widget_set_visible(u->progress,u->busy&&(u->state==UPDATE_MANAGING||u->state==UPDATE_INSTALLING));
    gtk_label_set_text(GTK_LABEL(u->managed_label),running?"Instalación administrada (sin sudo).":pending?"Versión preparada. Reinicia para usarla.":"Activa la instalación personal una sola vez para actualizar desde Aurora.");
    const char*summary="Comprobar si hay una versión nueva.";
    char*detail=NULL,*caption=NULL;
    gtk_widget_remove_css_class(u->button,"update-available");
    gtk_widget_set_visible(u->link,FALSE);gtk_widget_set_visible(u->digest,FALSE);
    gtk_link_button_set_uri(GTK_LINK_BUTTON(u->link),"https://leonisaurov.github.io/");
    switch(u->state){
    case UPDATE_CHECKING:summary="Buscando actualizaciones…";break;
    case UPDATE_NEW:
        summary="Nueva versión de Aurora para Linux";
        caption=g_strdup_printf("Nueva %s",u->manifest->name);
        gtk_widget_add_css_class(u->button,"update-available");
        detail=g_strdup_printf("Disponible: %s (código %"G_GINT64_FORMAT") · %.2f MiB\nFuente: %s\n%s\n\nInstala solo con tu autorización. El cambio se usa cuando reinicies Aurora.",
            u->manifest->name,u->manifest->code,u->manifest->size/(1024.0*1024.0),u->manifest->source,u->manifest->notes);
        char*hash=g_strdup_printf("SHA-256 publicado (verifica el archivo antes de usarlo):\n%s",u->manifest->sha256);
        gtk_label_set_text(GTK_LABEL(u->digest),hash);g_free(hash);gtk_widget_set_visible(u->digest,TRUE);
        gtk_link_button_set_uri(GTK_LINK_BUTTON(u->link),u->manifest->url);gtk_widget_set_visible(u->link,TRUE);break;
    case UPDATE_CURRENT:summary="No hay una versión más reciente.";break;
    case UPDATE_OLDER:summary="El canal ofrece una versión anterior. No se permite bajar de versión.";break;
    case UPDATE_INVALID:summary=u->reason?u->reason:"Manifiesto de actualización inválido.";break;
    case UPDATE_OFFLINE:summary=u->reason?u->reason:"No se pudo comprobar la versión.";break;
    case UPDATE_CANCELLED:summary="Operación cancelada.";break;
    case UPDATE_MANAGING:summary="Preparando instalación personal…";break;
    case UPDATE_INSTALLING:summary="Descargando y verificando la actualización…";break;
    case UPDATE_INSTALLED:summary="Versión preparada. Reiniciar Aurora.";break;
    case UPDATE_MANAGED_ERROR:summary=u->reason?u->reason:"No se activó ninguna actualización.";break;
    default:if(!u->automatic)summary="Comprobación automática desactivada. Puedes buscar manualmente.";break;
    }
    gtk_label_set_text(GTK_LABEL(u->summary),summary);
    char*settings_caption=g_strdup_printf("Configuración · Versiones · %s",caption?caption:summary);gtk_widget_set_tooltip_text(u->button,settings_caption);
    gtk_accessible_update_property(GTK_ACCESSIBLE(u->button),GTK_ACCESSIBLE_PROPERTY_LABEL,settings_caption,-1);g_free(settings_caption);
    gtk_label_set_text(GTK_LABEL(u->details),detail?detail:"");
    gtk_widget_set_visible(u->details,detail!=NULL);
    gboolean updates=gtk_stack_get_visible_child_name(GTK_STACK(u->settings_stack))&&strcmp(gtk_stack_get_visible_child_name(GTK_STACK(u->settings_stack)),"updates")==0;
    gtk_widget_set_sensitive(u->check,!u->busy&&!pending);gtk_widget_set_sensitive(u->cancel,u->busy);
    gtk_widget_set_visible(u->actions,updates);gtk_widget_set_visible(u->check,updates);gtk_widget_set_visible(u->cancel,updates&&u->busy);
    gtk_widget_set_visible(u->back,updates);gtk_label_set_text(GTK_LABEL(u->title),updates?"Actualizaciones":"Configuración");
    if(u->evidence){g_print("SETTINGS_ACTIONS page=%s check=%d cancel=%d close=0\n",updates?"updates":"appearance",gtk_widget_get_visible(u->check),gtk_widget_get_visible(u->cancel));fflush(stdout);}
    g_free(detail);g_free(caption);
    if(u->evidence&&gtk_widget_get_mapped(u->popover)){if(u->popup_source)g_source_remove(u->popup_source);u->popup_source=g_timeout_add(100,update_popup_bounds,u);}
}
/* GTK constrains native popups to the screen, not the browser window.
 * Keep the panel aligned inside the browser when practical and scroll the
 * content for smaller client surfaces rather than requesting a tall popup. */
static void update_composition_style(LinuxUpdater*u){
    GdkDisplay*d=gtk_widget_get_display(u->button);gboolean composited=d&&gdk_display_is_composited(d),rgba=d&&gdk_display_is_rgba(d),rounded=composited&&rgba;
    if(rounded){gtk_widget_remove_css_class(u->popover,"opaque-corners");gtk_widget_remove_css_class(u->outer,"opaque-corners");}
    else{gtk_widget_add_css_class(u->popover,"opaque-corners");gtk_widget_add_css_class(u->outer,"opaque-corners");}
    if(u->evidence){g_print("SETTINGS_COMPOSITION mode=%s composited=%d rgba=%d\n",rounded?"rounded":"opaque-square",composited,rgba);fflush(stdout);}
}
static void update_fit_popup(LinuxUpdater*u){
    update_composition_style(u);
    GtkRoot*root=gtk_widget_get_root(u->button);if(!GTK_IS_WIDGET(root))return;
    GtkWidget*window=GTK_WIDGET(root);graphene_rect_t anchor;
    if(!gtk_widget_compute_bounds(u->button,window,&anchor))return;
    int width=gtk_widget_get_width(window),height=gtk_widget_get_height(window);if(width<1||height<1)return;
    int content_width=CLAMP(width-28,220,278),limit=MAX(82,height-(int)(anchor.origin.y+anchor.size.height)-90);
    gtk_widget_set_size_request(u->appearance_scroll,content_width,-1);gtk_widget_set_size_request(u->updates_scroll,content_width,-1);
    gtk_scrolled_window_set_max_content_height(GTK_SCROLLED_WINDOW(u->appearance_scroll),limit);
    gtk_scrolled_window_set_max_content_height(GTK_SCROLLED_WINDOW(u->updates_scroll),limit);
    int natural=0;gtk_widget_measure(u->outer,GTK_ORIENTATION_HORIZONTAL,-1,NULL,&natural,NULL,NULL);
    double half=MAX(natural,content_width+18)/2.0,center=anchor.origin.x+anchor.size.width/2.0;
    double target=width>2*half+12?CLAMP(center,half+6,width-half-6):width/2.0;
    gtk_popover_set_offset(GTK_POPOVER(u->popover),(int)(target-center),0);
}
static gboolean update_reveal_popup(gpointer opaque){LinuxUpdater*u=opaque;u->reveal_source=0;if(!u->closing){update_fit_popup(u);gtk_menu_button_popup(GTK_MENU_BUTTON(u->button));}return G_SOURCE_REMOVE;}
static void update_show_popup(LinuxUpdater*u,gboolean passive){
    if(u->closing)return;gtk_popover_set_autohide(GTK_POPOVER(u->popover),!passive);gtk_stack_set_visible_child_name(GTK_STACK(u->settings_stack),"updates");update_render(u);if(u->reveal){u->reveal(u->reveal_data);if(u->reveal_source)g_source_remove(u->reveal_source);u->reveal_source=g_timeout_add(220,update_reveal_popup,u);}
    else {update_fit_popup(u);gtk_menu_button_popup(GTK_MENU_BUTTON(u->button));}
}
static gboolean update_publish(gpointer opaque){
    UpdateResult*r=opaque;LinuxUpdater*u=r->updater;
    if(u->closing)return G_SOURCE_REMOVE;
    if(u->worker){g_thread_join(u->worker);u->worker=NULL;}
    u->busy=FALSE;
    if(g_atomic_int_get(&u->cancelled)){r->disposition=UPDATE_CANCELLED;g_clear_pointer(&r->manifest,update_manifest_free);}
    update_manifest_free(u->manifest);u->manifest=g_steal_pointer(&r->manifest);g_free(u->reason);u->reason=g_steal_pointer(&r->reason);
    u->state=r->disposition;update_render(u);
    if(u->evidence){g_print("UPDATE_RESULT state=%s code=%"G_GINT64_FORMAT" elapsed=%lld link=%d source=%s\n",
        update_state_name(u->state),u->manifest?u->manifest->code:0,(long long)r->elapsed_ms,
        gtk_widget_get_visible(u->link),u->manifest?u->manifest->source:"-");
        if(u->state==UPDATE_NEW)g_print("UPDATE_LINK uri=%s sha256=%s size=%"G_GINT64_FORMAT"\n",gtk_link_button_get_uri(GTK_LINK_BUTTON(u->link)),u->manifest->sha256,u->manifest->size);
        fflush(stdout);}
    if(u->state==UPDATE_NEW&&!gtk_widget_get_mapped(u->popover))update_show_popup(u,!r->manual); /* automatic notice non-modal, explicit settings modal */
    return G_SOURCE_REMOVE;
}
static gpointer update_worker(gpointer opaque){
    UpdateResult*r=opaque;gint64 start=g_get_monotonic_time();LinuxUpdater*u=r->updater;
    if(r->operation==OP_CHECK)update_fetch(r);
    else {
        gboolean ok=r->operation==OP_BOOTSTRAP?managed_bootstrap(u->root,u->bundle,&u->cancelled,&u->progress_value,&r->reason):
            r->operation==OP_INSTALL?managed_install(u->root,u->bundle,r->manifest,u->origin,u->ca,&u->cancelled,&u->progress_value,&r->reason):
            managed_rollback(u->root,&u->cancelled,&r->reason);
        r->committed=ok;r->disposition=ok?UPDATE_INSTALLED:UPDATE_MANAGED_ERROR;
        g_clear_pointer(&r->manifest,update_manifest_free);
    }
    r->elapsed_ms=(g_get_monotonic_time()-start)/1000;
    g_idle_add_full(G_PRIORITY_DEFAULT,update_publish,r,update_result_free);
    return NULL;
}
static void update_start(LinuxUpdater*u,gboolean manual){
    if(u->closing||u->restart_pending)return;
    /* GtkPopover cannot switch grab mode while a native popup surface is mapped. Dismiss the passive automatic notice before opening an explicit modal. */
    if(manual&&gtk_widget_get_mapped(u->popover)&&!gtk_popover_get_autohide(GTK_POPOVER(u->popover)))gtk_menu_button_popdown(GTK_MENU_BUTTON(u->button));
    if(u->busy){if(manual&&!gtk_widget_get_mapped(u->popover))update_show_popup(u,FALSE);return;}
    if(u->auto_source){g_source_remove(u->auto_source);u->auto_source=0;}
    u->busy=TRUE;u->state=UPDATE_CHECKING;g_atomic_int_set(&u->cancelled,0);
    update_manifest_free(u->manifest);u->manifest=NULL;g_clear_pointer(&u->reason,g_free);
    update_render(u);
    if(manual&&!gtk_widget_get_mapped(u->popover))update_show_popup(u,FALSE);
    if(u->evidence){g_print("UPDATE_STARTED mode=%s installed=%d\n",manual?"manual":"automatic",AURORA_LINUX_VERSION_CODE);fflush(stdout);}
    UpdateResult*r=g_new0(UpdateResult,1);r->updater=u;r->manual=manual;
    GError*thread_error=NULL;u->worker=g_thread_try_new("aurora-update-check",update_worker,r,&thread_error);
    if(!u->worker){update_result_free(r);g_clear_error(&thread_error);u->busy=FALSE;u->state=UPDATE_OFFLINE;u->reason=g_strdup("No se pudo iniciar la comprobación.");update_render(u);}

}
static gboolean update_managed_progress_tick(gpointer opaque){
    LinuxUpdater*u=opaque;if(u->closing||!u->busy){u->progress_source=0;return G_SOURCE_REMOVE;}
    gtk_progress_bar_set_fraction(GTK_PROGRESS_BAR(u->progress),g_atomic_int_get(&u->progress_value)/100.0);return G_SOURCE_CONTINUE;
}
static UpdateManifest*update_copy_manifest(UpdateManifest*m){
    if(!m)return NULL;UpdateManifest*c=g_new0(UpdateManifest,1);c->code=m->code;c->size=m->size;c->name=g_strdup(m->name);c->url=g_strdup(m->url);c->sha256=g_strdup(m->sha256);c->source=g_strdup(m->source);c->notes=g_strdup(m->notes);return c;
}
static void update_operation(LinuxUpdater*u,UpdateOperation op){
    if(u->closing||u->busy||u->restart_pending||(op==OP_INSTALL&&(u->state!=UPDATE_NEW||!u->manifest)))return;
    if(u->auto_source){g_source_remove(u->auto_source);u->auto_source=0;}
    UpdateResult*r=g_new0(UpdateResult,1);r->updater=u;r->operation=op;r->manifest=op==OP_INSTALL?update_copy_manifest(u->manifest):NULL;
    u->busy=TRUE;u->state=op==OP_INSTALL?UPDATE_INSTALLING:UPDATE_MANAGING;g_atomic_int_set(&u->cancelled,0);g_atomic_int_set(&u->progress_value,0);
    g_clear_pointer(&u->reason,g_free);update_render(u);u->progress_source=g_timeout_add(100,update_managed_progress_tick,u);
    GError*err=NULL;u->worker=g_thread_try_new("aurora-managed-update",update_worker,r,&err);
    if(!u->worker){update_result_free(r);g_clear_error(&err);u->busy=FALSE;u->state=UPDATE_MANAGED_ERROR;u->reason=g_strdup("No se pudo iniciar la operación.");update_render(u);}
}
static void update_manage_clicked(GtkButton*b,gpointer opaque){(void)b;update_operation(opaque,OP_BOOTSTRAP);}
static void update_install_clicked(GtkButton*b,gpointer opaque){(void)b;update_operation(opaque,OP_INSTALL);}
static void update_rollback_clicked(GtkButton*b,gpointer opaque){(void)b;update_operation(opaque,OP_ROLLBACK);}
static void update_restart_clicked(GtkButton*b,gpointer opaque){
    (void)b;LinuxUpdater*u=opaque;if(u->busy||u->closing)return;
    ManagedTxn t;char*reason=NULL;
    if(!managed_txn_open(&t,u->root,FALSE,&reason)){g_free(u->reason);u->reason=reason;u->state=UPDATE_MANAGED_ERROR;update_render(u);return;}
    gint64 code=managed_pointer(t.root,"current");int fd=code>0?managed_release_dir(&t,code):-1;
    ManagedRelease*m=fd>=0?managed_read_metadata(fd,code,&reason):NULL;
    gboolean verified=m&&managed_verify_files(fd,m->code,m->name,m->source,NULL,&reason)&&managed_launcher_ready(&t,&reason);
    if(fd>=0)close(fd);managed_release_free(m);managed_txn_close(&t);
    if(!verified){g_free(u->reason);u->reason=reason?reason:g_strdup("La versión preparada no se pudo verificar.");u->state=UPDATE_MANAGED_ERROR;update_render(u);return;}
    char*launcher=g_build_filename(u->root,"run.sh",NULL);GError*err=NULL;gboolean ok;
#ifdef AURORA_UPDATE_TESTING
    char*restart_evidence=u->evidence_path?g_build_filename(u->evidence_path,"restart",NULL):NULL;
    if(restart_evidence)g_mkdir_with_parents(restart_evidence,0700);
    char*args[]={launcher,u->initial,"--update-test-feed",u->feed,"--update-test-ca",u->ca,"--evidence-dir",restart_evidence,NULL};
    ok=g_spawn_async(NULL,args,NULL,0,NULL,NULL,NULL,&err);g_free(restart_evidence);
#else
    char*args[]={launcher,NULL};ok=g_spawn_async(NULL,args,NULL,0,NULL,NULL,NULL,&err);
#endif
    g_free(launcher);g_free(reason);
    if(ok){if(u->evidence){g_print("MANAGED_RESTART_LAUNCHED code=%"G_GINT64_FORMAT"\n",code);fflush(stdout);}GtkRoot*root=gtk_widget_get_root(u->button);if(GTK_IS_WINDOW(root))gtk_window_close(GTK_WINDOW(root));}
    else{g_clear_error(&err);g_free(u->reason);u->reason=g_strdup("No se pudo reiniciar. Usa el lanzador administrado.");u->state=UPDATE_MANAGED_ERROR;update_render(u);}
}
static void update_check_clicked(GtkButton*b,gpointer opaque){(void)b;LinuxUpdater*u=opaque;update_start(u,TRUE);}
static void update_cancel(LinuxUpdater*u){
    if(!u->busy)return;
    g_atomic_int_set(&u->cancelled,1);gtk_widget_set_sensitive(u->cancel,FALSE);
    gtk_label_set_text(GTK_LABEL(u->summary),"Cancelando…");
    if(u->evidence){g_print("UPDATE_CANCEL_REQUESTED\n");fflush(stdout);}
}
static void update_cancel_clicked(GtkButton*b,gpointer opaque){(void)b;update_cancel(opaque);}
static gboolean update_auto(gpointer opaque){LinuxUpdater*u=opaque;u->auto_source=0;update_start(u,FALSE);return G_SOURCE_REMOVE;}
static void update_widget_bounds(LinuxUpdater*u,GtkWidget*widget,const char*tag){
    GtkNative*native=gtk_widget_get_native(u->popover);if(!native)return;
    GdkSurface*surface=gtk_native_get_surface(native);graphene_rect_t bounds;
    if(!surface||!gtk_widget_compute_bounds(widget,GTK_WIDGET(native),&bounds))return;
    double tx=0,ty=0;gtk_native_get_surface_transform(native,&tx,&ty);
    int sx=0,sy=0;if(GDK_IS_POPUP(surface)){sx=gdk_popup_get_position_x(GDK_POPUP(surface));sy=gdk_popup_get_position_y(GDK_POPUP(surface));}
    g_print("%s %d %d %d %d\n",tag,(int)(sx+bounds.origin.x-tx),(int)(sy+bounds.origin.y-ty),(int)bounds.size.width,(int)bounds.size.height);
}
static gboolean update_popup_bounds(gpointer opaque){
    LinuxUpdater*u=opaque;u->popup_source=0;
    if(u->closing||!u->evidence||!gtk_widget_get_mapped(u->popover))return G_SOURCE_REMOVE;
    GtkNative*native=gtk_widget_get_native(u->popover);GdkSurface*surface=native?gtk_native_get_surface(native):NULL;
    GtkRoot*root=gtk_widget_get_root(u->button);if(GDK_IS_POPUP(surface)&&GTK_IS_WIDGET(root))g_print("SETTINGS_POPUP_BOUNDS %d %d %d %d viewport=%dx%d\n",gdk_popup_get_position_x(GDK_POPUP(surface)),gdk_popup_get_position_y(GDK_POPUP(surface)),gdk_surface_get_width(surface),gdk_surface_get_height(surface),gtk_widget_get_width(GTK_WIDGET(root)),gtk_widget_get_height(GTK_WIDGET(root)));
    if(gtk_widget_get_mapped(u->updates_tab))update_widget_bounds(u,u->updates_tab,"SETTINGS_UPDATES_BOUNDS");
    if(gtk_widget_get_mapped(u->back))update_widget_bounds(u,u->back,"SETTINGS_BACK_BOUNDS");
    if(u->settings_probe)u->settings_probe(u->settings_data);
    if(gtk_widget_get_mapped(u->check))update_widget_bounds(u,u->check,"UPDATE_CHECK_BOUNDS");
    if(gtk_widget_get_mapped(u->cancel))update_widget_bounds(u,u->cancel,"UPDATE_CANCEL_BOUNDS");
    if(gtk_widget_get_mapped(u->manage))update_widget_bounds(u,u->manage,"UPDATE_MANAGE_BOUNDS");
    if(gtk_widget_get_mapped(u->install))update_widget_bounds(u,u->install,"UPDATE_INSTALL_BOUNDS");
    if(gtk_widget_get_mapped(u->restart))update_widget_bounds(u,u->restart,"UPDATE_RESTART_BOUNDS");
    if(gtk_widget_get_mapped(u->rollback))update_widget_bounds(u,u->rollback,"UPDATE_ROLLBACK_BOUNDS");
    if(gtk_widget_get_mapped(u->desktop_button))update_widget_bounds(u,u->desktop_button,"UPDATE_DESKTOP_BOUNDS");
    fflush(stdout);return G_SOURCE_REMOVE;
}
static void update_popup_unmapped(GtkWidget*w,gpointer opaque){(void)w;LinuxUpdater*u=opaque;gtk_popover_set_autohide(GTK_POPOVER(u->popover),TRUE);if(u->evidence){g_print("SETTINGS_POPOVER_CLOSED\n");fflush(stdout);}}
static void update_popup_mapped(GtkWidget*w,gpointer opaque){(void)w;LinuxUpdater*u=opaque;update_fit_popup(u);if(u->evidence){
    g_print("UPDATE_POPOVER_MAPPED\n");fflush(stdout);
    if(u->popup_source)g_source_remove(u->popup_source);
    u->popup_source=g_timeout_add(80,update_popup_bounds,u);
}
    /* Settings opens without network work. Only an explicit update action
     * or the existing opt-in automatic check can contact the feed. */
}
static void settings_change_page(LinuxUpdater*u,const char*page){
    if(u->closing)return;gboolean remap=gtk_widget_get_mapped(u->popover)&&!gtk_popover_get_autohide(GTK_POPOVER(u->popover));
    if(remap)gtk_menu_button_popdown(GTK_MENU_BUTTON(u->button));
    gtk_popover_set_autohide(GTK_POPOVER(u->popover),TRUE);gtk_stack_set_visible_child_name(GTK_STACK(u->settings_stack),page);update_render(u);update_fit_popup(u);
    if(remap){if(u->reveal)u->reveal(u->reveal_data);if(u->reveal_source)g_source_remove(u->reveal_source);u->reveal_source=g_timeout_add(220,update_reveal_popup,u);}
    if(u->evidence){g_print("SETTINGS_PAGE %s\n",page);fflush(stdout);}
}
static void settings_updates_clicked(GtkButton*b,gpointer opaque){(void)b;settings_change_page(opaque,"updates");}
static void settings_back_clicked(GtkButton*b,gpointer opaque){(void)b;settings_change_page(opaque,"appearance");}
static gboolean settings_escape(GtkEventControllerKey*c,guint key,guint code,GdkModifierType mods,gpointer opaque){
    (void)c;(void)code;LinuxUpdater*u=opaque;
    if((mods&GDK_CONTROL_MASK)&&(key==GDK_KEY_b||key==GDK_KEY_B)&&u->sidebar){gtk_menu_button_popdown(GTK_MENU_BUTTON(u->button));u->sidebar(u->reveal_data);return TRUE;}
    if(key!=GDK_KEY_Escape)return FALSE;
    if(u->busy)update_cancel(u);gtk_menu_button_popdown(GTK_MENU_BUTTON(u->button));if(u->dismiss)u->dismiss(u->reveal_data);return TRUE;
}
static void update_init(LinuxUpdater*u,GtkWidget*footer,gboolean automatic,gboolean evidence,const char*origin,const char*feed,const char*ca,const char*bundle,const char*initial,const char*evidence_path){
    u->automatic=automatic;u->evidence=evidence;u->origin=g_strdup(origin);u->feed=g_strdup(feed);u->ca=g_strdup(ca);u->bundle=g_strdup(bundle);u->initial=g_strdup(initial);u->evidence_path=g_strdup(evidence_path);u->root=g_build_filename(g_get_user_data_dir(),"aurora-linux",NULL);
    u->button=gtk_menu_button_new();gtk_widget_set_name(u->button,"aurora-updates");gtk_menu_button_set_always_show_arrow(GTK_MENU_BUTTON(u->button),FALSE);gtk_menu_button_set_icon_name(GTK_MENU_BUTTON(u->button),"emblem-system-symbolic");
    u->popover=gtk_popover_new();gtk_widget_set_name(u->popover,"aurora-settings-popover");gtk_popover_set_position(GTK_POPOVER(u->popover),GTK_POS_BOTTOM);gtk_popover_set_autohide(GTK_POPOVER(u->popover),TRUE);gtk_popover_set_has_arrow(GTK_POPOVER(u->popover),FALSE);
    gtk_menu_button_set_popover(GTK_MENU_BUTTON(u->button),u->popover);
    GtkWidget*outer=u->outer=gtk_box_new(GTK_ORIENTATION_VERTICAL,4);gtk_widget_set_name(outer,"aurora-settings");
    GtkWidget*header=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,5);u->back=gtk_button_new_with_label("←");gtk_widget_set_tooltip_text(u->back,"Volver a configuración");gtk_accessible_update_property(GTK_ACCESSIBLE(u->back),GTK_ACCESSIBLE_PROPERTY_LABEL,"Volver a configuración",-1);g_signal_connect(u->back,"clicked",G_CALLBACK(settings_back_clicked),u);gtk_box_append(GTK_BOX(header),u->back);u->title=gtk_label_new("Configuración");gtk_widget_add_css_class(u->title,"title-3");gtk_label_set_xalign(GTK_LABEL(u->title),0);gtk_widget_set_hexpand(u->title,TRUE);gtk_box_append(GTK_BOX(header),u->title);gtk_box_append(GTK_BOX(outer),header);
    u->updates_tab=gtk_button_new_with_label("Actualizaciones");gtk_widget_add_css_class(u->updates_tab,"settings-row");gtk_widget_set_tooltip_text(u->updates_tab,"Comprobar versiones e instalación");g_signal_connect(u->updates_tab,"clicked",G_CALLBACK(settings_updates_clicked),u);
    u->settings_stack=gtk_stack_new();gtk_stack_set_transition_type(GTK_STACK(u->settings_stack),GTK_STACK_TRANSITION_TYPE_NONE);gtk_stack_set_vhomogeneous(GTK_STACK(u->settings_stack),FALSE);gtk_stack_set_hhomogeneous(GTK_STACK(u->settings_stack),TRUE);gtk_box_append(GTK_BOX(outer),u->settings_stack);
    u->appearance_scroll=gtk_scrolled_window_new();u->updates_scroll=gtk_scrolled_window_new();GtkWidget*scrollers[]={u->appearance_scroll,u->updates_scroll};
    for(gsize i=0;i<G_N_ELEMENTS(scrollers);i++){gtk_scrolled_window_set_policy(GTK_SCROLLED_WINDOW(scrollers[i]),GTK_POLICY_NEVER,GTK_POLICY_AUTOMATIC);gtk_scrolled_window_set_propagate_natural_height(GTK_SCROLLED_WINDOW(scrollers[i]),TRUE);gtk_scrolled_window_set_max_content_height(GTK_SCROLLED_WINDOW(scrollers[i]),230);gtk_widget_set_size_request(scrollers[i],278,-1);}
    u->preferences=gtk_box_new(GTK_ORIENTATION_VERTICAL,5);gtk_scrolled_window_set_child(GTK_SCROLLED_WINDOW(u->appearance_scroll),u->preferences);gtk_stack_add_named(GTK_STACK(u->settings_stack),u->appearance_scroll,"appearance");
    GtkWidget*scroll=u->updates_scroll;gtk_stack_add_named(GTK_STACK(u->settings_stack),scroll,"updates");
    GtkWidget*box=gtk_box_new(GTK_ORIENTATION_VERTICAL,5);gtk_scrolled_window_set_child(GTK_SCROLLED_WINDOW(scroll),box);
    gtk_widget_set_margin_top(box,4);gtk_widget_set_margin_bottom(box,4);gtk_widget_set_margin_start(box,4);gtk_widget_set_margin_end(box,4);
    char*installed=g_strdup_printf("Aurora Linux %s · código %d",AURORA_LINUX_VERSION_NAME,AURORA_LINUX_VERSION_CODE);
    GtkWidget*heading=gtk_label_new(installed);g_free(installed);gtk_label_set_xalign(GTK_LABEL(heading),0);gtk_box_append(GTK_BOX(box),heading);
    u->summary=gtk_label_new("");u->details=gtk_label_new("");u->digest=gtk_label_new("");
    GtkWidget*labels[]={u->summary,u->details,u->digest};
    for(gsize i=0;i<G_N_ELEMENTS(labels);i++){
        gtk_label_set_wrap(GTK_LABEL(labels[i]),TRUE);gtk_label_set_wrap_mode(GTK_LABEL(labels[i]),PANGO_WRAP_WORD_CHAR);
        gtk_label_set_max_width_chars(GTK_LABEL(labels[i]),42);gtk_label_set_xalign(GTK_LABEL(labels[i]),0);
        gtk_box_append(GTK_BOX(box),labels[i]);
    }
    gtk_label_set_selectable(GTK_LABEL(u->details),TRUE);gtk_label_set_selectable(GTK_LABEL(u->digest),TRUE);
    u->link=gtk_link_button_new_with_label("https://leonisaurov.github.io/","Ver descarga (.tar.gz)");gtk_widget_set_tooltip_text(u->link,"Abre el archivo en tu navegador externo. Aurora no lo instala ni verifica sus bytes.");
    gtk_box_append(GTK_BOX(box),u->link);
    u->managed_label=gtk_label_new("");gtk_label_set_wrap(GTK_LABEL(u->managed_label),TRUE);gtk_label_set_max_width_chars(GTK_LABEL(u->managed_label),42);gtk_box_append(GTK_BOX(box),u->managed_label);
    u->manage=gtk_button_new_with_label("Activar instalación administrada");u->install=gtk_button_new_with_label("Descargar e instalar");u->restart=gtk_button_new_with_label("Reiniciar Aurora");u->rollback=gtk_button_new_with_label("Volver a la versión anterior");
    GtkWidget*managed_controls[]={u->manage,u->install,u->restart,u->rollback};
    for(gsize i=0;i<G_N_ELEMENTS(managed_controls);i++)gtk_box_append(GTK_BOX(box),managed_controls[i]);
    g_signal_connect(u->manage,"clicked",G_CALLBACK(update_manage_clicked),u);g_signal_connect(u->install,"clicked",G_CALLBACK(update_install_clicked),u);g_signal_connect(u->restart,"clicked",G_CALLBACK(update_restart_clicked),u);g_signal_connect(u->rollback,"clicked",G_CALLBACK(update_rollback_clicked),u);
    u->progress=gtk_progress_bar_new();gtk_box_append(GTK_BOX(box),u->progress);
    u->desktop_button=gtk_button_new_with_label("Integración de escritorio");gtk_box_append(GTK_BOX(box),u->desktop_button);
    GtkWidget*actions=u->actions=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,4);
    u->check=gtk_button_new_with_label("Buscar actualizaciones");u->cancel=gtk_button_new_with_label("Cancelar");gtk_widget_set_hexpand(u->check,TRUE);
    g_signal_connect(u->check,"clicked",G_CALLBACK(update_check_clicked),u);g_signal_connect(u->cancel,"clicked",G_CALLBACK(update_cancel_clicked),u);
    gtk_box_append(GTK_BOX(actions),u->check);gtk_box_append(GTK_BOX(actions),u->cancel);gtk_box_append(GTK_BOX(outer),actions);
    gtk_box_reorder_child_after(GTK_BOX(box),u->managed_label,u->summary);GtkWidget*prior=u->managed_label;for(gsize i=0;i<G_N_ELEMENTS(managed_controls);i++){gtk_box_reorder_child_after(GTK_BOX(box),managed_controls[i],prior);prior=managed_controls[i];}gtk_box_reorder_child_after(GTK_BOX(box),u->desktop_button,prior);gtk_box_reorder_child_after(GTK_BOX(box),u->progress,u->desktop_button);
    gtk_popover_set_child(GTK_POPOVER(u->popover),outer);g_signal_connect(u->popover,"map",G_CALLBACK(update_popup_mapped),u);g_signal_connect(u->popover,"unmap",G_CALLBACK(update_popup_unmapped),u);gtk_box_append(GTK_BOX(footer),u->button);
    u->desktop=g_new0(DesktopIntegration,1);desktop_init(u->desktop,u->button,u->desktop_button,u->root,u->bundle,u->evidence);
    gtk_stack_set_visible_child_name(GTK_STACK(u->settings_stack),"appearance");
    GtkEventController*keys=gtk_event_controller_key_new();gtk_event_controller_set_propagation_phase(keys,GTK_PHASE_CAPTURE);g_signal_connect(keys,"key-pressed",G_CALLBACK(settings_escape),u);gtk_widget_add_controller(u->popover,keys);
    update_composition_style(u);update_render(u);
    if(automatic)u->auto_source=g_timeout_add(350,update_auto,u);
}
static void update_shutdown(LinuxUpdater*u){
    u->closing=TRUE;g_atomic_int_set(&u->cancelled,1);if(u->desktop){desktop_shutdown(u->desktop);g_free(u->desktop);u->desktop=NULL;}
    if(u->auto_source){g_source_remove(u->auto_source);u->auto_source=0;}
    if(u->popup_source){g_source_remove(u->popup_source);u->popup_source=0;}
    if(u->reveal_source){g_source_remove(u->reveal_source);u->reveal_source=0;}
    if(u->worker){g_thread_join(u->worker);u->worker=NULL;}
    update_manifest_free(u->manifest);u->manifest=NULL;
    if(u->progress_source)g_source_remove(u->progress_source);
    g_free(u->reason);g_free(u->origin);g_free(u->feed);g_free(u->ca);g_free(u->root);g_free(u->bundle);g_free(u->initial);g_free(u->evidence_path);
}
#ifdef AURORA_UPDATE_TESTING
/* Compiled only into the separately named test executable. */
static char* update_test_origin(const char*feed){
    GUri*u=g_uri_parse(feed,G_URI_FLAGS_NONE,NULL);if(!u)return NULL;
    const char*scheme=g_uri_get_scheme(u),*host=g_uri_get_host(u),*path=g_uri_get_path(u);int port=g_uri_get_port(u);
    gboolean ok=scheme&&!strcmp(scheme,"https")&&host&&!strcmp(host,"127.0.0.1")&&port>0&&port<=65535&&
        path&&!strcmp(path,AURORA_LINUX_UPDATE_PATH)&&!g_uri_get_userinfo(u)&&!g_uri_get_query(u)&&!g_uri_get_fragment(u);
    char*origin=ok?g_strdup_printf("https://127.0.0.1:%d",port):NULL;g_uri_unref(u);return origin;
}
#endif
