/* Shared, exact bounded decoder and clock from the qualified GTK lab.
 * This adapter changes only the GTK ownership; no duplicated demux/decode. */
#define AURORA_MEDIA_HOST_ADAPTER 1
#include "lab.c"
#include "media-host.h"

struct MediaHost {
    Lab lab;
    GtkOverlay *parent;
    GtkWidget *pane;
    gboolean disposed;
};
static void host_draw(GtkDrawingArea *area,cairo_t *cr,int w,int h,gpointer data){
    MediaHost *host=data;
    if(host->disposed)return;
    gboolean first=host->lab.drawn<0;
    draw(area,cr,w,h,&host->lab);
    if(first){
        graphene_rect_t bounds;
        GtkRoot *root=gtk_widget_get_root(GTK_WIDGET(area));
        if(root&&gtk_widget_compute_bounds(GTK_WIDGET(area),GTK_WIDGET(root),&bounds)){
            printf("MEDIA_HOST_BOUNDS %d %d %d %d\n",(int)bounds.origin.x,(int)bounds.origin.y,w,h);
            fflush(stdout);
        }
    }
}
static void host_dispose(MediaHost *host){
    if(!host||host->disposed)return;
    Lab *l=&host->lab;host->disposed=TRUE;l->closed=TRUE;
    if(l->timer){check(g_source_remove(l->timer),"remove browser clock tick");l->timer=0;}
    step(l,"dispose",0,TRUE);
    if(l->test_audio)close_test_audio(l);
    for(int i=0;i<l->count;i++){cairo_surface_destroy(l->frames[i].surface);g_free(l->frames[i].bgra);l->retained-=RGB_BYTES;}
    JS_FreeContext(l->ctx);JS_FreeRuntime(l->rt);l->ctx=NULL;l->rt=NULL;
    if(host->pane){gtk_overlay_remove_overlay(host->parent,host->pane);host->pane=NULL;l->drawing=NULL;l->label=NULL;}
    printf("CLOSED cancelled=%d timer=%u retained=%zu runtime_freed=1\n",l->cancelled,l->timer,l->retained);fflush(stdout);
}
static void host_cancel(GtkButton *b,gpointer data){
    (void)b;MediaHost *host=data;host->lab.cancelled=TRUE;host_dispose(host);
}
static void host_button(GtkFixed *box,const char *name,int x,GCallback cb,gpointer data){
    GtkWidget *b=gtk_button_new_with_label(name);gtk_widget_set_size_request(b,90,40);
    gtk_fixed_put(box,b,x,200);g_signal_connect(b,"clicked",cb,data);
}
MediaHost *media_host_open(GtkOverlay *parent){
    check(g_strcmp0(g_getenv("AURORA_LINUX_MEDIA_LAB"),"1")==0,"explicit local media lab disabled");
    MediaHost *host=g_new0(MediaHost,1);host->parent=parent;
    Lab *l=&host->lab;l->index=-1;l->drawn=-1;l->test_audio=TRUE;
    l->pcm_window=g_malloc0((size_t)MAX_AUDIO_TICKS*sizeof(float));
    prepare(l);open_test_audio(l);
    GtkWidget *fixed=host->pane=gtk_fixed_new();gtk_widget_set_size_request(fixed,384,280);
    gtk_widget_set_halign(fixed,GTK_ALIGN_CENTER);gtk_widget_set_valign(fixed,GTK_ALIGN_CENTER);
    l->drawing=gtk_drawing_area_new();gtk_drawing_area_set_content_width(GTK_DRAWING_AREA(l->drawing),WIDTH*3);
    gtk_drawing_area_set_content_height(GTK_DRAWING_AREA(l->drawing),HEIGHT*3);
    gtk_widget_set_size_request(l->drawing,WIDTH*3,HEIGHT*3);
    gtk_fixed_put(GTK_FIXED(fixed),l->drawing,0,0);
    gtk_drawing_area_set_draw_func(GTK_DRAWING_AREA(l->drawing),host_draw,host,NULL);
    host_button(GTK_FIXED(fixed),"Play",0,G_CALLBACK(play),l);
    host_button(GTK_FIXED(fixed),"Pause",96,G_CALLBACK(pause_lab),l);
    host_button(GTK_FIXED(fixed),"Seek 1.25s",192,G_CALLBACK(seek_lab),l);
    host_button(GTK_FIXED(fixed),"Cancel",288,G_CALLBACK(host_cancel),host);
    l->label=gtk_label_new("");gtk_widget_set_size_request(l->label,384,30);gtk_fixed_put(GTK_FIXED(fixed),l->label,0,245);
    gtk_label_set_ellipsize(GTK_LABEL(l->label),PANGO_ELLIPSIZE_END);
    gtk_overlay_add_overlay(parent,fixed);gtk_overlay_set_measure_overlay(parent,fixed,FALSE);
    step(l,"snapshot",0,TRUE);l->timer=g_timeout_add(10,tick,l);
    puts("READY native_gtk=1 physical_audio_sink=0 finite_window=1");puts("MEDIA_HOST_ATTACHED actual_browser_tab=1 dom_binding=0");fflush(stdout);
    return host;
}
void media_host_pause(MediaHost *host){
    if(host&&!host->disposed&&strcmp(host->lab.state,"playing")==0)step(&host->lab,"pause",0,TRUE);
}
void media_host_destroy(MediaHost **owner){
    if(!owner||!*owner)return;
    MediaHost *host=*owner;*owner=NULL;host_dispose(host);g_free(host);
}

