#include "render_host.h"
int main(int argc,char**argv){
    if(argc!=7){fprintf(stderr,"usage: %s bundle.js page.html width height output.png --headless|--window|--window-smoke\n",argv[0]);return 2;}
    int w=atoi(argv[3]),height=atoi(argv[4]);if(w<1||height<1||w>2048||height>2048)return 2;
    gboolean window=strcmp(argv[6],"--headless")!=0,smoke=!strcmp(argv[6],"--window-smoke");
    if(window&&!smoke&&strcmp(argv[6],"--window"))return 2;
    Host h={0};char *bundle=NULL,*html=NULL;gsize bs=0,hs=0;int rc=1;JsonParser*parser=NULL;JSValue engine=JS_UNDEFINED,global=JS_UNDEFINED,result=JS_UNDEFINED;
    if(!read_bounded(argv[1],&bundle,&bs,AURORA_MAX_INPUT)||!read_bounded(argv[2],&html,&hs,256*1024))goto done;
    h.rt=JS_NewRuntime();if(!h.rt)goto done;
    JS_SetMemoryLimit(h.rt,192u*1024u*1024u);JS_SetMaxStackSize(h.rt,2u*1024u*1024u);
    h.deadline=g_get_monotonic_time()+20000000;JS_SetInterruptHandler(h.rt,interrupted,&h);h.ctx=JS_NewContext(h.rt);if(!h.ctx)goto done;
    JS_SetContextOpaque(h.ctx,&h);global=JS_GetGlobalObject(h.ctx);renderer_host_fallbacks(h.ctx,global);
    const char*names[]={"__auroraNativeResourceRequest","__auroraNativeResourceStart","__auroraNativeResourcePoll","__auroraNativeResourceCancel"};
    for(size_t i=0;i<G_N_ELEMENTS(names);i++)JS_SetPropertyStr(h.ctx,global,names[i],JS_NewCFunction(h.ctx,blocked,names[i],4));
    JS_SetPropertyStr(h.ctx,global,"__auroraNativeTextMeasure",JS_NewCFunction(h.ctx,measure,"measure",1));
    JSValue loaded=JS_Eval(h.ctx,bundle,bs,"aurora-engine.js",JS_EVAL_TYPE_GLOBAL);
    if(JS_IsException(loaded)){exception(h.ctx);goto done;}JS_FreeValue(h.ctx,loaded);
    engine=JS_GetPropertyStr(h.ctx,global,"AuroraAndroid");
    JSValue fn=JS_GetPropertyStr(h.ctx,engine,"load");
    JSValue args[]={JS_NewStringLen(h.ctx,html,hs),JS_NewInt32(h.ctx,w),JS_NewInt32(h.ctx,height),JS_NewString(h.ctx,"https://aurora.local/fixture.html")};
    result=JS_Call(h.ctx,fn,engine,4,args);for(int i=0;i<4;i++)JS_FreeValue(h.ctx,args[i]);JS_FreeValue(h.ctx,fn);
    if(JS_IsException(result)){exception(h.ctx);goto done;}
    for(int i=0;JS_IsPromise(result)&&JS_PromiseState(h.ctx,result)==JS_PROMISE_PENDING;i++){
        JSContext*job=NULL;if(i>=20000||g_get_monotonic_time()>h.deadline){fprintf(stderr,"Promise budget exceeded\n");goto done;}
        int job_result=JS_ExecutePendingJob(h.rt,&job);
        if(job_result<0){exception(job?job:h.ctx);goto done;}
        if(!job_result){fprintf(stderr,"Unsettled host-dependent promise\n");goto done;}
    }
    if(JS_IsPromise(result)){
        JSPromiseStateEnum state=JS_PromiseState(h.ctx,result);
        JSValue settled=JS_PromiseResult(h.ctx,result);JS_FreeValue(h.ctx,result);result=settled;
        if(state!=JS_PROMISE_FULFILLED){const char*s=JS_ToCString(h.ctx,result);fprintf(stderr,"Aurora load rejected: %s\n",s?s:"unknown");if(s)JS_FreeCString(h.ctx,s);goto done;}
    }
    size_t dl;const char*display=JS_ToCStringLen(h.ctx,&dl,result);if(!display)goto done;
    parser=json_parser_new();gboolean parsed=dl<=MAX_DISPLAY&&json_parser_load_from_data(parser,display,(gssize)dl,NULL);
    if(parsed){char *json_path=g_strconcat(argv[5],".json",NULL);parsed=g_file_set_contents(json_path,display,(gssize)dl,NULL);g_free(json_path);}
    JS_FreeCString(h.ctx,display);
    if(!parsed||!JSON_NODE_HOLDS_ARRAY(json_parser_get_root(parser))||h.requested){fprintf(stderr,"Display list invalid or external resource requested\n");goto done;}
    JsonArray*a=json_node_get_array(json_parser_get_root(parser));if(!json_array_get_length(a)||!h.calls)goto done;
    if(window){gtk_init();setlocale(LC_NUMERIC,"C");}
    h.surface=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,w,height);cairo_t*cr=cairo_create(h.surface);
    gboolean painted=replay(cr,a,&h);cairo_destroy(cr);
    if(!painted||cairo_surface_write_to_png(h.surface,argv[5])!=CAIRO_STATUS_SUCCESS)goto done;
    JSValue diagfn=JS_GetPropertyStr(h.ctx,engine,"getModuleDiagnostics"),diag=JS_Call(h.ctx,diagfn,engine,0,NULL);JS_FreeValue(h.ctx,diagfn);
    JSValue evals=JS_GetPropertyStr(h.ctx,diag,"scriptEvaluations"),modules=JS_GetPropertyStr(h.ctx,diag,"moduleEvaluations"),tags=JS_GetPropertyStr(h.ctx,diag,"scriptTags");int32_t ev=-1,me=-1,ta=-1;
    JS_ToInt32(h.ctx,&ev,evals);JS_ToInt32(h.ctx,&me,modules);JS_ToInt32(h.ctx,&ta,tags);JS_FreeValue(h.ctx,evals);JS_FreeValue(h.ctx,modules);JS_FreeValue(h.ctx,tags);JS_FreeValue(h.ctx,diag);
    if(ev||me||ta<0){fprintf(stderr,"Script isolation assertion failed\n");goto done;}
    printf("NATIVE_AURORA_FRAME commands=%u pangoCalls=%u externalRequests=%u scriptTags=%d scriptEvaluations=%d moduleEvaluations=%d size=%dx%d\n",json_array_get_length(a),h.calls,h.requested,ta,ev,me,w,height);
    if(window){
        GtkWidget*win=gtk_window_new(),*area=gtk_drawing_area_new();h.loop=g_main_loop_new(NULL,FALSE);
        gtk_window_set_title(GTK_WINDOW(win),"Aurora Linux | native prototype");
        gtk_window_set_default_size(GTK_WINDOW(win),w,height);
        gtk_window_set_resizable(GTK_WINDOW(win),FALSE);
        gtk_drawing_area_set_content_width(GTK_DRAWING_AREA(area),w);gtk_drawing_area_set_content_height(GTK_DRAWING_AREA(area),height);
        gtk_drawing_area_set_draw_func(GTK_DRAWING_AREA(area),draw,&h,NULL);gtk_window_set_child(GTK_WINDOW(win),area);
        g_signal_connect(win,"close-request",G_CALLBACK(close_window),&h);
        gtk_window_present(GTK_WINDOW(win));if(smoke)g_timeout_add(1000,timeout_window,&h);
        g_main_loop_run(h.loop);gtk_window_destroy(GTK_WINDOW(win));g_main_loop_unref(h.loop);
        if(!h.drawn)goto done;
    }
    rc=0;
done:
    if(h.ctx){JS_FreeValue(h.ctx,result);JS_FreeValue(h.ctx,engine);JS_FreeValue(h.ctx,global);JS_FreeContext(h.ctx);}
    g_clear_object(&h.measure_layout);
    if(h.rt)JS_FreeRuntime(h.rt);
    if(h.surface)cairo_surface_destroy(h.surface);
    if(parser)g_object_unref(parser);
    g_free(bundle);g_free(html);return rc;
}
