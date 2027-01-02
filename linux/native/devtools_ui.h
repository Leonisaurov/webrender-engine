/* Linux-only DevTools UI. All data originates from the active tab's engine owner. */
static gboolean devtools_opened(App*a){return a->devtools_panel!=NULL;}
static void devtools_set_highlight(App*a,gboolean visible,double x,double y,double w,double h){
    a->dt_highlight=visible;a->dt_x=x;a->dt_y=y;a->dt_w=w;a->dt_h=h;gtk_widget_queue_draw(a->area);
    if(a->evidence&&visible){g_print("DEVTOOLS_HIGHLIGHT tab=%u bounds=%.2f,%.2f,%.2f,%.2f\n",a->tab_id,x,y,w,h);fflush(stdout);}
}
static void devtools_close(App*a){
    if(a->context_menu){g_object_set_data(G_OBJECT(a->context_menu),"context-pending",NULL);gtk_popover_popdown(GTK_POPOVER(a->context_menu));}
    if(!devtools_opened(a))return;
    if(a->devtools_window)gtk_window_destroy(GTK_WINDOW(a->devtools_window));
    else gtk_overlay_remove_overlay(GTK_OVERLAY(a->root),a->devtools_panel);
    a->devtools_window=NULL;a->devtools_panel=NULL;a->devtools_list=NULL;devtools_set_highlight(a,FALSE,0,0,0,0);
}
static gboolean devtools_close_request(GtkWindow*w,gpointer opaque){(void)w;devtools_close(opaque);return TRUE;}
static void devtools_request(App*a,guint id,guint offset,gboolean clear){
    if(!devtools_opened(a))return;
    g_object_set_data(G_OBJECT(a->devtools_panel),"tree-pending",GINT_TO_POINTER(1));
    char*payload=g_strdup_printf("%u,%u,%u,%u",a->devtools_generation,id,offset,clear?1:0);
    enqueue(a,DEVTOOLS,payload,0,0,0,0);g_free(payload);
}
static void devtools_point(App*a,double x,double y){
    if(devtools_opened(a))g_object_set_data(G_OBJECT(a->devtools_panel),"tree-pending",GINT_TO_POINTER(1));
    char*payload=g_strdup_printf("{\"op\":\"at\",\"x\":%.4f,\"y\":%.4f}",x,y);enqueue(a,DEVTOOLS,payload,0,0,0,0);g_free(payload);
}
static void devtools_highlight_node(App*a,guint id){
    if(!devtools_opened(a)||!id||a->dt_rebuilding||g_object_get_data(G_OBJECT(a->devtools_panel),"tree-pending"))return;
    char*payload=g_strdup_printf("{\"op\":\"highlight\",\"generation\":%u,\"id\":%u}",a->devtools_generation,id);
    enqueue(a,DEVTOOLS,payload,0,0,0,0);g_free(payload);
}
static void devtools_row_enter(GtkEventControllerMotion*c,double x,double y,gpointer opaque){
    (void)x;(void)y;App*a=opaque;GtkWidget*w=gtk_event_controller_get_widget(GTK_EVENT_CONTROLLER(c));devtools_highlight_node(a,GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(w),"node-id")));
}
static void devtools_row_leave(GtkEventControllerMotion*c,gpointer opaque){(void)c;App*a=opaque;devtools_highlight_node(a,a->devtools_target);}
static void devtools_edit(GtkButton*b,gpointer opaque){
    (void)b;App*a=opaque;if(!devtools_opened(a)||!a->devtools_target)return;
    const char*name=gtk_editable_get_text(GTK_EDITABLE(a->dt_property)),*value=gtk_editable_get_text(GTK_EDITABLE(a->dt_value));
    if(strlen(name)>128||strlen(value)>2048)return;
    JsonBuilder*j=json_builder_new();json_builder_begin_object(j);
    json_builder_set_member_name(j,"op");json_builder_add_string_value(j,"edit");json_builder_set_member_name(j,"generation");json_builder_add_int_value(j,a->devtools_generation);
    json_builder_set_member_name(j,"id");json_builder_add_int_value(j,a->devtools_target);json_builder_set_member_name(j,"name");json_builder_add_string_value(j,name);json_builder_set_member_name(j,"value");json_builder_add_string_value(j,value);
    json_builder_set_member_name(j,"important");json_builder_add_boolean_value(j,gtk_check_button_get_active(GTK_CHECK_BUTTON(a->dt_important)));json_builder_end_object(j);
    JsonNode*n=json_builder_get_root(j);JsonGenerator*g=json_generator_new();json_generator_set_root(g,n);char*payload=json_generator_to_data(g,NULL);enqueue(a,DEVTOOLS,payload,0,0,0,0);
    g_free(payload);g_object_unref(g);json_node_free(n);g_object_unref(j);
}
typedef struct { guint start,end;int field;char*name,*value; } DomEditToken;
static gboolean dt_dom_token_bounds(GtkWidget*w,DomEditToken*t,const graphene_rect_t*visible,graphene_rect_t*rect);
static gboolean dt_dom_token_hit(GtkWidget*w,DomEditToken*t,const graphene_point_t*point);
static gboolean dt_evidence_layout(gpointer opaque);
static void dt_tree_scroll_changed(GtkAdjustment*adjustment,gpointer opaque){(void)adjustment;App*a=opaque;if(a->evidence&&devtools_opened(a)&&!a->dt_rebuilding)g_timeout_add(180,dt_evidence_layout,app_ref(a));}
static void dt_rule_apply(GtkButton*b,gpointer opaque){
    App*a=opaque;GtkWidget*row=g_object_get_data(G_OBJECT(b),"editor");if(!row)row=gtk_widget_get_parent(GTK_WIDGET(b));if(!devtools_opened(a)||!row)return;
    GtkWidget*name_widget=g_object_get_data(G_OBJECT(row),"name"),*value_widget=g_object_get_data(G_OBJECT(row),"value"),*important_widget=g_object_get_data(G_OBJECT(row),"important");
    const char*name=gtk_editable_get_text(GTK_EDITABLE(name_widget)),*value=gtk_editable_get_text(GTK_EDITABLE(value_widget));
    if(strlen(name)>128||strlen(value)>2048)return;
    JsonBuilder*j=json_builder_new();json_builder_begin_object(j);
    json_builder_set_member_name(j,"op");json_builder_add_string_value(j,"editRule");const char*operation=g_object_get_data(G_OBJECT(b),"operation");json_builder_set_member_name(j,"operation");json_builder_add_string_value(j,operation?operation:"edit");
    const char*ints[]={"generation","id","ruleId","index"};
    gint values[]={(gint)a->devtools_generation,(gint)a->devtools_target,GPOINTER_TO_INT(g_object_get_data(G_OBJECT(row),"ruleId")),GPOINTER_TO_INT(g_object_get_data(G_OBJECT(row),"index"))};
    for(int i=0;i<4;i++){json_builder_set_member_name(j,ints[i]);json_builder_add_int_value(j,values[i]);}
    const char*keys[]={"originalName","originalValue","name","value"};
    const char*vals[]={g_object_get_data(G_OBJECT(row),"originalName"),g_object_get_data(G_OBJECT(row),"originalValue"),name,value};
    for(int i=0;i<4;i++){json_builder_set_member_name(j,keys[i]);json_builder_add_string_value(j,vals[i]?vals[i]:"");}
    json_builder_set_member_name(j,"originalImportant");json_builder_add_boolean_value(j,GPOINTER_TO_INT(g_object_get_data(G_OBJECT(row),"originalImportant")));
    json_builder_set_member_name(j,"important");json_builder_add_boolean_value(j,gtk_check_button_get_active(GTK_CHECK_BUTTON(important_widget)));json_builder_end_object(j);
    JsonNode*n=json_builder_get_root(j);JsonGenerator*g=json_generator_new();json_generator_set_root(g,n);char*payload=json_generator_to_data(g,NULL);enqueue(a,DEVTOOLS,payload,0,0,0,0);
    g_free(payload);g_object_unref(g);json_node_free(n);g_object_unref(j);
}
static void dt_rule_delete(GtkButton*b,gpointer opaque){
    GtkWidget*row=gtk_widget_get_parent(GTK_WIDGET(b));GtkWidget*value=g_object_get_data(G_OBJECT(row),"value");gtk_editable_set_text(GTK_EDITABLE(value),"");dt_rule_apply(b,opaque);
}
static void dt_rule_cancel(GtkButton*b,gpointer opaque){
    App*a=opaque;GtkWidget*editor=g_object_get_data(G_OBJECT(b),"editor"),*stack=g_object_get_data(G_OBJECT(editor),"stack");
    gtk_editable_set_text(GTK_EDITABLE(g_object_get_data(G_OBJECT(editor),"name")),g_object_get_data(G_OBJECT(editor),"originalName"));
    gtk_editable_set_text(GTK_EDITABLE(g_object_get_data(G_OBJECT(editor),"value")),g_object_get_data(G_OBJECT(editor),"originalValue"));
    gtk_check_button_set_active(GTK_CHECK_BUTTON(g_object_get_data(G_OBJECT(editor),"important")),GPOINTER_TO_INT(g_object_get_data(G_OBJECT(editor),"originalImportant")));
    gtk_stack_set_visible_child_name(GTK_STACK(stack),"display");g_object_set_data(G_OBJECT(a->devtools_panel),"active-rule-editor",NULL);if(a->evidence){g_print("DEVTOOLS_RULE_EDITOR_CANCEL\n");fflush(stdout);g_timeout_add(120,dt_evidence_layout,app_ref(a));}
    GtkWidget*button=g_object_get_data(G_OBJECT(stack),"display-button");if(button)gtk_widget_grab_focus(button);
}
static void dt_rule_begin(GtkButton*b,gpointer opaque){
    App*a=opaque;GtkWidget*editor=g_object_get_data(G_OBJECT(b),"editor"),*stack=g_object_get_data(G_OBJECT(editor),"stack");
    GtkWidget*previous=g_object_get_data(G_OBJECT(a->devtools_panel),"active-rule-editor");
    if(previous&&previous!=stack){GtkWidget*old=g_object_get_data(G_OBJECT(previous),"editor");if(old){gtk_editable_set_text(GTK_EDITABLE(g_object_get_data(G_OBJECT(old),"name")),g_object_get_data(G_OBJECT(old),"originalName"));gtk_editable_set_text(GTK_EDITABLE(g_object_get_data(G_OBJECT(old),"value")),g_object_get_data(G_OBJECT(old),"originalValue"));gtk_check_button_set_active(GTK_CHECK_BUTTON(g_object_get_data(G_OBJECT(old),"important")),GPOINTER_TO_INT(g_object_get_data(G_OBJECT(old),"originalImportant")));}gtk_stack_set_visible_child_name(GTK_STACK(previous),"display");}
    g_object_set_data(G_OBJECT(a->devtools_panel),"active-rule-editor",stack);
    gtk_stack_set_visible_child_name(GTK_STACK(stack),"edit");gtk_widget_grab_focus(g_object_get_data(G_OBJECT(editor),"value"));
    if(a->evidence){g_print("DEVTOOLS_RULE_EDITOR_OPEN\n");fflush(stdout);g_timeout_add(120,dt_evidence_layout,app_ref(a));}
}
static void dt_rule_reveal(GtkWidget*stack,gboolean shown){
    GtkWidget*actions=g_object_get_data(G_OBJECT(stack),"row-actions");if(actions)gtk_widget_set_opacity(actions,shown?1.0:0.0);
}
static void dt_rule_hover(GtkEventControllerMotion*c,double x,double y,gpointer opaque){
    (void)c;(void)x;(void)y;GtkWidget*stack=opaque;dt_rule_reveal(stack,TRUE);App*a=g_object_get_data(G_OBJECT(stack),"owner");if(a&&a->evidence){g_print("DEVTOOLS_RULE_HOVER\n");fflush(stdout);}
}
static void dt_rule_leave(GtkEventControllerMotion*c,gpointer opaque){
    (void)c;GtkWidget*stack=opaque;GtkEventControllerFocus*f=g_object_get_data(G_OBJECT(stack),"rule-focus");if(!gtk_event_controller_focus_contains_focus(f))dt_rule_reveal(stack,FALSE);
}
static void dt_rule_focus(GtkEventControllerFocus*c,gpointer opaque){(void)c;dt_rule_reveal(opaque,TRUE);}
static void dt_rule_unfocus(GtkEventControllerFocus*c,gpointer opaque){(void)c;dt_rule_reveal(opaque,FALSE);}
static GtkWidget*dt_rule_label(App*a,const char*name,const char*value,gboolean important,gboolean lower,gboolean disabled,int index){
    GtkWidget*l=gtk_label_new(NULL);char*pn=g_markup_escape_text(name,-1),*pv=g_markup_escape_text(value,-1);
    /* Native chrome is deliberately dark, independent of the guest page color-scheme.
     * Both GTK notebook and explicit #aurora-devtools panel use dark surfaces. */
    (void)a;const char*prop="#e1d3ff",*val="#ffe6a0";
    char*markup=index<0?g_strdup("<span font_family='monospace'>+ Add declaration</span>"):g_strdup_printf("<span font_family='monospace'>%s<span foreground='%s'>%s:</span> <span foreground='%s'>%s%s;</span>%s%s</span>",lower||disabled?"<s>":"",prop,pn,val,pv,important?" !important":"",lower||disabled?"</s>":"",disabled?"  (disabled)":"");
    gtk_label_set_markup(GTK_LABEL(l),markup);g_free(markup);g_free(pn);g_free(pv);gtk_label_set_xalign(GTK_LABEL(l),0);gtk_label_set_wrap(GTK_LABEL(l),TRUE);gtk_label_set_wrap_mode(GTK_LABEL(l),PANGO_WRAP_WORD_CHAR);return l;
}
static GtkWidget*dt_rule_row(App*a,GtkWidget*box,guint ruleId,int index,const char*name,const char*value,gboolean important,gboolean editable,gboolean lower,gboolean disabled,gboolean can_disable){
    GtkWidget*stack=gtk_stack_new();gtk_stack_set_vhomogeneous(GTK_STACK(stack),FALSE);gtk_stack_set_hhomogeneous(GTK_STACK(stack),FALSE);GtkWidget*display=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,3);
    gtk_stack_add_named(GTK_STACK(stack),display,"display");gtk_widget_set_margin_start(stack,8);
    GtkWidget*l=dt_rule_label(a,name,value,important,lower,disabled,index);
    if(!editable){gtk_label_set_selectable(GTK_LABEL(l),TRUE);gtk_box_append(GTK_BOX(display),l);}
    else{
      GtkWidget*editor=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,3);gtk_stack_add_named(GTK_STACK(stack),editor,"edit");
      GtkWidget*n=gtk_entry_new(),*v=gtk_entry_new(),*imp=gtk_check_button_new_with_label("!"),*apply=gtk_button_new_from_icon_name("object-select-symbolic"),*cancel=gtk_button_new_from_icon_name("window-close-symbolic");
      gtk_editable_set_width_chars(GTK_EDITABLE(n),9);gtk_widget_set_hexpand(v,TRUE);gtk_editable_set_width_chars(GTK_EDITABLE(v),12);
      gtk_editable_set_text(GTK_EDITABLE(n),name);gtk_editable_set_text(GTK_EDITABLE(v),value);gtk_check_button_set_active(GTK_CHECK_BUTTON(imp),important);
      if(index<0){gtk_entry_set_placeholder_text(GTK_ENTRY(n),"Property");gtk_entry_set_placeholder_text(GTK_ENTRY(v),"Add value");}
      gtk_widget_set_tooltip_text(apply,"Save declaration");gtk_widget_set_tooltip_text(cancel,"Cancel editing");gtk_widget_set_tooltip_text(imp,"Important");
      gtk_box_append(GTK_BOX(editor),n);gtk_box_append(GTK_BOX(editor),gtk_label_new(":"));gtk_box_append(GTK_BOX(editor),v);gtk_box_append(GTK_BOX(editor),gtk_label_new(";"));gtk_box_append(GTK_BOX(editor),imp);gtk_box_append(GTK_BOX(editor),apply);gtk_box_append(GTK_BOX(editor),cancel);
      g_object_set_data(G_OBJECT(editor),"stack",stack);g_object_set_data(G_OBJECT(editor),"name",n);g_object_set_data(G_OBJECT(editor),"value",v);g_object_set_data(G_OBJECT(editor),"important",imp);g_object_set_data(G_OBJECT(editor),"ruleId",GUINT_TO_POINTER(ruleId));g_object_set_data(G_OBJECT(editor),"index",GINT_TO_POINTER(index));
      g_object_set_data_full(G_OBJECT(editor),"originalName",g_strdup(name),g_free);g_object_set_data_full(G_OBJECT(editor),"originalValue",g_strdup(value),g_free);g_object_set_data(G_OBJECT(editor),"originalImportant",GINT_TO_POINTER(important));
      g_object_set_data(G_OBJECT(apply),"editor",editor);g_object_set_data(G_OBJECT(cancel),"editor",editor);g_signal_connect(apply,"clicked",G_CALLBACK(dt_rule_apply),a);g_signal_connect(cancel,"clicked",G_CALLBACK(dt_rule_cancel),a);
      GtkWidget*button=gtk_button_new();gtk_button_set_child(GTK_BUTTON(button),l);gtk_widget_add_css_class(button,"flat");gtk_widget_set_hexpand(button,TRUE);gtk_widget_set_halign(button,GTK_ALIGN_FILL);gtk_box_append(GTK_BOX(display),button);
      g_object_set_data(G_OBJECT(button),"editor",editor);g_object_set_data(G_OBJECT(stack),"display-button",button);g_object_set_data(G_OBJECT(stack),"editor",editor);
      if(disabled){g_object_set_data(G_OBJECT(button),"operation",(gpointer)"restore");gtk_widget_set_tooltip_text(button,"Re-enable declaration");g_signal_connect(button,"clicked",G_CALLBACK(dt_rule_apply),a);}
      else{gtk_widget_set_tooltip_text(button,"Edit declaration");g_signal_connect(button,"clicked",G_CALLBACK(dt_rule_begin),a);}
      GtkWidget*actions=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,1);gtk_box_append(GTK_BOX(display),actions);g_object_set_data(G_OBJECT(stack),"row-actions",actions);g_object_set_data(G_OBJECT(stack),"owner",a);
      if(!disabled&&can_disable){GtkWidget*disable=gtk_button_new_from_icon_name("media-playback-pause-symbolic");gtk_widget_add_css_class(disable,"flat");gtk_widget_set_tooltip_text(disable,"Disable declaration");g_object_set_data(G_OBJECT(disable),"editor",editor);g_object_set_data(G_OBJECT(disable),"operation",(gpointer)"disable");g_object_set_data(G_OBJECT(stack),"disable",disable);gtk_box_append(GTK_BOX(actions),disable);g_signal_connect(disable,"clicked",G_CALLBACK(dt_rule_apply),a);}
      if(index>=0&&!disabled){GtkWidget*remove=gtk_button_new_from_icon_name("edit-delete-symbolic");gtk_widget_add_css_class(remove,"flat");gtk_widget_set_tooltip_text(remove,"Delete declaration");g_object_set_data(G_OBJECT(remove),"editor",editor);gtk_box_append(GTK_BOX(actions),remove);g_signal_connect(remove,"clicked",G_CALLBACK(dt_rule_delete),a);}
      gtk_widget_set_opacity(actions,0);GtkEventController*m=gtk_event_controller_motion_new();g_signal_connect(m,"enter",G_CALLBACK(dt_rule_hover),stack);g_signal_connect(m,"leave",G_CALLBACK(dt_rule_leave),stack);gtk_widget_add_controller(stack,m);
      GtkEventController*f=gtk_event_controller_focus_new();g_object_set_data(G_OBJECT(stack),"rule-focus",f);g_signal_connect(f,"enter",G_CALLBACK(dt_rule_focus),stack);g_signal_connect(f,"leave",G_CALLBACK(dt_rule_unfocus),stack);gtk_widget_add_controller(stack,f);
      g_object_set_data_full(G_OBJECT(stack),"originalName",g_strdup(name),g_free);g_object_set_data(G_OBJECT(stack),"ruleId",GUINT_TO_POINTER(ruleId));g_object_set_data(G_OBJECT(stack),"value",v);g_object_set_data(G_OBJECT(stack),"apply",disabled?button:apply);g_object_set_data(G_OBJECT(stack),"cancel",cancel);
      if(lower)gtk_widget_set_tooltip_text(stack,"Lower-ranked same-property declaration");
    }
    gtk_stack_set_visible_child_name(GTK_STACK(stack),"display");gtk_box_append(GTK_BOX(box),stack);return stack;
}
static gboolean dt_tree_admitted(App*a,GtkWidget*w){
    return devtools_opened(a)&&!a->closing&&a->shell->active==a&&!a->dt_rebuilding&&!g_object_get_data(G_OBJECT(a->devtools_panel),"tree-pending")&&GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(w),"generation"))==a->devtools_generation;
}
static void dt_tree_dispatch(App*a,const char*op,guint id,guint offset){
    g_object_set_data(G_OBJECT(a->devtools_panel),"tree-pending",GINT_TO_POINTER(1));
    char*payload=g_strdup_printf("{\"op\":\"%s\",\"generation\":%u,\"id\":%u,\"offset\":%u}",op,a->devtools_generation,id,offset);
    enqueue(a,DEVTOOLS,payload,0,0,0,0);g_free(payload);
}
static gboolean dt_tree_activation(App*a,GtkWidget*w,const char*action){
    gboolean allowed=dt_tree_admitted(a,w);
    if(a->evidence){g_print("DEVTOOLS_TREE_ACTION action=%s id=%u allowed=%d generation=%u current=%u pending=%d\n",action,GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(w),"node-id")),allowed,GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(w),"generation")),a->devtools_generation,devtools_opened(a)&&g_object_get_data(G_OBJECT(a->devtools_panel),"tree-pending")!=NULL);fflush(stdout);}
    return allowed;
}
static void devtools_child(GtkButton*b,gpointer opaque){
    App*a=opaque;if(!dt_tree_activation(a,GTK_WIDGET(b),"select"))return;
    guint id=GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(b),"node-id"));if(id&&id!=a->devtools_target)devtools_request(a,id,0,FALSE);
}
static void devtools_toggle(GtkButton*b,gpointer opaque){
    App*a=opaque;if(!dt_tree_activation(a,GTK_WIDGET(b),"toggle"))return;
    guint id=GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(b),"node-id"));if(id)dt_tree_dispatch(a,"treeToggle",id,0);
}
static void devtools_page(GtkButton*b,gpointer opaque){
    App*a=opaque;if(!dt_tree_activation(a,GTK_WIDGET(b),"page"))return;
    guint id=GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(b),"node-id")),offset=GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(b),"offset"));
    if(id)dt_tree_dispatch(a,"treePage",id,offset);
}
static void devtools_refresh(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;devtools_request(a,a->devtools_target,0,FALSE);}
static void devtools_clear(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;g_clear_pointer(&a->devtools_error,g_free);devtools_request(a,a->devtools_target,0,TRUE);}
static gboolean dt_tree_light(App*a){return g_object_get_data(G_OBJECT(a->devtools_panel),"tree-light")!=NULL;}
static void dt_tree_theme(GtkToggleButton*b,gpointer opaque){
    App*a=opaque;if(!devtools_opened(a))return;
    gboolean light=gtk_toggle_button_get_active(b);
    g_object_set_data(G_OBJECT(a->devtools_panel),"tree-light",light?GINT_TO_POINTER(1):NULL);
    GtkWidget*surface=g_object_get_data(G_OBJECT(a->devtools_panel),"tree-surface");
    if(light)gtk_widget_add_css_class(surface,"dom-tree-light");else gtk_widget_remove_css_class(surface,"dom-tree-light");
    if(a->evidence){g_print("DEVTOOLS_TREE_THEME %s\n",light?"light":"dark");fflush(stdout);}
    devtools_request(a,a->devtools_target,0,FALSE);
}
static GtkWidget*devtools_text(GtkWidget**out){
    GtkWidget*scroll=gtk_scrolled_window_new();gtk_widget_set_vexpand(scroll,TRUE);
    *out=gtk_text_view_new();gtk_text_view_set_editable(GTK_TEXT_VIEW(*out),FALSE);gtk_text_view_set_monospace(GTK_TEXT_VIEW(*out),TRUE);
    gtk_text_view_set_wrap_mode(GTK_TEXT_VIEW(*out),GTK_WRAP_WORD_CHAR);gtk_text_view_set_left_margin(GTK_TEXT_VIEW(*out),10);gtk_text_view_set_right_margin(GTK_TEXT_VIEW(*out),10);gtk_text_view_set_top_margin(GTK_TEXT_VIEW(*out),6);gtk_text_view_set_bottom_margin(GTK_TEXT_VIEW(*out),6);gtk_scrolled_window_set_child(GTK_SCROLLED_WINDOW(scroll),*out);return scroll;
}
static void dt_populate_text(GtkWidget*w,const char*text,gboolean rules){
    GtkTextBuffer*b=gtk_text_view_get_buffer(GTK_TEXT_VIEW(w));
    gtk_text_buffer_set_text(b,text,-1);
    GtkTextIter first,end;gtk_text_buffer_get_start_iter(b,&first);
    gtk_text_buffer_place_cursor(b,&first);
    if(!rules)return;
    GtkTextTagTable*table=gtk_text_buffer_get_tag_table(b);
    GtkTextTag*heading=gtk_text_tag_table_lookup(table,"rule-heading");
    GtkTextTag*lower=gtk_text_tag_table_lookup(table,"rule-lower");
    if(!heading)heading=gtk_text_buffer_create_tag(b,"rule-heading","weight",PANGO_WEIGHT_BOLD,"pixels-above-lines",8,NULL);
    if(!lower)lower=gtk_text_buffer_create_tag(b,"rule-lower","strikethrough",TRUE,NULL);
    do{
        end=first;gtk_text_iter_forward_to_line_end(&end);
        char*line=gtk_text_buffer_get_text(b,&first,&end,FALSE);
        if(g_str_has_suffix(line," {")||g_str_equal(line,"Matched rules"))gtk_text_buffer_apply_tag(b,heading,&first,&end);
        if(g_str_has_prefix(line,"  ")&&g_str_has_suffix(line," [lower rank]"))gtk_text_buffer_apply_tag(b,lower,&first,&end);
        g_free(line);
    }while(gtk_text_iter_forward_line(&first));
}
static void dt_layout_changed(GtkNotebook*n,GtkWidget*page,guint number,gpointer opaque);
static GtkWidget*dt_metric_label(const char*text,gboolean heading){
    GtkWidget*l=gtk_label_new(text);gtk_label_set_xalign(GTK_LABEL(l),0);gtk_label_set_wrap(GTK_LABEL(l),TRUE);gtk_label_set_selectable(GTK_LABEL(l),!heading);if(heading)gtk_widget_add_css_class(l,"heading");return l;
}
static GtkWidget*dt_metric_page(App*a,GtkWidget**raw,const char*key){
    GtkWidget*book=gtk_notebook_new(),*scroll=gtk_scrolled_window_new(),*box=gtk_box_new(GTK_ORIENTATION_VERTICAL,6);
    gtk_widget_set_margin_start(box,10);gtk_widget_set_margin_end(box,10);gtk_widget_set_margin_top(box,10);gtk_widget_set_margin_bottom(box,10);
    gtk_scrolled_window_set_child(GTK_SCROLLED_WINDOW(scroll),box);g_object_set_data(G_OBJECT(a->devtools_panel),key,box);
    gtk_notebook_append_page(GTK_NOTEBOOK(book),scroll,gtk_label_new("Overview"));GtkWidget*raw_tab=gtk_label_new("Text");gtk_notebook_append_page(GTK_NOTEBOOK(book),devtools_text(raw),raw_tab);
    g_object_set_data(G_OBJECT(a->devtools_panel),g_str_equal(key,"network-overview")?"network-text-switch":"performance-text-switch",raw_tab);g_signal_connect(book,"switch-page",G_CALLBACK(dt_layout_changed),a);
    return book;
}
static void dt_network_selected(GtkListBox*list,GtkListBoxRow*row,gpointer opaque){
    (void)list;App*a=opaque;if(!devtools_opened(a)||!row||a->shell->active!=a)return;
    GtkWidget*detail=g_object_get_data(G_OBJECT(a->devtools_panel),"network-detail");
    const char*receipt=g_object_get_data(G_OBJECT(row),"receipt");
    if(!detail||!receipt)return;gtk_label_set_text(GTK_LABEL(detail),receipt);
    if(a->evidence){g_print("DEVTOOLS_NETWORK_SELECTED row=%d\n",gtk_list_box_row_get_index(row));fflush(stdout);g_timeout_add(140,dt_evidence_layout,app_ref(a));}
}
static void dt_network_overview(App*a,const char*text){
    GtkWidget*box=g_object_get_data(G_OBJECT(a->devtools_panel),"network-overview"),*child;
    while((child=gtk_widget_get_first_child(box)))gtk_box_remove(GTK_BOX(box),child);
    gchar**lines=g_strsplit(text,"\n",0);GtkWidget*list=gtk_list_box_new();gtk_list_box_set_selection_mode(GTK_LIST_BOX(list),GTK_SELECTION_SINGLE);
    GtkWidget*header=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,8);
    const char*labels[]={"Method","Resource","Status","Bytes","Wall time"};
    for(int i=0;i<5;i++){GtkWidget*l=dt_metric_label(labels[i],TRUE);gtk_widget_set_hexpand(l,TRUE);gtk_box_append(GTK_BOX(header),l);}
    gtk_box_append(GTK_BOX(box),header);
    int count=0;
    for(guint i=0;lines[i]&&i<600;i++){
        char method[16],kind[64],mime[80]="unavailable",redirect[16]="unknown";long status;unsigned bytes;long long ms;
        if(sscanf(lines[i],"%15s %63s %ld %u B %lld ms | %79s | %15s",method,kind,&status,&bytes,&ms,mime,redirect)>=5&&ms>=0){
            char b[32],t[32],st[32];g_snprintf(b,sizeof(b),"%u",bytes);g_snprintf(t,sizeof(t),"%lld ms",ms);g_snprintf(st,sizeof(st),status==0?"Failed":"%ld",status);
            const char*values[]={method,kind,st,b,t};GtkWidget*row=gtk_list_box_row_new(),*cells=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,8);
            for(int j=0;j<5;j++){GtkWidget*l=dt_metric_label(values[j],FALSE);gtk_label_set_selectable(GTK_LABEL(l),FALSE);gtk_widget_set_hexpand(l,TRUE);if(j==2&&(status==0||status>=400))gtk_widget_add_css_class(l,"error");gtk_box_append(GTK_BOX(cells),l);}
            char*detail=g_strdup_printf("Method: %s\nResource: %s\nStatus: %s\nAdmitted body: %s B\nWall time: %s\nContent type: %s\nRedirected: %s\n\nNative receipt; URL, headers and body contents are not displayed.",method,kind,st,b,t,mime,redirect);
            g_object_set_data_full(G_OBJECT(row),"receipt",detail,g_free);
            gtk_list_box_row_set_child(GTK_LIST_BOX_ROW(row),cells);gtk_list_box_append(GTK_LIST_BOX(list),row);count++;
        }else if(g_str_has_prefix(lines[i],"Native HTTP attempts:")||g_str_has_prefix(lines[i],"Admitted body bytes:"))gtk_box_prepend(GTK_BOX(box),dt_metric_label(lines[i],TRUE));
    }
    gtk_box_append(GTK_BOX(box),list);
    GtkWidget*detail=dt_metric_label("Select a request to inspect the native receipt.",FALSE);
    gtk_widget_add_css_class(detail,"card");gtk_widget_set_margin_top(detail,6);gtk_box_append(GTK_BOX(box),detail);
    g_object_set_data(G_OBJECT(a->devtools_panel),"network-detail",detail);
    g_object_set_data(G_OBJECT(a->devtools_panel),"network-list",list);
    g_signal_connect(list,"row-selected",G_CALLBACK(dt_network_selected),a);
    g_strfreev(lines);if(a->evidence){g_print("DEVTOOLS_NETWORK_ROWS %d\n",count);fflush(stdout);}
}
static void dt_performance_overview(App*a,const char*text){
    GtkWidget*box=g_object_get_data(G_OBJECT(a->devtools_panel),"performance-overview"),*child;
    while((child=gtk_widget_get_first_child(box)))gtk_box_remove(GTK_BOX(box),child);
    gchar**lines=g_strsplit(text,"\n",0);int metrics=0;
    for(guint i=0;lines[i]&&i<10;i++){
        const char*sep=strstr(lines[i],": ");if(!sep){if(*lines[i])gtk_box_append(GTK_BOX(box),dt_metric_label(lines[i],FALSE));continue;}
        char*label=g_strndup(lines[i],sep-lines[i]);GtkWidget*card=gtk_box_new(GTK_ORIENTATION_VERTICAL,3);gtk_widget_add_css_class(card,"card");gtk_widget_set_margin_bottom(card,4);
        gtk_box_append(GTK_BOX(card),dt_metric_label(label,FALSE));gtk_box_append(GTK_BOX(card),dt_metric_label(sep+2,TRUE));gtk_box_append(GTK_BOX(box),card);g_free(label);metrics++;
    }g_strfreev(lines);if(a->evidence){g_print("DEVTOOLS_PERFORMANCE_METRICS %d\n",metrics);fflush(stdout);}
}
static void dt_evidence_rect(App*a,const char*name,GtkWidget*w){
    if(!w||!gtk_widget_get_mapped(w))return;graphene_rect_t r;GtkWidget*root=a->devtools_window?a->devtools_window:a->window;
    if(gtk_widget_compute_bounds(w,root,&r)){g_print("DEVTOOLS_CONTROL %s %.0f %.0f %.0f %.0f\n",name,r.origin.x,r.origin.y,r.size.width,r.size.height);}
}
static void dt_tree_evidence_rect(App*a,const char*name,GtkWidget*w,GtkWidget*surface){
    if(!w||!gtk_widget_get_mapped(w)||gtk_widget_get_width(w)<20||gtk_widget_get_height(w)<20)return;
    GtkWidget*root=a->devtools_window?a->devtools_window:a->window;graphene_rect_t widget,viewport,clipped;
    if(gtk_widget_compute_bounds(w,root,&widget)&&gtk_widget_compute_bounds(surface,root,&viewport)&&graphene_rect_intersection(&widget,&viewport,&clipped)&&clipped.size.width>=20&&clipped.size.height>=20)
        g_print("DEVTOOLS_CONTROL %s %.0f %.0f %.0f %.0f\n",name,clipped.origin.x,clipped.origin.y,clipped.size.width,clipped.size.height);
}
static gboolean dt_evidence_layout(gpointer opaque){
    App*a=opaque;if(!a->closing&&devtools_opened(a)&&a->evidence){
        g_print("DEVTOOLS_TREE_LAYOUT revision=%u\n",GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(a->devtools_panel),"tree-revision")));
        const char*labels[]={"Elements","Styles","Console","Network","Performance"};
        for(int i=0;i<5;i++){GtkWidget*page=gtk_notebook_get_nth_page(GTK_NOTEBOOK(a->dt_book),i);dt_evidence_rect(a,labels[i],gtk_notebook_get_tab_label(GTK_NOTEBOOK(a->dt_book),page));}
        dt_evidence_rect(a,"inline-editor",g_object_get_data(G_OBJECT(a->devtools_panel),"inline-editor"));dt_evidence_rect(a,"property",a->dt_property);dt_evidence_rect(a,"value",a->dt_value);dt_evidence_rect(a,"apply",a->dt_apply);dt_evidence_rect(a,"dock",a->dt_dock);dt_evidence_rect(a,"close",a->dt_close);
        dt_evidence_rect(a,"styles-text",a->devtools_styles);dt_evidence_rect(a,"raw-switch",g_object_get_data(G_OBJECT(a->devtools_panel),"raw-switch"));dt_evidence_rect(a,"rules-switch",g_object_get_data(G_OBJECT(a->devtools_panel),"rules-switch"));dt_evidence_rect(a,"computed-text",g_object_get_data(G_OBJECT(a->devtools_panel),"computed"));dt_evidence_rect(a,"computed-switch",g_object_get_data(G_OBJECT(a->devtools_panel),"computed-switch"));dt_evidence_rect(a,"console-text",a->devtools_console);dt_evidence_rect(a,"network-text",a->dt_network);dt_evidence_rect(a,"performance-text",a->dt_performance);dt_evidence_rect(a,"network-text-switch",g_object_get_data(G_OBJECT(a->devtools_panel),"network-text-switch"));dt_evidence_rect(a,"performance-text-switch",g_object_get_data(G_OBJECT(a->devtools_panel),"performance-text-switch"));
        dt_evidence_rect(a,"tree-theme",g_object_get_data(G_OBJECT(a->devtools_panel),"tree-theme"));
        dt_evidence_rect(a,"dom-add",g_object_get_data(G_OBJECT(a->devtools_panel),"dom-add"));dt_evidence_rect(a,"dom-delete",g_object_get_data(G_OBJECT(a->devtools_panel),"dom-delete"));
        GtkWidget*dom_stack=g_object_get_data(G_OBJECT(a->devtools_panel),"active-dom-editor");
        if(dom_stack){GtkWidget*editor=gtk_stack_get_child_by_name(GTK_STACK(dom_stack),"editor");if(editor&&gtk_widget_get_mapped(editor)){
            const char*names[]={"name","value","apply","remove","cancel"};
            for(int i=0;i<5;i++){char key[48];g_snprintf(key,sizeof(key),"dom-editor-%s",names[i]);dt_evidence_rect(a,key,g_object_get_data(G_OBJECT(editor),names[i]));}
        }}
        GtkWidget*tree_surface=g_object_get_data(G_OBJECT(a->devtools_panel),"tree-surface");dt_evidence_rect(a,"tree-scroll",tree_surface);
        GtkAdjustment*tree_adj=gtk_scrolled_window_get_vadjustment(GTK_SCROLLED_WINDOW(tree_surface));g_print("DEVTOOLS_TREE_SCROLL %.0f %.0f %.0f\n",gtk_adjustment_get_value(tree_adj),gtk_adjustment_get_upper(tree_adj),gtk_adjustment_get_page_size(tree_adj));
        GtkWidget*text_expander=g_object_get_data(G_OBJECT(a->devtools_panel),"node-text-expander");dt_evidence_rect(a,"node-text-expander",gtk_expander_get_label_widget(GTK_EXPANDER(text_expander)));dt_tree_evidence_rect(a,"node-text",g_object_get_data(G_OBJECT(a->devtools_panel),"node-text"),g_object_get_data(G_OBJECT(a->devtools_panel),"node-text-surface"));
        GtkWidget*crumb=g_object_get_data(G_OBJECT(a->devtools_panel),"breadcrumb");
        for(GtkWidget*button=gtk_widget_get_first_child(crumb);button;button=gtk_widget_get_next_sibling(button)){
            guint id=GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(button),"node-id"));if(id){char name[64];g_snprintf(name,sizeof(name),"crumb-%u",id);dt_evidence_rect(a,name,button);}
        }
        gboolean first=TRUE;
        for(GtkWidget*row=gtk_widget_get_first_child(a->devtools_list);row;row=gtk_widget_get_next_sibling(row)){
            if(gtk_widget_get_width(row)<20||gtk_widget_get_height(row)<20)continue;
            GtkWidget*select=g_object_get_data(G_OBJECT(row),"select"),*toggle=g_object_get_data(G_OBJECT(row),"toggle"),*page=g_object_get_data(G_OBJECT(row),"page");guint id=GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(row),"node-id"));char name[64];
            if(select&&id){
                g_snprintf(name,sizeof(name),"node-%u",id);dt_tree_evidence_rect(a,name,select,tree_surface);
                if(id!=a->devtools_target&&first){dt_tree_evidence_rect(a,"first-node",select,tree_surface);first=FALSE;}
                if(id==a->devtools_target&&gtk_widget_get_mapped(select)){
                    GtkWidget*l=gtk_button_get_child(GTK_BUTTON(select)),*root=a->devtools_window?a->devtools_window:a->window;GPtrArray*tokens=g_object_get_data(G_OBJECT(l),"dom-tokens");
                    for(guint i=0;tokens&&i<tokens->len;i++){
                        DomEditToken*t=g_ptr_array_index(tokens,i);graphene_rect_t token,parent,viewport,clipped;
                        if(!gtk_widget_compute_bounds(l,root,&parent)||!gtk_widget_compute_bounds(tree_surface,root,&viewport))continue;
                        viewport.origin.x-=parent.origin.x;viewport.origin.y-=parent.origin.y;
                        if(!dt_dom_token_bounds(l,t,&viewport,&token))continue;
                        clipped=token;clipped.origin.x+=parent.origin.x;clipped.origin.y+=parent.origin.y;
                        if(t->field==1)g_snprintf(name,sizeof(name),"dom-tag-%u",id);else g_snprintf(name,sizeof(name),"dom-%s-%u-%s",t->field==2?"name":"value",id,t->name);
                        g_print("DEVTOOLS_CONTROL %s %.0f %.0f %.0f %.0f\n",name,clipped.origin.x,clipped.origin.y,clipped.size.width,clipped.size.height);
                    }
                }
            }
            if(toggle&&id){g_snprintf(name,sizeof(name),"toggle-%u",id);dt_tree_evidence_rect(a,name,toggle,tree_surface);}
            if(page&&id){g_snprintf(name,sizeof(name),"page-%u-%u",id,GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(page),"offset")));dt_tree_evidence_rect(a,name,page,tree_surface);}
        }
        GtkWidget*network=g_object_get_data(G_OBJECT(a->devtools_panel),"network-list");
        if(network)for(int i=0;i<16;i++){GtkListBoxRow*r=gtk_list_box_get_row_at_index(GTK_LIST_BOX(network),i);if(!r)break;char name[64];g_snprintf(name,sizeof(name),"request-%d",i);dt_evidence_rect(a,name,GTK_WIDGET(r));}
        dt_evidence_rect(a,"request-detail",g_object_get_data(G_OBJECT(a->devtools_panel),"network-detail"));
        GtkWidget*rules=g_object_get_data(G_OBJECT(a->devtools_panel),"rule-box");
        for(GtkWidget*r=rules?gtk_widget_get_first_child(rules):NULL;r;r=gtk_widget_get_next_sibling(r)){
            const char*name=g_object_get_data(G_OBJECT(r),"originalName");
            if(name&&g_str_equal(name,"background-color")&&GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(r),"ruleId"))){
                dt_evidence_rect(a,"author-background-display",g_object_get_data(G_OBJECT(r),"display-button"));dt_evidence_rect(a,"author-background-value",g_object_get_data(G_OBJECT(r),"value"));
                dt_evidence_rect(a,"author-background-apply",g_object_get_data(G_OBJECT(r),"apply"));dt_evidence_rect(a,"author-background-cancel",g_object_get_data(G_OBJECT(r),"cancel"));dt_evidence_rect(a,"author-background-disable",g_object_get_data(G_OBJECT(r),"disable"));
            }
        }
        fflush(stdout);
    }app_unref(a);return G_SOURCE_REMOVE;
}
static void dt_layout_changed(GtkNotebook*n,GtkWidget*page,guint number,gpointer opaque){(void)n;(void)page;(void)number;App*a=opaque;if(a->evidence)g_timeout_add(120,dt_evidence_layout,app_ref(a));}
static void dt_inline_toggled(GObject*o,GParamSpec*p,gpointer opaque){(void)o;(void)p;App*a=opaque;if(a->evidence)g_timeout_add(120,dt_evidence_layout,app_ref(a));}
static void devtools_dock(GtkButton*b,gpointer opaque){
    App*a=opaque;GtkWidget*panel=a->devtools_panel;if(!panel)return;g_object_ref(panel);
    if(a->devtools_window){
        GtkWidget*w=a->devtools_window;a->devtools_window=NULL;gtk_window_set_child(GTK_WINDOW(w),NULL);gtk_window_destroy(GTK_WINDOW(w));
        gtk_widget_set_halign(panel,GTK_ALIGN_END);gtk_widget_set_valign(panel,GTK_ALIGN_FILL);gtk_widget_set_size_request(panel,380,-1);
        gtk_overlay_add_overlay(GTK_OVERLAY(a->root),panel);gtk_overlay_set_measure_overlay(GTK_OVERLAY(a->root),panel,FALSE);gtk_button_set_label(b,"Detach");
    }else{
        gtk_overlay_remove_overlay(GTK_OVERLAY(a->root),panel);GtkWidget*w=a->devtools_window=gtk_window_new();
        gtk_window_set_title(GTK_WINDOW(w),"Aurora DevTools");gtk_window_set_default_size(GTK_WINDOW(w),520,460);gtk_window_set_transient_for(GTK_WINDOW(w),GTK_WINDOW(a->window));gtk_window_set_destroy_with_parent(GTK_WINDOW(w),TRUE);
        gtk_widget_set_halign(panel,GTK_ALIGN_FILL);gtk_widget_set_valign(panel,GTK_ALIGN_FILL);gtk_widget_set_size_request(panel,-1,-1);
        gtk_window_set_child(GTK_WINDOW(w),panel);g_signal_connect(w,"close-request",G_CALLBACK(devtools_close_request),a);gtk_button_set_label(b,"Dock");gtk_window_present(GTK_WINDOW(w));
    }
    g_object_unref(panel);if(a->evidence){g_timeout_add(120,dt_evidence_layout,app_ref(a));g_print("DEVTOOLS_DOCKED %d\n",a->devtools_window==NULL);fflush(stdout);}
}
static void dt_dom_add(GtkButton*b,gpointer opaque);
static void dt_dom_delete(GtkButton*b,gpointer opaque);
static void devtools_open(App*a){
    if(devtools_opened(a)){if(a->devtools_window)gtk_window_present(GTK_WINDOW(a->devtools_window));return;}
    GtkWidget*w=a->devtools_window=gtk_window_new();gtk_window_set_title(GTK_WINDOW(w),"Aurora DevTools");gtk_window_set_default_size(GTK_WINDOW(w),520,460);
    gtk_window_set_transient_for(GTK_WINDOW(w),GTK_WINDOW(a->window));gtk_window_set_destroy_with_parent(GTK_WINDOW(w),TRUE);
    GtkWidget*box=a->devtools_panel=gtk_box_new(GTK_ORIENTATION_VERTICAL,6);gtk_widget_set_name(box,"aurora-devtools");gtk_widget_set_margin_start(box,8);gtk_widget_set_margin_end(box,8);gtk_widget_set_margin_top(box,8);gtk_widget_set_margin_bottom(box,8);
    GtkWidget*header=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,6);GtkWidget*refresh=gtk_button_new_with_label("Refresh");g_signal_connect(refresh,"clicked",G_CALLBACK(devtools_refresh),a);gtk_box_append(GTK_BOX(header),refresh);
    GtkWidget*dock=a->dt_dock=gtk_button_new_with_label("Dock");g_signal_connect(dock,"clicked",G_CALLBACK(devtools_dock),a);gtk_box_append(GTK_BOX(header),dock);
    GtkWidget*close=a->dt_close=gtk_button_new_with_label("Close");g_signal_connect_swapped(close,"clicked",G_CALLBACK(devtools_close),a);gtk_box_append(GTK_BOX(header),close);gtk_box_append(GTK_BOX(box),header);
    GtkWidget*book=a->dt_book=gtk_notebook_new();g_signal_connect(book,"switch-page",G_CALLBACK(dt_layout_changed),a);gtk_widget_set_vexpand(book,TRUE);gtk_box_append(GTK_BOX(box),book);
    GtkWidget*elements=gtk_box_new(GTK_ORIENTATION_VERTICAL,5),*tools=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,5);
    gtk_widget_set_margin_start(tools,8);gtk_widget_set_margin_end(tools,8);gtk_widget_set_margin_top(tools,5);gtk_widget_set_margin_bottom(tools,3);
    GtkWidget*hint=gtk_label_new("DOM");gtk_widget_add_css_class(hint,"heading");gtk_widget_set_hexpand(hint,TRUE);gtk_label_set_xalign(GTK_LABEL(hint),0);gtk_box_append(GTK_BOX(tools),hint);
    GtkWidget*add=gtk_button_new_with_label("Add attr"),*remove=gtk_button_new_with_label("Delete node");gtk_widget_add_css_class(add,"flat");gtk_widget_add_css_class(remove,"flat");gtk_widget_set_tooltip_text(add,"Add a supported local HTML attribute");gtk_widget_set_tooltip_text(remove,"Remove the selected local DOM node; reload restores the document");gtk_widget_set_visible(add,FALSE);gtk_widget_set_visible(remove,FALSE);g_signal_connect(add,"clicked",G_CALLBACK(dt_dom_add),a);g_signal_connect(remove,"clicked",G_CALLBACK(dt_dom_delete),a);gtk_box_append(GTK_BOX(tools),add);gtk_box_append(GTK_BOX(tools),remove);g_object_set_data(G_OBJECT(box),"dom-add",add);g_object_set_data(G_OBJECT(box),"dom-delete",remove);
    GtkWidget*theme=gtk_toggle_button_new_with_label("Light tree");gtk_widget_add_css_class(theme,"flat");gtk_widget_set_tooltip_text(theme,"Switch the Elements tree palette");g_signal_connect(theme,"toggled",G_CALLBACK(dt_tree_theme),a);gtk_box_append(GTK_BOX(tools),theme);g_object_set_data(G_OBJECT(box),"tree-theme",theme);gtk_box_append(GTK_BOX(elements),tools);
    GtkWidget*dom_status=gtk_label_new("");gtk_label_set_xalign(GTK_LABEL(dom_status),0);gtk_label_set_wrap(GTK_LABEL(dom_status),TRUE);gtk_widget_set_margin_start(dom_status,8);gtk_widget_set_margin_end(dom_status,8);gtk_widget_set_visible(dom_status,FALSE);gtk_box_append(GTK_BOX(elements),dom_status);g_object_set_data(G_OBJECT(box),"dom-status",dom_status);
    GtkWidget*sc=gtk_scrolled_window_new();gtk_widget_set_vexpand(sc,TRUE);gtk_scrolled_window_set_policy(GTK_SCROLLED_WINDOW(sc),GTK_POLICY_AUTOMATIC,GTK_POLICY_AUTOMATIC);gtk_widget_add_css_class(sc,"dom-tree-surface");
    a->devtools_list=gtk_box_new(GTK_ORIENTATION_VERTICAL,0);gtk_widget_set_margin_top(a->devtools_list,4);gtk_widget_set_margin_bottom(a->devtools_list,4);gtk_scrolled_window_set_child(GTK_SCROLLED_WINDOW(sc),a->devtools_list);gtk_box_append(GTK_BOX(elements),sc);g_object_set_data(G_OBJECT(box),"tree-surface",sc);g_signal_connect(gtk_scrolled_window_get_vadjustment(GTK_SCROLLED_WINDOW(sc)),"value-changed",G_CALLBACK(dt_tree_scroll_changed),a);
    GtkWidget*crumb_scroll=gtk_scrolled_window_new();gtk_scrolled_window_set_policy(GTK_SCROLLED_WINDOW(crumb_scroll),GTK_POLICY_AUTOMATIC,GTK_POLICY_NEVER);GtkWidget*crumb=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,2);gtk_scrolled_window_set_child(GTK_SCROLLED_WINDOW(crumb_scroll),crumb);gtk_box_append(GTK_BOX(elements),crumb_scroll);g_object_set_data(G_OBJECT(box),"breadcrumb",crumb);
    a->devtools_selected=gtk_label_new("Loading document…");gtk_label_set_xalign(GTK_LABEL(a->devtools_selected),0);gtk_label_set_ellipsize(GTK_LABEL(a->devtools_selected),PANGO_ELLIPSIZE_END);gtk_label_set_single_line_mode(GTK_LABEL(a->devtools_selected),TRUE);gtk_label_set_selectable(GTK_LABEL(a->devtools_selected),TRUE);gtk_box_append(GTK_BOX(elements),a->devtools_selected);
    GtkWidget*text_expander=gtk_expander_new("Node text"),*text_scroll=gtk_scrolled_window_new(),*node_text=gtk_label_new("");
    gtk_label_set_xalign(GTK_LABEL(node_text),0);gtk_label_set_wrap(GTK_LABEL(node_text),TRUE);gtk_label_set_wrap_mode(GTK_LABEL(node_text),PANGO_WRAP_WORD_CHAR);gtk_label_set_selectable(GTK_LABEL(node_text),TRUE);gtk_widget_set_margin_start(node_text,6);gtk_widget_set_margin_end(node_text,6);
    gtk_scrolled_window_set_policy(GTK_SCROLLED_WINDOW(text_scroll),GTK_POLICY_NEVER,GTK_POLICY_AUTOMATIC);gtk_scrolled_window_set_max_content_height(GTK_SCROLLED_WINDOW(text_scroll),100);gtk_scrolled_window_set_propagate_natural_height(GTK_SCROLLED_WINDOW(text_scroll),TRUE);gtk_scrolled_window_set_child(GTK_SCROLLED_WINDOW(text_scroll),node_text);gtk_expander_set_child(GTK_EXPANDER(text_expander),text_scroll);gtk_widget_set_visible(text_expander,FALSE);gtk_box_append(GTK_BOX(elements),text_expander);g_signal_connect(text_expander,"notify::expanded",G_CALLBACK(dt_inline_toggled),a);g_object_set_data(G_OBJECT(box),"node-text-expander",text_expander);g_object_set_data(G_OBJECT(box),"node-text",node_text);g_object_set_data(G_OBJECT(box),"node-text-surface",text_scroll);
    gtk_notebook_append_page(GTK_NOTEBOOK(book),elements,gtk_label_new("Elements"));
    GtkWidget*style_page=gtk_box_new(GTK_ORIENTATION_VERTICAL,5),*edit_row=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,4);
    a->dt_property=gtk_entry_new();gtk_entry_set_placeholder_text(GTK_ENTRY(a->dt_property),"Property");gtk_editable_set_width_chars(GTK_EDITABLE(a->dt_property),10);
    a->dt_value=gtk_entry_new();gtk_entry_set_placeholder_text(GTK_ENTRY(a->dt_value),"Value (empty removes)");gtk_editable_set_width_chars(GTK_EDITABLE(a->dt_value),15);gtk_widget_set_hexpand(a->dt_value,TRUE);
    a->dt_important=gtk_check_button_new_with_label("!");gtk_widget_set_tooltip_text(a->dt_important,"Important");
    a->dt_apply=gtk_button_new_with_label("Apply");g_signal_connect(a->dt_apply,"clicked",G_CALLBACK(devtools_edit),a);gtk_widget_set_sensitive(a->dt_apply,FALSE);
    gtk_box_append(GTK_BOX(edit_row),a->dt_property);gtk_box_append(GTK_BOX(edit_row),a->dt_value);gtk_box_append(GTK_BOX(edit_row),a->dt_important);gtk_box_append(GTK_BOX(edit_row),a->dt_apply);GtkWidget*inline_editor=gtk_expander_new("Quick inline edit");gtk_expander_set_child(GTK_EXPANDER(inline_editor),edit_row);gtk_box_append(GTK_BOX(style_page),inline_editor);g_object_set_data(G_OBJECT(box),"inline-editor",inline_editor);g_signal_connect(inline_editor,"notify::expanded",G_CALLBACK(dt_inline_toggled),a);
    a->dt_status=gtk_label_new("Click a declaration to edit · supported CSS only");gtk_label_set_xalign(GTK_LABEL(a->dt_status),0);gtk_label_set_wrap(GTK_LABEL(a->dt_status),TRUE);gtk_box_append(GTK_BOX(style_page),a->dt_status);
    GtkWidget*style_book=gtk_notebook_new(),*computed=NULL;gtk_widget_set_vexpand(style_book,TRUE);
    GtkWidget*rule_scroll=gtk_scrolled_window_new(),*rule_box=gtk_box_new(GTK_ORIENTATION_VERTICAL,4);gtk_scrolled_window_set_child(GTK_SCROLLED_WINDOW(rule_scroll),rule_box);g_object_set_data(G_OBJECT(box),"rule-box",rule_box);
    GtkWidget*rules_switch=gtk_label_new("Rules");gtk_notebook_append_page(GTK_NOTEBOOK(style_book),rule_scroll,rules_switch);g_object_set_data(G_OBJECT(box),"rules-switch",rules_switch);
    GtkWidget*raw_switch=gtk_label_new("Text");gtk_notebook_append_page(GTK_NOTEBOOK(style_book),devtools_text(&a->devtools_styles),raw_switch);g_object_set_data(G_OBJECT(box),"raw-switch",raw_switch);
    GtkWidget*computed_page=devtools_text(&computed),*computed_switch=gtk_label_new("Computed");
    gtk_notebook_append_page(GTK_NOTEBOOK(style_book),computed_page,computed_switch);
    g_object_set_data(G_OBJECT(box),"computed",computed);g_object_set_data(G_OBJECT(box),"computed-switch",computed_switch);
    g_signal_connect(style_book,"switch-page",G_CALLBACK(dt_layout_changed),a);
    gtk_box_append(GTK_BOX(style_page),style_book);gtk_notebook_append_page(GTK_NOTEBOOK(book),style_page,gtk_label_new("Styles"));
    GtkWidget*console=gtk_box_new(GTK_ORIENTATION_VERTICAL,5),*warning=gtk_label_new("Engine diagnostics · page JavaScript and guest evaluation disabled");
    gtk_label_set_wrap(GTK_LABEL(warning),TRUE);gtk_box_append(GTK_BOX(console),warning);GtkWidget*clear=gtk_button_new_with_label("Clear view");g_signal_connect(clear,"clicked",G_CALLBACK(devtools_clear),a);gtk_box_append(GTK_BOX(console),clear);gtk_box_append(GTK_BOX(console),devtools_text(&a->devtools_console));gtk_notebook_append_page(GTK_NOTEBOOK(book),console,gtk_label_new("Console"));
    gtk_notebook_append_page(GTK_NOTEBOOK(book),dt_metric_page(a,&a->dt_network,"network-overview"),gtk_label_new("Network"));
    gtk_notebook_append_page(GTK_NOTEBOOK(book),dt_metric_page(a,&a->dt_performance,"performance-overview"),gtk_label_new("Performance"));
    if(a->devtools_error)gtk_notebook_set_current_page(GTK_NOTEBOOK(book),2);
    gtk_window_set_child(GTK_WINDOW(w),box);g_signal_connect(w,"close-request",G_CALLBACK(devtools_close_request),a);
    a->devtools_generation=a->devtools_target=a->devtools_offset=a->devtools_parent=0;gtk_window_present(GTK_WINDOW(w));gtk_widget_grab_focus(refresh);devtools_request(a,0,0,FALSE);
}
static gboolean context_viewport_valid(App*a){
    return !resize_preview_pending(a)&&a->context_document==a->document_id&&a->context_epoch==g_atomic_int_get(&a->epoch)&&a->context_w==gtk_widget_get_width(a->area)&&a->context_h==gtk_widget_get_height(a->area)&&a->context_allocation_us==a->resize_allocation_us;
}
static void context_refuse_stale(App*a,const char*action){
    if(a->context_menu){g_object_set_data(G_OBJECT(a->context_menu),"context-pending",NULL);if(gtk_widget_get_mapped(a->context_menu))gtk_popover_popdown(GTK_POPOVER(a->context_menu));}
    resize_flush(a);if(a->evidence){g_print("RESIZE_PREVIEW_INPUT_REFUSED action=%s\n",action);fflush(stdout);}
}
static void context_inspect(GtkButton*b,gpointer opaque){(void)b;App*a=opaque;guint64*doc=g_object_get_data(G_OBJECT(a->context_menu),"context-document");if(!doc||*doc!=a->document_id||a->shell->active!=a)return;if(!context_viewport_valid(a)){context_refuse_stale(a,"context-inspect");return;}gtk_popover_popdown(GTK_POPOVER(a->context_menu));devtools_open(a);gtk_notebook_set_current_page(GTK_NOTEBOOK(a->dt_book),0);devtools_point(a,a->context_x,a->context_y);}
static void context_action(GtkButton*b,gpointer opaque){
    App*a=opaque;const char*name=g_object_get_data(G_OBJECT(b),"action");const char*url=g_object_get_data(G_OBJECT(b),"url");
    guint64*doc=g_object_get_data(G_OBJECT(a->context_menu),"context-document");
    if(a->closing||a->shell->active!=a||!doc||*doc!=a->document_id||GPOINTER_TO_INT(g_object_get_data(G_OBJECT(a->context_menu),"context-epoch"))!=g_atomic_int_get(&a->epoch))return;
    if(!context_viewport_valid(a)){context_refuse_stale(a,"context-action");return;}
    char*link=g_strdup(url);gtk_popover_popdown(GTK_POPOVER(a->context_menu));gtk_widget_grab_focus(a->area);
    if(g_str_equal(name,"back")&&gtk_widget_get_sensitive(a->back))enqueue(a,BACK,NULL,0,0,0,0);
    else if(g_str_equal(name,"forward")&&gtk_widget_get_sensitive(a->forward))enqueue(a,FORWARD,NULL,0,0,0,0);
    else if(g_str_equal(name,"reload")&&a->document_id)enqueue(a,RELOAD,NULL,0,0,0,0);
    else if(g_str_equal(name,"select"))enqueue(a,SELECT_ALL,NULL,0,0,0,0);
    else if(g_str_equal(name,"copy")&&link){gdk_clipboard_set_text(gtk_widget_get_clipboard(a->area),link);if(a->evidence)g_print("WEB_CONTEXT_COPY bytes=%zu\n",strlen(link));}
    else if(g_str_equal(name,"search-selection")&&link)enqueue(a,NAV,link,0,0,0,0);
    else if(g_str_equal(name,"link-copy")&&link)gdk_clipboard_set_text(gtk_widget_get_clipboard(a->area),link);
    else if(g_str_equal(name,"link-open")&&link)enqueue(a,NAV,link,0,0,0,0);
    if(a->evidence){g_print("WEB_CONTEXT_ACTION %s\n",name);fflush(stdout);}g_free(link);
}
static GtkWidget*context_row(App*a,GtkWidget*box,const char*icon,const char*title,const char*action,gboolean enabled,const char*url){
    GtkWidget*b=gtk_button_new(),*row=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,10),*img=gtk_image_new_from_icon_name(icon),*label=gtk_label_new(title);
    gtk_widget_set_size_request(img,16,16);gtk_label_set_xalign(GTK_LABEL(label),0);gtk_widget_set_hexpand(label,TRUE);
    gtk_box_append(GTK_BOX(row),img);gtk_box_append(GTK_BOX(row),label);gtk_button_set_child(GTK_BUTTON(b),row);gtk_widget_add_css_class(b,"flat");gtk_widget_set_sensitive(b,enabled);
    if(action){g_object_set_data(G_OBJECT(b),"action",(gpointer)action);if(url)g_object_set_data_full(G_OBJECT(b),"url",g_strdup(url),g_free);g_signal_connect(b,"clicked",G_CALLBACK(context_action),a);}
    else g_signal_connect(b,"clicked",G_CALLBACK(context_inspect),a);
    gtk_box_append(GTK_BOX(box),b);return b;
}
static void context_build(App*a,gboolean editable,const char*selection,const char*link){
    GtkWidget*box=gtk_box_new(GTK_ORIENTATION_VERTICAL,2);gtk_widget_set_size_request(box,206,-1);
    if(link){context_row(a,box,"go-jump-symbolic","Open link","link-open",TRUE,link);context_row(a,box,"edit-copy-symbolic","Copy link","link-copy",TRUE,link);gtk_box_append(GTK_BOX(box),gtk_separator_new(GTK_ORIENTATION_HORIZONTAL));}
    if(editable){if(selection&&*selection){context_row(a,box,"edit-copy-symbolic","Copy","copy",TRUE,selection);char*encoded=g_uri_escape_string(selection,NULL,FALSE);char*search=g_strdup_printf("%s?q=%s",AURORA_HOME,encoded);context_row(a,box,"system-search-symbolic","Search selected text","search-selection",TRUE,search);g_free(encoded);g_free(search);}context_row(a,box,"edit-select-all-symbolic","Select all text","select",TRUE,NULL);gtk_box_append(GTK_BOX(box),gtk_separator_new(GTK_ORIENTATION_HORIZONTAL));}
    context_row(a,box,"go-previous-symbolic","Back","back",gtk_widget_get_sensitive(a->back),NULL);
    context_row(a,box,"go-next-symbolic","Forward","forward",gtk_widget_get_sensitive(a->forward),NULL);
    context_row(a,box,"view-refresh-symbolic","Reload","reload",a->document_id!=0,NULL);
    gtk_box_append(GTK_BOX(box),gtk_separator_new(GTK_ORIENTATION_HORIZONTAL));
    a->context_inspect=context_row(a,box,"applications-development-symbolic","Inspect Element",NULL,a->document_id!=0,NULL);
    gtk_popover_set_child(GTK_POPOVER(a->context_menu),box);
}
static void context_closed(GtkPopover*p,gpointer opaque){App*a=opaque;g_object_set_data(G_OBJECT(p),"context-pending",NULL);g_object_set_data(G_OBJECT(p),"context-document",NULL);g_object_set_data(G_OBJECT(p),"context-epoch",NULL);g_object_set_data(G_OBJECT(p),"context-generation",NULL);gtk_popover_set_child(p,NULL);a->context_inspect=NULL;if(a->evidence){g_print("WEB_CONTEXT_CLOSED\n");fflush(stdout);}}
static void context_show(App*a,gboolean editable,const char*selection,const char*link){
    guint64*doc=g_new(guint64,1);*doc=a->document_id;g_object_set_data_full(G_OBJECT(a->context_menu),"context-document",doc,g_free);g_object_set_data(G_OBJECT(a->context_menu),"context-epoch",GINT_TO_POINTER(g_atomic_int_get(&a->epoch)));
    context_build(a,editable,selection,link);
    GdkRectangle rect={(int)a->context_x,(int)a->context_y,1,1};gtk_popover_set_pointing_to(GTK_POPOVER(a->context_menu),&rect);
    gtk_popover_popup(GTK_POPOVER(a->context_menu));gtk_widget_grab_focus(a->context_inspect);
}
static void context_click(GtkGestureClick*g,int count,double x,double y,gpointer opaque){
    (void)g;(void)count;App*a=opaque;if(resize_preview_pending(a)){context_refuse_stale(a,"context-menu");return;}a->context_x=x;a->context_y=y;a->context_document=a->document_id;a->context_epoch=g_atomic_int_get(&a->epoch);a->context_w=gtk_widget_get_width(a->area);a->context_h=gtk_widget_get_height(a->area);a->context_allocation_us=a->resize_allocation_us;GdkDisplay*d=gtk_widget_get_display(a->context_menu);if(gdk_display_is_composited(d)&&gdk_display_is_rgba(d))gtk_widget_remove_css_class(a->context_menu,"opaque-corners");else gtk_widget_add_css_class(a->context_menu,"opaque-corners");
    if(a->document_id){
        g_object_set_data(G_OBJECT(a->context_menu),"context-pending",GINT_TO_POINTER(1));
        char*query=g_strdup_printf("{\"op\":\"context\",\"x\":%.4f,\"y\":%.4f}",x,y);enqueue(a,DEVTOOLS,query,0,0,0,0);g_free(query);
    }else context_show(a,FALSE,NULL,NULL);
    if(a->evidence){g_print("WEB_CONTEXT_MENU tab=%u x=%.2f y=%.2f\n",a->tab_id,x,y);fflush(stdout);}
}
static void devtools_open_clicked(GtkButton*b,gpointer opaque){(void)b;Shell*s=opaque;if(s->active)devtools_open(s->active);}
static const char*dt_string(JsonObject*o,const char*k){JsonNode*n=json_object_get_member(o,k);return n&&JSON_NODE_HOLDS_VALUE(n)&&json_node_get_value_type(n)==G_TYPE_STRING?json_node_get_string(n):"";}
static guint dt_uint(JsonObject*o,const char*k){double v=num(o,k,0);return v>=0&&v<=G_MAXUINT&&floor(v)==v?(guint)v:0;}
static gboolean context_evidence(gpointer opaque){
    App*a=opaque;if(!a->closing&&a->context_menu&&gtk_widget_get_mapped(a->context_menu)&&a->evidence){
        GdkSurface*surface=gtk_native_get_surface(GTK_NATIVE(a->context_menu));
        GtkWidget*box=gtk_popover_get_child(GTK_POPOVER(a->context_menu));
        if(GDK_IS_POPUP(surface)&&box){
            int sx=gdk_popup_get_position_x(GDK_POPUP(surface)),sy=gdk_popup_get_position_y(GDK_POPUP(surface));
            double tx=0,ty=0;gtk_native_get_surface_transform(GTK_NATIVE(a->context_menu),&tx,&ty);
            for(GtkWidget*b=gtk_widget_get_first_child(box);b;b=gtk_widget_get_next_sibling(b)){
                const char*name=g_object_get_data(G_OBJECT(b),"action");if(!name&&b==a->context_inspect)name="inspect";
                graphene_rect_t bounds;if(name&&gtk_widget_get_mapped(b)&&gtk_widget_compute_bounds(b,a->context_menu,&bounds)){
                    g_print("CONTEXT_CONTROL %s %.0f %.0f %.0f %.0f\n",name,sx-tx+bounds.origin.x,sy-ty+bounds.origin.y,bounds.size.width,bounds.size.height);
                }
            }fflush(stdout);
        }
    }app_unref(a);return G_SOURCE_REMOVE;
}
static gboolean context_publish(App*a,Result*r){
    if(!r->devtools||!g_str_has_prefix(r->devtools,"{\"context\":true"))return FALSE;
    if(a->closing||a->shell->active!=a||r->document_id!=a->document_id||r->focus_serial!=a->devtools_serial||!g_object_get_data(G_OBJECT(a->context_menu),"context-pending"))return TRUE;
    if(!context_viewport_valid(a)){context_refuse_stale(a,"context-result");return TRUE;}
    g_object_set_data(G_OBJECT(a->context_menu),"context-pending",NULL);
    JsonParser*p=json_parser_new();
    if(json_parser_load_from_data(p,r->devtools,-1,NULL)&&JSON_NODE_HOLDS_OBJECT(json_parser_get_root(p))){
        JsonObject*o=json_node_get_object(json_parser_get_root(p));const char*href=dt_string(o,"href"),*base=dt_string(o,"base");
        char*resolved_base=*base&&a->committed_url?g_uri_resolve_relative(a->committed_url,base,G_URI_FLAGS_ENCODED,NULL):NULL;
        char*link=*href&&a->committed_url?g_uri_resolve_relative(resolved_base?resolved_base:a->committed_url,href,G_URI_FLAGS_ENCODED,NULL):NULL;
        GUri*u=link?g_uri_parse(link,G_URI_FLAGS_ENCODED,NULL):NULL;const char*scheme=u?g_uri_get_scheme(u):NULL;
        if(!scheme||(!g_str_equal(scheme,"http")&&!g_str_equal(scheme,"https"))||!g_uri_get_host(u)||g_uri_get_userinfo(u)||strlen(link)>4096)g_clear_pointer(&link,g_free);
        g_object_set_data(G_OBJECT(a->context_menu),"context-generation",GUINT_TO_POINTER(dt_uint(o,"generation")));
        const char*selection=boolean(o,"selected")?dt_string(o,"selectedText"):NULL;
        context_show(a,boolean(o,"editable"),selection&&strlen(selection)<=4096?selection:NULL,link);
        if(a->evidence){g_timeout_add(120,context_evidence,app_ref(a));g_print("WEB_CONTEXT_READY editable=%d selected=%d link=%d\n",boolean(o,"editable"),boolean(o,"selected"),link!=NULL);fflush(stdout);}
        if(u)g_uri_unref(u);g_free(link);g_free(resolved_base);
    }g_object_unref(p);return TRUE;
}
static void dt_markup_token(GString*markup,const char*color,const char*value){
    char*escaped=g_markup_escape_text(value,-1);g_string_append_printf(markup,"<span foreground=\"%s\">%s</span>",color,escaped);g_free(escaped);
}
static void dt_dom_token_free(gpointer opaque){DomEditToken*t=opaque;g_free(t->name);g_free(t->value);g_free(t);}
static void dt_markup_editable(GString*markup,GString*plain,GPtrArray*tokens,const char*color,const char*shown,int field,const char*name,const char*value){
    guint start=(guint)plain->len;dt_markup_token(markup,color,shown);g_string_append(plain,shown);
    if(field&&plain->len>start){DomEditToken*t=g_new0(DomEditToken,1);t->start=start;t->end=(guint)plain->len;t->field=field;t->name=g_strdup(name);t->value=g_strdup(value);g_ptr_array_add(tokens,t);}
}
static GtkWidget*dt_tree_label(App*a,JsonObject*n,gboolean selected,gboolean can_rename){
    gboolean light=dt_tree_light(a);
    const char*tag=light?"#562b83":"#e1d3ff",*attr=light?"#875800":"#ffe6a0",*value=light?"#05614a":"#a6f2d8",*text=light?"#243447":"#e4edf9",*comment=light?"#4d6175":"#b0c4db";
    const char*name=dt_string(n,"tag"),*label=dt_string(n,"label");GString*markup=g_string_new("<span font_family=\"monospace\">"),*plain=g_string_new("");GPtrArray*tokens=g_ptr_array_new_with_free_func(dt_dom_token_free);
    if(name[0]=='#')dt_markup_editable(markup,plain,tokens,g_str_equal(name,"#comment")?comment:text,label,0,"","");
    else{
        dt_markup_editable(markup,plain,tokens,tag,"<",0,"","");dt_markup_editable(markup,plain,tokens,tag,name,selected&&can_rename?1:0,name,"");
        JsonArray*attrs=json_object_get_array_member(n,"attributes");
        for(guint i=0;attrs&&i<json_array_get_length(attrs)&&i<12;i++){
            JsonObject*x=json_array_get_object_element(attrs,i);const char*key=dt_string(x,"name"),*val=dt_string(x,"value");
            int editable=selected&&boolean(x,"editable");
            dt_markup_editable(markup,plain,tokens,attr," ",0,"","");dt_markup_editable(markup,plain,tokens,attr,key,editable?2:0,key,val);
            dt_markup_editable(markup,plain,tokens,text,"=",0,"","");dt_markup_editable(markup,plain,tokens,value,"\"",0,"","");dt_markup_editable(markup,plain,tokens,value,val,editable?3:0,key,val);dt_markup_editable(markup,plain,tokens,value,"\"",0,"","");
        }
        if(boolean(n,"attributesTruncated"))dt_markup_editable(markup,plain,tokens,comment," …",0,"","");
        dt_markup_editable(markup,plain,tokens,tag,">",0,"","");
    }
    g_string_append(markup,"</span>");
    GtkWidget*l=gtk_label_new(NULL);gtk_label_set_markup(GTK_LABEL(l),markup->str);g_string_free(markup,TRUE);g_string_free(plain,TRUE);g_object_set_data_full(G_OBJECT(l),"dom-tokens",tokens,(GDestroyNotify)g_ptr_array_unref);
    gboolean edit_row=selected&&name[0]!='#';
    gtk_label_set_xalign(GTK_LABEL(l),0);gtk_label_set_ellipsize(GTK_LABEL(l),edit_row?PANGO_ELLIPSIZE_NONE:PANGO_ELLIPSIZE_END);
    // Keep the selected row readable and every token reachable, including
    // appended attributes, rather than cropping the end of a long tag.
    gtk_label_set_single_line_mode(GTK_LABEL(l),!edit_row);gtk_label_set_wrap(GTK_LABEL(l),edit_row);
    if(edit_row)gtk_label_set_wrap_mode(GTK_LABEL(l),PANGO_WRAP_WORD_CHAR);
    gtk_label_set_max_width_chars(GTK_LABEL(l),edit_row?42:90);gtk_widget_set_hexpand(l,TRUE);
    return l;
}
static void dt_tree_button_data(App*a,GtkWidget*b,guint id){
    g_object_set_data(G_OBJECT(b),"node-id",GUINT_TO_POINTER(id));g_object_set_data(G_OBJECT(b),"generation",GUINT_TO_POINTER(a->devtools_generation));
}
// Pango's UTF-8 byte index comes from the actual wrapped glyph layout rather
// than a union between token endpoints (which is wrong across line breaks).
static gboolean dt_dom_token_hit(GtkWidget*w,DomEditToken*t,const graphene_point_t*point){
    if(point->x<0||point->y<0||point->x>=gtk_widget_get_width(w)||point->y>=gtk_widget_get_height(w))return FALSE;
    PangoLayout*layout=gtk_label_get_layout(GTK_LABEL(w));int ox=0,oy=0,index=0,trailing=0;
    gtk_label_get_layout_offsets(GTK_LABEL(w),&ox,&oy);
    if(!pango_layout_xy_to_index(layout,(int)((point->x-ox)*PANGO_SCALE),(int)((point->y-oy)*PANGO_SCALE),&index,&trailing))return FALSE;
    return index>=0&&(guint)index>=t->start&&(guint)index<t->end;
}
static gboolean dt_dom_token_bounds(GtkWidget*w,DomEditToken*t,const graphene_rect_t*visible,graphene_rect_t*rect){
    PangoLayout*layout=gtk_label_get_layout(GTK_LABEL(w));const char*plain=pango_layout_get_text(layout);gsize length=strlen(plain);int ox=0,oy=0;
    if(t->start>=t->end||t->end>length)return FALSE;
    gtk_label_get_layout_offsets(GTK_LABEL(w),&ox,&oy);
    graphene_rect_t widget,clip;graphene_rect_init(&widget,0,0,gtk_widget_get_width(w),gtk_widget_get_height(w));
    if(!graphene_rect_intersection(&widget,visible,&clip))return FALSE;
    double best=0;
    for(const char*p=plain+t->start;p<plain+t->end;p=g_utf8_next_char(p)){
        PangoRectangle glyph;pango_layout_index_to_pos(layout,(int)(p-plain),&glyph);
        double left=ox+(double)MIN(glyph.x,glyph.x+glyph.width)/PANGO_SCALE,top=oy+(double)glyph.y/PANGO_SCALE;
        graphene_rect_t box,part;graphene_rect_init(&box,(float)left,(float)top,(float)ABS(glyph.width)/PANGO_SCALE,(float)glyph.height/PANGO_SCALE);
        if(!graphene_rect_intersection(&box,&clip,&part)||part.size.width<4||part.size.height<10)continue;
        graphene_point_t center;graphene_point_init(&center,part.origin.x+part.size.width/2,part.origin.y+part.size.height/2);
        double area=(double)part.size.width*part.size.height;
        if(area>best&&dt_dom_token_hit(w,t,&center)){best=area;*rect=part;}
    }
    return best>0;
}
static void dt_dom_status(App*a,const char*message,gboolean error){
    GtkWidget*l=devtools_opened(a)?g_object_get_data(G_OBJECT(a->devtools_panel),"dom-status"):NULL;if(!l)return;
    gtk_label_set_text(GTK_LABEL(l),message);gtk_widget_set_visible(l,*message!='\0');
    if(error)gtk_widget_add_css_class(l,"error");else gtk_widget_remove_css_class(l,"error");
}
static void dt_dom_dispatch(App*a,GtkWidget*source,const char*operation,const char*tag,const char*original_name,const char*original_value,const char*name,const char*value){
    if(!dt_tree_admitted(a,source)||GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(source),"node-id"))!=a->devtools_target)return;
    if(!operation||!tag||!original_name||!original_value||!name||!value||strlen(name)>512||strlen(value)>512)return;
    JsonBuilder*j=json_builder_new();json_builder_begin_object(j);
    const char*keys[]={"op","operation","originalTag","originalName","originalValue","name","value"};
    const char*values[]={"editDom",operation,tag,original_name,original_value,name,value};
    for(int i=0;i<7;i++){json_builder_set_member_name(j,keys[i]);json_builder_add_string_value(j,values[i]);}
    json_builder_set_member_name(j,"generation");json_builder_add_int_value(j,a->devtools_generation);
    json_builder_set_member_name(j,"id");json_builder_add_int_value(j,a->devtools_target);json_builder_end_object(j);
    JsonNode*n=json_builder_get_root(j);JsonGenerator*g=json_generator_new();json_generator_set_root(g,n);char*payload=json_generator_to_data(g,NULL);
    g_object_set_data(G_OBJECT(a->devtools_panel),"tree-pending",GINT_TO_POINTER(1));
    if(a->evidence){g_print("DEVTOOLS_DOM_REQUEST operation=%s id=%u generation=%u\n",operation,a->devtools_target,a->devtools_generation);fflush(stdout);}
    enqueue(a,DEVTOOLS,payload,0,0,0,0);g_free(payload);g_object_unref(g);json_node_free(n);g_object_unref(j);
}
static void dt_dom_apply(GtkButton*b,gpointer opaque){
    App*a=opaque;GtkWidget*editor=g_object_get_data(G_OBJECT(b),"editor");if(!editor)return;
    const char*operation=g_object_get_data(G_OBJECT(b),"operation"),*tag=g_object_get_data(G_OBJECT(editor),"originalTag"),*old_name=g_object_get_data(G_OBJECT(editor),"originalName"),*old_value=g_object_get_data(G_OBJECT(editor),"originalValue");
    GtkWidget*name=g_object_get_data(G_OBJECT(editor),"name"),*value=g_object_get_data(G_OBJECT(editor),"value");
    dt_dom_dispatch(a,editor,operation,tag,old_name,old_value,gtk_editable_get_text(GTK_EDITABLE(name)),value?gtk_editable_get_text(GTK_EDITABLE(value)):"");
}
static void dt_dom_cancel(GtkButton*b,gpointer opaque){
    App*a=opaque;GtkWidget*editor=g_object_get_data(G_OBJECT(b),"editor"),*stack=editor?gtk_widget_get_parent(editor):NULL;
    if(!stack||!GTK_IS_STACK(stack))return;gtk_stack_set_visible_child_name(GTK_STACK(stack),"display");
    GtkWidget*display=gtk_stack_get_child_by_name(GTK_STACK(stack),"display");if(display)gtk_widget_grab_focus(display);
    if(devtools_opened(a)){g_object_set_data(G_OBJECT(a->devtools_panel),"active-dom-editor",NULL);dt_dom_status(a,"",FALSE);}
    if(a->evidence){g_print("DEVTOOLS_DOM_EDITOR_CANCEL\n");fflush(stdout);g_timeout_add(140,dt_evidence_layout,app_ref(a));}
}
static GtkWidget*dt_dom_editor_button(GtkWidget*editor,const char*icon,const char*tooltip,const char*operation,App*a){
    GtkWidget*b=gtk_button_new_from_icon_name(icon);gtk_widget_add_css_class(b,"flat");gtk_widget_set_tooltip_text(b,tooltip);g_object_set_data(G_OBJECT(b),"editor",editor);
    if(operation){g_object_set_data(G_OBJECT(b),"operation",(gpointer)operation);g_signal_connect(b,"clicked",G_CALLBACK(dt_dom_apply),a);}else g_signal_connect(b,"clicked",G_CALLBACK(dt_dom_cancel),a);
    return b;
}
static void dt_dom_open(App*a,GtkWidget*stack,int field,const char*old_name,const char*old_value){
    if(!devtools_opened(a)||!stack||!dt_tree_admitted(a,stack)||GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(stack),"node-id"))!=a->devtools_target)return;
    GtkWidget*prior=g_object_get_data(G_OBJECT(a->devtools_panel),"active-dom-editor");if(prior&&GTK_IS_STACK(prior))gtk_stack_set_visible_child_name(GTK_STACK(prior),"display");
    GtkWidget*existing=gtk_stack_get_child_by_name(GTK_STACK(stack),"editor");if(existing)gtk_stack_remove(GTK_STACK(stack),existing);
    GtkWidget*editor=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,3);gtk_widget_add_css_class(editor,"dom-inline-editor");dt_tree_button_data(a,editor,a->devtools_target);
    const char*tag=g_object_get_data(G_OBJECT(stack),"originalTag");
    g_object_set_data_full(G_OBJECT(editor),"originalTag",g_strdup(tag),g_free);g_object_set_data_full(G_OBJECT(editor),"originalName",g_strdup(field==1?"":old_name),g_free);g_object_set_data_full(G_OBJECT(editor),"originalValue",g_strdup(field==1?"":old_value),g_free);
    GtkWidget*name=gtk_entry_new(),*value=NULL;gtk_editable_set_width_chars(GTK_EDITABLE(name),field==1?10:7);gtk_entry_set_max_length(GTK_ENTRY(name),128);gtk_widget_set_hexpand(name,field==1);
    gtk_entry_set_placeholder_text(GTK_ENTRY(name),field==1?"Tag":"Attribute name");gtk_editable_set_text(GTK_EDITABLE(name),field==1?tag:old_name);gtk_box_append(GTK_BOX(editor),name);g_object_set_data(G_OBJECT(editor),"name",name);
    if(field!=1){value=gtk_entry_new();gtk_entry_set_placeholder_text(GTK_ENTRY(value),"Value");gtk_entry_set_max_length(GTK_ENTRY(value),128);gtk_editable_set_width_chars(GTK_EDITABLE(value),10);gtk_widget_set_hexpand(value,TRUE);gtk_editable_set_text(GTK_EDITABLE(value),old_value);gtk_box_append(GTK_BOX(editor),value);g_object_set_data(G_OBJECT(editor),"value",value);}
    GtkWidget*apply=dt_dom_editor_button(editor,"object-select-symbolic","Apply local edit",field==1?"rename":"attribute",a),*cancel=dt_dom_editor_button(editor,"window-close-symbolic","Cancel local edit",NULL,a);gtk_box_append(GTK_BOX(editor),apply);gtk_box_append(GTK_BOX(editor),cancel);g_object_set_data(G_OBJECT(editor),"apply",apply);g_object_set_data(G_OBJECT(editor),"cancel",cancel);
    if(field!=1&&*old_name){GtkWidget*remove=dt_dom_editor_button(editor,"edit-delete-symbolic","Remove this attribute","removeAttribute",a);gtk_box_append(GTK_BOX(editor),remove);g_object_set_data(G_OBJECT(editor),"remove",remove);}
    gtk_stack_add_named(GTK_STACK(stack),editor,"editor");gtk_stack_set_visible_child_name(GTK_STACK(stack),"editor");g_object_set_data(G_OBJECT(a->devtools_panel),"active-dom-editor",stack);dt_dom_status(a,"Local change · reload restores the document",FALSE);
    GtkWidget*focus=field==3&&value?value:name;gtk_widget_grab_focus(focus);gtk_editable_select_region(GTK_EDITABLE(focus),0,-1);
    if(a->evidence){g_print("DEVTOOLS_DOM_EDITOR_OPEN id=%u field=%d\n",a->devtools_target,field);fflush(stdout);g_timeout_add(140,dt_evidence_layout,app_ref(a));}
}
static void dt_dom_double_click(GtkGestureClick*gesture,int count,double x,double y,gpointer opaque){
    if(count!=2)return;App*a=opaque;GtkWidget*b=gtk_event_controller_get_widget(GTK_EVENT_CONTROLLER(gesture));
    if(!dt_tree_admitted(a,b)||GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(b),"node-id"))!=a->devtools_target)return;
    GtkWidget*l=gtk_button_get_child(GTK_BUTTON(b)),*stack=g_object_get_data(G_OBJECT(b),"dom-stack");GPtrArray*tokens=g_object_get_data(G_OBJECT(l),"dom-tokens");graphene_point_t point,mapped;graphene_point_init(&point,(float)x,(float)y);
    if(!stack||!tokens||!gtk_widget_compute_point(b,l,&point,&mapped))return;
    for(guint i=0;i<tokens->len;i++){DomEditToken*t=g_ptr_array_index(tokens,i);
        if(dt_dom_token_hit(l,t,&mapped)){
            gtk_gesture_set_state(GTK_GESTURE(gesture),GTK_EVENT_SEQUENCE_CLAIMED);dt_dom_open(a,stack,t->field,t->name,t->value);return;
        }
    }
}
static void dt_dom_add(GtkButton*b,gpointer opaque){App*a=opaque;if(dt_tree_admitted(a,GTK_WIDGET(b)))dt_dom_open(a,g_object_get_data(G_OBJECT(a->devtools_panel),"selected-dom-stack"),2,"","");}
static void dt_dom_delete(GtkButton*b,gpointer opaque){App*a=opaque;if(dt_tree_admitted(a,GTK_WIDGET(b)))dt_dom_dispatch(a,GTK_WIDGET(b),"delete",g_object_get_data(G_OBJECT(b),"originalTag"),"","","","");}
static void dt_tree_render(App*a,JsonObject*o,guint previous){
    GtkWidget*surface=g_object_get_data(G_OBJECT(a->devtools_panel),"tree-surface");
    double position=gtk_adjustment_get_value(gtk_scrolled_window_get_vadjustment(GTK_SCROLLED_WINDOW(surface)));
    gboolean reveal=previous!=a->devtools_target;double*saved=g_new(double,1);*saved=position;
    g_object_set_data_full(G_OBJECT(a->devtools_panel),"tree-scroll-saved",saved,g_free);
    g_object_set_data(G_OBJECT(a->devtools_panel),"tree-reveal",reveal?GINT_TO_POINTER(1):NULL);
    GtkWidget*crumb=g_object_get_data(G_OBJECT(a->devtools_panel),"breadcrumb"),*child;
    a->dt_rebuilding=TRUE;
    g_object_set_data(G_OBJECT(a->devtools_panel),"active-dom-editor",NULL);g_object_set_data(G_OBJECT(a->devtools_panel),"selected-dom-stack",NULL);
    JsonObject*policy=json_object_get_object_member(o,"domPolicy");gboolean can_rename=policy&&boolean(policy,"canRename");
    while((child=gtk_widget_get_first_child(crumb)))gtk_box_remove(GTK_BOX(crumb),child);
    JsonArray*crumbs=json_object_get_array_member(o,"breadcrumbs");
    for(guint i=0;crumbs&&i<json_array_get_length(crumbs)&&i<128;i++){
        JsonObject*n=json_array_get_object_element(crumbs,i);if(i)gtk_box_append(GTK_BOX(crumb),gtk_label_new("›"));
        GtkWidget*b=gtk_button_new_with_label(dt_string(n,"label"));gtk_widget_add_css_class(b,"flat");gtk_widget_set_tooltip_text(b,dt_string(n,"label"));dt_tree_button_data(a,b,dt_uint(n,"id"));
        if(dt_uint(n,"id")==a->devtools_target)gtk_widget_add_css_class(b,"heading");
        g_signal_connect(b,"clicked",G_CALLBACK(devtools_child),a);gtk_box_append(GTK_BOX(crumb),b);
    }
    while((child=gtk_widget_get_first_child(a->devtools_list)))gtk_box_remove(GTK_BOX(a->devtools_list),child);
    GtkWidget*selected_row=NULL;guint row_count=0;
    JsonArray*rows=json_object_get_array_member(o,"treeRows");
    for(guint i=0;rows&&i<json_array_get_length(rows)&&i<384;i++){
        JsonObject*n=json_array_get_object_element(rows,i);const char*kind=dt_string(n,"kind");
        guint id=dt_uint(n,"id"),depth=dt_uint(n,"depth");GtkWidget*row=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,2);
        gtk_widget_add_css_class(row,"dom-tree-row");gtk_widget_set_margin_start(row,(int)MIN(depth,24u)*12+3);gtk_widget_set_margin_end(row,3);
        if(g_str_equal(kind,"page")){
            guint parent=dt_uint(n,"parentId"),offset=dt_uint(n,"offset");
            GtkWidget*b=gtk_button_new_with_label(dt_string(n,"label"));gtk_widget_add_css_class(b,"flat");gtk_widget_add_css_class(b,"dom-page");dt_tree_button_data(a,b,parent);g_object_set_data(G_OBJECT(b),"offset",GUINT_TO_POINTER(offset));g_object_set_data(G_OBJECT(row),"node-id",GUINT_TO_POINTER(parent));g_object_set_data(G_OBJECT(row),"page",b);g_signal_connect(b,"clicked",G_CALLBACK(devtools_page),a);gtk_box_append(GTK_BOX(row),b);
            if(a->evidence)g_print("DEVTOOLS_TREE_PAGE parent=%u offset=%u depth=%u\n",parent,offset,depth);
        }else if(g_str_equal(kind,"node")&&id){
            gboolean expanded=boolean(n,"expanded"),kids=boolean(n,"hasChildren");
            if(kids){
                GtkWidget*toggle=gtk_button_new_from_icon_name(expanded?"pan-down-symbolic":"pan-end-symbolic");gtk_widget_add_css_class(toggle,"flat");gtk_widget_add_css_class(toggle,"dom-disclosure");gtk_widget_set_size_request(toggle,26,24);gtk_widget_set_tooltip_text(toggle,expanded?"Collapse subtree":"Expand subtree");
                dt_tree_button_data(a,toggle,id);g_signal_connect(toggle,"clicked",G_CALLBACK(devtools_toggle),a);gtk_box_append(GTK_BOX(row),toggle);g_object_set_data(G_OBJECT(row),"toggle",toggle);
            }else{GtkWidget*space=gtk_label_new("·");gtk_widget_set_size_request(space,26,24);gtk_box_append(GTK_BOX(row),space);}
            GtkWidget*b=gtk_button_new(),*l=dt_tree_label(a,n,id==a->devtools_target,can_rename);gtk_button_set_child(GTK_BUTTON(b),l);gtk_widget_add_css_class(b,"flat");gtk_widget_add_css_class(b,"dom-node");gtk_widget_set_hexpand(b,TRUE);gtk_widget_set_halign(b,GTK_ALIGN_FILL);
            gtk_widget_set_tooltip_text(b,dt_string(n,"label"));dt_tree_button_data(a,b,id);g_object_set_data(G_OBJECT(row),"node-id",GUINT_TO_POINTER(id));g_object_set_data(G_OBJECT(row),"select",b);
            g_signal_connect(b,"clicked",G_CALLBACK(devtools_child),a);GtkEventController*m=gtk_event_controller_motion_new();g_signal_connect(m,"enter",G_CALLBACK(devtools_row_enter),a);g_signal_connect(m,"leave",G_CALLBACK(devtools_row_leave),a);gtk_widget_add_controller(b,m);
            if(id==a->devtools_target){
                GtkWidget*stack=gtk_stack_new();gtk_stack_set_hhomogeneous(GTK_STACK(stack),FALSE);gtk_stack_set_vhomogeneous(GTK_STACK(stack),FALSE);gtk_widget_set_hexpand(stack,TRUE);gtk_stack_add_named(GTK_STACK(stack),b,"display");gtk_stack_set_visible_child_name(GTK_STACK(stack),"display");dt_tree_button_data(a,stack,id);g_object_set_data_full(G_OBJECT(stack),"originalTag",g_strdup(dt_string(n,"tag")),g_free);g_object_set_data(G_OBJECT(b),"dom-stack",stack);gtk_box_append(GTK_BOX(row),stack);g_object_set_data(G_OBJECT(a->devtools_panel),"selected-dom-stack",stack);
                GtkGesture*gesture=gtk_gesture_click_new();gtk_gesture_single_set_button(GTK_GESTURE_SINGLE(gesture),1);gtk_event_controller_set_propagation_phase(GTK_EVENT_CONTROLLER(gesture),GTK_PHASE_CAPTURE);g_signal_connect(gesture,"pressed",G_CALLBACK(dt_dom_double_click),a);gtk_widget_add_controller(b,GTK_EVENT_CONTROLLER(gesture));
                gtk_widget_add_css_class(row,"dom-tree-selected");selected_row=row;
            }else gtk_box_append(GTK_BOX(row),b);
            if(a->evidence)g_print("DEVTOOLS_TREE_ROW id=%u depth=%u expanded=%d tag=%s\n",id,depth,expanded,dt_string(n,"tag"));
        }else {g_object_ref_sink(row);g_object_unref(row);continue;}
        gtk_box_append(GTK_BOX(a->devtools_list),row);row_count++;
    }
    if(boolean(o,"treeLimited")){
        GtkWidget*l=gtk_label_new("Tree limited · collapse other branches to reveal more");gtk_label_set_wrap(GTK_LABEL(l),TRUE);gtk_widget_add_css_class(l,"dim-label");gtk_box_append(GTK_BOX(a->devtools_list),l);
    }
    g_object_set_data(G_OBJECT(a->devtools_panel),"tree-selected-row",selected_row);
    GtkWidget*add=g_object_get_data(G_OBJECT(a->devtools_panel),"dom-add"),*remove=g_object_get_data(G_OBJECT(a->devtools_panel),"dom-delete");
    gtk_widget_set_visible(add,selected_row&&policy&&boolean(policy,"canAdd"));gtk_widget_set_visible(remove,selected_row&&policy&&boolean(policy,"canDelete"));
    dt_tree_button_data(a,add,a->devtools_target);dt_tree_button_data(a,remove,a->devtools_target);
    JsonObject*selected=json_object_get_object_member(o,"selected");g_object_set_data_full(G_OBJECT(remove),"originalTag",g_strdup(dt_string(selected,"tag")),g_free);
    a->dt_rebuilding=FALSE;
    guint revision=GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(a->devtools_panel),"tree-revision"))+1;
    g_object_set_data(G_OBJECT(a->devtools_panel),"tree-revision",GUINT_TO_POINTER(revision));
    if(a->evidence){g_print("DEVTOOLS_TREE_REVISION %u\nDEVTOOLS_TREE_VIEW selected=%u rows=%u limited=%d\n",revision,a->devtools_target,row_count,boolean(o,"treeLimited"));fflush(stdout);}
}
static gboolean dt_tree_scroll(gpointer opaque){
    App*a=opaque;
    if(!a->closing&&devtools_opened(a)){
        GtkWidget*surface=g_object_get_data(G_OBJECT(a->devtools_panel),"tree-surface"),*row=g_object_get_data(G_OBJECT(a->devtools_panel),"tree-selected-row");
        GtkAdjustment*adj=gtk_scrolled_window_get_vadjustment(GTK_SCROLLED_WINDOW(surface));
        double*saved=g_object_get_data(G_OBJECT(a->devtools_panel),"tree-scroll-saved");if(saved)gtk_adjustment_set_value(adj,*saved);
        if(row&&g_object_get_data(G_OBJECT(a->devtools_panel),"tree-reveal")){
            graphene_rect_t bounds;if(gtk_widget_compute_bounds(row,a->devtools_list,&bounds))gtk_adjustment_clamp_page(adj,bounds.origin.y,bounds.origin.y+bounds.size.height);
        }
        g_object_set_data(G_OBJECT(a->devtools_panel),"tree-reveal",NULL);
    }app_unref(a);return G_SOURCE_REMOVE;
}
static void devtools_publish(App*a,Result*r){
    if(!devtools_opened(a)||r->document_id!=a->document_id||r->focus_serial!=a->devtools_serial)return;
    g_object_set_data(G_OBJECT(a->devtools_panel),"tree-pending",NULL);
    JsonParser*p=json_parser_new();if(!r->devtools||!json_parser_load_from_data(p,r->devtools,-1,NULL)||!JSON_NODE_HOLDS_OBJECT(json_parser_get_root(p))){gtk_label_set_text(GTK_LABEL(a->devtools_selected),"No current document. Close and reopen after loading.");gtk_widget_set_visible(a->devtools_selected,TRUE);gtk_text_buffer_set_text(gtk_text_view_get_buffer(GTK_TEXT_VIEW(a->devtools_console)),a->devtools_error?a->devtools_error:"",-1);if(a->evidence){g_print("DEVTOOLS_NO_DOCUMENT browser_diagnostic=%d\n",a->devtools_error!=NULL);fflush(stdout);}g_object_unref(p);return;}
    JsonObject*o=json_node_get_object(json_parser_get_root(p));
    const char*edit_error=dt_string(o,"editError");if(*edit_error){if(boolean(o,"domEditError")){dt_dom_status(a,edit_error,TRUE);if(a->evidence){g_print("DEVTOOLS_DOM_REJECTED\n");fflush(stdout);g_timeout_add(140,dt_evidence_layout,app_ref(a));}}else gtk_label_set_text(GTK_LABEL(a->dt_status),edit_error);g_object_unref(p);return;}
    JsonNode*bound=json_object_get_member(o,"bounds");gboolean visible=bound&&JSON_NODE_HOLDS_OBJECT(bound);JsonObject*rect=visible?json_node_get_object(bound):NULL;
    double bx=rect?num(rect,"x",0):0,by=rect?num(rect,"y",0):0,bw=rect?num(rect,"width",0):0,bh=rect?num(rect,"height",0):0;
    devtools_set_highlight(a,visible&&bw>0&&bh>0,bx,by,bw,bh);
    if(boolean(o,"highlightOnly")){g_object_unref(p);return;}
    if(boolean(o,"edited")){
        if(boolean(o,"domEdited")){dt_dom_status(a,"Local DOM changed · reload restores the page",FALSE);if(a->evidence){g_print("DEVTOOLS_DOM_APPLIED operation=%s tab=%u\n",dt_string(o,"domOperation"),a->tab_id);fflush(stdout);}}
        else{gtk_label_set_text(GTK_LABEL(a->dt_status),"Applied inline CSS");if(a->evidence){g_print("DEVTOOLS_EDIT_APPLIED tab=%u\n",a->tab_id);fflush(stdout);}}
    }
    gtk_widget_set_sensitive(a->dt_apply,boolean(o,"editable"));
    if(r->dt_network){gtk_text_buffer_set_text(gtk_text_view_get_buffer(GTK_TEXT_VIEW(a->dt_network)),r->dt_network,-1);dt_network_overview(a,r->dt_network);}
    if(r->dt_performance){gtk_text_buffer_set_text(gtk_text_view_get_buffer(GTK_TEXT_VIEW(a->dt_performance)),r->dt_performance,-1);dt_performance_overview(a,r->dt_performance);}
    guint previous=a->devtools_target;
    a->devtools_generation=dt_uint(o,"generation");a->devtools_target=dt_uint(o,"targetId");a->devtools_offset=0;a->devtools_parent=dt_uint(o,"parentId");
    JsonObject*selected=json_object_get_object_member(o,"selected");
    const char*preview=dt_string(selected,"text");gtk_widget_set_visible(a->devtools_selected,FALSE);
    GtkWidget*expander=g_object_get_data(G_OBJECT(a->devtools_panel),"node-text-expander"),*node_text=g_object_get_data(G_OBJECT(a->devtools_panel),"node-text");
    gtk_label_set_text(GTK_LABEL(node_text),preview);gtk_widget_set_visible(expander,*preview!='\0');if(previous!=a->devtools_target)gtk_expander_set_expanded(GTK_EXPANDER(expander),FALSE);
    dt_tree_render(a,o,previous);g_timeout_add(50,dt_tree_scroll,app_ref(a));
    GtkWidget*child;JsonArray*nodes=json_object_get_array_member(o,"nodes");
    GtkWidget*rule_box=g_object_get_data(G_OBJECT(a->devtools_panel),"rule-box");
    g_object_set_data(G_OBJECT(a->devtools_panel),"active-rule-editor",NULL);
    while((child=gtk_widget_get_first_child(rule_box)))gtk_box_remove(GTK_BOX(rule_box),child);
    JsonArray*rules=json_object_get_array_member(o,"rules");
    for(guint i=0;rules&&i<json_array_get_length(rules)&&i<64;i++){
      JsonObject*group=json_array_get_object_element(rules,i);guint id=dt_uint(group,"id");gboolean editable=boolean(group,"editable");
      GtkWidget*heading=gtk_label_new(NULL);char*origin=g_markup_escape_text(dt_string(group,"source"),-1),*selector=g_markup_escape_text(dt_string(group,"selector"),-1);char*title=g_strdup_printf("<span foreground=\"#bed3e9\">%s · </span><span foreground=\"#a6f2d8\" font_family=\"monospace\">%s {</span>",origin,selector);gtk_label_set_markup(GTK_LABEL(heading),title);g_free(origin);g_free(selector);g_free(title);gtk_label_set_xalign(GTK_LABEL(heading),0);gtk_label_set_wrap(GTK_LABEL(heading),TRUE);gtk_widget_add_css_class(heading,"heading");gtk_box_append(GTK_BOX(rule_box),heading);
      JsonArray*decl=json_object_get_array_member(group,"declarations");for(guint j=0;decl&&j<json_array_get_length(decl);j++){
        JsonObject*d=json_array_get_object_element(decl,j);dt_rule_row(a,rule_box,id,(int)dt_uint(d,"index"),dt_string(d,"name"),dt_string(d,"value"),boolean(d,"important"),boolean(d,"editable"),boolean(d,"lower"),boolean(d,"disabled"),id!=0&&editable&&json_array_get_length(decl)>1);
      }
      if(editable)dt_rule_row(a,rule_box,id,-1,"","",FALSE,TRUE,FALSE,FALSE,FALSE);
      GtkWidget*close=gtk_label_new("}");gtk_label_set_xalign(GTK_LABEL(close),0);gtk_box_append(GTK_BOX(rule_box),close);
      gtk_box_append(GTK_BOX(rule_box),gtk_separator_new(GTK_ORIENTATION_HORIZONTAL));
    }
    dt_populate_text(a->devtools_styles,dt_string(o,"styles"),TRUE);dt_populate_text(g_object_get_data(G_OBJECT(a->devtools_panel),"computed"),dt_string(o,"computed"),FALSE);char*console=g_strdup_printf("%s%s%s",a->devtools_error?a->devtools_error:"",a->devtools_error?"\n\n":"",dt_string(o,"console"));gtk_text_buffer_set_text(gtk_text_view_get_buffer(GTK_TEXT_VIEW(a->devtools_console)),console,-1);g_free(console);
    if(a->evidence){g_print("DEVTOOLS_VIEW tab=%u document=%" G_GUINT64_FORMAT " node=%u children=%u styles=%zu console=%zu\n",a->tab_id,a->document_id,a->devtools_target,nodes?json_array_get_length(nodes):0,strlen(dt_string(o,"styles")),strlen(dt_string(o,"console")));fflush(stdout);}
    if(a->evidence)g_timeout_add(220,dt_evidence_layout,app_ref(a));g_object_unref(p);
}
