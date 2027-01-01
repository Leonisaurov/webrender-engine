/* Test-only local command fixture. Exact native replay; no page execution. */
#ifndef AURORA_RENDER_HOST
#define AURORA_RENDER_HOST "../../linux/native/render_host.h"
#endif
#include AURORA_RENDER_HOST
#include <sys/resource.h>
#ifdef AURORA_MEMO_FRAME_RESET_TEST
static int frame_reset_test(void){
    gtk_init();Host h={0};const char*colors[]={"#ff0000","#0000ff"};
    for(unsigned i=0;i<2;i++){
        char*node=g_strdup_printf("{\"op\":\"image\",\"x\":0,\"y\":0,\"width\":8,\"height\":8,\"sourceX\":0,\"sourceY\":0,\"sourceWidth\":8,\"sourceHeight\":8,\"canvasWidth\":8,\"canvasHeight\":8,\"commands\":[{\"op\":\"rect\",\"x\":0,\"y\":0,\"width\":8,\"height\":8,\"color\":\"%s\"}]}",colors[i]);
        char*raw=g_strdup_printf("[%s,%s]",node,node);g_free(node);JsonParser*p=json_parser_new();
        if(!json_parser_load_from_data(p,raw,-1,NULL)){g_free(raw);g_object_unref(p);return 2;}g_free(raw);
        cairo_surface_t*s=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,8,8);cairo_t*cr=cairo_create(s);
        gboolean ok=replay(cr,json_node_get_array(json_parser_get_root(p)),&h);
        cairo_destroy(cr);g_object_unref(p);cairo_surface_flush(s);uint32_t actual=*(uint32_t*)cairo_image_surface_get_data(s);cairo_surface_destroy(s);
        if(!ok||actual!=(i?0xff0000ff:0xffff0000)||h.replay_memo)return 1;
    }
    puts("NATIVE_MEMO_SAME_HOST_FRAME_RESET_PASS");return 0;
}
#endif
int main(int argc,char**argv){
#ifdef AURORA_MEMO_FRAME_RESET_TEST
    if(argc==2&&!strcmp(argv[1],"--frame-reset"))return frame_reset_test();
#endif
    if(argc!=5)return 2;int w=atoi(argv[3]),h=atoi(argv[4]);if(w<1||h<1||w>2048||h>2048)return 2;
    char*raw=NULL;gsize len=0;if(!read_bounded(argv[1],&raw,&len,MAX_DISPLAY))return 2;
    JsonParser*p=json_parser_new();gboolean parsed=json_parser_load_from_data(p,raw,len,NULL);g_free(raw);
    if(!parsed||!JSON_NODE_HOLDS_ARRAY(json_parser_get_root(p))){g_object_unref(p);return 2;}
    gtk_init();setlocale(LC_NUMERIC,"C");Host host={0};
    cairo_surface_t*s=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,w,h);cairo_t*cr=cairo_create(s);
    gint64 replay_start=g_get_monotonic_time();
    gboolean valid=replay(cr,json_node_get_array(json_parser_get_root(p)),&host)&&cairo_surface_status(s)==CAIRO_STATUS_SUCCESS;
    gint64 replay_us=g_get_monotonic_time()-replay_start;struct rusage usage;getrusage(RUSAGE_SELF,&usage);
    printf("NATIVE_REPLAY_METRICS {\"replayUs\":%lld,\"maxRssKiB\":%ld}\n",(long long)replay_us,usage.ru_maxrss);fflush(stdout);
    cairo_destroy(cr);g_object_unref(p);if(!valid){cairo_surface_destroy(s);return 1;}
    if(cairo_surface_write_to_png(s,argv[2])!=CAIRO_STATUS_SUCCESS){cairo_surface_destroy(s);return 2;}
    host.surface=s;host.loop=g_main_loop_new(NULL,FALSE);GtkWidget*win=gtk_window_new(),*area=gtk_drawing_area_new();
    gtk_window_set_default_size(GTK_WINDOW(win),w,h);gtk_window_set_resizable(GTK_WINDOW(win),FALSE);
    gtk_drawing_area_set_content_width(GTK_DRAWING_AREA(area),w);gtk_drawing_area_set_content_height(GTK_DRAWING_AREA(area),h);
    gtk_drawing_area_set_draw_func(GTK_DRAWING_AREA(area),draw,&host,NULL);gtk_window_set_child(GTK_WINDOW(win),area);gtk_window_present(GTK_WINDOW(win));
    g_timeout_add(180,timeout_window,&host);g_main_loop_run(host.loop);gtk_window_destroy(GTK_WINDOW(win));g_main_loop_unref(host.loop);cairo_surface_destroy(s);
    return host.drawn?0:2;
}
