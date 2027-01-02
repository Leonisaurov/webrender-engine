/* Shared, exact bounded decoder and clock from the qualified GTK lab.
 * This adapter changes only the GTK ownership; no duplicated demux/decode. */
#define AURORA_MEDIA_HOST_ADAPTER 1
#include "lab.c"
#include "media-host.h"

struct MediaHost {
    Lab lab;
    GtkOverlay *parent;
    GtkWidget *pane;
    gboolean disposed,feeding,progressive;
    DecoderTrack feed_tracks[2];unsigned feed_count;size_t feed_bytes;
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
    if(host->feeding){
        for(unsigned i=0;i<2;i++)decoder_release(&host->feed_tracks[i]);
        if(l->rawv)fclose(l->rawv);if(l->rawa)fclose(l->rawa);if(l->rawrgb)fclose(l->rawrgb);if(l->metadata)fclose(l->metadata);
        if(l->pcm){step(l,"dispose",0,TRUE);close_test_audio(l);}else{g_free(l->pcm_window);l->pcm_window=NULL;}
        puts("MEDIA_FEED_CANCEL before_final=1 decoder_owners=0");fflush(stdout);
    }else {step(l,"dispose",0,TRUE);if(l->test_audio)close_test_audio(l);}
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
#ifndef AURORA_MEDIA_PACKAGED
    check(g_strcmp0(g_getenv("AURORA_LINUX_MEDIA_LAB"),"1")==0,"explicit local media lab disabled");
#endif
    MediaHost *host=g_new0(MediaHost,1);
    Lab *l=&host->lab;l->index=-1;l->drawn=-1;l->test_audio=TRUE;l->audio_only=audio_only;
#ifdef AURORA_MEDIA_PACKAGED
    l->system_audio=g_strcmp0(g_getenv("AURORA_LINUX_MEDIA_TEST_SINK"),"1")!=0;
#endif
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
gboolean media_manifest_authenticated(const uint8_t*bytes,size_t size){
    if(!bytes||!size||size>8192)return FALSE;
    char*sha=g_compute_checksum_for_data(G_CHECKSUM_SHA256,bytes,size);
    gboolean valid=sha&&!strcmp(sha,AURORA_MEDIA_FIXTURE_SHA);g_free(sha);return valid;
}
MediaHost *media_feed_open(const uint8_t*bytes,size_t size,gboolean progressive,gboolean audio_only){
    MediaHost*host=media_owner_alloc(audio_only);host->feeding=TRUE;host->progressive=progressive;host->feed_bytes=size;
    Lab*l=&host->lab;open_vm(l);
    JSValue args[]={JS_NewArrayBufferCopy(l->ctx,bytes,size),JS_NewBool(l->ctx,progressive)};jsok(l,args[0]);
    JsonParser*p=host_call(l,"__auroraMediaFeedInit",2,args);JS_FreeValue(l->ctx,args[0]);JS_FreeValue(l->ctx,args[1]);
    check(json_object_get_int_member(json_node_get_object(json_parser_get_root(p)),"tracks")==(audio_only?1:2),"incremental audio-only or AVC/AAC identity");g_object_unref(p);
    #ifdef AURORA_MEDIA_PACKAGED
    if(!l->system_audio){
#endif
    l->rawv=fopen("decoded.yuv","wb");l->rawa=fopen("decoded.f32","wb");l->rawrgb=fopen("decoded.bgra","wb");l->metadata=fopen("frames.txt","w");
    check(l->rawv&&l->rawa&&l->rawrgb&&l->metadata,"incremental evidence");
#ifdef AURORA_MEDIA_PACKAGED
    }
#endif
    return host;
}
void media_feed_append(MediaHost*host,const uint8_t*bytes,size_t size,gboolean final){
    check(host&&host->feeding&&!host->disposed&&size>0&&size<=LAB_MAX_INPUT-host->feed_bytes,"bounded incremental feed");host->feed_bytes+=size;
    Lab*l=&host->lab;
    if(host->progressive&&host->feed_count)step(l,"snapshot",0,FALSE);
    JSValue args[]={JS_NewArrayBufferCopy(l->ctx,bytes,size),JS_NewBool(l->ctx,final)};jsok(l,args[0]);
    JsonParser*p=host_call(l,"__auroraMediaFeedFragment",2,args);JS_FreeValue(l->ctx,args[0]);JS_FreeValue(l->ctx,args[1]);
    JsonObject*plan=json_node_get_object(json_parser_get_root(p));JsonArray*tracks=json_object_get_array_member(plan,"tracks");
    unsigned count=l->audio_only?1:2;
    check(json_array_get_length(tracks)==count,"incremental track count");
    l->duration_us=json_object_get_int_member(plan,"durationUs");
    for(unsigned i=0;i<count;i++){
        JsonObject*track=json_array_get_object_element(tracks,i);
        check(!l->audio_only||!strcmp(json_object_get_string_member(track,"handler"),"soun"),"audio-only track identity");
        DecoderTrack*t=&host->feed_tracks[i];if(!t->codec)decoder_open(t,track);
        decoder_feed(l,t,bytes,size,track);
        printf("MEDIA_FEED_TRACK fragment=%u handler=%s packets=%u decoded=%d\n",host->feed_count,t->video?"vide":"soun",t->packets,t->frames);
    }
    if(host->progressive&&l->rawrgb){check(fflush(l->rawrgb)==0&&fflush(l->rawv)==0&&fflush(l->rawa)==0,"flush incremental evidence");}
    printf("MEDIA_FEED_RECEIPT fragment=%u final=%d bytes=%zu retained_encoded=0 video_frames=%d pcm_ticks=%"PRId64" retained_rgb=%zu\n",host->feed_count++,final,size,l->count,l->decoded_audio_ticks,l->retained);fflush(stdout);
    g_object_unref(p);
    if(host->progressive&&host->feed_count==1)media_owner_finish(host);
    if(final){
        for(unsigned i=0;i<count;i++)decoder_finish(l,&host->feed_tracks[i]);
        if(l->rawv)check(fclose(l->rawv)==0&&fclose(l->rawa)==0&&fclose(l->rawrgb)==0&&fclose(l->metadata)==0,"close incremental evidence");
        l->rawv=l->rawa=l->rawrgb=l->metadata=NULL;host->feeding=FALSE;
        printf("MEDIA_FEED_FINAL video_frames=%d pcm_ticks=%"PRId64" duration_us=%"PRId64"\n",l->count,l->decoded_audio_ticks,l->duration_us);fflush(stdout);
        if(!host->progressive)media_owner_finish(host);else step(l,"snapshot",0,FALSE);
    }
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
    return g_strdup_printf("{\"state\":\"%s\",\"positionUs\":%"PRId64",\"durationUs\":%"PRId64",\"index\":%d,\"waiting\":%s,\"final\":%s}",l->state,l->position_us,l->duration_us,l->index,l->waiting?"true":"false",host->feeding?"false":"true");
}
cairo_surface_t *media_owner_frame(MediaHost *host){
    if(!host||host->disposed||host->lab.index<0)return NULL;
    return cairo_surface_reference(host->lab.frames[host->lab.index].surface);
}
gboolean media_owner_playing(MediaHost *host){return host&&!host->disposed&&!strcmp(host->lab.state,"playing");}
