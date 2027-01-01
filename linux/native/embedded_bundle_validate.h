#ifndef AURORA_EMBEDDED_BUNDLE_VALIDATE_H
#define AURORA_EMBEDDED_BUNDLE_VALIDATE_H
#include <glib.h>
#include <string.h>
static inline gboolean aurora_embedded_matches(const void *source,size_t n,const void*code,size_t bytes,const char*source_sha,const char*code_sha){
    if(!source||!n||!code||!bytes||!source_sha||!code_sha)return FALSE;
    char*s=g_compute_checksum_for_data(G_CHECKSUM_SHA256,source,n);
    char*c=g_compute_checksum_for_data(G_CHECKSUM_SHA256,code,bytes);
    gboolean ok=!strcmp(s,source_sha)&&!strcmp(c,code_sha);
    g_free(s);g_free(c);return ok;
}
#endif
