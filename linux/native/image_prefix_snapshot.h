/* Native current-frame root prefix snapshot. The display-list source
 * must prove exact structural identity with already replayed root pixels;
 * no mutable surface borrowing and no logical admission bypass.
 */
#ifndef AURORA_PREFIX_PROOF_H
#define AURORA_PREFIX_PROOF_H
typedef struct NativePrefixState {
    JsonArray*root;cairo_surface_t*target;unsigned index,hits,logical;
    uint64_t avoided_pixels;
} NativePrefixState;
static gboolean prefix_matrix_identity(cairo_t*cr){
    cairo_matrix_t m;cairo_get_matrix(cr,&m);return m.xx==1&&m.yy==1&&m.xy==0&&m.yx==0&&m.x0==0&&m.y0==0;
}
static gboolean prefix_clear_start(JsonArray*a,cairo_t*cr,gboolean bounded){
    if(!json_array_get_length(a)||cairo_status(cr)!=CAIRO_STATUS_SUCCESS||!prefix_matrix_identity(cr))return FALSE;
    cairo_surface_t*t=cairo_get_target(cr);
    if(cairo_surface_get_type(t)!=CAIRO_SURFACE_TYPE_IMAGE||cairo_image_surface_get_format(t)!=CAIRO_FORMAT_ARGB32)return FALSE;
    double dx,dy,sx,sy;cairo_surface_get_device_offset(t,&dx,&dy);cairo_surface_get_device_scale(t,&sx,&sy);
    if(dx!=0||dy!=0||sx!=1||sy!=1||cairo_get_group_target(cr)!=t)return FALSE;
    int w=cairo_image_surface_get_width(t),h=cairo_image_surface_get_height(t);
    cairo_rectangle_list_t*clip=cairo_copy_clip_rectangle_list(cr);
    gboolean full=clip&&clip->status==CAIRO_STATUS_SUCCESS&&clip->num_rectangles==1&&clip->rectangles[0].x==0&&clip->rectangles[0].y==0&&clip->rectangles[0].width==w&&clip->rectangles[0].height==h;
    if(clip)cairo_rectangle_list_destroy(clip);if(!full)return FALSE;
    JsonNode*n=json_array_get_element(a,0);if(!JSON_NODE_HOLDS_OBJECT(n))return FALSE;
    JsonObject*o=json_node_get_object(n);
    double x,y,width,height;
    if(strcmp(str(o,"op",""),"clear")||!blur_number(json_object_get_member(o,"x"),&x)||!blur_number(json_object_get_member(o,"y"),&y)||
       !blur_number(json_object_get_member(o,"width"),&width)||!blur_number(json_object_get_member(o,"height"),&height)||
       x!=0||y!=0||width!=w||height!=h)return FALSE;
    JsonNode*tr=json_object_get_member(o,"transform");
    if(tr){
        if(!JSON_NODE_HOLDS_ARRAY(tr))return FALSE;JsonArray*ar=json_node_get_array(tr);if(json_array_get_length(ar)!=6)return FALSE;
        const double expected[6]={1,0,0,1,0,0};for(unsigned i=0;i<6;i++){double v;if(!blur_number(json_array_get_element(ar,i),&v)||v!=expected[i])return FALSE;}
    }
    if(!bounded){unsigned nodes=250000;for(guint i=0;i<json_array_get_length(a);i++)if(!memo_json_bounded(json_array_get_element(a,i),0,&nodes))return FALSE;}
    return TRUE;
}
/* Source prefix already completed through the real validator/replayer.
 * Count its complete *logical* nested replay again at this deeper consumer
 * before admitting the copy. No invalid-tail or depth-budget shortcuts. */
