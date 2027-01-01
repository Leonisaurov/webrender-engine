#include <glib.h>
#include <quickjs.h>
#include <stdio.h>
#include <stdint.h>
int main(int argc,char **argv){
    if(argc!=3)return 2;
    gchar *source=NULL;gsize n=0;if(!g_file_get_contents(argv[1],&source,&n,NULL)||!n||n>8u*1024u*1024u)return 2;
    JSRuntime*rt=JS_NewRuntime();if(!rt)return 2;
    JS_SetMemoryLimit(rt,192u*1024u*1024u);JS_SetMaxStackSize(rt,2u*1024u*1024u);
    JSContext*c=JS_NewContext(rt);if(!c)return 2;
    JSValue v=JS_Eval(c,source,n,"aurora-engine.js",JS_EVAL_TYPE_GLOBAL|JS_EVAL_FLAG_COMPILE_ONLY);
    if(JS_IsException(v)){JSValue e=JS_GetException(c);const char*s=JS_ToCString(c,e);fprintf(stderr,"compile: %s\n",s?s:"unknown");return 1;}
    size_t bytes=0;uint8_t *data=JS_WriteObject(c,&bytes,v,JS_WRITE_OBJ_BYTECODE | JS_WRITE_OBJ_STRIP_SOURCE);
    if(!data||!bytes||bytes>16u*1024u*1024u)return 2;
    char *src_hash=g_compute_checksum_for_data(G_CHECKSUM_SHA256,(const guchar*)source,n);
    char *byte_hash=g_compute_checksum_for_data(G_CHECKSUM_SHA256,data,bytes);
    FILE*f=fopen(argv[2],"w");if(!f)return 2;
    fprintf(f,"static const char aurora_embedded_source_sha[] = \"%s\";\nstatic const char aurora_embedded_bytecode_sha[] = \"%s\";\nstatic const uint8_t aurora_embedded_bundle[] = {\n",src_hash,byte_hash);
    for(size_t i=0;i<bytes;i++)fprintf(f,"%u,%s",data[i],i%24==23?"\n":"");
    fprintf(f,"};\nstatic const char aurora_embedded_identity[] = \"AURORA-LINUX-BUNDLE-V1|quickjs-ng-6ec23107805f2bec02cd06d70eceee037c6095b9|bytecode+strip-source|%s|%s|END\";\n",src_hash,byte_hash);int rc=fclose(f);
    g_free(src_hash);g_free(byte_hash);g_free(source);js_free(c,data);JS_FreeValue(c,v);JS_FreeContext(c);JS_FreeRuntime(rt);
    return rc!=0;
}
