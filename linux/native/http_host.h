/* Bounded HTTP(S) GET and explicit same-origin URL-encoded POST transport.
 * Manual redirects preserve protocol policy across every hop. No cookies,
 * credentials, proxy environment, scripting, or arbitrary file resources.
 */
#include <curl/curl.h>
#include "text_decode.h"
#define NET_LIMIT (2u*1024u*1024u)
#define NET_MAX_REQUESTS 32u
#define NET_LIMIT_PAGE (8u*1024u*1024u)
#define POST_BODY_LIMIT 65536u
typedef struct { GByteArray *body; char *url,*mime,*status_text; GHashTable *headers; long status; gboolean redirected,response_post; } NetResponse;
typedef struct { Host *host; GByteArray *body; gboolean too_large; } Transfer;
static void net_free(NetResponse *r){if(!r)return;if(r->body)g_byte_array_unref(r->body);g_free(r->url);g_free(r->mime);g_free(r->status_text);if(r->headers)g_hash_table_unref(r->headers);g_free(r);}
static gboolean cancelled(Host*h){return g_get_monotonic_time()>h->deadline || (h->cancel_epoch&&g_atomic_int_get(h->cancel_epoch)!=h->epoch);}
static size_t net_write(char *p,size_t size,size_t nmemb,void *opaque){
    Transfer*t=opaque;if(size&&nmemb>G_MAXSIZE/size)return 0;gsize n=size*nmemb;
    if(n>NET_LIMIT-t->body->len||cancelled(t->host)){t->too_large=TRUE;return 0;}
    g_byte_array_append(t->body,(const guint8*)p,(guint)n);return n;
}
static int net_progress(void *opaque,curl_off_t a,curl_off_t b,curl_off_t c,curl_off_t d){
    (void)a;(void)b;(void)c;(void)d;return cancelled(opaque);
}
static gboolean network_url(const char *url){
    if(!url||strlen(url)>4096||strpbrk(url,"\r\n\t "))return FALSE;
    GUri*u=g_uri_parse(url,G_URI_FLAGS_ENCODED,NULL);if(!u)return FALSE;
    const char*scheme=g_uri_get_scheme(u);gboolean ok=scheme&&(!g_ascii_strcasecmp(scheme,"http")||!g_ascii_strcasecmp(scheme,"https"))&&g_uri_get_host(u)&&*g_uri_get_host(u)&&!g_uri_get_userinfo(u);
    g_uri_unref(u);return ok;
}
static gboolean secure_url(const char*url){return !g_ascii_strncasecmp(url,"https:",6);}
static gboolean same_origin(const char*a,const char*b){
    if(!network_url(a)||!network_url(b))return FALSE;
    GUri*ua=g_uri_parse(a,G_URI_FLAGS_ENCODED,NULL),*ub=g_uri_parse(b,G_URI_FLAGS_ENCODED,NULL);
    if(!ua||!ub){if(ua)g_uri_unref(ua);if(ub)g_uri_unref(ub);return FALSE;}
    const char*sa=g_uri_get_scheme(ua),*sb=g_uri_get_scheme(ub);int pa=g_uri_get_port(ua),pb=g_uri_get_port(ub);
    if(pa<0)pa=!g_ascii_strcasecmp(sa,"https")?443:80;if(pb<0)pb=!g_ascii_strcasecmp(sb,"https")?443:80;
    gboolean ok=!g_ascii_strcasecmp(sa,sb)&&!g_ascii_strcasecmp(g_uri_get_host(ua),g_uri_get_host(ub))&&pa==pb;
    g_uri_unref(ua);g_uri_unref(ub);return ok;
}
static char* post_origin_header(const char*url){
    GUri*u=g_uri_parse(url,G_URI_FLAGS_ENCODED,NULL);if(!u)return NULL;
    char*scheme=g_ascii_strdown(g_uri_get_scheme(u),-1);const char*host=g_uri_get_host(u);int port=g_uri_get_port(u);
    char*authority=NULL,*ascii=NULL,*header=NULL;
    if(host&&!strchr(host,'%')){
        if(strchr(host,':')){if(g_hostname_is_ip_address(host))authority=g_strdup_printf("[%s]",host);}
        else {ascii=g_hostname_to_ascii(host);if(ascii)authority=g_ascii_strdown(ascii,-1);}
    }
    if(authority){int default_port=!strcmp(scheme,"https")?443:80;
        header=port<0||port==default_port?g_strdup_printf("Origin: %s://%s",scheme,authority):g_strdup_printf("Origin: %s://%s:%d",scheme,authority,port);}
    g_free(ascii);g_free(authority);g_free(scheme);g_uri_unref(u);return header;
}
static gboolean post_body_valid(const char*body){
    if(!body||strlen(body)>POST_BODY_LIMIT)return FALSE;
    for(gsize i=0;body[i];i++){
        unsigned char c=body[i];if(c=='%'){if(!body[i+1]||!body[i+2]||!g_ascii_isxdigit(body[i+1])||!g_ascii_isxdigit(body[i+2]))return FALSE;i+=2;}
        else if(!g_ascii_isalnum(c)&&!strchr("-._~*+&=",c))return FALSE;
    }
    return TRUE;
}
/* Shared curl platform boundary. Caller owns method admission, response policy,
 * and any redirect loop. No ambient proxy, cookie store, or netrc credentials. */
