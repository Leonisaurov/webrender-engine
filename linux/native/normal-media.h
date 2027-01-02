/* The qualification path is preserved; packaged beta uses a contained child. */
#ifdef AURORA_MEDIA_PACKAGED
#define normal_media_owner_playing mw_playing
#define normal_media_owner_frame mw_frame
#define normal_media_owner_command mw_command
#define normal_media_owner_pause mw_pause
#define normal_media_owner_destroy mw_destroy
#define normal_media_owner_open mw_open
#define normal_media_owner_append mw_append
static gboolean normal_media_runtime_available(const char*evidence){(void)evidence;return TRUE;}
#else
#define normal_media_owner_playing media_owner_playing
#define normal_media_owner_frame media_owner_frame
#define normal_media_owner_command media_owner_command
#define normal_media_owner_pause media_host_pause
#define normal_media_owner_destroy media_host_destroy
#define normal_media_owner_open media_feed_open
static gboolean normal_media_owner_append(MediaHost*owner,const uint8_t*bytes,size_t size,gboolean final){media_feed_append(owner,bytes,size,final);return TRUE;}
static gboolean normal_media_runtime_available(const char*evidence){return evidence&&!g_strcmp0(g_getenv("AURORA_LINUX_MEDIA_LAB"),"1")&&g_file_test("media-bundle.js",G_FILE_TEST_IS_REGULAR);}
#endif
/* Native normal-document media qualification. Immutable local owner grant;
 * exactly one document and source, same-origin manifest, bounded parts. No
 * guest invocation or arbitrary remote transport permissions. */
