/* Separate finite local-only proof. Not part of the distributed browser. */
#include <gtk/gtk.h>
#include <json-glib/json-glib.h>
#include <quickjs.h>
#include <libavcodec/avcodec.h>
#include <libavutil/imgutils.h>
#include <libswscale/swscale.h>
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <stdlib.h>
#include <inttypes.h>
#include <math.h>
#ifdef AURORA_MEDIA_PACKAGED
#include "embedded_media.h"
#endif
#ifdef AURORA_MEDIA_TEST_AUDIO
#include <alsa/asoundlib.h>
#endif

#define WIDTH 96
#define HEIGHT 64
#define MAX_FRAMES 48
#define LAB_MAX_INPUT (1024*1024)
#define MAX_AUDIO_TICKS (44100*4+4096)
#define RGB_BYTES (WIDTH*HEIGHT*4)

typedef struct {
    uint8_t *bgra;
    int64_t pts,us;
    cairo_surface_t *surface;
} Frame;
typedef struct {
    JSRuntime *rt;
    JSContext *ctx;
    int64_t deadline;
    Frame frames[MAX_FRAMES];
    int count,index,drawn;
    int64_t decoded_audio_ticks,duration_us,position_us,audio_tick;
    size_t retained;
    FILE *rawv,*rawa,*rawrgb,*metadata;
    GMainLoop *loop;
    GtkWidget *window,*drawing,*label;
    guint timer;
    gboolean cancelled,closed,audio_only,waiting;
    char state[16];
#ifdef AURORA_MEDIA_TEST_AUDIO
    gboolean test_audio;
#ifdef AURORA_MEDIA_PACKAGED
    gboolean system_audio;
#endif
    snd_pcm_t *pcm;
    float *pcm_window;
    int64_t audio_cursor,device_frames;
    gboolean gain_configured,muted;
    int volume_ppm;
#endif
} Lab;

static void die(const char *message) {
    fprintf(stderr,"LAB_FAILURE %s\n",message);
    exit(1);
}
static void check(gboolean condition,const char *message){if(!condition)die(message);}
static void ffcheck(int code,const char *operation) {
    if(code>=0)return;
    char error[AV_ERROR_MAX_STRING_SIZE];av_strerror(code,error,sizeof error);
    fprintf(stderr,"LAB_FAILURE %s: %s\n",operation,error);exit(1);
}
static void exact_write(FILE *f,const void *bytes,size_t n){
    #ifdef AURORA_MEDIA_PACKAGED
    if(!f)return;
#endif
    check(f&&fwrite(bytes,1,n,f)==n,"write evidence");
}
#ifdef AURORA_MEDIA_TEST_AUDIO
/* Explicit test-only ALSA file PCM with null slave. No config from the
 * environment, no hardware device, no real speaker. The ALSA plugin records
 * accepted frames independently of the decoder's evidence output. */
