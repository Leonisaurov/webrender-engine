/* Cursor queries use the engine owner, never GTK's thread for JS.
 * One outstanding request per tab; new motion only replaces its current
 * coordinates/serial. No frame generation, timer, or event dispatch. */
static const char*cursor_allowed(const char*name){
    const char*names[]={"default","none","context-menu","help","pointer","progress","wait","cell","crosshair","text","vertical-text","alias","copy","move","no-drop","not-allowed","grab","grabbing","all-scroll","col-resize","row-resize","n-resize","e-resize","s-resize","w-resize","ne-resize","nw-resize","se-resize","sw-resize","ew-resize","ns-resize","nesw-resize","nwse-resize","zoom-in","zoom-out"};
    if(name)for(gsize i=0;i<G_N_ELEMENTS(names);i++)if(!strcmp(name,names[i]))return names[i];return "default";
}
static void cursor_apply(App*a,const char*raw){
    const char*name=cursor_allowed(raw);if(!strcmp(a->cursor_name,name))return;
    gtk_widget_set_cursor_from_name(a->area,name);
    GdkCursor*value=gtk_widget_get_cursor(a->area);
    const char*actual=value?gdk_cursor_get_name(value):NULL;
    if(!actual||strcmp(actual,name)){gtk_widget_set_cursor_from_name(a->area,"default");value=gtk_widget_get_cursor(a->area);actual=value?gdk_cursor_get_name(value):NULL;}
    g_strlcpy(a->cursor_name,actual?actual:"default",sizeof(a->cursor_name));
    if(a->evidence){g_print("NATIVE_CURSOR tab=%u document=%"G_GUINT64_FORMAT" requested=%s actual=%s\n",a->tab_id,a->document_id,name,actual?actual:"none");fflush(stdout);}
}
static void cursor_reset(App*a){a->cursor_serial++;cursor_apply(a,"default");}
static void cursor_send(App*a){
    if(a->closing||a->busy||!a->cursor_inside||a->cursor_inflight||!a->document_id||a->shell->active!=a||g_async_queue_length(a->queue)>32)return;
    if(a->mx<0||a->my<0||a->mx>=a->w||a->my>=a->h)return;
    Command*c=g_new0(Command,1);c->type=CURSOR_QUERY;c->epoch=g_atomic_int_get(&a->epoch);c->document_id=a->document_id;c->focus_serial=a->cursor_serial;
    c->text=g_strdup_printf("%d,%d",(int)a->mx,(int)a->my);a->cursor_inflight=c->focus_serial;
    g_mutex_lock(&a->resize_lock);a->queued_resize=NULL;g_async_queue_push(a->queue,c);g_mutex_unlock(&a->resize_lock);
}
static void cursor_refresh(App*a){if(a->cursor_inside){a->cursor_serial++;cursor_send(a);}}
static void cursor_publish(App*a,Result*r){
    if(a->cursor_inflight!=r->focus_serial)return;
    a->cursor_inflight=0;
    if(a->closing)return;
    if(r->epoch==g_atomic_int_get(&a->epoch)&&r->document_id==a->document_id&&r->focus_serial==a->cursor_serial&&a->cursor_inside&&!a->busy&&a->shell->active==a)cursor_apply(a,r->cursor);
    else if(r->focus_serial!=a->cursor_serial)cursor_send(a);
}