static gboolean media_sha(const char*s){if(!s||strlen(s)!=64)return FALSE;for(unsigned i=0;i<64;i++)if(!g_ascii_isxdigit(s[i])||g_ascii_isupper(s[i]))return FALSE;return TRUE;}
static char*media_origin(const char*url){
    if(!url||!network_url(url))return NULL;
    GUri*u=g_uri_parse(url,G_URI_FLAGS_ENCODED,NULL);if(!u)return NULL;
    const char*host=g_uri_get_host(u),*scheme=g_uri_get_scheme(u);gint port=g_uri_get_port(u);
    char*out=NULL;
    /* HTTP allowed only on explicit literal loopback; HTTPS retains ordinary
     * native CA/hostname checks. No username, fragment or non-DNS authority. */
    if(host&&scheme&&!g_uri_get_fragment(u)&&!g_uri_get_userinfo(u)&&!strchr(host,':')&&
       (!g_ascii_strcasecmp(scheme,"https")||(!g_ascii_strcasecmp(scheme,"http")&&!strcmp(host,"127.0.0.1")))){
        char*h=g_ascii_strdown(host,-1),*s=g_ascii_strdown(scheme,-1);
        int def=!strcmp(s,"https")?443:80;
        out=port<0||port==def?g_strdup_printf("%s://%s",s,h):g_strdup_printf("%s://%s:%d",s,h,port);g_free(h);g_free(s);
    }
    g_uri_unref(u);return out;
}
static void media_permission_free(NormalMediaPermission*m){
    if(!m)return;g_free(m->document);g_free(m->document_sha);g_free(m->source);g_free(m->manifest);g_free(m->manifest_sha);g_free(m->origin);g_free(m);
}
static NormalMediaPermission*media_permission_copy(const NormalMediaPermission*m){if(!m)return NULL;NormalMediaPermission*out=g_new0(NormalMediaPermission,1);out->document=g_strdup(m->document);out->document_sha=g_strdup(m->document_sha);out->source=g_strdup(m->source);out->manifest=g_strdup(m->manifest);out->manifest_sha=g_strdup(m->manifest_sha);out->origin=g_strdup(m->origin);out->audio_only=m->audio_only;return out;}
static NormalMediaPermission*media_permission_from_declaration(const char*doc,const char*digest,const char*raw){
    if(!raw||strlen(raw)>8192||!media_sha(digest))return NULL;
    JsonParser*parser=json_parser_new();NormalMediaPermission*m=NULL;
    if(json_parser_load_from_data(parser,raw,-1,NULL)&&JSON_NODE_HOLDS_OBJECT(json_parser_get_root(parser))){
        JsonObject*o=json_node_get_object(json_parser_get_root(parser));const char*source=str(o,"source",NULL),*manifest=str(o,"manifest",NULL),*manifest_sha=str(o,"sha256",NULL),*kind=str(o,"kind",NULL);
        char*src=source&&strlen(source)<=2048?g_uri_resolve_relative(doc,source,G_URI_FLAGS_ENCODED,NULL):NULL;
        char*man=manifest&&strlen(manifest)<=2048?g_uri_resolve_relative(doc,manifest,G_URI_FLAGS_ENCODED,NULL):NULL;
        char*origin=media_origin(doc),*so=media_origin(src),*mo=media_origin(man);
        if(origin&&g_str_has_prefix(origin,"http://127.0.0.1:")&&so&&mo&&!strcmp(origin,so)&&!strcmp(origin,mo)&&media_sha(manifest_sha)&&kind&&(!strcmp(kind,"audio")||!strcmp(kind,"video"))){m=g_new0(NormalMediaPermission,1);m->document=g_strdup(doc);m->document_sha=g_strdup(digest);m->source=g_strdup(src);m->manifest=g_strdup(man);m->manifest_sha=g_strdup(manifest_sha);m->origin=g_strdup(origin);m->audio_only=!strcmp(kind,"audio");}
        g_free(src);g_free(man);g_free(origin);g_free(so);g_free(mo);
    }g_object_unref(parser);return m;
}
static NormalMediaPermission*media_permission_load(const char*path){
    char*bytes=NULL;gsize size=0;if(!read_bounded(path,&bytes,&size,8192))return NULL;
    JsonParser*parser=json_parser_new();gboolean ok=json_parser_load_from_data(parser,bytes,size,NULL);g_free(bytes);
    NormalMediaPermission*m=NULL;
    if(ok&&JSON_NODE_HOLDS_OBJECT(json_parser_get_root(parser))){
        JsonObject*o=json_node_get_object(json_parser_get_root(parser));
        const char*doc=str(o,"document",NULL),*source=str(o,"source",NULL),*manifest=str(o,"manifest",NULL),*doc_sha=str(o,"documentSha256",NULL),*manifest_sha=str(o,"manifestSha256",NULL),*kind=str(o,"kind",NULL);
        char*origin=media_origin(doc),*src_origin=media_origin(source),*man_origin=media_origin(manifest);
        if(origin&&src_origin&&man_origin&&!strcmp(origin,src_origin)&&!strcmp(origin,man_origin)&&media_sha(doc_sha)&&media_sha(manifest_sha)&&kind&&(!strcmp(kind,"audio")||!strcmp(kind,"video"))){
            m=g_new0(NormalMediaPermission,1);m->document=g_strdup(doc);m->document_sha=g_strdup(doc_sha);m->source=g_strdup(source);m->manifest=g_strdup(manifest);m->manifest_sha=g_strdup(manifest_sha);m->origin=g_strdup(origin);m->audio_only=!strcmp(kind,"audio");
        }
        g_free(origin);g_free(src_origin);g_free(man_origin);
    }
    g_object_unref(parser);return m;
}
static gboolean media_digest(const void*bytes,gsize len,const char*sha){char*actual=g_compute_checksum_for_data(G_CHECKSUM_SHA256,bytes,len);gboolean ok=actual&&!strcmp(actual,sha);g_free(actual);return ok;}
static gpointer normal_media_part_thread(gpointer opaque){
    NormalMediaJob*j=opaque;Host transport={.cancel_epoch=&j->stop,.epoch=0,.deadline=g_get_monotonic_time()+6000000};
    char*error=NULL;j->response=fetch_url_bounded_policy(&transport,j->url,FALSE,j->document,NULL,j->size,TRUE,TRUE,&error);g_free(error);
    j->attempts=transport.requested;g_atomic_int_set(&j->done,1);return NULL;
}
static void normal_media_job_free(NormalMediaJob*j,gboolean cancel){
    if(!j)return;if(cancel)g_atomic_int_set(&j->stop,1);g_thread_join(j->thread);
    if(cancel){g_print("MEDIA_PART_JOIN cancelled=1 response=%d live_jobs=0\n",j->response!=NULL);fflush(stdout);}
    net_free(j->response);g_free(j->url);g_free(j->document);g_free(j);
}
static void normal_media_close(Page*p){
    if(p->media_owner){normal_media_owner_pause(p->media_owner);g_print("MEDIA_CANCEL_QUIESCED\n");fflush(stdout);}
    if(p->media_job){normal_media_job_free(p->media_job,TRUE);p->media_job=NULL;}
    g_clear_object(&p->media_manifest);
    if(p->media_owner){g_hash_table_remove(p->host.images,NORMAL_MEDIA_IMAGE_ID);normal_media_owner_destroy(&p->media_owner);}
    p->media_closed=TRUE;
}
static gboolean normal_media_part_spec(JsonArray*parts,guint i,gsize cumulative,const char**sha,gsize*size){
    JsonNode*node=json_array_get_element(parts,i);if(!JSON_NODE_HOLDS_OBJECT(node))return FALSE;
    JsonObject*part=json_node_get_object(node);*sha=str(part,"sha256",NULL);
    JsonNode*n=json_object_get_member(part,"bytes");if(!n||!JSON_NODE_HOLDS_VALUE(n)||json_node_get_value_type(n)!=G_TYPE_INT64)return FALSE;
    gint64 bytes=json_node_get_int(n);
    if(!media_sha(*sha)||bytes<=0||cumulative>1024*1024u||bytes>(gint64)(1024*1024u-cumulative))return FALSE;
    *size=(gsize)bytes;return TRUE;
}
static char*normal_media_part_url(Page*p,guint i){
    char*part=i?g_strdup_printf("fragment-%u.m4s",i-1):g_strdup("fragment-init.mp4");
    char*url=g_uri_resolve_relative(p->media_grant->manifest,part,G_URI_FLAGS_ENCODED,NULL);g_free(part);
    if(!url||!same_origin(p->url,url)){g_free(url);return NULL;}return url;
}
static gboolean normal_media_response(NetResponse*r,const char*url,const char*sha,gsize size){
    return r&&r->status==200&&!r->redirected&&!strcmp(r->url,url)&&r->body->len==size&&
        (mime_type_is(r->mime,"application/octet-stream")||mime_type_is(r->mime,"video/mp4")||mime_type_is(r->mime,"audio/mp4"))&&media_digest(r->body->data,r->body->len,sha);
}
static gboolean normal_media_start(Page*p){
    JsonArray*parts=json_node_get_array(json_parser_get_root(p->media_manifest));guint i=p->media_part_index;
    if(i>=json_array_get_length(parts))return TRUE;
    const char*sha=NULL;gsize size=0;if(!normal_media_part_spec(parts,i,p->media_cumulative,&sha,&size)||p->host.requested>=NET_MAX_REQUESTS||size>NET_LIMIT_PAGE-p->total_bytes)return FALSE;
    char*url=normal_media_part_url(p,i);if(!url)return FALSE;
    NormalMediaJob*j=g_new0(NormalMediaJob,1);j->url=url;j->document=g_strdup(p->url);j->size=size;g_strlcpy(j->sha,sha,sizeof j->sha);j->start=g_get_monotonic_time();
    p->media_job=j;j->thread=g_thread_new("bounded-media-part",normal_media_part_thread,j);
    g_print("MEDIA_PART_START index=%u live_jobs=1\n",i);fflush(stdout);return TRUE;
}
static gboolean normal_media_poll(Page*p){
    NormalMediaJob*j=p->media_job;
    if(!j||!g_atomic_int_get(&j->done))return TRUE;
    p->media_job=NULL;p->host.requested+=j->attempts;
    gboolean ok=p->host.requested<=NET_MAX_REQUESTS&&j->size<=NET_LIMIT_PAGE-p->total_bytes&&normal_media_response(j->response,j->url,j->sha,j->size);
    if(ok){
        guint i=p->media_part_index,n=json_array_get_length(json_node_get_array(json_parser_get_root(p->media_manifest)));
        p->media_cumulative+=j->size;p->total_bytes+=j->size;
        g_print("MEDIA_PART_AUTH index=%u bytes=%zu transport_us=%"G_GINT64_FORMAT"\n",i,j->size,g_get_monotonic_time()-j->start);fflush(stdout);
        ok=normal_media_owner_append(p->media_owner,j->response->body->data,j->size,i+1==n);p->media_part_index++;
        if(i+1==n)g_clear_object(&p->media_manifest);
    }
    normal_media_job_free(j,FALSE);
    if(ok&&p->media_manifest)ok=normal_media_start(p);
    if(!ok){normal_media_close(p);g_print("MEDIA_PROGRESSIVE_REFUSED\n");fflush(stdout);}
    return ok;
}
static NormalMediaOwner*normal_media_load(Page*p){
    NormalMediaPermission*m=p->media_grant;
    char*error=NULL;NetResponse*r=fetch_url_bounded_policy(&p->host,m->manifest,FALSE,p->url,NULL,8192,TRUE,TRUE,&error);g_free(error);error=NULL;
    if(!r||r->status!=200||r->redirected||strcmp(r->url,m->manifest)||r->body->len>NET_LIMIT_PAGE-p->total_bytes||
       (!mime_type_is(r->mime,"application/json")&&!mime_type_is(r->mime,"application/octet-stream"))||!media_digest(r->body->data,r->body->len,m->manifest_sha)){net_free(r);return NULL;}
    p->total_bytes+=r->body->len;
    JsonParser*parser=json_parser_new();gboolean valid=json_parser_load_from_data(parser,(const char*)r->body->data,r->body->len,NULL);net_free(r);
    if(!valid||!JSON_NODE_HOLDS_ARRAY(json_parser_get_root(parser))){g_object_unref(parser);return NULL;}
    JsonArray*parts=json_node_get_array(json_parser_get_root(parser));guint n=json_array_get_length(parts);NormalMediaOwner*owner=NULL;size_t cumulative=0;
    if(n<3||n>8)goto refuse;
    /* Preflight all exact manifest entries before decoder construction. */
    for(guint i=0;i<n;i++){const char*sha=NULL;gsize size=0;if(!normal_media_part_spec(parts,i,cumulative,&sha,&size))goto refuse;cumulative+=size;}
    cumulative=0;
    for(guint i=0;i<2;i++){
        const char*sha=NULL;gsize size=0;if(!normal_media_part_spec(parts,i,cumulative,&sha,&size)||size>NET_LIMIT_PAGE-p->total_bytes)goto refuse;
        char*url=normal_media_part_url(p,i);if(!url)goto refuse;
        gint64 start=g_get_monotonic_time();r=fetch_url_bounded_policy(&p->host,url,FALSE,p->url,NULL,size,TRUE,TRUE,&error);g_clear_pointer(&error,g_free);
        gboolean ok=normal_media_response(r,url,sha,size);g_free(url);if(!ok){net_free(r);goto refuse;}
        cumulative+=size;p->total_bytes+=size;
        g_print("MEDIA_PART_AUTH index=%u bytes=%zu transport_us=%"G_GINT64_FORMAT"\n",i,size,g_get_monotonic_time()-start);fflush(stdout);
        if(!i)owner=normal_media_owner_open(r->body->data,r->body->len,TRUE,m->audio_only);
        else if(!normal_media_owner_append(owner,r->body->data,r->body->len,FALSE)){net_free(r);goto refuse;}
        net_free(r);if(!owner||cancelled(&p->host))goto refuse;
    }
    p->media_manifest=parser;p->media_part_index=2;p->media_cumulative=cumulative;
    if(!normal_media_start(p)){p->media_manifest=NULL;goto refuse;}return owner;
refuse:
    g_object_unref(parser);normal_media_owner_destroy(&owner);return NULL;
}
static JSValue native_normal_media(JSContext*c,JSValueConst self,int argc,JSValueConst*argv){
    (void)self;Page*p=((Host*)JS_GetContextOpaque(c))->browser;
    if(!p||!p->media_grant||argc<1||argc>2)return JS_ThrowTypeError(c,"Native media requires exact page permission");
    const char*op=JS_ToCString(c,argv[0]);if(!op)return JS_EXCEPTION;
    char*reply=NULL;gboolean ok=FALSE;JSValue result=JS_UNDEFINED;
    if(!strcmp(op,"config")&&argc==1&&!p->media_closed){
        NormalMediaPermission*m=p->media_grant;JSValue object=JS_NewObject(c);
        JS_SetPropertyStr(c,object,"document",JS_NewString(c,m->document));JS_SetPropertyStr(c,object,"source",JS_NewString(c,m->source));JS_SetPropertyStr(c,object,"origin",JS_NewString(c,m->origin));JS_SetPropertyStr(c,object,"kind",JS_NewString(c,m->audio_only?"audio":"video"));
        result=JS_JSONStringify(c,object,JS_UNDEFINED,JS_UNDEFINED);JS_FreeValue(c,object);JS_FreeCString(c,op);return result;
    }
    if(!strcmp(op,"load")&&argc==2&&!p->media_owner&&!p->media_closed){
        const char*url=JS_ToCString(c,argv[1]);
        if(url&&!strcmp(url,p->media_grant->source)){
            p->media_owner=normal_media_load(p);
            if(p->media_owner)reply=normal_media_owner_command(p->media_owner,"snapshot",0);
            if(!reply){normal_media_close(p);puts("MEDIA_FRAGMENT_REFUSED");fflush(stdout);}
        }else {puts("MEDIA_SOURCE_REFUSED");fflush(stdout);}
        if(url)JS_FreeCString(c,url);
    }else if(!strcmp(op,"dispose")){normal_media_close(p);ok=TRUE;}
    else if((!strcmp(op,"event")||!strcmp(op,"unsupported"))&&argc==2){
        const char*name=JS_ToCString(c,argv[1]);
        if(name&&strlen(name)<=32){
            if(!strcmp(op,"event")&&(!strcmp(name,"play")||!strcmp(name,"playing")||!strcmp(name,"waiting")||!strcmp(name,"pause")||!strcmp(name,"seeking")||!strcmp(name,"seeked")||!strcmp(name,"ended")||!strcmp(name,"volumechange"))){g_print("MEDIA_DOM_EVENT %s\n",name);ok=TRUE;}
            if(!strcmp(op,"unsupported")&&(!strcmp(name,"playbackRate")||!strcmp(name,"defaultPlaybackRate"))){g_print("MEDIA_DOM_UNSUPPORTED %s\n",name);ok=TRUE;}
            fflush(stdout);
        }
        if(name)JS_FreeCString(c,name);
    }else if(p->media_owner&&(!strcmp(op,"snapshot")||!strcmp(op,"play")||!strcmp(op,"pause")||!strcmp(op,"seek")||!strcmp(op,"volume")||!strcmp(op,"muted"))){
        int64_t target=0;if(argc==2&&JS_ToInt64(c,&target,argv[1]))target=-1;
        reply=normal_media_owner_command(p->media_owner,op,target);
        if(!reply){normal_media_close(p);puts("MEDIA_DECODER_COMMAND_REFUSED");fflush(stdout);}
    }
    if(reply){cairo_surface_t*frame=normal_media_owner_frame(p->media_owner);if(frame)g_hash_table_replace(p->host.images,g_strdup(NORMAL_MEDIA_IMAGE_ID),frame);}
    JS_FreeCString(c,op);
    if(reply){JSValue out=JS_NewString(c,reply);g_free(reply);return out;}
    return ok?JS_NewString(c,"{}"):JS_ThrowTypeError(c,"Native media command refused");
}
