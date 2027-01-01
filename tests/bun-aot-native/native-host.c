/* Test-only bounded fixed AOT worker + exact L12 Cairo/Pango renderer. */
#define _GNU_SOURCE
#include "../../linux/native/render_host.h"
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <sys/prctl.h>
#include <sys/wait.h>
#include <unistd.h>
#define CAP (2u*1024u*1024u)
#define MAGIC 0x31525541u
#define WIDTH 960
#define HEIGHT 700
static pid_t child=-1;
static volatile sig_atomic_t stop_requested=0;
static gint64 deadline=0;
static Host host={0};
static GtkWidget *window,*area;
static gboolean nebula=FALSE;
static void signal_stop(int signum){(void)signum;stop_requested=1;}
static void reap(void){if(child>0){kill(child,SIGKILL);int status;while(waitpid(child,&status,0)<0&&errno==EINTR){}child=-1;}}
static void fail(const char*what){fprintf(stderr,"AOT_NATIVE_HOST_FAIL %s\n",what);reap();exit(1);}
static void put(uint8_t*p,uint32_t n){for(int i=0;i<4;i++)p[i]=(uint8_t)(n>>(8*i));}
static uint32_t get(const uint8_t*p){return (uint32_t)p[0]|(uint32_t)p[1]<<8|(uint32_t)p[2]<<16|(uint32_t)p[3]<<24;}
static void ready(int fd,short mask){
    while(TRUE){if(stop_requested||g_get_monotonic_time()>=deadline)fail("absolute transaction deadline or cancel");
        struct pollfd p={.fd=fd,.events=mask};int r=poll(&p,1,(int)MIN(100,(deadline-g_get_monotonic_time()+999)/1000));
        if(r<0&&errno==EINTR)continue;if(r<0)fail("poll");if(r>0)return;
    }
}
static gboolean read_exact(int fd,uint8_t*p,size_t n){size_t off=0;while(off<n){ready(fd,POLLIN);ssize_t r=read(fd,p+off,n-off);if(r<0&&errno==EINTR)continue;if(r<0)fail("read");if(!r){if(off)fail("truncated");return FALSE;}off+=(size_t)r;}return TRUE;}
static void write_exact(int fd,const uint8_t*p,size_t n){size_t off=0;while(off<n){ready(fd,POLLOUT);ssize_t r=write(fd,p+off,n-off);if(r<0&&errno==EINTR)continue;if(r<=0)fail("write");off+=(size_t)r;}}
static void send_msg(int fd,uint32_t id,uint32_t op,const char*payload,size_t n){uint8_t h[16];put(h,MAGIC);put(h+4,id);put(h+8,op);put(h+12,(uint32_t)n);write_exact(fd,h,16);if(n)write_exact(fd,(const uint8_t*)payload,n);}
static GHashTable*allowed_images(void){
    const char*files[]={"public/target/img/hero-dashboard.svg","public/target/img/showcase-analytics.svg","public/target/img/showcase-flows.svg","public/target/img/showcase-collab.svg"};
    GHashTable *allowed=g_hash_table_new_full(g_str_hash,g_str_equal,g_free,NULL);
    for(gsize i=0;i<G_N_ELEMENTS(files);i++){
        char*raw=NULL;gsize n=0;if(!read_bounded(files[i],&raw,&n,2*1024*1024))fail("fixture asset missing");
        g_hash_table_add(allowed,g_compute_checksum_for_data(G_CHECKSUM_SHA256,(const guchar*)raw,n));g_free(raw);
    }
    return allowed;
}
static void accept_image(GHashTable*allowed,const uint8_t*data,uint32_t n){
    if(!n||n>MAX_DISPLAY||g_hash_table_size(host.images)>=4)fail("asset budget");
    JsonParser*p=json_parser_new();if(!json_parser_load_from_data(p,(const char*)data,n,NULL)||!JSON_NODE_HOLDS_OBJECT(json_parser_get_root(p)))fail("asset malformed");
    JsonObject*o=json_node_get_object(json_parser_get_root(p));const char*id=str(o,"id","");
    double w=num(o,"width",0),h=num(o,"height",0);JsonNode*cmd=json_object_get_member(o,"commands");
    if(json_object_get_size(o)!=4||!g_hash_table_contains(allowed,id)||g_hash_table_contains(host.images,id)||w<1||h<1||w>1024||h>1024||floor(w)!=w||floor(h)!=h||!cmd||!JSON_NODE_HOLDS_ARRAY(cmd))fail("unsupported asset descriptor");
    cairo_surface_t*surface=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,(int)w,(int)h);cairo_t*cr=cairo_create(surface);
    if(!replay(cr,json_node_get_array(cmd),&host)||cairo_surface_status(surface)!=CAIRO_STATUS_SUCCESS)fail("asset native replay rejected");
    cairo_destroy(cr);g_hash_table_insert(host.images,g_strdup(id),surface);g_object_unref(p);
}
static void metric_reply(int wr,uint32_t id,const uint8_t*p,uint32_t n){
    if(!n||n>16384||!g_utf8_validate((const char*)p,n,NULL))fail("metric payload budget");
    JSValue arg=JS_NewStringLen(host.ctx,(const char*)p,n),v=measure(host.ctx,JS_UNDEFINED,1,&arg);JS_FreeValue(host.ctx,arg);
    if(JS_IsException(v))fail("exact native Pango metric rejected");
    size_t len=0;const char*response=JS_ToCStringLen(host.ctx,&len,v);
    if(!response||!len||len>16384)fail("metric response invalid");send_msg(wr,id,0x101,response,len);JS_FreeCString(host.ctx,response);JS_FreeValue(host.ctx,v);
}
static uint32_t transact(int wr,int rd,uint32_t id,uint32_t op,uint8_t*payload,GHashTable*allowed){
    deadline=g_get_monotonic_time()+20000000;gint64 start=g_get_monotonic_time();
    if(op==2){g_hash_table_remove_all(host.images);host.calls=0;}
    send_msg(wr,id,op,NULL,0);
    guint nested=0;gint64 metric_us=0,asset_us=0;
    while(TRUE){uint8_t h[20];if(!read_exact(rd,h,20))fail("worker closed");
        uint32_t status=get(h+8),len=get(h+12),work=get(h+16);
        if(get(h)!=MAGIC||get(h+4)!=id||len>CAP||!read_exact(rd,payload,len))fail("bad response envelope");
        if(status==1||status==2){if(op!=2||++nested>16384)fail("untrusted nested message");
            gint64 begin=g_get_monotonic_time();
            if(status==1){metric_reply(wr,id,payload,len);metric_us+=g_get_monotonic_time()-begin;}
            else{accept_image(allowed,payload,len);send_msg(wr,id,0x102,"OK",2);asset_us+=g_get_monotonic_time()-begin;}
            continue;
        }
        if(status!=0)fail("unknown response");
        printf("IPC_METRIC {\"id\":%u,\"op\":%u,\"bytes\":%u,\"worker_us\":%u,\"roundtrip_us\":%lld,\"metric_calls\":%u,\"metric_host_us\":%lld,\"asset_host_us\":%lld}\n",id,op,len,work,(long long)(g_get_monotonic_time()-start),host.calls,(long long)metric_us,(long long)asset_us);fflush(stdout);
        return len;
    }
}
static void replay_frame(const uint8_t*data,uint32_t len,const char*path){
    gint64 start=g_get_monotonic_time();
    if(!len||len>CAP)fail("frame budget");
    JsonParser*p=json_parser_new();
    if(!json_parser_load_from_data(p,(const char*)data,len,NULL)||!JSON_NODE_HOLDS_OBJECT(json_parser_get_root(p)))fail("frame malformed");
    JsonObject*o=json_node_get_object(json_parser_get_root(p));JsonNode*n=json_object_get_member(o,"commands"),*boxes=json_object_get_member(o,"boxes");
    if(!n||!boxes||!JSON_NODE_HOLDS_ARRAY(n)||!JSON_NODE_HOLDS_ARRAY(boxes)||json_array_get_length(json_node_get_array(boxes))<(nebula?100:5)||g_hash_table_size(host.images)!=(nebula?4:0))fail("insufficient real frame");
    JsonArray*a=json_node_get_array(n);if(json_array_get_length(a)<(nebula?50:5)||json_array_get_length(a)>MAX_COMMANDS)fail("display list budget");
    gint64 parsed=g_get_monotonic_time();
    cairo_surface_t*s=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,WIDTH,HEIGHT);cairo_t*cr=cairo_create(s);
    if(!replay(cr,a,&host)||cairo_surface_status(s)!=CAIRO_STATUS_SUCCESS)fail("frame native replay rejected");cairo_destroy(cr);
    gint64 painted=g_get_monotonic_time();
    if(host.surface)cairo_surface_destroy(host.surface);host.surface=s;host.drawn=FALSE;
    gtk_widget_queue_draw(area);gint64 limit=g_get_monotonic_time()+2000000;
    while(!host.drawn){while(g_main_context_iteration(NULL,FALSE)){}if(stop_requested||g_get_monotonic_time()>limit)fail("GTK actual draw deadline");g_usleep(1000);}
    gint64 drawn=g_get_monotonic_time();
    if(path&&cairo_surface_write_to_png(s,path)!=CAIRO_STATUS_SUCCESS)fail("PNG write");
    printf("NATIVE_REPLAY {\"commands\":%u,\"boxes\":%u,\"parse_us\":%lld,\"cairo_us\":%lld,\"draw_wait_us\":%lld,\"backend\":\"%s\"}\n",json_array_get_length(a),json_array_get_length(json_node_get_array(boxes)),(long long)(parsed-start),(long long)(painted-parsed),(long long)(drawn-painted),G_OBJECT_TYPE_NAME(gdk_display_get_default()));fflush(stdout);g_object_unref(p);
}
int main(int argc,char**argv){
    if(argc!=3&&argc!=4)fail("usage: host worker output.png [cancel]");
    nebula=argc==4&&!strcmp(argv[3],"nebula");
    signal(SIGPIPE,SIG_IGN);signal(SIGINT,signal_stop);signal(SIGTERM,signal_stop);
    int to[2],from[2];if(pipe(to)||pipe(from))fail("pipe");pid_t parent=getpid();child=fork();if(child<0)fail("fork");
    if(child==0){if(prctl(PR_SET_PDEATHSIG,SIGKILL)||getppid()!=parent)_exit(125);
        int in=fcntl(to[0],F_DUPFD,10),out=fcntl(from[1],F_DUPFD,10);if(in<0||out<0)_exit(125);
        close(to[0]);close(to[1]);close(from[0]);close(from[1]);if(dup2(in,3)<0||dup2(out,4)<0||dup2(STDERR_FILENO,STDOUT_FILENO)<0)_exit(125);close(in);close(out);
        if(nebula)execl(argv[1],argv[1],"--ipc","--nebula",(char*)NULL);else execl(argv[1],argv[1],"--ipc",(char*)NULL);_exit(127);}
    close(to[0]);close(from[1]);
    printf("AOT_WORKER_PID %d\n",(int)child);fflush(stdout);
    uint8_t*a=malloc(CAP),*b=malloc(CAP);if(!a||!b)fail("malloc");
    GHashTable*allowed=allowed_images();host.images=g_hash_table_new_full(g_str_hash,g_str_equal,g_free,(GDestroyNotify)cairo_surface_destroy);
    /* Tiny QuickJS context only to call the existing measure ABI exactly;
     * no engine bundle or page code is evaluated in the native host. */
    host.rt=JS_NewRuntime();if(!host.rt)fail("metric context");JS_SetMemoryLimit(host.rt,4*1024*1024);host.ctx=JS_NewContext(host.rt);if(!host.ctx)fail("metric context");JS_SetContextOpaque(host.ctx,&host);
    gtk_init();setlocale(LC_NUMERIC,"C");
    window=gtk_window_new();area=gtk_drawing_area_new();gtk_window_set_title(GTK_WINDOW(window),"Aurora test-only AOT fixed fixture");gtk_window_set_default_size(GTK_WINDOW(window),WIDTH,HEIGHT);gtk_window_set_resizable(GTK_WINDOW(window),FALSE);
    gtk_drawing_area_set_content_width(GTK_DRAWING_AREA(area),WIDTH);gtk_drawing_area_set_content_height(GTK_DRAWING_AREA(area),HEIGHT);
    gtk_drawing_area_set_draw_func(GTK_DRAWING_AREA(area),draw,&host,NULL);gtk_window_set_child(GTK_WINDOW(window),area);
    uint32_t id=0,len=0;if(transact(to[1],from[0],++id,1,a,allowed))fail("ping");
    if(argc==4&&!nebula){if(strcmp(argv[3],"cancel"))fail("unknown option");deadline=g_get_monotonic_time()+20000000;send_msg(to[1],++id,2,NULL,0);g_usleep(10000);pid_t cancelled=child;reap();if(kill(cancelled,0)==0||errno!=ESRCH)fail("worker remains after cancel");printf("AOT_NATIVE_CANCEL_REAPED\n");return 0;}
    gboolean presented=FALSE;
    for(int i=0;i<4;i++){uint32_t n=transact(to[1],from[0],++id,2,b,allowed);
        if(n<(nebula?10000:500))fail("empty frame");if(!i){memcpy(a,b,n);len=n;}else if(n!=len||memcmp(a,b,n))fail("frame drift");
        /* Present after the first surface exists: avoid paint of NULL. */
        if(!presented){host.surface=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,WIDTH,HEIGHT);gtk_window_present(GTK_WINDOW(window));presented=TRUE;}
        replay_frame(b,n,i==0?argv[2]:NULL);
        n=transact(to[1],from[0],++id,3,b,allowed);if(n!=len||memcmp(a,b,n))fail("cached frame drift");replay_frame(b,n,NULL);
    }
    if(transact(to[1],from[0],++id,4,b,allowed))fail("quit");
    close(to[1]);close(from[0]);int status;if(waitpid(child,&status,0)<0)fail("wait");child=-1;if(!WIFEXITED(status)||WEXITSTATUS(status))fail("worker exit");
    char*json=g_strconcat(argv[2],".json",NULL);if(!g_file_set_contents(json,(const char*)a,len,NULL))fail("frame artifact");g_free(json);
    gtk_window_destroy(GTK_WINDOW(window));cairo_surface_destroy(host.surface);g_hash_table_unref(host.images);g_hash_table_unref(allowed);JS_FreeContext(host.ctx);JS_FreeRuntime(host.rt);free(a);free(b);printf("AOT_NATIVE_REPLAY_PASS\n");return 0;
}
