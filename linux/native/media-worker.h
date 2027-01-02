/* Contain the existing bounded decoder and portable clock in another process.
 * Browser keeps network, source permission and DOM; child gets only finite bytes.
 * No new installed executable or helper. This is process/error isolation, not a
 * filesystem/network security sandbox. Ordinary sources remain localhost-only. */
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <spawn.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>
extern char **environ;
enum {MW_INIT=1,MW_APPEND,MW_SNAPSHOT,MW_PLAY,MW_PAUSE,MW_SEEK,MW_VOLUME,MW_MUTED,MW_STOP};
enum {MW_MAX_BYTES=1024*1024,MW_FRAME_BYTES=96*64*4,MW_REPLY_BYTES=2048};
typedef struct {uint32_t op,size,flags,reserved;int64_t target;} MWRequest;
typedef struct {uint32_t ok,text,frame,playing;} MWReply;
typedef struct {int fd;pid_t pid;gboolean playing,failed; cairo_surface_t*frame;} MediaWorker;
static gint mw_count;
static gboolean mw_io(int fd,void*data,size_t n,gboolean writing,gint64 until){
    unsigned char*p=data;
    while(n){
        gint64 remaining=until-g_get_monotonic_time();if(remaining<=0)return FALSE;
        struct pollfd f={.fd=fd,.events=writing?POLLOUT:POLLIN};
        int ready=poll(&f,1,(int)MIN((remaining+999)/1000,2000));
        if(ready<0&&errno==EINTR)continue;if(ready==0)continue;if(ready<0)return FALSE;
        ssize_t bytes=writing?send(fd,p,n,MSG_NOSIGNAL|MSG_DONTWAIT):recv(fd,p,n,MSG_DONTWAIT);
        if(bytes<0&&(errno==EAGAIN||errno==EINTR))continue;if(bytes<=0)return FALSE;
        p+=bytes;n-=bytes;
    }return TRUE;
}
static const char*mw_action(uint32_t op){
    switch(op){case MW_SNAPSHOT:return "snapshot";case MW_PLAY:return "play";case MW_PAUSE:return "pause";case MW_SEEK:return "seek";case MW_VOLUME:return "volume";case MW_MUTED:return "muted";default:return NULL;}
}
static int media_worker_main(void){
    int type=0;socklen_t sz=sizeof type;
    if(getsockopt(STDIN_FILENO,SOL_SOCKET,SO_TYPE,&type,&sz)||type!=SOCK_STREAM)return 2;
    pid_t parent=getppid();if(parent<=1||prctl(PR_SET_PDEATHSIG,SIGKILL)||getppid()!=parent||prctl(PR_SET_NO_NEW_PRIVS,1,0,0,0))return 2;
    struct rlimit mem={512u*1024u*1024u,512u*1024u*1024u},cpu={12,12},core={0,0};
    if(setrlimit(RLIMIT_AS,&mem)||setrlimit(RLIMIT_CPU,&cpu)||setrlimit(RLIMIT_CORE,&core))return 2;
    /* stdout remains diagnostic in the old decoder. Protocol uses the separate
     * inherited local socket, so no printf can corrupt framing. */
    int fd=dup(STDOUT_FILENO);if(fd<0||dup2(STDERR_FILENO,STDOUT_FILENO)<0)return 2;
    MediaHost*owner=NULL;gboolean started=FALSE;size_t total=0;unsigned parts=0;
    while(TRUE){
        MWRequest q={0};gint64 until=g_get_monotonic_time()+G_TIME_SPAN_HOUR;
        if(!mw_io(fd,&q,sizeof q,FALSE,until))break;
        if(q.reserved||q.size>MW_MAX_BYTES-total||q.flags>1)break;
        guint8*bytes=q.size?g_malloc(q.size):NULL;
        until=g_get_monotonic_time()+1500000;
        if(q.size&&!mw_io(fd,bytes,q.size,FALSE,until)){g_free(bytes);break;}
        char*reply=NULL;gboolean stop=FALSE,ok=FALSE;
        if(q.op==MW_INIT&&!owner&&q.size&&q.target==0){owner=media_feed_open(bytes,q.size,TRUE,q.flags!=0);total+=q.size;ok=owner!=NULL;}
        else if(q.op==MW_APPEND&&owner&&q.size&&parts<7&&q.target==0){media_feed_append(owner,bytes,q.size,q.flags!=0);parts++;total+=q.size;started=TRUE;ok=TRUE;}
        else if(q.op==MW_STOP&&!q.size&&!q.flags&&!q.target){media_host_destroy(&owner);ok=TRUE;stop=TRUE;}
        else if(owner&&started&&!q.size&&!q.flags&&mw_action(q.op)){reply=media_owner_command(owner,mw_action(q.op),q.target);ok=reply!=NULL;}
        g_free(bytes);
        cairo_surface_t*frame=ok&&reply?media_owner_frame(owner):NULL;
        MWReply result={.ok=ok,.text=reply?(uint32_t)strlen(reply):0,.frame=frame?MW_FRAME_BYTES:0,.playing=owner&&started&&media_owner_playing(owner)};
        if(result.text>MW_REPLY_BYTES||
           (frame&&(cairo_image_surface_get_width(frame)!=96||cairo_image_surface_get_height(frame)!=64||cairo_image_surface_get_stride(frame)!=384))){g_free(reply);if(frame)cairo_surface_destroy(frame);break;}
        until=g_get_monotonic_time()+1500000;
        gboolean sent=mw_io(fd,&result,sizeof result,TRUE,until)&&(!reply||mw_io(fd,reply,result.text,TRUE,until));
        if(frame){cairo_surface_flush(frame);sent=sent&&mw_io(fd,cairo_image_surface_get_data(frame),MW_FRAME_BYTES,TRUE,until);cairo_surface_destroy(frame);}
        g_free(reply);if(!sent||!ok||stop)break;
    }
    media_host_destroy(&owner);close(fd);return 0;
}
static void mw_reap(MediaWorker*w){
    if(w->fd>=0){close(w->fd);w->fd=-1;}
    if(w->pid>0){
        int status=0;pid_t r;gint64 deadline=g_get_monotonic_time()+100000;
        do{r=waitpid(w->pid,&status,WNOHANG);if(r==0)g_usleep(5000);}while((r==0||r<0&&errno==EINTR)&&g_get_monotonic_time()<deadline);
        if(r==0){kill(w->pid,SIGTERM);deadline=g_get_monotonic_time()+100000;do{g_usleep(5000);r=waitpid(w->pid,&status,WNOHANG);}while((r==0||r<0&&errno==EINTR)&&g_get_monotonic_time()<deadline);}
        if(r==0){kill(w->pid,SIGKILL);do{r=waitpid(w->pid,&status,0);}while(r<0&&errno==EINTR);}
        g_print("MEDIA_DECODER_REAP exit=%d signal=%d\n",r==w->pid&&WIFEXITED(status)?WEXITSTATUS(status):-1,r==w->pid&&WIFSIGNALED(status)?WTERMSIG(status):0);fflush(stdout);
        w->pid=-1;g_atomic_int_add(&mw_count,-1);
    }
    w->playing=FALSE;if(w->frame){cairo_surface_destroy(w->frame);w->frame=NULL;}
}
static char*mw_call(MediaWorker*w,uint32_t op,const void*data,size_t size,gboolean flag,int64_t target){
    if(!w||w->failed||w->fd<0||size>MW_MAX_BYTES)return NULL;
    MWRequest q={.op=op,.size=(uint32_t)size,.flags=flag,.target=target};MWReply r={0};gint64 until=g_get_monotonic_time()+1500000;
    if(!mw_io(w->fd,&q,sizeof q,TRUE,until)||(size&&!mw_io(w->fd,(void*)data,size,TRUE,until))||!mw_io(w->fd,&r,sizeof r,FALSE,until)||r.ok!=1||r.text>MW_REPLY_BYTES||(r.frame!=0&&r.frame!=MW_FRAME_BYTES)||r.playing>1)goto fail;
    char*reply=g_malloc0(r.text+1);if(r.text&&!mw_io(w->fd,reply,r.text,FALSE,until)){g_free(reply);goto fail;}
    if(r.frame){
        cairo_surface_t*surface=cairo_image_surface_create(CAIRO_FORMAT_RGB24,96,64);
        if(cairo_surface_status(surface)!=CAIRO_STATUS_SUCCESS||!mw_io(w->fd,cairo_image_surface_get_data(surface),r.frame,FALSE,until)){cairo_surface_destroy(surface);g_free(reply);goto fail;}
        cairo_surface_mark_dirty(surface);if(w->frame)cairo_surface_destroy(w->frame);w->frame=surface;
    }
    w->playing=r.playing;return reply;
fail:
    w->failed=TRUE;mw_reap(w);puts("MEDIA_DECODER_ERROR_CONTAINED");fflush(stdout);return NULL;
}
static MediaWorker*mw_open(const uint8_t*bytes,size_t size,gboolean progressive,gboolean audio_only){
    if(!progressive||!bytes||!size||size>MW_MAX_BYTES)return NULL;
    for(;;){gint n=g_atomic_int_get(&mw_count);if(n>=2)return NULL;if(g_atomic_int_compare_and_exchange(&mw_count,n,n+1))break;}
    int sockets[2];if(socketpair(AF_UNIX,SOCK_STREAM|SOCK_CLOEXEC,0,sockets)){g_atomic_int_add(&mw_count,-1);return NULL;}
    posix_spawn_file_actions_t actions;int rc=posix_spawn_file_actions_init(&actions);pid_t pid=-1;
    if(!rc){
        rc=posix_spawn_file_actions_adddup2(&actions,sockets[1],STDIN_FILENO);
        if(!rc)rc=posix_spawn_file_actions_adddup2(&actions,sockets[1],STDOUT_FILENO);
        if(!rc)rc=posix_spawn_file_actions_addclosefrom_np(&actions,3);
        char*argv[]={"/proc/self/exe","--native-media-worker",NULL};
        if(!rc)rc=posix_spawn(&pid,"/proc/self/exe",&actions,NULL,argv,environ);
        posix_spawn_file_actions_destroy(&actions);
    }
    close(sockets[1]);if(rc||pid<=0){close(sockets[0]);g_atomic_int_add(&mw_count,-1);return NULL;}
    MediaWorker*w=g_new0(MediaWorker,1);w->fd=sockets[0];w->pid=pid;g_print("MEDIA_DECODER_CHILD owner=%d active=%d\n",pid,g_atomic_int_get(&mw_count));fflush(stdout);
    char*reply=mw_call(w,MW_INIT,bytes,size,audio_only,0);if(!reply){mw_reap(w);g_free(w);return NULL;}g_free(reply);return w;
}
static gboolean mw_append(MediaWorker*w,const uint8_t*bytes,size_t size,gboolean final){
    char*reply=mw_call(w,MW_APPEND,bytes,size,final,0);gboolean ok=reply!=NULL;g_free(reply);return ok;
}
static char*mw_command(MediaWorker*w,const char*action,int64_t target){
    for(uint32_t op=MW_SNAPSHOT;op<=MW_MUTED;op++)if(!strcmp(action,mw_action(op)))return mw_call(w,op,NULL,0,FALSE,target);
    return NULL;
}
static gboolean mw_playing(MediaWorker*w){return w&&!w->failed&&w->playing;}
static cairo_surface_t*mw_frame(MediaWorker*w){return w&&w->frame?cairo_surface_reference(w->frame):NULL;}
static void mw_pause(MediaWorker*w){if(mw_playing(w)){char*reply=mw_command(w,"pause",0);g_free(reply);}}
static void mw_destroy(MediaWorker**owner){if(!owner||!*owner)return;MediaWorker*w=*owner;*owner=NULL;if(!w->failed){char*reply=mw_call(w,MW_STOP,NULL,0,FALSE,0);g_free(reply);}mw_reap(w);g_free(w);}
