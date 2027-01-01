/* Frame-local reuse of exact immutable nested CanvasRecorder source rasters.
 * It is deliberately separate from the network image cache. Parsed nodes are
 * read-only for the synchronous replay lifetime; hash collisions are resolved
 * by recursive JSON type/value equality, not by dimensions or hash alone.
 * Logical command and recursion admission are charged even on a raster hit.
 */
#ifndef AURORA_NATIVE_IMAGE_MEMO_H
#define AURORA_NATIVE_IMAGE_MEMO_H
#define NATIVE_MEMO_RETAIN_PIXELS (4u*1024u*1024u)
#define NATIVE_MEMO_RETAIN_COUNT 16u
#define NATIVE_MEMO_METADATA_LIMIT 512u
typedef struct { int w,h; JsonNode*source; guint hash; } RasterMemoKey;
typedef struct {RasterMemoKey key;unsigned uses,remaining,commands,relative_depth;guint64 stamp,work;cairo_surface_t*surface;} RasterMemoEntry;
struct ReplayMemo {
    GHashTable*entries;guint64 retained,peak,stamp,saved_pixels;unsigned retained_count,hits,evictions,logical_charged;
};
/* No content copies, no cross-frame key lifetime, and no hash-only match.
 * The caller owns every node until the entire replay returns.
 */
static guint memo_key_hash(gconstpointer p){return ((const RasterMemoKey*)p)->hash;}
static gboolean memo_key_equal(gconstpointer a,gconstpointer b){
    const RasterMemoKey*x=a,*y=b;return x->w==y->w&&x->h==y->h&&json_node_equal(x->source,y->source);
}
static RasterMemoKey memo_key(JsonNode*n,int w,int h){
    return (RasterMemoKey){w,h,n,(json_node_hash(n)*33u^(guint)w)*33u^(guint)h};
}
static void memo_entry_free(gpointer p){RasterMemoEntry*e=p;if(e->surface)cairo_surface_destroy(e->surface);g_free(e);}
static uint64_t memo_entry_area(const RasterMemoEntry*e){return (uint64_t)e->key.w*e->key.h;}
static void memo_drop(ReplayMemo*m,RasterMemoEntry*e){
    if(e->surface){m->retained-=memo_entry_area(e);m->retained_count--;cairo_surface_destroy(e->surface);e->surface=NULL;}
}
static gboolean memo_json_bounded(JsonNode*n,unsigned depth,unsigned*remaining){
    if(!n||depth>64||!*remaining)return FALSE;--*remaining;
    if(JSON_NODE_HOLDS_ARRAY(n)){
        JsonArray*a=json_node_get_array(n);for(guint i=0;i<json_array_get_length(a);i++)if(!memo_json_bounded(json_array_get_element(a,i),depth+1,remaining))return FALSE;
    }else if(JSON_NODE_HOLDS_OBJECT(n)){
        JsonObject*o=json_node_get_object(n);GList*names=json_object_get_members(o);gboolean ok=TRUE;
        for(GList*l=names;l;l=l->next)if(!memo_json_bounded(json_object_get_member(o,l->data),depth+1,remaining)){ok=FALSE;break;}
        g_list_free(names);if(!ok)return FALSE;
    }
    return TRUE;
}
static gboolean memo_record(ReplayMemo*m,JsonNode*child,int w,int h,unsigned commands,unsigned deepest,uint64_t work){
    RasterMemoKey key=memo_key(child,w,h);RasterMemoEntry*e=g_hash_table_lookup(m->entries,&key);
    if(e){if(e->commands!=commands||e->relative_depth!=deepest||e->work!=work)return FALSE;e->remaining++;e->uses++;return TRUE;}
    if(g_hash_table_size(m->entries)>=NATIVE_MEMO_METADATA_LIMIT)return FALSE;
    e=g_new0(RasterMemoEntry,1);e->key=key;e->uses=e->remaining=1;e->commands=commands;e->relative_depth=deepest;e->work=work;
    g_hash_table_insert(m->entries,&e->key,e);return TRUE;
}
/* Traverse the same admitted nested image/pattern edges that replay uses.
 * If preflight cannot establish a bounded exact shape, disable memo entirely
 * and let the existing strict replay produce its ordinary refusal.
 */
