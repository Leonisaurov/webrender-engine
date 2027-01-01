#include <glib.h>
#include <quickjs.h>
#include <stdint.h>
#include <assert.h>
#include <stdio.h>
#include "embedded_bundle.h"
#include "embedded_bundle_validate.h"
int main(int argc,char**argv){
  assert(argc==2);gchar*s=NULL;gsize n=0;
  assert(g_file_get_contents(argv[1],&s,&n,NULL));
  assert(aurora_embedded_matches(s,n,aurora_embedded_bundle,sizeof aurora_embedded_bundle,aurora_embedded_source_sha,aurora_embedded_bytecode_sha));
  uint8_t *bad=g_memdup2(aurora_embedded_bundle,sizeof aurora_embedded_bundle);
  bad[sizeof aurora_embedded_bundle/2]^=1;
  assert(!aurora_embedded_matches(s,n,bad,sizeof aurora_embedded_bundle,aurora_embedded_source_sha,aurora_embedded_bytecode_sha));
  assert(!aurora_embedded_matches(s,n,aurora_embedded_bundle,sizeof aurora_embedded_bundle-1,aurora_embedded_source_sha,aurora_embedded_bytecode_sha));
  assert(!aurora_embedded_matches(s,n,aurora_embedded_bundle,0,aurora_embedded_source_sha,aurora_embedded_bytecode_sha));
  assert(!aurora_embedded_matches(s,n,aurora_embedded_bundle,sizeof aurora_embedded_bundle,"wrong",aurora_embedded_bytecode_sha));
  g_free(bad);g_free(s);puts("Exact source and artifact admitted; mutated, truncated, empty and wrong-source artifacts refused before deserialization.");
}