static void alsacheck(int rc,const char *op){
    if(rc>=0)return;
    fprintf(stderr,"LAB_FAILURE ALSA %s: %s\n",op,snd_strerror(rc));exit(1);
}
static void open_test_audio(Lab *l){
#ifdef AURORA_MEDIA_PACKAGED
    if(l->system_audio){
        alsacheck(snd_pcm_open(&l->pcm,"default",SND_PCM_STREAM_PLAYBACK,SND_PCM_NONBLOCK),"open system PCM");
        alsacheck(snd_pcm_set_params(l->pcm,SND_PCM_FORMAT_FLOAT_LE,SND_PCM_ACCESS_RW_INTERLEAVED,1,44100,1,50000),"configure system PCM");
        puts("AUDIO_DEVICE_OPEN backend=alsa-default physical=unmeasured rate=44100 channels=1 format=FLOAT_LE");fflush(stdout);return;
    }
#endif
    const char config[]="pcm.aurora_test { type file slave.pcm { type null } file \"audio-consumed.f32\" format \"raw\" }";
    snd_config_t *conf=NULL;snd_input_t *input=NULL;
    alsacheck(snd_config_top(&conf),"local config root");
    alsacheck(snd_input_buffer_open(&input,config,sizeof(config)-1),"local config input");
    alsacheck(snd_config_load(conf,input),"local file/null config");
    alsacheck(snd_input_close(input),"local config close");
    int rc=snd_pcm_open_lconf(&l->pcm,"aurora_test",SND_PCM_STREAM_PLAYBACK,SND_PCM_NONBLOCK,conf);
    snd_config_delete(conf);alsacheck(rc,"open explicit test PCM");
    check(snd_pcm_type(l->pcm)==SND_PCM_TYPE_FILE,"only ALSA file PCM admitted");
    alsacheck(snd_pcm_set_params(l->pcm,SND_PCM_FORMAT_FLOAT_LE,SND_PCM_ACCESS_RW_INTERLEAVED,1,44100,0,20000),"exact mono float PCM");
    snd_pcm_hw_params_t *hw;snd_pcm_hw_params_alloca(&hw);
    alsacheck(snd_pcm_hw_params_current(l->pcm,hw),"inspect PCM negotiated parameters");
    unsigned rate=0,channels=0;int dir=0;snd_pcm_format_t format;
    alsacheck(snd_pcm_hw_params_get_rate(hw,&rate,&dir),"PCM negotiated rate");
    alsacheck(snd_pcm_hw_params_get_channels(hw,&channels),"PCM negotiated channels");
    alsacheck(snd_pcm_hw_params_get_format(hw,&format),"PCM negotiated format");
    check(rate==44100&&channels==1&&format==SND_PCM_FORMAT_FLOAT_LE,"no sample rate/channel/format conversion");
    printf("AUDIO_DEVICE_OPEN backend=alsa-file-null physical=0 rate=%u channels=%u format=FLOAT_LE\n",rate,channels);fflush(stdout);
}
/* Null PCM accepts frames immediately; the shared portable monotonic clock,
 * not this virtual device, determines which media samples become due. */