static gboolean memo_collect(ReplayMemo*m,JsonArray*a,unsigned level,unsigned*logical,unsigned*deepest,uint64_t*work){
    guint count=json_array_get_length(a);
    if(level>6||count>MAX_COMMANDS-*logical)return FALSE;*logical+=count;*deepest=MAX(*deepest,level);
    for(guint i=0;i<count;i++){
        JsonNode*n=json_array_get_element(a,i);if(!JSON_NODE_HOLDS_OBJECT(n))return FALSE;
        JsonObject*o=json_node_get_object(n);const char*op=str(o,"op","");
        JsonObject*owner=o;JsonNode*child=NULL;gboolean eligible=!strcmp(op,"image");
        if(eligible)child=json_object_get_member(o,"commands");
        else if(!strcmp(op,"rect")){
            JsonNode*p=json_object_get_member(o,"pattern");if(p&&JSON_NODE_HOLDS_OBJECT(p)){owner=json_node_get_object(p);child=json_object_get_member(owner,"commands");}
        }
        if(!child)continue;
        if(!JSON_NODE_HOLDS_ARRAY(child)||level>=6||*str(owner,"imageId",""))return FALSE;
        double w=num(owner,eligible?"canvasWidth":"width",0),h=num(owner,eligible?"canvasHeight":"height",0);
        if(w<1||h<1||w>2048||h>2048||floor(w)!=w||floor(h)!=h)return FALSE;
        unsigned before=*logical,child_depth=level+1;uint64_t child_work=0,area=(uint64_t)w*(uint64_t)h;
        if(!memo_collect(m,json_node_get_array(child),level+1,logical,&child_depth,&child_work))return FALSE;
        *work+=area+child_work;
        *deepest=MAX(*deepest,child_depth);
        if(eligible&&!memo_record(m,child,(int)w,(int)h,*logical-before,child_depth-(level+1),area+child_work))return FALSE;
    }
    return TRUE;
}
static void memo_prepare(ReplayMemo*m,JsonArray*root){
    gboolean candidate=FALSE;
    for(guint i=0;i<json_array_get_length(root);i++){
        JsonNode*n=json_array_get_element(root,i);if(!JSON_NODE_HOLDS_OBJECT(n))return;
        JsonObject*o=json_node_get_object(n);const char*op=str(o,"op","");
        if(!strcmp(op,"image")&&json_object_has_member(o,"commands")){candidate=TRUE;break;}
        JsonNode*p=json_object_get_member(o,"pattern");if(!strcmp(op,"rect")&&p&&JSON_NODE_HOLDS_OBJECT(p)&&json_object_has_member(json_node_get_object(p),"commands")){candidate=TRUE;break;}
    }
    if(!candidate)return;
    unsigned nodes=250000,commands=0,depth=0;uint64_t work=0;
    for(guint i=0;i<json_array_get_length(root);i++)if(!memo_json_bounded(json_array_get_element(root,i),0,&nodes))return;
    m->entries=g_hash_table_new_full(memo_key_hash,memo_key_equal,NULL,memo_entry_free);
    if(!memo_collect(m,root,0,&commands,&depth,&work)){g_hash_table_unref(m->entries);m->entries=NULL;return;}
    GHashTableIter it;gpointer key,value;gboolean repeated=FALSE;g_hash_table_iter_init(&it,m->entries);
    while(g_hash_table_iter_next(&it,&key,&value)){RasterMemoEntry*e=value;if(e->uses>1){repeated=TRUE;break;}}
    if(!repeated){g_hash_table_unref(m->entries);m->entries=NULL;}
}
static RasterMemoEntry* memo_source(ReplayMemo*m,JsonNode*n,int w,int h){
    if(!m||!m->entries)return NULL;RasterMemoKey key=memo_key(n,w,h);RasterMemoEntry*e=g_hash_table_lookup(m->entries,&key);
    if(!e||e->uses<2||!e->remaining)return NULL;e->remaining--;return e;
}
/* A repeated parent can avoid every deep raster it contains. Keep the
 * greatest prospective avoided raw raster allocation, not the most
 * recently created cheap child. No accounting refund on eviction. */
static uint64_t memo_value(const RasterMemoEntry*e){return e->work*e->remaining;}
static void memo_store(ReplayMemo*m,RasterMemoEntry*e,cairo_surface_t*s){
    if(!m||!e||!e->remaining||e->surface)return;
    uint64_t area=memo_entry_area(e);if(area>NATIVE_MEMO_RETAIN_PIXELS)return;
    uint64_t score=memo_value(e),removable=0;unsigned removable_count=0;
    GHashTableIter it;gpointer key,value;g_hash_table_iter_init(&it,m->entries);
    while(g_hash_table_iter_next(&it,&key,&value)){RasterMemoEntry*q=value;
        if(q->surface&&memo_value(q)<=score){removable+=memo_entry_area(q);removable_count++;}}
    if(m->retained+area>removable+NATIVE_MEMO_RETAIN_PIXELS||m->retained_count+1>removable_count+NATIVE_MEMO_RETAIN_COUNT)return;
    while(m->retained+area>NATIVE_MEMO_RETAIN_PIXELS||m->retained_count>=NATIVE_MEMO_RETAIN_COUNT){
        RasterMemoEntry*old=NULL;g_hash_table_iter_init(&it,m->entries);
        while(g_hash_table_iter_next(&it,&key,&value)){RasterMemoEntry*q=value;if(q->surface&&memo_value(q)<=score&&
            (!old||memo_value(q)<memo_value(old)||(memo_value(q)==memo_value(old)&&q->stamp<old->stamp)))old=q;}
        if(!old)return;memo_drop(m,old);m->evictions++;
    }
    e->surface=cairo_surface_reference(s);e->stamp=++m->stamp;
    m->retained+=area;m->retained_count++;m->peak=MAX(m->peak,m->retained);
}
static cairo_surface_t* memo_take(ReplayMemo*m,RasterMemoEntry*e,unsigned level,unsigned*commands,gboolean*valid){
    if(!e||!e->surface)return NULL;
    if(e->commands>*commands||level>=6||level+1+e->relative_depth>6){*valid=FALSE;return NULL;}
    *commands-=e->commands;m->logical_charged+=e->commands;m->hits++;m->saved_pixels+=memo_entry_area(e);e->stamp=++m->stamp;
    cairo_surface_t*s=cairo_surface_reference(e->surface);if(!e->remaining)memo_drop(m,e);return s;
}
#endif
