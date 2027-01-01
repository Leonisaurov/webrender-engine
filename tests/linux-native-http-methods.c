/* Compile the same native HTTP implementation as the Linux browser.
 * The minimal Host fixture has the exact fields this transport consumes. */
#include <glib.h>
#include <cairo.h>
#include <stdint.h>
#include <string.h>
typedef struct { gint64 deadline; unsigned requested; volatile gint *cancel_epoch; gint epoch; GHashTable *images; } Host;
#include "../linux/native/http_host.h"
int main(int argc,char**argv){
    g_assert_cmpint(argc,==,2);g_assert_true(g_str_has_prefix(argv[1],"http://127.0.0.1:"));
    curl_global_init(CURL_GLOBAL_DEFAULT);
    Host host={.deadline=g_get_monotonic_time()+15000000};char*error=NULL;
    char*echo=g_strdup_printf("%s/echo",argv[1]);const guint8 payload[]={0,255,65,128};
    const char*methods[]={"GET","HEAD","POST","PUT","PATCH","DELETE","OPTIONS"};
    for(gsize i=0;i<G_N_ELEMENTS(methods);i++){
        gboolean has=i>=2;NetResponse*r=fetch_explicit_http(&host,echo,methods[i],has?payload:NULL,has?sizeof(payload):0,&error);
        g_assert_null(error);g_assert_nonnull(r);
        g_assert_cmpint(r->status,==,202);g_assert_cmpstr(g_hash_table_lookup(r->headers,"x-method"),==,methods[i]);
        g_assert_cmpstr(r->status_text,==,"Accepted");g_assert_null(g_hash_table_lookup(r->headers,"set-cookie"));
        if(has){g_assert_cmpuint(r->body->len,==,sizeof(payload));g_assert_cmpmem(r->body->data,r->body->len,payload,sizeof(payload));}
        else g_assert_cmpuint(r->body->len,==,0);
        net_free(r);
    }
    char*redirect=g_strdup_printf("%s/redirect",argv[1]);NetResponse*r=fetch_explicit_http(&host,redirect,"PATCH",payload,sizeof(payload),&error);
    g_assert_nonnull(r);g_assert_cmpint(r->status,==,307);g_assert_cmpstr(g_hash_table_lookup(r->headers,"location"),==,"/unexpected");g_assert_false(r->redirected);net_free(r);
    char*missing=g_strdup_printf("%s/missing",argv[1]);r=fetch_explicit_http(&host,missing,"GET",NULL,0,&error);
    g_assert_nonnull(r);g_assert_cmpint(r->status,==,404);g_assert_cmpmem(r->body->data,r->body->len,"missing",7);net_free(r);
    unsigned before=host.requested;
    for(const char**m=(const char*[]){"CONNECT","TRACE","TRACK","GET\r\n","",NULL};*m;m++){
        g_assert_null(fetch_explicit_http(&host,echo,*m,NULL,0,&error));g_assert_nonnull(error);g_clear_pointer(&error,g_free);}
    g_assert_null(fetch_explicit_http(&host,echo,"GET",payload,0,&error));g_clear_pointer(&error,g_free);
    g_assert_null(fetch_explicit_http(&host,echo,"HEAD",payload,sizeof(payload),&error));g_clear_pointer(&error,g_free);
    g_assert_null(fetch_explicit_http(&host,echo,"PUT",payload,POST_BODY_LIMIT+1,&error));g_clear_pointer(&error,g_free);
    g_assert_cmpuint(host.requested,==,before);
    host.deadline=0;g_assert_null(fetch_explicit_http(&host,echo,"PATCH",payload,sizeof(payload),&error));g_clear_pointer(&error,g_free);
    g_assert_cmpuint(host.requested,==,before);
    g_free(echo);g_free(redirect);g_free(missing);curl_global_cleanup();
    g_print("LINUX_EXPLICIT_HTTP_METHODS_OK 7 methods, binary bodies, true status and response headers, manual redirect, cancellation and 8 negative admissions\n");return 0;
}
