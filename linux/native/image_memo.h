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
typedef struct {RasterMemoKey key;unsigned uses,remaining,commands,relative_depth;guint64 stamp,work;gboolean seen;cairo_surface_t*surface;} RasterMemoEntry;
typedef struct {RasterMemoEntry*entry;JsonNode*node;unsigned end;} RasterMemoOccurrence;
struct ReplayMemo {
    GHashTable*entries;GArray*events;unsigned cursor,active_end,dominated;gboolean disabled;guint64 retained,peak,stamp,saved_pixels;unsigned retained_count,hits,evictions,logical_charged;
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
static gboolean memo_record(ReplayMemo*m,JsonNode*child,int w,int h,unsigned commands,unsigned deepest,uint64_t work,RasterMemoEntry**out){
    RasterMemoKey key=memo_key(child,w,h);RasterMemoEntry*e=g_hash_table_lookup(m->entries,&key);
    if(e){if(e->commands!=commands||e->relative_depth!=deepest||e->work!=work)return FALSE;e->remaining++;e->uses++;*out=e;return TRUE;}
    if(g_hash_table_size(m->entries)>=NATIVE_MEMO_METADATA_LIMIT)return FALSE;
    e=g_new0(RasterMemoEntry,1);e->key=key;e->uses=e->remaining=1;e->commands=commands;e->relative_depth=deepest;e->work=work;
    g_hash_table_insert(m->entries,&e->key,e);*out=e;return TRUE;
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
        unsigned at=m->events->len;
        if(eligible){if(at>=MAX_COMMANDS)return FALSE;RasterMemoOccurrence pending={NULL,child,0};g_array_append_val(m->events,pending);}
        unsigned before=*logical,child_depth=level+1;uint64_t child_work=0,area=(uint64_t)w*(uint64_t)h;
        if(!memo_collect(m,json_node_get_array(child),level+1,logical,&child_depth,&child_work))return FALSE;
        *work+=area+child_work;
        *deepest=MAX(*deepest,child_depth);
        if(eligible){
            RasterMemoEntry*entry=NULL;
            if(!memo_record(m,child,(int)w,(int)h,*logical-before,child_depth-(level+1),area+child_work,&entry))return FALSE;
            RasterMemoOccurrence*event=&g_array_index(m->events,RasterMemoOccurrence,at);
            event->entry=entry;event->end=m->events->len;
        }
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
    m->entries=g_hash_table_new_full(memo_key_hash,memo_key_equal,NULL,memo_entry_free);m->events=g_array_new(FALSE,FALSE,sizeof(RasterMemoOccurrence));
    if(!memo_collect(m,root,0,&commands,&depth,&work)){g_array_unref(m->events);m->events=NULL;g_hash_table_unref(m->entries);m->entries=NULL;return;}
    GHashTableIter it;gpointer key,value;gboolean repeated=FALSE;g_hash_table_iter_init(&it,m->entries);
    while(g_hash_table_iter_next(&it,&key,&value)){RasterMemoEntry*e=value;if(e->uses>1){repeated=TRUE;break;}}
    if(!repeated){g_array_unref(m->events);m->events=NULL;g_hash_table_unref(m->entries);m->entries=NULL;}
}
static RasterMemoEntry* memo_source(ReplayMemo*m,JsonNode*n,int w,int h){
    if(!m||!m->entries||m->disabled)return NULL;
    if(m->cursor>=m->events->len){m->disabled=TRUE;return NULL;}
    RasterMemoOccurrence*v=&g_array_index(m->events,RasterMemoOccurrence,m->cursor);
    RasterMemoEntry*e=v->entry;
    /* The prepass and replay share the same immutable parsed node tree.
     * Pointer identity verifies this exact occurrence, while the prepass
     * grouped different occurrence nodes using structural equality. */
    if(v->node!=n||e->key.w!=w||e->key.h!=h||!e->remaining){m->disabled=TRUE;return NULL;}
    m->cursor++;m->active_end=v->end;e->remaining--;
    return e->uses>1?e:NULL;
}
/* Simulate the *remaining* eligible occurrence traversal with current
 * retained parent surfaces. A parent hit skips precisely its child
 * occurrence interval. Any retained source whose future occurrences are
 * all inside such an interval is redundant; drop it now. If a parent is
 * later evicted, replay of its subtree uses the ordinary unmodified
 * allocation/command/depth rules, never an assumed retained descendant.
 */
static void memo_prune_dominated(ReplayMemo*m){
    if(!m->events||m->disabled)return;
    GHashTableIter it;gpointer k,v;g_hash_table_iter_init(&it,m->entries);
    while(g_hash_table_iter_next(&it,&k,&v))((RasterMemoEntry*)v)->seen=FALSE;
    for(unsigned i=m->cursor;i<m->events->len;){
        RasterMemoOccurrence*occ=&g_array_index(m->events,RasterMemoOccurrence,i);
        RasterMemoEntry*e=occ->entry;e->seen=TRUE;
        i=e->surface?occ->end:i+1;
    }
    g_hash_table_iter_init(&it,m->entries);
    while(g_hash_table_iter_next(&it,&k,&v)){RasterMemoEntry*e=v;
        if(e->surface&&!e->seen){memo_drop(m,e);m->dominated++;}}
}
/* A repeated parent can avoid every deep raster it contains. Keep the
 * greatest prospective avoided raw raster allocation, not the most
 * recently created cheap child. No accounting refund on eviction. */
static uint64_t memo_value(const RasterMemoEntry*e){return e->work*e->remaining;}
static void memo_store(ReplayMemo*m,RasterMemoEntry*e,cairo_surface_t*s){
    if(!m||!e||m->disabled||!e->remaining||e->surface)return;
    memo_prune_dominated(m);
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
    memo_prune_dominated(m);
}
static cairo_surface_t* memo_take(ReplayMemo*m,RasterMemoEntry*e,unsigned level,unsigned*commands,gboolean*valid){
    if(!e||!e->surface||m->disabled)return NULL;
    if(e->commands>*commands||level>=6||level+1+e->relative_depth>6){*valid=FALSE;return NULL;}
    *commands-=e->commands;m->logical_charged+=e->commands;m->hits++;m->saved_pixels+=memo_entry_area(e);e->stamp=++m->stamp;
    cairo_surface_t*s=cairo_surface_reference(e->surface);if(!e->remaining)memo_drop(m,e);
    /* A raster hit still charges the complete logical subtree above.
     * Advance over precisely the actual skipped occurrence interval so
     * future consumer counts and last-use cleanup remain exact. */
    while(m->cursor<m->active_end){
        RasterMemoEntry*q=g_array_index(m->events,RasterMemoOccurrence,m->cursor).entry;m->cursor++;
        if(q->remaining)q->remaining--;
        if(!q->remaining)memo_drop(m,q);
    }
    return s;
}
#endif