static void test_audio_due(Lab *l,int64_t due){
    check(l->pcm&&l->audio_cursor>=0&&due>=l->audio_cursor&&due<=l->decoded_audio_ticks,"bounded audio device interval");
    if(due==l->audio_cursor)return;
    const int64_t start=l->audio_cursor;
    while(l->audio_cursor<due){
        snd_pcm_uframes_t n=(snd_pcm_uframes_t)MIN(due-l->audio_cursor,512);
        const float *samples=l->pcm_window+l->audio_cursor;
        float mixed[512];
        const int volume=l->gain_configured?l->volume_ppm:1000000;
        if(l->muted||volume!=1000000){
            const double gain=volume/1000000.0;
            for(snd_pcm_uframes_t i=0;i<n;i++)mixed[i]=l->muted?0.0f:(float)((double)samples[i]*gain);
            samples=mixed;
        }
        snd_pcm_sframes_t got=snd_pcm_writei(l->pcm,samples,n);
#ifdef AURORA_MEDIA_PACKAGED
        if(l->system_audio){
            gint64 deadline=g_get_monotonic_time()+120000;
            while(got==-EAGAIN&&g_get_monotonic_time()<deadline){int wait=snd_pcm_wait(l->pcm,20);if(wait<0)alsacheck(wait,"wait system PCM");got=snd_pcm_writei(l->pcm,samples,n);}
            if(got==-EPIPE||got==-ESTRPIPE){alsacheck(snd_pcm_recover(l->pcm,(int)got,1),"recover system PCM");got=snd_pcm_writei(l->pcm,samples,n);}
        }
#endif
        if(got<0)alsacheck((int)got,"write test PCM");
        check(got>0&&(snd_pcm_uframes_t)got<=n,"progress of test PCM write");
        l->audio_cursor+=got;l->device_frames+=got;
    }
    snd_pcm_sframes_t delay=0,available=snd_pcm_avail_update(l->pcm);
    if(available<0)alsacheck((int)available,"available PCM frames");
    alsacheck(snd_pcm_delay(l->pcm,&delay),"observe virtual PCM delay");
    printf("AUDIO_WRITE from=%"PRId64" to=%"PRId64" accepted=%"PRId64" device_total=%"PRId64" delay=%ld available=%ld host_us=%"PRId64"\n",
           start,due,due-start,l->device_frames,(long)delay,(long)available,(int64_t)g_get_monotonic_time());
    fflush(stdout);
}
static void close_test_audio(Lab *l){
    check(l->pcm!=NULL,"test PCM owner");
    #ifdef AURORA_MEDIA_PACKAGED
    if(l->system_audio)alsacheck(snd_pcm_drop(l->pcm),"discard queued system PCM");else
#endif
    alsacheck(snd_pcm_drain(l->pcm),"drain test PCM");
    alsacheck(snd_pcm_close(l->pcm),"close test PCM");
    l->pcm=NULL;g_free(l->pcm_window);l->pcm_window=NULL;
    printf("AUDIO_DEVICE_CLOSED accepted_frames=%"PRId64" pcm_owner=0 retained_pcm_bytes=0\n",l->device_frames);fflush(stdout);
}
#endif
/* Fixed relative path, max byte read and compile-time SHA. No arbitrary URI. */
static uint8_t *authenticated_file(const char *path,size_t limit,const char *expected,size_t *size) {
    FILE *f=fopen(path,"rb");check(f!=NULL,"open authenticated file");
    uint8_t *b=g_malloc(limit+1);
    size_t n=fread(b,1,limit+1,f);
    check(!ferror(f)&&n>0&&n<=limit&&feof(f),"bounded file");
    fclose(f);
    char *sha=g_compute_checksum_for_data(G_CHECKSUM_SHA256,b,n);
    check(sha&&strcmp(sha,expected)==0,"authenticated fixture or bundle digest mismatch");
    g_free(sha);b[n]=0;*size=n;return b;
}
static JSValue now_us(JSContext *ctx,JSValueConst this_val,int argc,JSValueConst *argv){
    (void)this_val;(void)argc;(void)argv;
    return JS_NewInt64(ctx,g_get_monotonic_time());
}
static int interrupted(JSContext *ctx,void *opaque){
    (void)ctx;Lab *l=opaque;return l->deadline&&g_get_monotonic_time()>l->deadline;
}
static void jsok(Lab *l,JSValue result){
    if(!JS_IsException(result))return;
    JSValue exception=JS_GetException(l->ctx);
    const char *str=JS_ToCString(l->ctx,exception);
    fprintf(stderr,"LAB_FAILURE QuickJS: %s\n",str?str:"unknown");
    if(str)JS_FreeCString(l->ctx,str);
    JS_FreeValue(l->ctx,exception);exit(1);
}
static JsonParser *host_call(Lab *l,const char *name,int argc,JSValue *argv) {
    JSValue g=JS_GetGlobalObject(l->ctx),fn=JS_GetPropertyStr(l->ctx,g,name);
    l->deadline=g_get_monotonic_time()+1000000;
    JSValue r=JS_Call(l->ctx,fn,JS_UNDEFINED,argc,argv);l->deadline=0;
    jsok(l,r);const char *s=JS_ToCString(l->ctx,r);
    check(s&&strlen(s)<=256*1024,"bounded host reply");
    JsonParser *p=json_parser_new();
    check(json_parser_load_from_data(p,s,-1,NULL),"JSON host reply");
    JS_FreeCString(l->ctx,s);JS_FreeValue(l->ctx,r);JS_FreeValue(l->ctx,fn);JS_FreeValue(l->ctx,g);
    check(JSON_NODE_HOLDS_OBJECT(json_parser_get_root(p)),"host reply shape");return p;
}
static void open_vm(Lab *l) {
    size_t sz=0;uint8_t *bundle=NULL;
#ifdef AURORA_MEDIA_PACKAGED
    sz=sizeof aurora_media_bundle;
    check(sz>0&&sz<=LAB_MAX_INPUT,"embedded media bundle limit");
    char*hash=g_compute_checksum_for_data(G_CHECKSUM_SHA256,aurora_media_bundle,sz);check(hash&&!strcmp(hash,AURORA_MEDIA_BUNDLE_SHA),"embedded media bundle digest");g_free(hash);
    bundle=g_memdup2(aurora_media_bundle,sz);
#else
    bundle=authenticated_file("media-bundle.js",LAB_MAX_INPUT,AURORA_MEDIA_BUNDLE_SHA,&sz);
#endif
    l->rt=JS_NewRuntime();check(l->rt!=NULL,"QuickJS runtime");
    JS_SetMemoryLimit(l->rt,24*1024*1024);JS_SetMaxStackSize(l->rt,512*1024);
    JS_SetInterruptHandler(l->rt,interrupted,l);
    l->ctx=JS_NewContext(l->rt);check(l->ctx!=NULL,"QuickJS context");
    JSValue g=JS_GetGlobalObject(l->ctx);
    check(JS_SetPropertyStr(l->ctx,g,"__auroraLabMonotonicUs",JS_NewCFunction(l->ctx,now_us,"labNow",0))>=0,"trusted monotonic clock");
    JS_FreeValue(l->ctx,g);
    l->deadline=g_get_monotonic_time()+1000000;
    JSValue r=JS_Eval(l->ctx,(const char *)bundle,sz,"media-bundle.js",JS_EVAL_TYPE_GLOBAL);
    l->deadline=0;jsok(l,r);JS_FreeValue(l->ctx,r);g_free(bundle);
}
static void video_frame(Lab *l,AVFrame *src,JsonArray *samples,struct SwsContext *sws,int track_index){
    check(l->count<MAX_FRAMES&&src->width==WIDTH&&src->height==HEIGHT&&src->format==AV_PIX_FMT_YUV420P,"bounded YUV420P video");
    JsonObject *sample=json_array_get_object_element(samples,track_index);
    int64_t pts=json_object_get_int_member(sample,"pts"),us=json_object_get_int_member(sample,"ptsUs");
    check(src->pts==pts,"decoder presentation timestamp differs from shared parser");
    if(l->count)check(us>l->frames[l->count-1].us,"nonmonotonic video output");
    for(int plane=0;plane<3;plane++){
        int w=plane?WIDTH/2:WIDTH,h=plane?HEIGHT/2:HEIGHT;
        check(src->linesize[plane]>=w,"invalid decoded plane stride");
        for(int y=0;y<h;y++)exact_write(l->rawv,src->data[plane]+y*src->linesize[plane],w);
    }
    Frame *f=&l->frames[l->count];f->pts=pts;f->us=us;f->bgra=g_malloc0(RGB_BYTES);
    uint8_t *dest[4]={f->bgra,NULL,NULL,NULL};int stride[4]={WIDTH*4,0,0,0};
    check(sws_scale(sws,(const uint8_t * const*)src->data,src->linesize,0,HEIGHT,dest,stride)==HEIGHT,"color conversion");
    f->surface=cairo_image_surface_create_for_data(f->bgra,CAIRO_FORMAT_RGB24,WIDTH,HEIGHT,WIDTH*4);
    check(cairo_surface_status(f->surface)==CAIRO_STATUS_SUCCESS,"Cairo decoded surface");
    exact_write(l->rawrgb,f->bgra,RGB_BYTES);l->retained+=RGB_BYTES;
    if(l->metadata)fprintf(l->metadata,"%d %"PRId64" %"PRId64"\n",l->count,f->pts,f->us);
    l->count++;
}
static void audio_frame(Lab *l,AVFrame *src,JsonArray *samples,int *frames){
    check(src->sample_rate==44100&&src->ch_layout.nb_channels==1&&
          (src->format==AV_SAMPLE_FMT_FLTP||src->format==AV_SAMPLE_FMT_FLT)&&src->nb_samples>0,"bounded mono float AAC");
    check(*frames<(int)json_array_get_length(samples),"unexpected AAC frame");
    JsonObject *sample=json_array_get_object_element(samples,*frames);
    int64_t pts=json_object_get_int_member(sample,"pts"),dur=json_object_get_int_member(sample,"duration");
    check(src->pts==pts&&pts==l->decoded_audio_ticks&&dur==src->nb_samples,"AAC pts/duration mismatch");
    check(l->decoded_audio_ticks+src->nb_samples<=MAX_AUDIO_TICKS,"audio tick budget");
    const float *pcm=(const float*)src->extended_data[0];
    for(int i=0;i<src->nb_samples;i++)check(isfinite(pcm[i]),"nonfinite audio");
    exact_write(l->rawa,pcm,(size_t)src->nb_samples*sizeof(float));
#ifdef AURORA_MEDIA_TEST_AUDIO
    if(l->test_audio)memcpy(l->pcm_window+l->decoded_audio_ticks,pcm,(size_t)src->nb_samples*sizeof(float));
#endif
    l->decoded_audio_ticks+=src->nb_samples;(*frames)++;
}
static void drain(Lab *l,AVCodecContext *codec,AVFrame *frame,gboolean video,JsonArray *samples,
                  struct SwsContext *sws,int *frames,gboolean flushing) {
    while(TRUE){
        int rc=avcodec_receive_frame(codec,frame);
        if(rc==AVERROR_EOF)return;
        if(rc==AVERROR(EAGAIN)){check(!flushing,"incomplete decoder flush");return;}
        ffcheck(rc,"receive frame");
        if(video){video_frame(l,frame,samples,sws,*frames);(*frames)++;}else audio_frame(l,frame,samples,frames);
        av_frame_unref(frame);
    }
}
typedef struct {
    AVCodecContext*codec;AVFrame*frame;AVPacket*packet;struct SwsContext*sws;
    JsonArray*samples;gboolean video;int timescale,frames;unsigned packets;
} DecoderTrack;
static void decoder_open(DecoderTrack*t,JsonObject*track){
    const char *handler=json_object_get_string_member(track,"handler");gboolean video=strcmp(handler,"vide")==0;
    check(video||strcmp(handler,"soun")==0,"track handler");
    const AVCodec *decoder=avcodec_find_decoder(video?AV_CODEC_ID_H264:AV_CODEC_ID_AAC);
    check(decoder!=NULL,"platform decoder available");
    AVCodecContext *codec=avcodec_alloc_context3(decoder);check(codec!=NULL,"decoder context");
    codec->thread_count=1;codec->max_pixels=WIDTH*HEIGHT*2;
    int timescale=(int)json_object_get_int_member(track,"timescale");check(timescale>0,"track clock");
    codec->pkt_timebase=(AVRational){1,timescale};
    if(video){codec->width=WIDTH;codec->height=HEIGHT;}
    JsonArray *desc=json_object_get_array_member(track,"description");
    guint cfg_len=json_array_get_length(desc);
    check(cfg_len>0&&cfg_len<=4096,"codec configuration length");
    codec->extradata=av_mallocz(cfg_len+AV_INPUT_BUFFER_PADDING_SIZE);check(codec->extradata!=NULL,"codec extradata");
    codec->extradata_size=(int)cfg_len;
    for(guint i=0;i<cfg_len;i++){int64_t v=json_array_get_int_element(desc,i);check(v>=0&&v<=255,"codec byte");codec->extradata[i]=(uint8_t)v;}
    ffcheck(avcodec_open2(codec,decoder,NULL),"open decoder");
    AVFrame *frame=av_frame_alloc();AVPacket *packet=av_packet_alloc();check(frame&&packet,"decoder buffers");
    struct SwsContext *sws=video?sws_getContext(WIDTH,HEIGHT,AV_PIX_FMT_YUV420P,WIDTH,HEIGHT,AV_PIX_FMT_BGRA,SWS_POINT,NULL,NULL,NULL):NULL;
    if(video)check(sws!=NULL,"pixel conversion context");

    t->codec=codec;t->frame=frame;t->packet=packet;t->sws=sws;t->video=video;t->timescale=timescale;t->samples=json_array_new();
}
static void decoder_feed(Lab*l,DecoderTrack*t,const uint8_t*bytes,size_t size,JsonObject*track){
    AVCodecContext*codec=t->codec;AVFrame*frame=t->frame;AVPacket*packet=t->packet;struct SwsContext*sws=t->sws;gboolean video=t->video;
    JsonArray*samples=json_object_get_array_member(track,"samples");guint n=json_array_get_length(samples);
    check(n>0&&t->packets+n<=512,"cumulative packet count");
    check(t->timescale==json_object_get_int_member(track,"timescale")&&t->video==!strcmp(json_object_get_string_member(track,"handler"),"vide"),"stable track identity");
    for(guint i=0;i<n;i++)json_array_add_element(t->samples,json_node_copy(json_array_get_element(samples,i)));
    t->packets+=n;
    for(guint i=0;i<n;i++){
        JsonObject *s=json_array_get_object_element(samples,i);
        int64_t offset=json_object_get_int_member(s,"offset"),len=json_object_get_int_member(s,"size");
        check(offset>=0&&len>0&&len<=65536&&(uint64_t)offset+(uint64_t)len<=size,"packet range");
        ffcheck(av_new_packet(packet,(int)len),"packet allocation");
        memcpy(packet->data,bytes+offset,(size_t)len);
        packet->pts=json_object_get_int_member(s,"pts");packet->dts=json_object_get_int_member(s,"dts");
        packet->duration=json_object_get_int_member(s,"duration");
        if(json_object_get_boolean_member(s,"keyframe"))packet->flags|=AV_PKT_FLAG_KEY;
        ffcheck(avcodec_send_packet(codec,packet),"send portable-parser packet");
        av_packet_unref(packet);drain(l,codec,frame,video,t->samples,sws,&t->frames,FALSE);
    }

}
static void decoder_release(DecoderTrack*t){
    if(t->sws)sws_freeContext(t->sws);
    av_packet_free(&t->packet);av_frame_free(&t->frame);avcodec_free_context(&t->codec);
    if(t->samples)json_array_unref(t->samples);memset(t,0,sizeof *t);
}
static void decoder_finish(Lab*l,DecoderTrack*t){
    ffcheck(avcodec_send_packet(t->codec,NULL),"flush decoder");
    drain(l,t->codec,t->frame,t->video,t->samples,t->sws,&t->frames,TRUE);
    check(t->frames==(int)t->packets,"one actual decoded frame per admitted sample");
    fprintf(stdout,"TRACK handler=%s packets=%u decoded=%d timebase=%d decoder=%s\n",t->video?"vide":"soun",t->packets,t->frames,t->timescale,t->codec->codec->name);
    decoder_release(t);
}
static void decode_track(Lab*l,const uint8_t*bytes,size_t size,JsonObject*track){
    DecoderTrack t={0};decoder_open(&t,track);decoder_feed(l,&t,bytes,size,track);decoder_finish(l,&t);
}
static void prepare_bytes(Lab *l,const uint8_t *bytes,size_t size) {
    open_vm(l);
    JSValue a=JS_NewArrayBufferCopy(l->ctx,bytes,size);jsok(l,a);
    JsonParser *p=host_call(l,"__auroraMediaPlan",1,&a);JS_FreeValue(l->ctx,a);
    JsonObject *plan=json_node_get_object(json_parser_get_root(p));
    l->duration_us=json_object_get_int_member(plan,"durationUs");
    check(l->duration_us>0&&l->duration_us<=4000000,"clip duration budget");
    JsonArray *tracks=json_object_get_array_member(plan,"tracks");
    check(json_array_get_length(tracks)==(l->audio_only?1:2),"exact admitted track count");
    l->rawv=fopen("decoded.yuv","wb");l->rawa=fopen("decoded.f32","wb");l->rawrgb=fopen("decoded.bgra","wb");l->metadata=fopen("frames.txt","w");
    check(l->rawv&&l->rawa&&l->rawrgb&&l->metadata,"evidence files");
    for(guint i=0;i<json_array_get_length(tracks);i++)decode_track(l,bytes,size,json_array_get_object_element(tracks,i));
    check((l->audio_only?l->count==0:l->count>0)&&l->decoded_audio_ticks>0&&l->retained<=MAX_FRAMES*RGB_BYTES,"decoded window");
    check(fclose(l->rawv)==0&&fclose(l->rawa)==0&&fclose(l->rawrgb)==0&&fclose(l->metadata)==0,"close evidence");
    g_object_unref(p);
    printf("DECODED video_frames=%d pcm_ticks=%"PRId64" retained_rgb_bytes=%zu duration_us=%"PRId64" encoded_bytes=%zu\n",
        l->count,l->decoded_audio_ticks,l->retained,l->duration_us,size);fflush(stdout);
}
static void prepare(Lab *l){
    size_t size=0;uint8_t *bytes=authenticated_file("fixture.mp4",LAB_MAX_INPUT,AURORA_MEDIA_FIXTURE_SHA,&size);
    prepare_bytes(l,bytes,size);g_free(bytes);
}
static void step(Lab *l,const char *action,int64_t target,gboolean force){
#ifdef AURORA_MEDIA_TEST_AUDIO
    const gboolean was_playing=strcmp(l->state,"playing")==0;
    const gboolean seek=strcmp(action,"seek")==0;
    const gboolean replay=strcmp(action,"play")==0&&strcmp(l->state,"ended")==0;
    if(l->test_audio&&seek&&was_playing)step(l,"snapshot",0,FALSE);
#endif
    JSValue argv[2]={JS_NewString(l->ctx,action),JS_NewInt64(l->ctx,target)};
    JsonParser *p=host_call(l,"__auroraMediaClock",2,argv);
    JS_FreeValue(l->ctx,argv[0]);JS_FreeValue(l->ctx,argv[1]);
    JsonObject *o=json_node_get_object(json_parser_get_root(p));
    const char *state=json_object_get_string_member(o,"state");int idx=(int)json_object_get_int_member(o,"index");
    int64_t pos=json_object_get_int_member(o,"positionUs"),ticks=json_object_get_int_member(o,"audioTick");
    check((l->audio_only?idx==-1:idx>=0&&idx<l->count)&&pos>=0&&pos<=l->duration_us&&ticks>=0&&ticks<=l->decoded_audio_ticks,"clock window");
    l->position_us=pos;l->audio_tick=ticks;
    gboolean waiting=json_object_get_boolean_member(o,"waiting");
    if(waiting!=l->waiting){l->waiting=waiting;printf("MEDIA_CLOCK_%s pos=%"PRId64" ticks=%"PRId64"\n",waiting?"WAIT":!strcmp(state,"playing")?"RESUME":"WAIT_END",pos,ticks);fflush(stdout);}
#ifdef AURORA_MEDIA_TEST_AUDIO
    if(l->test_audio){
        if(seek||replay){
            l->audio_cursor=replay?0:ticks;
            printf("AUDIO_CURSOR action=%s start=%"PRId64" device_total=%"PRId64"\n",action,l->audio_cursor,l->device_frames);fflush(stdout);
        }
        if((was_playing&&!seek)||strcmp(state,"playing")==0)test_audio_due(l,ticks);
#ifdef AURORA_MEDIA_PACKAGED
        if(l->system_audio&&(seek||(!strcmp(action,"pause"))||!strcmp(action,"dispose"))){alsacheck(snd_pcm_drop(l->pcm),"discard stale queued system PCM");alsacheck(snd_pcm_prepare(l->pcm),"prepare system PCM");}
#endif
    }
#endif
    if(l->index!=idx){l->index=idx;if(l->drawing)gtk_widget_queue_draw(l->drawing);}
    if(strcmp(l->state,state)!=0||force){
        g_strlcpy(l->state,state,sizeof l->state);
        printf("STATE action=%s state=%s pos=%"PRId64" virtual_audio_tick=%"PRId64" index=%d\n",action,state,pos,ticks,idx);fflush(stdout);
    }
    if(l->label){
        const char *sink="PCM decoded; no audio sink";
#ifdef AURORA_MEDIA_TEST_AUDIO
        if(l->test_audio)sink="PCM via ALSA test file/null";
#endif
        char *label=g_strdup_printf("%s  %0.2fs / %0.2fs  •  %s",state,pos/1e6,l->duration_us/1e6,sink);
        gtk_label_set_text(GTK_LABEL(l->label),label);g_free(label);
    }
    g_object_unref(p);
}
static void draw(GtkDrawingArea *area,cairo_t *cr,int width,int height,gpointer data){
    (void)area;Lab *l=data;check(width==WIDTH*3&&height==HEIGHT*3,"actual drawing area geometry");
    cairo_set_source_rgb(cr,0,0,0);cairo_paint(cr);
    if(l->index<0)return;
    Frame *f=&l->frames[l->index];
    cairo_save(cr);cairo_scale(cr,3,3);cairo_set_source_surface(cr,f->surface,0,0);
    cairo_pattern_set_filter(cairo_get_source(cr),CAIRO_FILTER_NEAREST);cairo_paint(cr);cairo_restore(cr);
    if(l->drawn!=l->index){
        l->drawn=l->index;printf("DRAW index=%d pts_us=%"PRId64" pos=%"PRId64"\n",l->index,f->us,l->position_us);fflush(stdout);
    }
}
static gboolean tick(gpointer data){
    Lab *l=data;
    if(l->closed)return G_SOURCE_REMOVE;
    step(l,"snapshot",0,FALSE);return G_SOURCE_CONTINUE;
}
static void play(GtkButton *b,gpointer data){(void)b;step(data,"play",0,TRUE);}
static void pause_lab(GtkButton *b,gpointer data){(void)b;step(data,"pause",0,TRUE);}
static void seek_lab(GtkButton *b,gpointer data){(void)b;step(data,"seek",1250000,TRUE);}
#ifndef AURORA_MEDIA_HOST_ADAPTER
static void close_lab(Lab *l){
    if(l->closed)return;
    l->closed=TRUE;
    if(l->timer){check(g_source_remove(l->timer),"remove clock tick");l->timer=0;}
    step(l,"dispose",0,TRUE);
#ifdef AURORA_MEDIA_TEST_AUDIO
    if(l->test_audio)close_test_audio(l);
#endif
    gtk_window_destroy(GTK_WINDOW(l->window));g_main_loop_quit(l->loop);
}
static void cancel(GtkButton *b,gpointer data){(void)b;Lab *l=data;l->cancelled=TRUE;close_lab(l);}
static gboolean window_close(GtkWindow *w,gpointer data){(void)w;close_lab(data);return TRUE;}
static void button(GtkFixed *box,const char *name,int x,GCallback callback,Lab *l){
    GtkWidget *b=gtk_button_new_with_label(name);gtk_widget_set_size_request(b,90,40);
    gtk_fixed_put(box,b,x,200);g_signal_connect(b,"clicked",callback,l);
}
int main(int argc,char **argv){
    (void)argv;
    check(argc==1&&g_strcmp0(g_getenv("AURORA_LINUX_MEDIA_LAB"),"1")==0,"explicit local media lab disabled");
    Lab l={.index=-1,.drawn=-1};
#ifdef AURORA_MEDIA_TEST_AUDIO
    l.test_audio=g_strcmp0(g_getenv("AURORA_LINUX_MEDIA_AUDIO_TEST"),"1")==0;
    if(l.test_audio)l.pcm_window=g_malloc0((size_t)MAX_AUDIO_TICKS*sizeof(float));
#else
    check(g_strcmp0(g_getenv("AURORA_LINUX_MEDIA_AUDIO_TEST"),"1")!=0,"ALSA test PCM not compiled");
#endif
    prepare(&l);
#ifdef AURORA_MEDIA_TEST_AUDIO
    if(l.test_audio)open_test_audio(&l);
#endif
    gtk_init();l.loop=g_main_loop_new(NULL,FALSE);
    l.window=gtk_window_new();gtk_window_set_title(GTK_WINDOW(l.window),"Aurora Native Media Lab");
    gtk_window_set_default_size(GTK_WINDOW(l.window),384,280);
    gtk_window_set_resizable(GTK_WINDOW(l.window),FALSE);gtk_window_set_decorated(GTK_WINDOW(l.window),FALSE);
    GtkWidget *fixed=gtk_fixed_new();gtk_window_set_child(GTK_WINDOW(l.window),fixed);
    l.drawing=gtk_drawing_area_new();gtk_drawing_area_set_content_width(GTK_DRAWING_AREA(l.drawing),WIDTH*3);
    gtk_drawing_area_set_content_height(GTK_DRAWING_AREA(l.drawing),HEIGHT*3);
    gtk_widget_set_size_request(l.drawing,WIDTH*3,HEIGHT*3);
    gtk_fixed_put(GTK_FIXED(fixed),l.drawing,0,0);
    gtk_drawing_area_set_draw_func(GTK_DRAWING_AREA(l.drawing),draw,&l,NULL);
    button(GTK_FIXED(fixed),"Play",0,G_CALLBACK(play),&l);
    button(GTK_FIXED(fixed),"Pause",96,G_CALLBACK(pause_lab),&l);
    button(GTK_FIXED(fixed),"Seek 1.25s",192,G_CALLBACK(seek_lab),&l);
    button(GTK_FIXED(fixed),"Cancel",288,G_CALLBACK(cancel),&l);
    l.label=gtk_label_new("");gtk_widget_set_size_request(l.label,384,30);gtk_fixed_put(GTK_FIXED(fixed),l.label,0,245);
    gtk_label_set_ellipsize(GTK_LABEL(l.label),PANGO_ELLIPSIZE_END);
    g_signal_connect(l.window,"close-request",G_CALLBACK(window_close),&l);
    step(&l,"snapshot",0,TRUE);gtk_window_present(GTK_WINDOW(l.window));
    l.timer=g_timeout_add(10,tick,&l);
    puts("READY native_gtk=1 physical_audio_sink=0 finite_window=1");fflush(stdout);
    g_main_loop_run(l.loop);
    for(int i=0;i<l.count;i++){cairo_surface_destroy(l.frames[i].surface);g_free(l.frames[i].bgra);l.retained-=RGB_BYTES;}
    JS_FreeContext(l.ctx);JS_FreeRuntime(l.rt);g_main_loop_unref(l.loop);
    printf("CLOSED cancelled=%d timer=%u retained=%zu runtime_freed=1\n",l.cancelled,l.timer,l.retained);fflush(stdout);
    return 0;
}

#endif /* standalone lab only */