static void configure_http_transfer(CURL*c,Host*h,const char*url,Transfer*t){
        curl_easy_setopt(c,CURLOPT_URL,url);curl_easy_setopt(c,CURLOPT_PROTOCOLS_STR,"http,https");
        curl_easy_setopt(c,CURLOPT_FOLLOWLOCATION,0L);curl_easy_setopt(c,CURLOPT_SSL_VERIFYPEER,1L);curl_easy_setopt(c,CURLOPT_SSL_VERIFYHOST,2L);
        curl_easy_setopt(c,CURLOPT_PROXY,"");curl_easy_setopt(c,CURLOPT_NOSIGNAL,1L);curl_easy_setopt(c,CURLOPT_NETRC,CURL_NETRC_IGNORED);
        curl_easy_setopt(c,CURLOPT_CONNECTTIMEOUT_MS,3000L);
        long remain=(long)MAX(1,(h->deadline-g_get_monotonic_time())/1000);
        curl_easy_setopt(c,CURLOPT_TIMEOUT_MS,MIN(remain,6000));curl_easy_setopt(c,CURLOPT_MAXFILESIZE_LARGE,(curl_off_t)NET_LIMIT);
        curl_easy_setopt(c,CURLOPT_WRITEFUNCTION,net_write);curl_easy_setopt(c,CURLOPT_WRITEDATA,t);
        curl_easy_setopt(c,CURLOPT_NOPROGRESS,0L);curl_easy_setopt(c,CURLOPT_XFERINFOFUNCTION,net_progress);curl_easy_setopt(c,CURLOPT_XFERINFODATA,h);
        curl_easy_setopt(c,CURLOPT_USERAGENT,"Aurora-Linux-L1");curl_easy_setopt(c,CURLOPT_ACCEPT_ENCODING,"");

}
static NetResponse *fetch_url(Host*h,const char*input,gboolean document,const char*origin,const char*post_body,char **err){
    if(!network_url(input)){*err=g_strdup("URL scheme or credentials rejected");return NULL;}
    gboolean posting=post_body!=NULL;
    if(posting&&(!document||!post_body_valid(post_body)||!origin||!same_origin(origin,input))){
        *err=g_strdup("Native POST requires a bounded URL-encoded body and same-origin action");return NULL;
    }
    if(origin&&secure_url(origin)&&!secure_url(input)){*err=g_strdup("Mixed content rejected");return NULL;}
    char *url=g_strdup(input);gboolean redirected=FALSE;
    for(int hop=0;hop<=5;hop++){
        if(cancelled(h)){*err=g_strdup("Request cancelled or deadline reached");break;}
        if(++h->requested>NET_MAX_REQUESTS){*err=g_strdup("Request budget exceeded");break;}
        CURL*c=curl_easy_init();if(!c){*err=g_strdup("HTTP initialization failed");break;}
        Transfer t={h,g_byte_array_new(),FALSE};struct curl_slist*headers=NULL;
        configure_http_transfer(c,h,url,&t);
        if(posting){
            char*origin_header=post_origin_header(origin);
            if(origin_header){headers=curl_slist_append(NULL,origin_header);g_free(origin_header);}
            struct curl_slist*full=headers?curl_slist_append(headers,"Content-Type: application/x-www-form-urlencoded"):NULL;
            if(!full){curl_slist_free_all(headers);curl_easy_cleanup(c);g_byte_array_unref(t.body);*err=g_strdup("POST origin header unavailable");break;}
            headers=full;curl_easy_setopt(c,CURLOPT_HTTPHEADER,headers);
            curl_easy_setopt(c,CURLOPT_POST,1L);curl_easy_setopt(c,CURLOPT_POSTFIELDS,post_body);
            curl_easy_setopt(c,CURLOPT_POSTFIELDSIZE_LARGE,(curl_off_t)strlen(post_body));
        }
        CURLcode code=curl_easy_perform(c);long status=0;char *effective=NULL,*redirect=NULL,*mime=NULL;
        curl_easy_getinfo(c,CURLINFO_RESPONSE_CODE,&status);curl_easy_getinfo(c,CURLINFO_EFFECTIVE_URL,&effective);curl_easy_getinfo(c,CURLINFO_REDIRECT_URL,&redirect);curl_easy_getinfo(c,CURLINFO_CONTENT_TYPE,&mime);curl_slist_free_all(headers);
        if(code!=CURLE_OK||cancelled(h)){*err=g_strdup(cancelled(h)?"Request cancelled or deadline reached":t.too_large?"Response exceeds byte budget":curl_easy_strerror(code));curl_easy_cleanup(c);g_byte_array_unref(t.body);break;}
        if(hop<5&&(status==301||status==302||status==303||status==307||status==308)&&redirect){
            char*next=g_strdup(redirect);gboolean allowed=network_url(next)&&(!secure_url(url)||secure_url(next))&&(!origin||!secure_url(origin)||secure_url(next));
            curl_easy_cleanup(c);g_byte_array_unref(t.body);if(!allowed){g_free(next);*err=g_strdup("Redirect violates scheme or TLS policy");break;}
            if(posting&&(status==307||status==308)&&!same_origin(url,next)){g_free(next);*err=g_strdup("Cross-origin POST-preserving redirect refused");break;}
            if(posting&&(status==301||status==302||status==303))posting=FALSE;
            g_free(url);url=next;redirected=TRUE;continue;
        }
        if(status<200||status>=300){*err=g_strdup_printf("HTTP status %ld",status);curl_easy_cleanup(c);g_byte_array_unref(t.body);break;}
        if(document&&!mime_type_is(mime,"text/html")){*err=g_strdup("Navigation requires text/html");curl_easy_cleanup(c);g_byte_array_unref(t.body);break;}
        NetResponse*r=g_new0(NetResponse,1);r->body=t.body;r->url=g_strdup(effective?effective:url);r->mime=g_strdup(mime?mime:"");r->status=status;r->redirected=redirected;r->response_post=posting;curl_easy_cleanup(c);g_free(url);return r;
    }
    g_free(url);return NULL;
}
/* Host-only explicit developer request, not registered with guest QuickJS.
 * Navigation stays GET or URL-encoded form POST. Manual redirects expose the
 * real response without replaying a write to any destination. */