static gboolean prefix_count(JsonArray*a,unsigned level,unsigned*cost,unsigned*deepest){
    guint n=json_array_get_length(a);if(level>6||n>MAX_COMMANDS-*cost)return FALSE;
    *cost+=n;*deepest=MAX(*deepest,level);
    for(guint i=0;i<n;i++){
        JsonNode*x=json_array_get_element(a,i);if(!JSON_NODE_HOLDS_OBJECT(x))return FALSE;
        JsonObject*o=json_node_get_object(x);const char*op=str(o,"op","");
        JsonNode*child=NULL;
        if(!strcmp(op,"image"))child=json_object_get_member(o,"commands");
        else if(!strcmp(op,"rect")){
            JsonNode*p=json_object_get_member(o,"pattern");
            if(p&&JSON_NODE_HOLDS_OBJECT(p))child=json_object_get_member(json_node_get_object(p),"commands");
        }
        if(child&&(!JSON_NODE_HOLDS_ARRAY(child)||!prefix_count(json_node_get_array(child),level+1,cost,deepest)))return FALSE;
    }
    return TRUE;
}
static gboolean prefix_exact_match(NativePrefixState*p,JsonArray*source){
    unsigned count=json_array_get_length(source),i=0,open=0;
    for(;i<count&&i<p->index;i++){
        JsonNode*a=json_array_get_element(source,i),*b=json_array_get_element(p->root,i);
        if(!json_node_equal(a,b))break;
        if(!JSON_NODE_HOLDS_OBJECT(a))return FALSE;const char*op=str(json_node_get_object(a),"op","");
        if(!strcmp(op,"save")){if(++open>128)return FALSE;}
        else if(!strcmp(op,"restore")){if(!open)return FALSE;open--;}
    }
    if(!i||count-i!=open)return FALSE;
    for(unsigned j=i;j<count;j++){
        JsonNode*n=json_array_get_element(source,j);
        if(!JSON_NODE_HOLDS_OBJECT(n))return FALSE;JsonObject*o=json_node_get_object(n);
        if(json_object_get_size(o)!=1||strcmp(str(o,"op",""),"restore"))return FALSE;
    }
    /* Between the snapshot and consumer, root may prepare only native
     * state. All these commands have already completed normal replay.
     * Any pixel-writing intervening operation makes this alias invalid. */
    for(unsigned j=i;j<p->index;j++){
        JsonNode*n=json_array_get_element(p->root,j);if(!JSON_NODE_HOLDS_OBJECT(n))return FALSE;
        const char*op=str(json_node_get_object(n),"op","");
        if(strcmp(op,"save")&&strcmp(op,"restore")&&strcmp(op,"clip"))return FALSE;
    }
    return TRUE;
}
static cairo_surface_t* prefix_copy(NativePrefixState*p,cairo_t*cr,JsonNode*child,JsonObject*o,unsigned level,unsigned*commands,uint64_t*pixels){
    if(!p||!p->target||level<1||level>=6||cairo_get_target(cr)==p->target||cairo_get_group_target(cr)!=cairo_get_target(cr)||!JSON_NODE_HOLDS_ARRAY(child))return NULL;
    if(cairo_surface_get_type(p->target)!=CAIRO_SURFACE_TYPE_IMAGE||cairo_image_surface_get_format(p->target)!=CAIRO_FORMAT_ARGB32||
       cairo_surface_status(p->target)!=CAIRO_STATUS_SUCCESS)return NULL;
    int cw=cairo_image_surface_get_width(p->target),ch=cairo_image_surface_get_height(p->target);
    double sx,sy,sw,sh,canvasw,canvash;
    if(!blur_number(json_object_get_member(o,"sourceX"),&sx)||!blur_number(json_object_get_member(o,"sourceY"),&sy)||
       !blur_number(json_object_get_member(o,"sourceWidth"),&sw)||!blur_number(json_object_get_member(o,"sourceHeight"),&sh)||
       !blur_number(json_object_get_member(o,"canvasWidth"),&canvasw)||!blur_number(json_object_get_member(o,"canvasHeight"),&canvash))return NULL;
    JsonNode*co=json_object_get_member(o,"compositeOperation");
    if(canvasw!=cw||canvash!=ch||sx!=0||sy!=0||sw!=cw||sh<1||floor(sh)!=sh||sh>ch/4.0||json_object_has_member(o,"canvasFilter")||
       (co&&(!JSON_NODE_HOLDS_VALUE(co)||json_node_get_value_type(co)!=G_TYPE_STRING||strcmp(json_node_get_string(co),"source-over"))))return NULL;
    int h=MIN(ch,(int)sh+1);uint64_t area=(uint64_t)cw*h;
    if(!area||area>*pixels)return NULL;
    JsonArray*source=json_node_get_array(child);
    if(!prefix_exact_match(p,source))return NULL;
    unsigned total=0,deepest=0;if(!prefix_count(source,level+1,&total,&deepest)||total>*commands)return NULL;
    /* Independent immutable source image copy, never borrow the root
     * buffer or expose mutable Cairo state. Origin is exactly zero; the
     * one extra row is the tested bilinear sampling halo. */
    cairo_surface_flush(p->target);
    cairo_surface_t*s=cairo_image_surface_create(CAIRO_FORMAT_ARGB32,cw,h);
    if(cairo_surface_status(s)!=CAIRO_STATUS_SUCCESS){cairo_surface_destroy(s);return NULL;}
    cairo_surface_flush(s);
    unsigned char*src=cairo_image_surface_get_data(p->target),*dst=cairo_image_surface_get_data(s);
    int ss=cairo_image_surface_get_stride(p->target),ds=cairo_image_surface_get_stride(s);
    for(int y=0;y<h;y++)memcpy(dst+(size_t)y*ds,src+(size_t)y*ss,(size_t)cw*4);
    cairo_surface_mark_dirty(s);
    *pixels-=area;*commands-=total;
    p->hits++;p->logical+=total;p->avoided_pixels+=(uint64_t)cw*ch-area;
    return s;
}
#endif
