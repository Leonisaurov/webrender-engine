/* Bounded HTTP(S) GET and explicit same-origin URL-encoded POST transport.
 * Manual redirects preserve protocol policy across every hop. No cookies,
 * credentials, proxy environment, scripting, or arbitrary file resources.
 */
#include <curl/curl.h>
#include <gdk-pixbuf/gdk-pixbuf.h>
#ifdef AURORA_HAS_WEBP
#include <webp/decode.h>
#endif
#include "text_decode.h"
#define NET_LIMIT (2u*1024u*1024u)
#define NET_MAX_REQUESTS 32u
#define NET_LIMIT_PAGE (8u*1024u*1024u)
#define POST_BODY_LIMIT 65536u
typedef struct { GByteArray *body; char *url,*mime; long status; gboolean redirected,response_post; } NetResponse;
typedef struct { Host *host; GByteArray *body; gboolean too_large; gsize limit; } Transfer;
static void net_free(NetResponse *r){if(!r)return;if(r->body)g_byte_array_unref(r->body);g_free(r->url);g_free(r->mime);g_free(r);}
static gboolean cancelled(Host*h){return g_get_monotonic_time()>h->deadline || (h->cancel_epoch&&g_atomic_int_get(h->cancel_epoch)!=h->epoch);}
static size_t net_write(char *p,size_t size,size_t nmemb,void *opaque){
    Transfer*t=opaque;if(size&&nmemb>G_MAXSIZE/size)return 0;gsize n=size*nmemb;
    if(t->body->len>t->limit||n>t->limit-t->body->len||cancelled(t->host)){t->too_large=TRUE;return 0;}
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
static NetResponse *fetch_url_bounded_policy(Host*h,const char*input,gboolean document,const char*origin,const char*post_body,gsize limit,gboolean same_origin_only,gboolean reject_redirect,char **err){
    if(!limit||limit>NET_LIMIT){*err=g_strdup("Invalid transport byte limit");return NULL;}
    if(!network_url(input)){*err=g_strdup("URL scheme or credentials rejected");return NULL;}
    if(same_origin_only&&(!origin||!same_origin(origin,input))){*err=g_strdup("Cross-origin resource refused");return NULL;}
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
        Transfer t={h,g_byte_array_new(),FALSE,limit};struct curl_slist*headers=NULL;
        curl_easy_setopt(c,CURLOPT_URL,url);curl_easy_setopt(c,CURLOPT_PROTOCOLS_STR,"http,https");
        curl_easy_setopt(c,CURLOPT_FOLLOWLOCATION,0L);curl_easy_setopt(c,CURLOPT_SSL_VERIFYPEER,1L);curl_easy_setopt(c,CURLOPT_SSL_VERIFYHOST,2L);
        curl_easy_setopt(c,CURLOPT_PROXY,"");curl_easy_setopt(c,CURLOPT_NOSIGNAL,1L);curl_easy_setopt(c,CURLOPT_NETRC,CURL_NETRC_IGNORED);
        curl_easy_setopt(c,CURLOPT_CONNECTTIMEOUT_MS,3000L);
        long remain=(long)MAX(1,(h->deadline-g_get_monotonic_time())/1000);
        curl_easy_setopt(c,CURLOPT_TIMEOUT_MS,MIN(remain,6000));curl_easy_setopt(c,CURLOPT_MAXFILESIZE_LARGE,(curl_off_t)limit);
        curl_easy_setopt(c,CURLOPT_WRITEFUNCTION,net_write);curl_easy_setopt(c,CURLOPT_WRITEDATA,&t);
        curl_easy_setopt(c,CURLOPT_NOPROGRESS,0L);curl_easy_setopt(c,CURLOPT_XFERINFOFUNCTION,net_progress);curl_easy_setopt(c,CURLOPT_XFERINFODATA,h);
        curl_easy_setopt(c,CURLOPT_USERAGENT,"Aurora-Linux-L1");curl_easy_setopt(c,CURLOPT_ACCEPT_ENCODING,"");
        if(posting){
            char*origin_header=post_origin_header(origin);
            if(origin_header){headers=curl_slist_append(NULL,origin_header);g_free(origin_header);}
            struct curl_slist*full=headers?curl_slist_append(headers,"Content-Type: application/x-www-form-urlencoded"):NULL;
            if(!full){curl_slist_free_all(headers);curl_easy_cleanup(c);g_byte_array_unref(t.body);*err=g_strdup("POST origin header unavailable");break;}
            headers=full;curl_easy_setopt(c,CURLOPT_HTTPHEADER,headers);
            curl_easy_setopt(c,CURLOPT_POST,1L);curl_easy_setopt(c,CURLOPT_POSTFIELDS,post_body);
            curl_easy_setopt(c,CURLOPT_POSTFIELDSIZE_LARGE,(curl_off_t)strlen(post_body));
        }
        if(h->hard_refresh){
            struct curl_slist*next=curl_slist_append(headers,"Cache-Control: no-cache");
            if(next){headers=next;next=curl_slist_append(headers,"Pragma: no-cache");}
            if(!next){curl_slist_free_all(headers);curl_easy_cleanup(c);g_byte_array_unref(t.body);*err=g_strdup("Hard reload headers unavailable");break;}
            headers=next;curl_easy_setopt(c,CURLOPT_HTTPHEADER,headers);
        }
        CURLcode code=curl_easy_perform(c);long status=0;char *effective=NULL,*redirect=NULL,*mime=NULL;
        curl_easy_getinfo(c,CURLINFO_RESPONSE_CODE,&status);curl_easy_getinfo(c,CURLINFO_EFFECTIVE_URL,&effective);curl_easy_getinfo(c,CURLINFO_REDIRECT_URL,&redirect);curl_easy_getinfo(c,CURLINFO_CONTENT_TYPE,&mime);curl_slist_free_all(headers);
        if(code!=CURLE_OK||cancelled(h)){*err=g_strdup(cancelled(h)?"Request cancelled or deadline reached":t.too_large?"Response exceeds byte budget":curl_easy_strerror(code));curl_easy_cleanup(c);g_byte_array_unref(t.body);break;}
        if(hop<5&&(status==301||status==302||status==303||status==307||status==308)&&redirect){
            if(reject_redirect){curl_easy_cleanup(c);g_byte_array_unref(t.body);*err=g_strdup("Authenticated script redirects refused");break;}
            char*next=g_strdup(redirect);gboolean allowed=network_url(next)&&(!secure_url(url)||secure_url(next))&&(!origin||!secure_url(origin)||secure_url(next))&&(!same_origin_only||same_origin(origin,next));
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
static NetResponse *fetch_url_bounded(Host*h,const char*input,gboolean document,const char*origin,const char*post_body,gsize limit,gboolean same_origin_only,char **err){
    return fetch_url_bounded_policy(h,input,document,origin,post_body,limit,same_origin_only,FALSE,err);
}
static NetResponse *fetch_url(Host*h,const char*input,gboolean document,const char*origin,const char*post_body,char **err){
    return fetch_url_bounded(h,input,document,origin,post_body,NET_LIMIT,FALSE,err);
}
/* Keep the old worst-case decoded memory ceiling (four 1024x1024 ARGB
 * images) but allow up to the bounded request count in small resources. */
#define IMAGE_MAX_COUNT NET_MAX_REQUESTS
#define IMAGE_MAX_PIXELS (4u*1024u*1024u)
static gboolean image_admit(Host*h,uint32_t w,uint32_t height){
    if(!w||!height||w>1024||height>1024||(uint64_t)w*height>1024u*1024u||g_hash_table_size(h->images)>=IMAGE_MAX_COUNT)return FALSE;
    uint64_t used=(uint64_t)w*height;GHashTableIter it;gpointer value;
    g_hash_table_iter_init(&it,h->images);
    while(g_hash_table_iter_next(&it,NULL,&value)){
        cairo_surface_t*surface=value;
        if(cairo_surface_get_type(surface)!=CAIRO_SURFACE_TYPE_IMAGE)return FALSE;
        used+=(uint64_t)cairo_image_surface_get_width(surface)*cairo_image_surface_get_height(surface);
        if(used>IMAGE_MAX_PIXELS)return FALSE;
    }
    return TRUE;
}
typedef struct {const guint8*p;gsize len,at;} PngInput;
static cairo_status_t png_read(void*opaque,unsigned char*out,unsigned int n){PngInput*s=opaque;if(n>s->len-s->at)return CAIRO_STATUS_READ_ERROR;memcpy(out,s->p+s->at,n);s->at+=n;return CAIRO_STATUS_SUCCESS;}
static uint32_t big32(const guint8*p){return ((uint32_t)p[0]<<24)|((uint32_t)p[1]<<16)|((uint32_t)p[2]<<8)|p[3];}
static uint32_t little32(const guint8*p){return (uint32_t)p[0]|((uint32_t)p[1]<<8)|((uint32_t)p[2]<<16)|((uint32_t)p[3]<<24);}
static uint16_t little16(const guint8*p){return (uint16_t)p[0]|((uint16_t)p[1]<<8);}
static gboolean png_dimensions(const guint8*p,gsize n,uint32_t*w,uint32_t*h){
    if(n<24||memcmp(p,"\x89PNG\r\n\x1a\n",8)||memcmp(p+12,"IHDR",4))return FALSE;
    *w=big32(p+16);*h=big32(p+20);return *w&&*h;
}
static cairo_surface_t* decode_png(const guint8*p,gsize n,uint32_t w,uint32_t height){
    PngInput input={p,n,0};cairo_surface_t*s=cairo_image_surface_create_from_png_stream(png_read,&input);
    if(cairo_surface_status(s)!=CAIRO_STATUS_SUCCESS||cairo_image_surface_get_width(s)!=(int)w||cairo_image_surface_get_height(s)!=(int)height){cairo_surface_destroy(s);return NULL;}
    return s;
}
static char* image_descriptor(const char*id,cairo_surface_t*s){
    return g_strdup_printf("{\"id\":\"%s\",\"width\":%d,\"height\":%d}",id,cairo_image_surface_get_width(s),cairo_image_surface_get_height(s));
}
/* ICO uses small fixed-size directory entries. Before any codec call validate
 * offsets, frame dimensions, and DIB palette/row bounds. PNG payloads use the
 * same native Cairo decoder as ordinary PNG images. Common uncompressed DIB
 * icons use the installed platform ICO decoder with only one validated frame.
 * No filename/MIME trust, no external-resource or executable image support. */
typedef struct {const guint8*entry,*bytes;gsize len;uint32_t w,h;uint16_t depth;gboolean png;} IconFrame;
static gboolean icon_dib_valid(const guint8*p,gsize n,uint32_t w,uint32_t h,uint16_t*depth){
    if(n<40||little32(p)!=40||little32(p+4)!=w||little32(p+8)!=2*h||little16(p+12)!=1||little32(p+16)!=0)return FALSE;
    *depth=little16(p+14);if(*depth!=1&&*depth!=4&&*depth!=8&&*depth!=24&&*depth!=32)return FALSE;
    uint32_t colors=little32(p+32),max_colors=*depth<=8?(1u<<*depth):0;
    if(colors>max_colors)return FALSE;
    if(!colors)colors=max_colors;
    uint64_t xor_stride=((uint64_t)w*(*depth)+31)/32*4,and_stride=((uint64_t)w+31)/32*4;
    return 40u+(uint64_t)colors*4+(xor_stride+and_stride)*h<=n;
}
static gboolean select_icon_frame(const guint8*p,gsize n,IconFrame*best){
    if(n<6||little16(p)!=0||little16(p+2)!=1)return FALSE;
    unsigned count=little16(p+4);if(!count||count>32||n<6u+16u*count)return FALSE;
    uint64_t best_area=0;
    for(unsigned i=0;i<count;i++){
        const guint8*e=p+6u+16u*i;
        uint32_t length=little32(e+8),offset=little32(e+12),w=e[0]?e[0]:256,h=e[1]?e[1]:256;
        if(!length||offset<6u+16u*count||offset>n||length>n-offset||e[3])return FALSE;
        const guint8*bytes=p+offset;uint32_t pw=0,ph=0;gboolean png=png_dimensions(bytes,length,&pw,&ph);
        uint16_t depth=little16(e+6);
        if(png){if(pw!=w||ph!=h)continue;depth=32;}
        else if(!icon_dib_valid(bytes,length,w,h,&depth))continue;
        uint64_t area=(uint64_t)w*h;
        if(area>best_area||(area==best_area&&depth>best->depth)||(area==best_area&&depth==best->depth&&png&&!best->png)){
            *best=(IconFrame){e,bytes,length,w,h,depth,png};best_area=area;
        }
    }
    return best_area>0;
}
/* Some platform ICO decoders hard-code a black/white palette for
 * one-bit DIBs. Read the validated two-entry BGRA palette and AND mask
 * directly for this small uncompressed monochrome-indexed subset. */
static cairo_surface_t* decode_icon_mono(const IconFrame*f){
    const guint8*p=f->bytes;uint32_t colors=little32(p+32);if(!colors)colors=2;
    if(colors!=2)return NULL;
    unsigned stride=((f->w+31u)/32u)*4u;
    const guint8*palette=p+40,*xor_bits=palette+8,*and_bits=xor_bits+stride*f->h;
    cairo_surface_t*s=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,(int)f->w,(int)f->h);
    if(cairo_surface_status(s)!=CAIRO_STATUS_SUCCESS){cairo_surface_destroy(s);return NULL;}
    cairo_surface_flush(s);guint8*dst=cairo_image_surface_get_data(s);int out_stride=cairo_image_surface_get_stride(s);
    for(uint32_t y=0;y<f->h;y++)for(uint32_t x=0;x<f->w;x++){
        uint32_t at=(f->h-1u-y)*stride+x/8u;unsigned bit=0x80u>>(x%8u);
        const guint8*q=palette+((xor_bits[at]&bit)?4:0);
        ((guint32*)(dst+y*out_stride))[x]=(and_bits[at]&bit)?0:0xff000000u|((guint32)q[2]<<16)|((guint32)q[1]<<8)|q[0];
    }
    cairo_surface_mark_dirty(s);return s;
}
static cairo_surface_t* decode_icon_dib(const IconFrame*f){
    if(f->depth==1)return decode_icon_mono(f);
    /* Single validated frame avoids letting a platform codec select or decode
     * another directory entry. The declared dimensions are at most 256x256. */
    guint8 head[22]={0,0,1,0,1,0};memcpy(head+6,f->entry,16);
    head[18]=22;head[19]=head[20]=head[21]=0;
    GError*error=NULL;GdkPixbufLoader*l=gdk_pixbuf_loader_new_with_type("ico",&error);
    if(!l){g_clear_error(&error);return NULL;}
    gboolean ok=gdk_pixbuf_loader_write(l,head,sizeof(head),&error);
    if(ok)ok=gdk_pixbuf_loader_write(l,f->bytes,f->len,&error);
    if(ok)ok=gdk_pixbuf_loader_close(l,&error);else gdk_pixbuf_loader_close(l,NULL);
    GdkPixbuf*pix=ok?gdk_pixbuf_loader_get_pixbuf(l):NULL;cairo_surface_t*surface=NULL;
    if(pix&&gdk_pixbuf_get_width(pix)==(int)f->w&&gdk_pixbuf_get_height(pix)==(int)f->h&&gdk_pixbuf_get_bits_per_sample(pix)==8){
        int channels=gdk_pixbuf_get_n_channels(pix),stride=gdk_pixbuf_get_rowstride(pix);const guint8*src=gdk_pixbuf_read_pixels(pix);
        if(src&&(channels==3||channels==4)&&stride>=(int)f->w*channels){
            surface=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,(int)f->w,(int)f->h);
            if(cairo_surface_status(surface)==CAIRO_STATUS_SUCCESS){
                cairo_surface_flush(surface);guint8*dst=cairo_image_surface_get_data(surface);int out_stride=cairo_image_surface_get_stride(surface);
                for(uint32_t y=0;y<f->h;y++)for(uint32_t x=0;x<f->w;x++){
                    const guint8*q=src+y*stride+x*channels;guint32 a=channels==4?q[3]:255u;
                    ((guint32*)(dst+y*out_stride))[x]=(a<<24)|(((q[0]*a+127u)/255u)<<16)|(((q[1]*a+127u)/255u)<<8)|((q[2]*a+127u)/255u);
                }
                cairo_surface_mark_dirty(surface);
            }else{cairo_surface_destroy(surface);surface=NULL;}
        }
    }
    g_clear_error(&error);g_object_unref(l);return surface;
}
/* Only bounded native codec input is admitted. JPEG dimensions come from
 * a frame header before decompression. GIF decoding receives a single
 * complete image and its preceding extensions, never the animation tail. */
static uint16_t big16(const guint8*p){return ((uint16_t)p[0]<<8)|p[1];}
static gboolean jpeg_dimensions(const guint8*p,gsize n,uint32_t*w,uint32_t*h){
    if(n<4||p[0]!=0xff||p[1]!=0xd8)return FALSE;
    gsize i=2;
    while(i<n){
        if(p[i++]!=0xff)return FALSE;
        while(i<n&&p[i]==0xff)i++;
        if(i>=n)return FALSE;
        guint8 marker=p[i++];
        if(marker==0xd9||marker==0xda||marker==0||marker==0xd8)return FALSE;
        if(marker==0x01||(marker>=0xd0&&marker<=0xd7))continue;
        if(n-i<2)return FALSE;
        guint16 len=big16(p+i);if(len<2||len>n-i)return FALSE;
        if(marker==0xc0||marker==0xc1||marker==0xc2){
            if(len<8||p[i+2]!=8)return FALSE;
            guint8 components=p[i+7];
            if((components!=1&&components!=3&&components!=4)||len!=8+3*components)return FALSE;
            *h=big16(p+i+3);*w=big16(p+i+5);return *w&&*h;
        }
        i+=len;
    }
    return FALSE;
}
static gboolean gif_dimensions(const guint8*p,gsize n,uint32_t*w,uint32_t*h){
    if(n<13||(memcmp(p,"GIF87a",6)&&memcmp(p,"GIF89a",6)))return FALSE;
    *w=little16(p+6);*h=little16(p+8);return *w&&*h;
}
static gboolean gif_subblocks(const guint8*p,gsize n,gsize*i){
    while(*i<n){
        guint8 len=p[(*i)++];if(!len)return TRUE;
        if(len>n-*i)return FALSE;*i+=len;
    }
    return FALSE;
}
static GByteArray* gif_first_frame(const guint8*p,gsize n,uint32_t w,uint32_t h){
    gsize i=13;
    if(p[10]&0x80){gsize table=3u*(1u<<((p[10]&7)+1));if(table>n-i)return NULL;i+=table;}
    while(i<n){
        guint8 kind=p[i++];
        if(kind==0x21){
            if(i>=n)return NULL;i++; // extension label precedes bounded subblocks
            if(!gif_subblocks(p,n,&i))return NULL;
            continue;
        }
        if(kind!=0x2c||n-i<9)return NULL;
        uint32_t x=little16(p+i),y=little16(p+i+2),fw=little16(p+i+4),fh=little16(p+i+6);guint8 flags=p[i+8];i+=9;
        if(!fw||!fh||x>w||y>h||fw>w-x||fh>h-y)return NULL;
        if(flags&0x80){gsize table=3u*(1u<<((flags&7)+1));if(table>n-i)return NULL;i+=table;}
        if(i>=n||p[i]<2||p[i]>8)return NULL;i++;
        if(!gif_subblocks(p,n,&i))return NULL;
        GByteArray*first=g_byte_array_sized_new(i+1);g_byte_array_append(first,p,i);
        const guint8 trailer=0x3b;g_byte_array_append(first,&trailer,1);return first;
    }
    return NULL;
}
typedef struct {uint32_t w,h;gboolean mismatch;} RasterSize;
static void raster_size_prepared(GdkPixbufLoader*l,int w,int h,gpointer opaque){
    RasterSize*size=opaque;
    if(w!=(int)size->w||h!=(int)size->h){size->mismatch=TRUE;gdk_pixbuf_loader_set_size(l,1,1);}
}
static cairo_surface_t* rgba_surface(const guint8*src,int stride,int channels,uint32_t w,uint32_t h){
    if(!src||(channels!=3&&channels!=4)||stride<(int)w*channels)return NULL;
    cairo_surface_t*s=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,(int)w,(int)h);
    if(cairo_surface_status(s)!=CAIRO_STATUS_SUCCESS){cairo_surface_destroy(s);return NULL;}
    cairo_surface_flush(s);guint8*dst=cairo_image_surface_get_data(s);int out_stride=cairo_image_surface_get_stride(s);
    for(uint32_t y=0;y<h;y++)for(uint32_t x=0;x<w;x++){
        const guint8*q=src+y*stride+x*channels;guint32 a=channels==4?q[3]:255u;
        ((guint32*)(dst+y*out_stride))[x]=(a<<24)|(((q[0]*a+127u)/255u)<<16)|(((q[1]*a+127u)/255u)<<8)|((q[2]*a+127u)/255u);
    }
    cairo_surface_mark_dirty(s);return s;
}
static cairo_surface_t* decode_platform_raster(const char*type,const guint8*p,gsize n,uint32_t w,uint32_t h){
    RasterSize size={w,h,FALSE};GError*error=NULL;GdkPixbufLoader*l=gdk_pixbuf_loader_new_with_type(type,&error);
    if(!l){g_clear_error(&error);return NULL;}
    g_signal_connect(l,"size-prepared",G_CALLBACK(raster_size_prepared),&size);
    gboolean ok=gdk_pixbuf_loader_write(l,p,n,&error);
    if(ok)ok=gdk_pixbuf_loader_close(l,&error);else gdk_pixbuf_loader_close(l,NULL);
    GdkPixbuf*pix=ok&&!size.mismatch?gdk_pixbuf_loader_get_pixbuf(l):NULL;cairo_surface_t*surface=NULL;
    if(pix&&gdk_pixbuf_get_width(pix)==(int)w&&gdk_pixbuf_get_height(pix)==(int)h&&gdk_pixbuf_get_bits_per_sample(pix)==8)
        surface=rgba_surface(gdk_pixbuf_read_pixels(pix),gdk_pixbuf_get_rowstride(pix),gdk_pixbuf_get_n_channels(pix),w,h);
    g_clear_error(&error);g_object_unref(l);return surface;
}
#ifdef AURORA_HAS_WEBP
static gboolean webp_dimensions(const guint8*p,gsize n,uint32_t*w,uint32_t*h){
    if(n<12||memcmp(p,"RIFF",4)||memcmp(p+8,"WEBP",4)||(uint64_t)little32(p+4)+8u!=n)return FALSE;
    WebPBitstreamFeatures f;
    if(WebPGetFeatures(p,n,&f)!=VP8_STATUS_OK||f.has_animation||f.width<=0||f.height<=0)return FALSE;
    *w=(uint32_t)f.width;*h=(uint32_t)f.height;return TRUE;
}
static cairo_surface_t* decode_static_webp(const guint8*p,gsize n,uint32_t w,uint32_t h){
    /* Dimensions and aggregate image admission checked before allocation. */
    gsize bytes=(gsize)w*h*4u;guint8*rgba=g_try_malloc(bytes);if(!rgba)return NULL;
    cairo_surface_t*s=NULL;
    if(WebPDecodeRGBAInto(p,n,rgba,bytes,(int)w*4))
        s=rgba_surface(rgba,(int)w*4,4,w,h);
    g_free(rgba);return s;
}
#endif
static char* raster_descriptor(Host*h,NetResponse*r,gboolean*terminal){
    *terminal=FALSE;
    const guint8*p=r->body->data;gsize n=r->body->len;uint32_t w=0,height=0;IconFrame icon={0};
    enum {RASTER_PNG,RASTER_ICO,RASTER_JPEG,RASTER_GIF,RASTER_WEBP} kind;
    if(png_dimensions(p,n,&w,&height))kind=RASTER_PNG;
    else if(select_icon_frame(p,n,&icon)){kind=RASTER_ICO;w=icon.w;height=icon.h;}
    else if(jpeg_dimensions(p,n,&w,&height))kind=RASTER_JPEG;
    else if(gif_dimensions(p,n,&w,&height))kind=RASTER_GIF;
#ifdef AURORA_HAS_WEBP
    else if(webp_dimensions(p,n,&w,&height))kind=RASTER_WEBP;
#endif
    else {*terminal=TRUE;return NULL;}
    char*id=g_compute_checksum_for_data(G_CHECKSUM_SHA256,p,n);cairo_surface_t*surface=g_hash_table_lookup(h->images,id);
    if(!surface){
        if(!image_admit(h,w,height)){*terminal=TRUE;g_free(id);return NULL;}
        switch(kind){
        case RASTER_PNG:surface=decode_png(p,n,w,height);break;
        case RASTER_ICO:surface=icon.png?decode_png(icon.bytes,icon.len,w,height):decode_icon_dib(&icon);break;
        case RASTER_JPEG:surface=decode_platform_raster("jpeg",p,n,w,height);break;
        case RASTER_GIF:{GByteArray*first=gif_first_frame(p,n,w,height);
            if(first){surface=decode_platform_raster("gif",first->data,first->len,w,height);g_byte_array_unref(first);}
            break;}
        case RASTER_WEBP:
#ifdef AURORA_HAS_WEBP
            surface=decode_static_webp(p,n,w,height);
#endif
            break;
        }
        if(!surface){g_free(id);return NULL;}
        g_hash_table_insert(h->images,g_strdup(id),surface);
    }
    char*desc=image_descriptor(id,surface);g_free(id);return desc;
}