#define EXPLICIT_HEADER_LIMIT (16u*1024u)
typedef struct { GHashTable *values; size_t bytes; char *reason; } ExplicitHeaders;
static gboolean http_token(const char*text){
    if(!text||!*text)return FALSE;
    for(const unsigned char*p=(const unsigned char*)text;*p;p++)
        if(!g_ascii_isalnum(*p)&&!strchr("!#$%&'*+.^_`|~-",*p))return FALSE;
    return TRUE;
}
static size_t explicit_header(char*p,size_t size,size_t nmemb,void*opaque){
    ExplicitHeaders*h=opaque;if(size&&nmemb>G_MAXSIZE/size)return 0;size_t n=size*nmemb;
    if(n>EXPLICIT_HEADER_LIMIT-h->bytes)return 0;h->bytes+=n;
    if(n>=5&&!memcmp(p,"HTTP/",5)){
        g_hash_table_remove_all(h->values);g_clear_pointer(&h->reason,g_free);
        const char*first=memchr(p,' ',n);if(first){const char*next=memchr(first+1,' ',n-(first+1-p));
            if(next){h->reason=g_strstrip(g_strndup(next+1,n-(next+1-p)));}}
        return n;
    }
    const char*colon=memchr(p,':',n);if(!colon)return n;
    char*key=g_ascii_strdown(p,colon-p);
    char*value=g_strstrip(g_strndup(colon+1,n-(colon+1-p)));
    if(http_token(key)&&strcmp(key,"set-cookie")&&strcmp(key,"set-cookie2")&&!strpbrk(value,"\r\n")){
        const char*old=g_hash_table_lookup(h->values,key);
        char*merged=old?g_strdup_printf("%s, %s",old,value):g_strdup(value);
        g_hash_table_replace(h->values,g_strdup(key),merged);
    }
    g_free(value);g_free(key);return n;
}
static NetResponse *fetch_explicit_http(Host*h,const char*input,const char*method,const guint8*body,gsize length,char**err){
    if(!network_url(input)||!method||!http_token(method)||
       (strcmp(method,"GET")&&strcmp(method,"HEAD")&&strcmp(method,"POST")&&strcmp(method,"PUT")&&
        strcmp(method,"PATCH")&&strcmp(method,"DELETE")&&strcmp(method,"OPTIONS"))){
        *err=g_strdup("Explicit HTTP method or URL rejected");return NULL;
    }
    if((!body&&length)||length>POST_BODY_LIMIT||((!strcmp(method,"GET")||!strcmp(method,"HEAD"))&&body)){
        *err=g_strdup("Explicit HTTP body rejected");return NULL;
    }
    if(cancelled(h)||++h->requested>NET_MAX_REQUESTS){*err=g_strdup("Request cancelled or budget exceeded");return NULL;}
    CURL*c=curl_easy_init();if(!c){*err=g_strdup("HTTP initialization failed");return NULL;}
    Transfer t={h,g_byte_array_new(),FALSE};
    ExplicitHeaders response={g_hash_table_new_full(g_str_hash,g_str_equal,g_free,g_free),0,NULL};
    configure_http_transfer(c,h,input,&t);
    curl_easy_setopt(c,CURLOPT_HEADERFUNCTION,explicit_header);
    curl_easy_setopt(c,CURLOPT_HEADERDATA,&response);
    struct curl_slist*headers=NULL;
    if(!strcmp(method,"HEAD"))curl_easy_setopt(c,CURLOPT_NOBODY,1L);
    else if(strcmp(method,"GET")){
        curl_easy_setopt(c,CURLOPT_CUSTOMREQUEST,method);
        if(body){
            headers=curl_slist_append(headers,"Content-Type: application/octet-stream");
            if(!headers){*err=g_strdup("HTTP header allocation failed");goto failed;}
            curl_easy_setopt(c,CURLOPT_HTTPHEADER,headers);
            curl_easy_setopt(c,CURLOPT_POSTFIELDS,body);
            curl_easy_setopt(c,CURLOPT_POSTFIELDSIZE_LARGE,(curl_off_t)length);
        }
    }
    CURLcode code=curl_easy_perform(c);long status=0;char*effective=NULL,*mime=NULL;
    curl_easy_getinfo(c,CURLINFO_RESPONSE_CODE,&status);curl_easy_getinfo(c,CURLINFO_EFFECTIVE_URL,&effective);
    curl_easy_getinfo(c,CURLINFO_CONTENT_TYPE,&mime);
    if(code!=CURLE_OK||cancelled(h)||status<200||status>599){
        *err=g_strdup(cancelled(h)?"Request cancelled or deadline reached":t.too_large?"Response exceeds byte budget":curl_easy_strerror(code));goto failed;
    }
    NetResponse*r=g_new0(NetResponse,1);r->body=t.body;r->url=g_strdup(effective?effective:input);
    r->mime=g_strdup(mime?mime:"");r->status=status;r->status_text=response.reason;r->headers=response.values;
    curl_slist_free_all(headers);curl_easy_cleanup(c);return r;
failed:
    curl_slist_free_all(headers);curl_easy_cleanup(c);g_byte_array_unref(t.body);g_hash_table_unref(response.values);g_free(response.reason);return NULL;
}
typedef struct {const guint8*p;gsize len,at;} PngInput;
static cairo_status_t png_read(void*opaque,unsigned char *out,unsigned int n){PngInput*s=opaque;if(n>s->len-s->at)return CAIRO_STATUS_READ_ERROR;memcpy(out,s->p+s->at,n);s->at+=n;return CAIRO_STATUS_SUCCESS;}
static uint32_t big32(const guint8*p){return ((uint32_t)p[0]<<24)|((uint32_t)p[1]<<16)|((uint32_t)p[2]<<8)|p[3];}
static char *png_descriptor(Host*h,NetResponse*r){
    const guint8*p=r->body->data;gsize n=r->body->len;
    if(n<24||memcmp(p,"\x89PNG\r\n\x1a\n",8)||memcmp(p+12,"IHDR",4))return NULL;
    uint32_t w=big32(p+16),height=big32(p+20);
    if(!w||!height||w>1024||height>1024||(uint64_t)w*height>1024*1024)return NULL;
    char*id=g_compute_checksum_for_data(G_CHECKSUM_SHA256,p,n);
    if(!g_hash_table_contains(h->images,id)){
        if(g_hash_table_size(h->images)>=4){g_free(id);return NULL;}
        PngInput input={p,n,0};cairo_surface_t*s=cairo_image_surface_create_from_png_stream(png_read,&input);
        if(cairo_surface_status(s)!=CAIRO_STATUS_SUCCESS){cairo_surface_destroy(s);g_free(id);return NULL;}
        g_hash_table_insert(h->images,g_strdup(id),s);
    }
    char*desc=g_strdup_printf("{\"id\":\"%s\",\"width\":%u,\"height\":%u}",id,w,height);g_free(id);return desc;
}
