/* Linux-only DevTools UI. All data originates from the active tab's engine owner. */
static void devtools_close(App*a){
    if(!a->devtools_window)return;
    gtk_window_destroy(GTK_WINDOW(a->devtools_window));a->devtools_window=NULL;a->devtools_list=NULL;
}
static gboolean devtools_close_request(GtkWindow*w,gpointer opaque){(void)w;devtools_close(opaque);return TRUE;}
static void devtools_request(App*a,guint id,guint offset,gboolean clear){
    if(!a->devtools_window)return;
    char*payload=g_strdup_printf("%u,%u,%u,%u",a->devtools_generation,id,offset,clear?1:0);
    enqueue(a,DEVTOOLS,payload,0,0,0,0);g_free(payload);
}
static void devtools_child(GtkButton*b,gpointer opaque){App*a=opaque;guint id=GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(b),"node-id"));devtools_request(a,id,0,FALSE);}
static void devtools_parent(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;if(a->devtools_parent)devtools_request(a,a->devtools_parent,0,FALSE);}
static void devtools_next(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;devtools_request(a,a->devtools_target,a->devtools_offset+64,FALSE);}
static void devtools_previous(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;devtools_request(a,a->devtools_target,a->devtools_offset>=64?a->devtools_offset-64:0,FALSE);}
static void devtools_refresh(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;devtools_request(a,a->devtools_target,a->devtools_offset,FALSE);}
static void devtools_clear(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;g_clear_pointer(&a->devtools_error,g_free);devtools_request(a,a->devtools_target,a->devtools_offset,TRUE);}
static GtkWidget*devtools_text(GtkWidget**out){
    GtkWidget*scroll=gtk_scrolled_window_new();gtk_widget_set_vexpand(scroll,TRUE);
    *out=gtk_text_view_new();gtk_text_view_set_editable(GTK_TEXT_VIEW(*out),FALSE);gtk_text_view_set_monospace(GTK_TEXT_VIEW(*out),TRUE);
    gtk_text_view_set_wrap_mode(GTK_TEXT_VIEW(*out),GTK_WRAP_WORD_CHAR);gtk_scrolled_window_set_child(GTK_SCROLLED_WINDOW(scroll),*out);return scroll;
}
static void devtools_open(App*a){
    if(a->devtools_window){gtk_window_present(GTK_WINDOW(a->devtools_window));return;}
    GtkWidget*w=a->devtools_window=gtk_window_new();gtk_window_set_title(GTK_WINDOW(w),"Aurora DevTools");gtk_window_set_default_size(GTK_WINDOW(w),520,460);
    gtk_window_set_transient_for(GTK_WINDOW(w),GTK_WINDOW(a->window));gtk_window_set_destroy_with_parent(GTK_WINDOW(w),TRUE);
    GtkWidget*box=gtk_box_new(GTK_ORIENTATION_VERTICAL,6);gtk_widget_set_margin_start(box,8);gtk_widget_set_margin_end(box,8);gtk_widget_set_margin_top(box,8);gtk_widget_set_margin_bottom(box,8);
    GtkWidget*header=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,6);GtkWidget*refresh=gtk_button_new_with_label("Refresh");g_signal_connect(refresh,"clicked",G_CALLBACK(devtools_refresh),a);gtk_box_append(GTK_BOX(header),refresh);
    GtkWidget*close=gtk_button_new_with_label("Close");g_signal_connect_swapped(close,"clicked",G_CALLBACK(devtools_close),a);gtk_box_append(GTK_BOX(header),close);gtk_box_append(GTK_BOX(box),header);
    GtkWidget*book=gtk_notebook_new();gtk_widget_set_vexpand(book,TRUE);gtk_box_append(GTK_BOX(box),book);
    GtkWidget*elements=gtk_box_new(GTK_ORIENTATION_VERTICAL,5),*nav=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,5);
    a->devtools_up=gtk_button_new_with_label("Parent");a->devtools_prev=gtk_button_new_with_label("Previous");a->devtools_next=gtk_button_new_with_label("Next");
    g_signal_connect(a->devtools_up,"clicked",G_CALLBACK(devtools_parent),a);g_signal_connect(a->devtools_prev,"clicked",G_CALLBACK(devtools_previous),a);g_signal_connect(a->devtools_next,"clicked",G_CALLBACK(devtools_next),a);
    gtk_box_append(GTK_BOX(nav),a->devtools_up);gtk_box_append(GTK_BOX(nav),a->devtools_prev);gtk_box_append(GTK_BOX(nav),a->devtools_next);gtk_box_append(GTK_BOX(elements),nav);
    a->devtools_selected=gtk_label_new("Loading document…");gtk_label_set_wrap(GTK_LABEL(a->devtools_selected),TRUE);gtk_label_set_xalign(GTK_LABEL(a->devtools_selected),0);gtk_box_append(GTK_BOX(elements),a->devtools_selected);
    GtkWidget*sc=gtk_scrolled_window_new();gtk_widget_set_vexpand(sc,TRUE);a->devtools_list=gtk_box_new(GTK_ORIENTATION_VERTICAL,3);gtk_scrolled_window_set_child(GTK_SCROLLED_WINDOW(sc),a->devtools_list);gtk_box_append(GTK_BOX(elements),sc);
    gtk_notebook_append_page(GTK_NOTEBOOK(book),elements,gtk_label_new("Elements"));
    gtk_notebook_append_page(GTK_NOTEBOOK(book),devtools_text(&a->devtools_styles),gtk_label_new("Styles"));
    GtkWidget*console=gtk_box_new(GTK_ORIENTATION_VERTICAL,5),*warning=gtk_label_new("Engine diagnostics · page JavaScript and guest evaluation disabled");
    gtk_label_set_wrap(GTK_LABEL(warning),TRUE);gtk_box_append(GTK_BOX(console),warning);GtkWidget*clear=gtk_button_new_with_label("Clear view");g_signal_connect(clear,"clicked",G_CALLBACK(devtools_clear),a);gtk_box_append(GTK_BOX(console),clear);gtk_box_append(GTK_BOX(console),devtools_text(&a->devtools_console));gtk_notebook_append_page(GTK_NOTEBOOK(book),console,gtk_label_new("Console"));
    if(a->devtools_error)gtk_notebook_set_current_page(GTK_NOTEBOOK(book),2);
    gtk_window_set_child(GTK_WINDOW(w),box);g_signal_connect(w,"close-request",G_CALLBACK(devtools_close_request),a);
    a->devtools_generation=a->devtools_target=a->devtools_offset=a->devtools_parent=0;gtk_window_present(GTK_WINDOW(w));devtools_request(a,0,0,FALSE);
}
static void devtools_open_clicked(GtkButton*b,gpointer opaque){(void)b;Shell*s=opaque;if(s->active)devtools_open(s->active);}
static const char*dt_string(JsonObject*o,const char*k){JsonNode*n=json_object_get_member(o,k);return n&&JSON_NODE_HOLDS_VALUE(n)&&json_node_get_value_type(n)==G_TYPE_STRING?json_node_get_string(n):"";}
static guint dt_uint(JsonObject*o,const char*k){double v=num(o,k,0);return v>=0&&v<=G_MAXUINT&&floor(v)==v?(guint)v:0;}
static void devtools_publish(App*a,Result*r){
    if(!a->devtools_window||r->document_id!=a->document_id||r->focus_serial!=a->devtools_serial)return;
    JsonParser*p=json_parser_new();if(!r->devtools||!json_parser_load_from_data(p,r->devtools,-1,NULL)||!JSON_NODE_HOLDS_OBJECT(json_parser_get_root(p))){gtk_label_set_text(GTK_LABEL(a->devtools_selected),"No current document. Close and reopen after loading.");gtk_text_buffer_set_text(gtk_text_view_get_buffer(GTK_TEXT_VIEW(a->devtools_console)),a->devtools_error?a->devtools_error:"",-1);if(a->evidence){g_print("DEVTOOLS_NO_DOCUMENT browser_diagnostic=%d\n",a->devtools_error!=NULL);fflush(stdout);}g_object_unref(p);return;}
    JsonObject*o=json_node_get_object(json_parser_get_root(p));a->devtools_generation=dt_uint(o,"generation");a->devtools_target=dt_uint(o,"targetId");a->devtools_offset=dt_uint(o,"offset");a->devtools_parent=dt_uint(o,"parentId");
    JsonObject*selected=json_object_get_object_member(o,"selected");char*caption=g_strdup_printf("%s\n%s",dt_string(selected,"label"),dt_string(selected,"text"));gtk_label_set_text(GTK_LABEL(a->devtools_selected),caption);g_free(caption);
    GtkWidget*child;while((child=gtk_widget_get_first_child(a->devtools_list)))gtk_box_remove(GTK_BOX(a->devtools_list),child);
    JsonArray*nodes=json_object_get_array_member(o,"nodes");for(guint i=0;nodes&&i<json_array_get_length(nodes)&&i<64;i++){
        JsonObject*n=json_array_get_object_element(nodes,i);char*label=g_strdup_printf("%s  %s",dt_string(n,"label"),dt_string(n,"text"));GtkWidget*b=gtk_button_new_with_label(label);g_free(label);gtk_widget_set_halign(b,GTK_ALIGN_FILL);GtkWidget*l=gtk_button_get_child(GTK_BUTTON(b));if(GTK_IS_LABEL(l)){gtk_label_set_xalign(GTK_LABEL(l),0);gtk_label_set_ellipsize(GTK_LABEL(l),PANGO_ELLIPSIZE_END);}
        g_object_set_data(G_OBJECT(b),"node-id",GUINT_TO_POINTER(dt_uint(n,"id")));g_signal_connect(b,"clicked",G_CALLBACK(devtools_child),a);gtk_box_append(GTK_BOX(a->devtools_list),b);
    }
    gtk_widget_set_sensitive(a->devtools_up,a->devtools_parent!=0);gtk_widget_set_sensitive(a->devtools_prev,a->devtools_offset>=64);gtk_widget_set_sensitive(a->devtools_next,a->devtools_offset+64<dt_uint(o,"total"));
    gtk_text_buffer_set_text(gtk_text_view_get_buffer(GTK_TEXT_VIEW(a->devtools_styles)),dt_string(o,"styles"),-1);char*console=g_strdup_printf("%s%s%s",a->devtools_error?a->devtools_error:"",a->devtools_error?"\n\n":"",dt_string(o,"console"));gtk_text_buffer_set_text(gtk_text_view_get_buffer(GTK_TEXT_VIEW(a->devtools_console)),console,-1);g_free(console);
    if(a->evidence){g_print("DEVTOOLS_VIEW tab=%u document=%" G_GUINT64_FORMAT " node=%u children=%u styles=%zu console=%zu\n",a->tab_id,a->document_id,a->devtools_target,nodes?json_array_get_length(nodes):0,strlen(dt_string(o,"styles")),strlen(dt_string(o,"console")));fflush(stdout);}
    g_object_unref(p);
}