static MediaHost *media_owner_alloc(gboolean audio_only){
    check(g_strcmp0(g_getenv("AURORA_LINUX_MEDIA_LAB"),"1")==0,"explicit local media lab disabled");
    MediaHost *host=g_new0(MediaHost,1);
    Lab *l=&host->lab;l->index=-1;l->drawn=-1;l->test_audio=TRUE;l->audio_only=audio_only;
    l->pcm_window=g_malloc0((size_t)MAX_AUDIO_TICKS*sizeof(float));
    return host;
}
static MediaHost *media_owner_finish(MediaHost *host){Lab*l=&host->lab;
    open_test_audio(l);step(l,"snapshot",0,TRUE);
    puts("MEDIA_DOM_NATIVE_OWNER_OPEN");fflush(stdout);return host;
}
MediaHost *media_owner_open(gboolean audio_only){
    MediaHost*host=media_owner_alloc(audio_only);prepare(&host->lab);return media_owner_finish(host);
}
MediaHost *media_owner_open_bytes(gboolean audio_only,const uint8_t *bytes,size_t size){
    if(!bytes||!size||size>LAB_MAX_INPUT)return NULL;
    char*sha=g_compute_checksum_for_data(G_CHECKSUM_SHA256,bytes,size);
    gboolean authenticated=sha&&!strcmp(sha,AURORA_MEDIA_FIXTURE_SHA);
    if(!authenticated){g_free(sha);return NULL;}
    printf("MEDIA_HTTP_AUTHENTICATED bytes=%zu sha256=%s\n",size,sha);fflush(stdout);g_free(sha);
    MediaHost*host=media_owner_alloc(audio_only);prepare_bytes(&host->lab,bytes,size);return media_owner_finish(host);
}
char *media_owner_command(MediaHost *host,const char *action,int64_t target){
    if(!host||host->disposed)return NULL;
    Lab *l=&host->lab;
    if(!strcmp(action,"volume")||!strcmp(action,"muted")){
        const gboolean volume=!strcmp(action,"volume");
        if(target<0||target>(volume?1000000:1))return NULL;
        /* Account for the current interval with the previous mix. A paused
         * adjustment never submits samples or moves the portable clock. */
        if(!strcmp(l->state,"playing"))step(l,"snapshot",0,FALSE);
        if(!l->gain_configured){l->volume_ppm=1000000;l->gain_configured=TRUE;}
        if(volume)l->volume_ppm=(int)target;else l->muted=(gboolean)target;
        printf("AUDIO_GAIN volume_ppm=%d muted=%d cursor=%"PRId64" device_total=%"PRId64"\n",l->volume_ppm,l->muted,l->audio_cursor,l->device_frames);fflush(stdout);
    }else{
        if(strcmp(action,"snapshot")&&strcmp(action,"play")&&strcmp(action,"pause")&&strcmp(action,"seek"))return NULL;
        if(target<0||target>l->duration_us)return NULL;
        step(l,action,target,strcmp(action,"snapshot")!=0);
    }
    if(l->drawn!=l->index){
        l->drawn=l->index;printf("MEDIA_DOM_FRAME index=%d pos=%"PRId64"\n",l->index,l->position_us);fflush(stdout);
    }
    return g_strdup_printf("{\"state\":\"%s\",\"positionUs\":%"PRId64",\"durationUs\":%"PRId64",\"index\":%d}",l->state,l->position_us,l->duration_us,l->index);
}
cairo_surface_t *media_owner_frame(MediaHost *host){
    if(!host||host->disposed||host->lab.index<0)return NULL;
    return cairo_surface_reference(host->lab.frames[host->lab.index].surface);
}
gboolean media_owner_playing(MediaHost *host){return host&&!host->disposed&&!strcmp(host->lab.state,"playing");}
