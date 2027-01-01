/* Owner-private managed Linux releases. This module never runs an archive,
 * uses no sudo, and only writes fixed allowlisted names through dirfds. */
#include <archive.h>
#include <archive_entry.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>

#define MANAGED_FILE_COUNT 6
static const char *managed_names[MANAGED_FILE_COUNT]={"aurora-browser","aurora-engine.js","SOURCE_SHA","README.txt","run.sh","SHA256SUMS"};
static const gsize managed_caps[MANAGED_FILE_COUNT]={20u*1024u*1024u,20u*1024u*1024u,128u,65536u,4096u,4096u};
typedef struct { int root,releases,lock; } ManagedTxn;
typedef struct { gint64 code; char*name,*source,*archive; gboolean confirmed; } ManagedRelease;
static gboolean managed_fail(char**error,const char*text){if(error&&!*error)*error=g_strdup(text);return FALSE;}
static void managed_release_free(ManagedRelease*m){if(!m)return;g_free(m->name);g_free(m->source);g_free(m->archive);g_free(m);}
static gboolean managed_cancelled(gint*cancel){return cancel&&g_atomic_int_get(cancel);}
static gboolean managed_private_dir(int fd){struct stat s;return fd>=0&&!fstat(fd,&s)&&S_ISDIR(s.st_mode)&&s.st_uid==geteuid()&&!(s.st_mode&077);}
static int managed_open_dir(int parent,const char*name){int fd=openat(parent,name,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);if(!managed_private_dir(fd)){if(fd>=0)close(fd);return -1;}return fd;}
static void managed_txn_close(ManagedTxn*t){if(t->lock>=0)close(t->lock);if(t->releases>=0)close(t->releases);if(t->root>=0)close(t->root);t->lock=t->releases=t->root=-1;}
static gboolean managed_txn_open(ManagedTxn*t,const char*root,gboolean create,char**error){
    t->root=t->releases=t->lock=-1;
    if(geteuid()==0||!root||!g_path_is_absolute(root))return managed_fail(error,"La instalación administrada requiere un usuario normal.");
    char*parent=g_path_get_dirname(root),*base=g_path_get_basename(root);
    if(strcmp(base,"aurora-linux")){g_free(parent);g_free(base);return managed_fail(error,"Ruta administrada inválida.");}
    if(create&&g_mkdir_with_parents(parent,0700)){g_free(parent);g_free(base);return managed_fail(error,"No se pudo crear el directorio de datos.");}
    int fd=open(parent,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);struct stat s;
    g_free(parent);
    if(fd<0||fstat(fd,&s)||!S_ISDIR(s.st_mode)||s.st_uid!=geteuid()||(s.st_mode&022)){
        if(fd>=0)close(fd);g_free(base);return managed_fail(error,"El directorio de datos no pertenece al usuario o no es seguro.");
    }
    if(create&&mkdirat(fd,base,0700)&&errno!=EEXIST){close(fd);g_free(base);return managed_fail(error,"No se pudo crear la instalación administrada.");}
    t->root=managed_open_dir(fd,base);close(fd);g_free(base);
    if(t->root<0)goto unsafe;
    if(create&&mkdirat(t->root,"releases",0700)&&errno!=EEXIST)goto unsafe;
    t->releases=managed_open_dir(t->root,"releases");if(t->releases<0)goto unsafe;
    t->lock=openat(t->root,".lock",O_RDWR|O_CREAT|O_NOFOLLOW|O_CLOEXEC,0600);
    if(t->lock<0||fstat(t->lock,&s)||!S_ISREG(s.st_mode)||s.st_uid!=geteuid()||s.st_nlink!=1||(s.st_mode&077))goto unsafe;
    if(flock(t->lock,LOCK_EX|LOCK_NB)){managed_txn_close(t);return managed_fail(error,"Otra operación de instalación está activa.");}
    return TRUE;
unsafe:managed_txn_close(t);return managed_fail(error,"Instalación administrada inexistente o insegura.");
}
static gboolean managed_id(const char*s,gint64*out){
    if(!s||!*s||*s<'1'||*s>'9'||strlen(s)>10)return FALSE;
    gint64 n=0;for(const char*p=s;*p;p++){if(!g_ascii_isdigit(*p))return FALSE;n=n*10+*p-'0';if(n>G_MAXINT32)return FALSE;}
    *out=n;return TRUE;
}
/* Return 0 for absent, -1 for invalid. Only the exact relative symlink is
 * admitted. No arbitrary path is followed by native release operations. */
static gint64 managed_pointer(int root,const char*name){
    char buf[64];ssize_t n=readlinkat(root,name,buf,sizeof(buf)-1);
    if(n<0)return errno==ENOENT?0:-1;if(n==sizeof(buf)-1)return -1;buf[n]=0;
    struct stat s;if(fstatat(root,name,&s,AT_SYMLINK_NOFOLLOW)||!S_ISLNK(s.st_mode)||s.st_uid!=geteuid())return -1;
    gint64 code=0;return g_str_has_prefix(buf,"releases/")&&managed_id(buf+9,&code)?code:-1;
}
static int managed_release_dir(ManagedTxn*t,gint64 code){char*n=g_strdup_printf("%"G_GINT64_FORMAT,code);int fd=managed_open_dir(t->releases,n);g_free(n);return fd;}
static gboolean managed_write_all(int fd,const guint8*p,gsize n){
    while(n){ssize_t k=write(fd,p,n);if(k<0&&errno==EINTR)continue;if(k<=0)return FALSE;p+=k;n-=k;}return TRUE;
}
static GBytes* managed_read(int dir,const char*name,gsize cap,gboolean require_exec,char**error){
    int fd=openat(dir,name,O_RDONLY|O_NOFOLLOW|O_CLOEXEC);struct stat s;
    if(fd<0||fstat(fd,&s)||!S_ISREG(s.st_mode)||s.st_uid!=geteuid()||s.st_nlink!=1||s.st_size<=0||
       (guint64)s.st_size>cap||(s.st_mode&0022)||(require_exec&&!(s.st_mode&S_IXUSR))){
        if(fd>=0)close(fd);managed_fail(error,"Archivo de versión ausente, excesivo o inseguro.");return NULL;
    }
    gsize len=s.st_size,at=0;guint8*data=g_malloc(len);gboolean ok=TRUE;
    while(at<len){ssize_t n=read(fd,data+at,len-at);if(n<0&&errno==EINTR)continue;if(n<=0){ok=FALSE;break;}at+=n;}
    guint8 extra;ssize_t tail;do{tail=read(fd,&extra,1);}while(tail<0&&errno==EINTR);close(fd);
    if(!ok||tail!=0){g_free(data);managed_fail(error,"Lectura incompleta de archivo de versión.");return NULL;}return g_bytes_new_take(data,len);
}
static gboolean managed_write_file(int dir,const char*name,const guint8*data,gsize len,mode_t mode,char**error){
    int fd=openat(dir,name,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,0600);
    if(fd<0)return managed_fail(error,"No se pudo crear el archivo de versión.");
    gboolean ok=managed_write_all(fd,data,len)&&!fchmod(fd,mode)&&!fsync(fd);if(close(fd))ok=FALSE;
    if(!ok){unlinkat(dir,name,0);return managed_fail(error,"No se pudo escribir la versión de forma duradera.");}return TRUE;
}
static char* managed_text(GBytes*b){gsize n;const guint8*p=g_bytes_get_data(b,&n);return g_utf8_validate((const char*)p,n,NULL)?g_strndup((const char*)p,n):NULL;}
static gboolean managed_has_identity(GBytes*binary,gint64 code,const char*name,const char*source){
    gsize n;const guint8*p=g_bytes_get_data(binary,&n);
    if(n<64||memcmp(p,"\x7f""ELF\x02\x01",6)||p[18]!=62||p[19]!=0)return FALSE;
    char*expected=g_strdup_printf("AURORA-LINUX-ID-V1|%"G_GINT64_FORMAT"|%s|x86_64|%s|END",code,name,source);
    gsize len=strlen(expected)+1;gboolean found=FALSE;
    if(n>=len)for(gsize i=0;i<=n-len;i++){if(p[i]=='A'&&!memcmp(p+i,expected,len)){found=TRUE;break;}}
    g_free(expected);return found;
}
static int managed_file_index(const char*name){for(int i=0;i<MANAGED_FILE_COUNT;i++)if(!strcmp(name,managed_names[i]))return i;return -1;}
/* Read and verify only the six known package members, including exact
 * checksums, compiled executable identity and SOURCE_SHA. */
static gboolean managed_verify_files(int dir,gint64 code,const char*name,const char*source,gint*cancel,char**error){
    GBytes*checks=managed_read(dir,"SHA256SUMS",managed_caps[5],FALSE,error);if(!checks)return FALSE;
    char*text=managed_text(checks);g_bytes_unref(checks);if(!text)return managed_fail(error,"SHA256SUMS inválido.");
    char**lines=g_strsplit(text,"\n",-1);g_free(text);guint mask=0;gboolean ok=TRUE;
    for(guint i=0;lines[i];i++){
        if(!*lines[i]&&!lines[i+1])break;
        const char*l=lines[i];if(strlen(l)<67||l[64]!=' '||l[65]!=' '){ok=FALSE;break;}
        char*digest=g_strndup(l,64);int index=managed_file_index(l+66);
        if(index<0||index==5||(mask&(1u<<index))||!update_hex(digest,64)){g_free(digest);ok=FALSE;break;}
        if(managed_cancelled(cancel)){g_free(digest);ok=FALSE;break;}
        GBytes*b=managed_read(dir,managed_names[index],managed_caps[index],index==0,error);
        if(!b){g_free(digest);ok=FALSE;break;}
        gsize n;const guint8*p=g_bytes_get_data(b,&n);char*actual=g_compute_checksum_for_data(G_CHECKSUM_SHA256,p,n);
        ok=!strcmp(digest,actual);g_free(actual);g_free(digest);
        if(ok&&index==0)ok=managed_has_identity(b,code,name,source);
        if(ok&&index==2){char*expected=g_strdup_printf("%s\n",source);ok=n==strlen(expected)&&!memcmp(p,expected,n);g_free(expected);}
        g_bytes_unref(b);if(!ok)break;mask|=1u<<index;
    }
    g_strfreev(lines);return (ok&&mask==31)||managed_fail(error,"Identidad, fuente o sumas de la versión inválidas.");
}
static char* managed_metadata(gint64 code,const char*name,const char*source,const char*archive,gboolean confirmed){
    return g_strdup_printf("AURORA_MANAGED_V1\ncode=%"G_GINT64_FORMAT"\nname=%s\nsource=%s\narchive=%s\nconfirmed=%d\n",code,name,source,archive,confirmed?1:0);
}
static ManagedRelease* managed_read_metadata(int dir,gint64 expected,char**error){
    GBytes*b=managed_read(dir,"release.meta",1024,FALSE,error);if(!b)return NULL;
    char*s=managed_text(b);g_bytes_unref(b);if(!s){managed_fail(error,"Metadatos inválidos.");return NULL;}
    char**l=g_strsplit(s,"\n",-1);g_free(s);ManagedRelease*m=NULL;gint64 code=0;
    if(g_strv_length(l)==7&&!strcmp(l[0],"AURORA_MANAGED_V1")&&g_str_has_prefix(l[1],"code=")&&managed_id(l[1]+5,&code)&&code==expected&&
       g_str_has_prefix(l[2],"name=")&&update_version_name(l[2]+5)&&g_str_has_prefix(l[3],"source=")&&update_hex(l[3]+7,40)&&
       g_str_has_prefix(l[4],"archive=")&&(!strcmp(l[4]+8,"local")||update_hex(l[4]+8,64))&&
       (!strcmp(l[5],"confirmed=0")||!strcmp(l[5],"confirmed=1"))&&!*l[6]){
        m=g_new0(ManagedRelease,1);m->code=code;m->name=g_strdup(l[2]+5);m->source=g_strdup(l[3]+7);m->archive=g_strdup(l[4]+8);m->confirmed=l[5][10]=='1';
    }else managed_fail(error,"Metadatos de versión administrada inválidos.");
    g_strfreev(l);return m;
}
static gboolean managed_metadata_write(int dir,gint64 code,const char*name,const char*source,const char*archive,gboolean confirmed,char**error){
    char*s=managed_metadata(code,name,source,archive,confirmed);gboolean ok=managed_write_file(dir,"release.meta",(const guint8*)s,strlen(s),0600,error);g_free(s);return ok;
}
static gboolean managed_confirm(int dir,ManagedRelease*m,char**error){
    if(m->confirmed)return TRUE;
    char*text=managed_metadata(m->code,m->name,m->source,m->archive,TRUE);
    char*id=g_uuid_string_random(),*tmp=g_strdup_printf(".meta-%s",id);g_free(id);
    gboolean ok=managed_write_file(dir,tmp,(const guint8*)text,strlen(text),0600,error);g_free(text);
    if(ok)ok=!renameat(dir,tmp,dir,"release.meta")&&!fsync(dir);
    if(!ok){unlinkat(dir,tmp,0);managed_fail(error,"No se pudo confirmar la versión activa.");}
    else m->confirmed=TRUE;g_free(tmp);return ok;
}
static gboolean managed_running_path(const char*root,const char*bundle,gint64 code){
    char*self=g_file_read_link("/proc/self/exe",NULL),*real_root=realpath(root,NULL),*real_bundle=realpath(bundle,NULL);
    if(!self||!real_root||!real_bundle){g_free(self);free(real_root);free(real_bundle);return FALSE;}
    char*expected=g_strdup_printf("%s/releases/%"G_GINT64_FORMAT"/aurora-browser",real_root,code);
    char*expected_bundle=g_strdup_printf("%s/releases/%"G_GINT64_FORMAT"/aurora-engine.js",real_root,code);
    gboolean ok=!strcmp(self,expected)&&!strcmp(real_bundle,expected_bundle);
    g_free(expected);g_free(expected_bundle);g_free(self);free(real_root);free(real_bundle);return ok;
}
static gint64 managed_active(const char*root,gint64*previous){
    int fd=open(root,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);
    if(!managed_private_dir(fd)){if(fd>=0)close(fd);if(previous)*previous=0;return 0;}
    gint64 current=managed_pointer(fd,"current");if(previous)*previous=managed_pointer(fd,"previous");close(fd);return current;
}
static gboolean managed_switch(int root,const char*name,gint64 code,char**error){
    char*id=g_uuid_string_random(),*tmp=g_strdup_printf(".link-%s",id);g_free(id);
    char*target=g_strdup_printf("releases/%"G_GINT64_FORMAT,code);
    gboolean ok=!symlinkat(target,root,tmp)&&!renameat(root,tmp,root,name);
    if(!ok){unlinkat(root,tmp,0);managed_fail(error,"No se pudo activar la versión atómicamente.");}
    else if(fsync(root))g_warning("Managed pointer changed, directory fsync failed");
    g_free(target);g_free(tmp);return ok;
}
/* A stable, generated launcher. It only follows the validated numeric
 * release pointer, checks a fixed known checksum list, and uses the same
 * lock as C for explicit rollback even if the new executable cannot start. */
static const char managed_launcher[]=
"#!/bin/sh\n"
"set -eu\n"
"root=$(dirname -- \"$(readlink -f -- \"$0\")\")\n"
"[ ! -L \"$root\" ] && [ \"$(stat -c '%u:%a' \"$root\")\" = \"$(id -u):700\" ] || { echo 'Unsafe Aurora directory' >&2; exit 1; }\n"
"valid(){ case \"$1\" in releases/*) n=${1#releases/};; *) return 1;; esac; case \"$n\" in ''|0*|*[!0-9]*) return 1;; esac; [ \"${#n}\" -le 10 ]; }\n"
"verify(){ valid \"$1\" && [ ! -L \"$root/releases\" ] && [ -d \"$root/$1\" ] && [ ! -L \"$root/$1\" ] || return 1\n"
"  (cd \"$root/$1\"; for n in aurora-browser aurora-engine.js SOURCE_SHA README.txt run.sh SHA256SUMS; do [ -f \"$n\" ] && [ ! -L \"$n\" ] && [ \"$(stat -c '%u:%h' \"$n\")\" = \"$(id -u):1\" ] || exit 1; done\n"
"   LC_ALL=C awk 'NF!=2||length($1)!=64||$1!~/^[0-9a-f]+$/||$2!~/^(aurora-browser|aurora-engine[.]js|SOURCE_SHA|README[.]txt|run[.]sh)$/||seen[$2]++{exit 1} END{if(NR!=5)exit 1}' SHA256SUMS && sha256sum -c --status SHA256SUMS)\n"
"}\n"
"if [ \"${1-}\" = --rollback ]; then\n"
" [ \"$#\" = 1 ] && [ -f \"$root/.lock\" ] && [ ! -L \"$root/.lock\" ] || exit 1\n"
" exec 9<>\"$root/.lock\"; flock -n 9 || { echo 'Another update is active' >&2; exit 1; }\n"
" old=$(readlink \"$root/current\"); prev=$(readlink \"$root/previous\"); valid \"$old\" && verify \"$prev\" && [ \"$old\" != \"$prev\" ] || exit 1\n"
" [ ! -L \"$root/$prev/release.meta\" ] && grep -qx 'confirmed=1' \"$root/$prev/release.meta\" || exit 1\n"
" tmp=\"$root/.rollback-$$\"; ln -s -- \"$prev\" \"$tmp\"; trap 'rm -f -- \"$tmp\"' EXIT HUP INT TERM\n"
" mv -Tf -- \"$tmp\" \"$root/current\"; sync -f \"$root\"; echo \"Aurora rollback: $prev\"; exit 0\n"
"fi\n"
"target=$(readlink \"$root/current\"); verify \"$target\" || { echo 'Invalid Aurora release; try --rollback' >&2; exit 1; }\n"
"if [ \"$#\" = 1 ] && [ \"$1\" = --version ]; then exec \"$root/$target/aurora-browser\" --version; fi\n"
"exec \"$root/$target/aurora-browser\" \"$root/$target/aurora-engine.js\" \"$@\"\n";
static gboolean managed_launcher_ready(ManagedTxn*t,char**error){
    struct stat s;if(!fstatat(t->root,"run.sh",&s,AT_SYMLINK_NOFOLLOW)){
        GBytes*b=managed_read(t->root,"run.sh",8192,TRUE,error);if(!b)return FALSE;
        gsize len;const guint8*p=g_bytes_get_data(b,&len);gboolean ok=len==strlen(managed_launcher)&&!memcmp(p,managed_launcher,len);g_bytes_unref(b);
        return ok||managed_fail(error,"El lanzador administrado existente no coincide; no se sobrescribió.");
    }
    if(errno!=ENOENT)return managed_fail(error,"No se pudo inspeccionar el lanzador.");
    return managed_write_file(t->root,"run.sh",(const guint8*)managed_launcher,strlen(managed_launcher),0700,error)&&!fsync(t->root);
}
static int managed_stage(ManagedTxn*t,char**name,char**error){
    char*id=g_uuid_string_random();*name=g_strdup_printf(".stage-%s",id);g_free(id);
    if(mkdirat(t->releases,*name,0700)){g_clear_pointer(name,g_free);managed_fail(error,"No se pudo crear la preparación privada.");return -1;}
    int fd=managed_open_dir(t->releases,*name);if(fd<0)managed_fail(error,"Preparación privada inválida.");return fd;
}
static void managed_stage_cleanup(ManagedTxn*t,int fd,const char*name,gboolean renamed){
    if(fd>=0){if(!renamed){for(int i=0;i<MANAGED_FILE_COUNT;i++)unlinkat(fd,managed_names[i],0);unlinkat(fd,"archive.download",0);unlinkat(fd,"release.meta",0);}close(fd);}
    if(!renamed&&name)unlinkat(t->releases,name,AT_REMOVEDIR);
}
static gboolean managed_publish_stage(ManagedTxn*t,const char*stage,gint64 code,char**error){
    char*name=g_strdup_printf("%"G_GINT64_FORMAT,code);
    /* Linux no-replace rename; never remove an existing version directory. */
    long rc=syscall(SYS_renameat2,t->releases,stage,t->releases,name,1u);g_free(name);
    if(rc)return managed_fail(error,"La versión ya existe o no se pudo publicar sin sobrescribir.");
    if(fsync(t->releases))g_warning("Managed release renamed, directory fsync failed");
    return TRUE;
}
static gboolean managed_bootstrap(const char*root,const char*bundle,gint*cancel,gint*progress,char**error){
    if(!update_hex(AURORA_SOURCE_SHA,40))return managed_fail(error,"La compilación actual no tiene identidad de fuente verificable.");
    ManagedTxn t;if(!managed_txn_open(&t,root,TRUE,error))return FALSE;
    gboolean ok=FALSE,renamed=FALSE;char*stage=NULL;int stagefd=-1;
    gint64 current=managed_pointer(t.root,"current");
    if(current<0){managed_fail(error,"Puntero de versión activa inválido.");goto done;}
    if(current){
        int existing=managed_release_dir(&t,current);ManagedRelease*m=existing>=0?managed_read_metadata(existing,current,error):NULL;
        ok=m&&managed_verify_files(existing,m->code,m->name,m->source,cancel,error)&&managed_launcher_ready(&t,error);
        if(existing>=0)close(existing);managed_release_free(m);
        if(!ok)managed_fail(error,"La instalación existente no se modificó.");goto done;
    }
    int orphan=managed_release_dir(&t,AURORA_LINUX_VERSION_CODE);
    if(orphan>=0){
        ManagedRelease*r=managed_read_metadata(orphan,AURORA_LINUX_VERSION_CODE,error);
        ok=r&&r->confirmed&&!strcmp(r->name,AURORA_LINUX_VERSION_NAME)&&!strcmp(r->source,AURORA_SOURCE_SHA)&&!strcmp(r->archive,"local")&&managed_verify_files(orphan,r->code,r->name,r->source,cancel,error)&&managed_launcher_ready(&t,error)&&!managed_cancelled(cancel)&&managed_switch(t.root,"current",r->code,error);
        managed_release_free(r);close(orphan);goto done;
    }
    char*self=g_file_read_link("/proc/self/exe",NULL),*rb=realpath(bundle,NULL);
    if(!self||!rb){g_free(self);free(rb);managed_fail(error,"No se pudo identificar el paquete actual.");goto done;}
    char*dir=g_path_get_dirname(self),*expect=g_build_filename(dir,"aurora-engine.js",NULL),*exe=g_path_get_basename(self);
    if(strcmp(exe,"aurora-browser")||strcmp(rb,expect)){g_free(self);free(rb);g_free(dir);g_free(expect);g_free(exe);managed_fail(error,"Abre el paquete Linux verificado antes de activar la instalación.");goto done;}
    g_free(self);free(rb);g_free(expect);g_free(exe);
    int loose=open(dir,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);g_free(dir);
    if(loose<0){managed_fail(error,"Paquete actual inaccesible.");goto done;}
    if(!managed_verify_files(loose,AURORA_LINUX_VERSION_CODE,AURORA_LINUX_VERSION_NAME,AURORA_SOURCE_SHA,cancel,error)){close(loose);goto done;}
    stagefd=managed_stage(&t,&stage,error);if(stagefd<0){close(loose);goto done;}
    for(int i=0;i<MANAGED_FILE_COUNT;i++){
        if(managed_cancelled(cancel)){close(loose);managed_fail(error,"Operación cancelada.");goto done;}
        GBytes*b=managed_read(loose,managed_names[i],managed_caps[i],i==0,error);if(!b){close(loose);goto done;}
        gsize n;const guint8*p=g_bytes_get_data(b,&n);gboolean copied=managed_write_file(stagefd,managed_names[i],p,n,i==0?0700:0600,error);
        g_bytes_unref(b);if(!copied){close(loose);goto done;}if(progress)g_atomic_int_set(progress,(i+1)*80/MANAGED_FILE_COUNT);
    }
    close(loose);
    if(!managed_verify_files(stagefd,AURORA_LINUX_VERSION_CODE,AURORA_LINUX_VERSION_NAME,AURORA_SOURCE_SHA,cancel,error)||
       !managed_metadata_write(stagefd,AURORA_LINUX_VERSION_CODE,AURORA_LINUX_VERSION_NAME,AURORA_SOURCE_SHA,"local",TRUE,error)||
       fsync(stagefd)||!managed_launcher_ready(&t,error)||managed_cancelled(cancel))goto done;
    if(!managed_publish_stage(&t,stage,AURORA_LINUX_VERSION_CODE,error))goto done;renamed=TRUE;
    if(managed_cancelled(cancel)){managed_fail(error,"Operación cancelada antes de activar.");goto done;}
    ok=managed_switch(t.root,"current",AURORA_LINUX_VERSION_CODE,error);
done:managed_stage_cleanup(&t,stagefd,stage,renamed);g_free(stage);managed_txn_close(&t);
    if(ok&&progress)g_atomic_int_set(progress,100);if(!ok)managed_fail(error,"No se activó la instalación administrada.");return ok;
}
typedef struct { int fd;GChecksum*hash;gint64 bytes,expected;gint*cancel,*progress;gboolean rejected; } ManagedDownload;
static size_t managed_download_write(char*p,size_t a,size_t b,void*opaque){
    ManagedDownload*d=opaque;if(a&&b>G_MAXSIZE/a)return 0;gsize n=a*b;
    if(managed_cancelled(d->cancel)||n>(guint64)(d->expected-d->bytes)||!managed_write_all(d->fd,(const guint8*)p,n)){d->rejected=TRUE;return 0;}
    d->bytes+=n;g_checksum_update(d->hash,(const guint8*)p,n);
    if(d->progress)g_atomic_int_set(d->progress,(int)(d->bytes*85/d->expected));return n;
}
static int managed_download_progress(void*opaque,curl_off_t a,curl_off_t b,curl_off_t c,curl_off_t d){
    (void)a;(void)b;(void)c;(void)d;return managed_cancelled(((ManagedDownload*)opaque)->cancel);
}
static gboolean managed_download(int fd,const UpdateManifest*m,const char*origin,const char*ca,gint*cancel,gint*progress,char**error){
    char*expected=g_strdup_printf("%s%s%"G_GINT64_FORMAT".tar.gz",origin,AURORA_LINUX_ARCHIVE_PREFIX,m->code);
    gboolean allowed=!strcmp(expected,m->url)&&m->size>0&&m->size<=UPDATE_ARCHIVE_LIMIT&&update_hex(m->sha256,64);g_free(expected);
    if(!allowed)return managed_fail(error,"URL de descarga no autorizada.");
    CURL*c=curl_easy_init();if(!c)return managed_fail(error,"No se pudo iniciar la descarga.");
    ManagedDownload d={fd,g_checksum_new(G_CHECKSUM_SHA256),0,m->size,cancel,progress,FALSE};
    curl_easy_setopt(c,CURLOPT_URL,m->url);curl_easy_setopt(c,CURLOPT_PROTOCOLS_STR,"https");curl_easy_setopt(c,CURLOPT_FOLLOWLOCATION,0L);
    curl_easy_setopt(c,CURLOPT_SSL_VERIFYPEER,1L);curl_easy_setopt(c,CURLOPT_SSL_VERIFYHOST,2L);curl_easy_setopt(c,CURLOPT_PROXY,"");
    curl_easy_setopt(c,CURLOPT_NOSIGNAL,1L);curl_easy_setopt(c,CURLOPT_NETRC,CURL_NETRC_IGNORED);
    curl_easy_setopt(c,CURLOPT_CONNECTTIMEOUT_MS,3000L);curl_easy_setopt(c,CURLOPT_TIMEOUT_MS,60000L);
    curl_easy_setopt(c,CURLOPT_MAXFILESIZE_LARGE,(curl_off_t)m->size);
    curl_easy_setopt(c,CURLOPT_USERAGENT,"Aurora-Linux-Updater");curl_easy_setopt(c,CURLOPT_WRITEFUNCTION,managed_download_write);curl_easy_setopt(c,CURLOPT_WRITEDATA,&d);
    curl_easy_setopt(c,CURLOPT_NOPROGRESS,0L);curl_easy_setopt(c,CURLOPT_XFERINFOFUNCTION,managed_download_progress);curl_easy_setopt(c,CURLOPT_XFERINFODATA,&d);
#ifdef AURORA_UPDATE_TESTING
    if(ca)curl_easy_setopt(c,CURLOPT_CAINFO,ca);
#else
    (void)ca;
#endif
    CURLcode rc=curl_easy_perform(c);long status=0;curl_easy_getinfo(c,CURLINFO_RESPONSE_CODE,&status);
    gboolean ok=rc==CURLE_OK&&status==200&&!d.rejected&&!managed_cancelled(cancel)&&d.bytes==m->size&&
        !strcmp(g_checksum_get_string(d.hash),m->sha256)&&!fsync(fd)&&lseek(fd,0,SEEK_SET)==0;
    g_checksum_free(d.hash);curl_easy_cleanup(c);
    return ok||managed_fail(error,managed_cancelled(cancel)?"Descarga cancelada.":"Descarga rechazada: estado HTTPS, tamaño o SHA-256 incorrectos.");
}
static gboolean managed_extract(int archive_fd,int stage,const UpdateManifest*m,gint*cancel,char**error){
    struct archive*a=archive_read_new();if(!a)return managed_fail(error,"No se pudo iniciar el lector de archivo.");
    archive_read_support_filter_gzip(a);archive_read_support_format_tar(a);
    gboolean ok=archive_read_open_fd(a,archive_fd,16384)==ARCHIVE_OK;guint mask=0;gboolean root_seen=FALSE;
    char*root=g_strdup_printf("aurora-linux-x86_64-%"G_GINT64_FORMAT,m->code),*prefix=g_strdup_printf("%s/",root);
    struct archive_entry*entry=NULL;int status=ARCHIVE_FATAL;
    while(ok&&!managed_cancelled(cancel)&&(status=archive_read_next_header(a,&entry))==ARCHIVE_OK){
        const char*path=archive_entry_pathname(entry);
        if(!path||archive_format(a)!=ARCHIVE_FORMAT_TAR_USTAR||archive_filter_code(a,0)!=ARCHIVE_FILTER_GZIP||
           archive_entry_symlink(entry)||archive_entry_hardlink(entry)||archive_entry_sparse_count(entry)>0){ok=FALSE;break;}
        if(!strcmp(path,root)||!strcmp(path,prefix)){
            if(root_seen||archive_entry_filetype(entry)!=AE_IFDIR||archive_entry_size(entry)!=0){ok=FALSE;break;}root_seen=TRUE;continue;
        }
        if(!root_seen||!g_str_has_prefix(path,prefix)){ok=FALSE;break;}
        int index=managed_file_index(path+strlen(prefix));la_int64_t size=archive_entry_size(entry);
        if(index<0||(mask&(1u<<index))||archive_entry_filetype(entry)!=AE_IFREG||
           !archive_entry_size_is_set(entry)||size<=0||(guint64)size>managed_caps[index]){ok=FALSE;break;}
        int fd=openat(stage,managed_names[index],O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,0600);if(fd<0){ok=FALSE;break;}
        char buffer[16384];la_int64_t total=0;
        while(total<size&&!managed_cancelled(cancel)){
            la_ssize_t n=archive_read_data(a,buffer,MIN((la_int64_t)sizeof(buffer),size-total));
            if(n<=0||!managed_write_all(fd,(const guint8*)buffer,n)){ok=FALSE;break;}total+=n;
        }
        if(total!=size||archive_read_data(a,buffer,1)!=0||fchmod(fd,index==0?0700:0600)||fsync(fd))ok=FALSE;
        if(close(fd))ok=FALSE;
        if(ok)mask|=1u<<index;
    }
    if(status!=ARCHIVE_EOF||!root_seen||mask!=63||managed_cancelled(cancel))ok=FALSE;
    if(archive_read_close(a)!=ARCHIVE_OK)ok=FALSE;archive_read_free(a);g_free(root);g_free(prefix);
    return ok||managed_fail(error,"Archivo rechazado: formato, miembro, enlace, duplicado o tamaño inválido.");
}
static gboolean managed_install(const char*root,const char*bundle,const UpdateManifest*m,const char*origin,const char*ca,gint*cancel,gint*progress,char**error){
    if(!m||m->code<=AURORA_LINUX_VERSION_CODE)return managed_fail(error,"No se permite instalar una versión igual o anterior.");
    ManagedTxn t;if(!managed_txn_open(&t,root,FALSE,error))return FALSE;
    gboolean ok=FALSE,renamed=FALSE;char*stage=NULL;int stagefd=-1,archive=-1,currentfd=-1;
    gint64 current=managed_pointer(t.root,"current");
    if(current!=AURORA_LINUX_VERSION_CODE||!managed_running_path(root,bundle,current)){managed_fail(error,"Reinicia desde el lanzador administrado antes de actualizar.");goto done;}
    currentfd=managed_release_dir(&t,current);ManagedRelease*old=currentfd>=0?managed_read_metadata(currentfd,current,error):NULL;
    if(!old||strcmp(old->source,AURORA_SOURCE_SHA)||strcmp(old->name,AURORA_LINUX_VERSION_NAME)||
       !managed_verify_files(currentfd,current,old->name,old->source,cancel,error)||!managed_confirm(currentfd,old,error)){
        managed_release_free(old);managed_fail(error,"La versión activa no tiene identidad verificable.");goto done;
    }
    managed_release_free(old);
    /* A verified orphan from a crash before pointer commit may be reused,
     * but an existing different version is never overwritten. */
    int existing=managed_release_dir(&t,m->code);
    if(existing>=0){
        ManagedRelease*prior=managed_read_metadata(existing,m->code,error);
        gboolean same=prior&&!strcmp(prior->source,m->source)&&!strcmp(prior->name,m->name)&&!strcmp(prior->archive,m->sha256)&&
            managed_verify_files(existing,m->code,m->name,m->source,cancel,error);
        managed_release_free(prior);close(existing);if(!same){managed_fail(error,"El directorio de destino ya existe y no coincide.");goto done;}
    }else{
        stagefd=managed_stage(&t,&stage,error);if(stagefd<0)goto done;
        archive=openat(stagefd,"archive.download",O_RDWR|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,0600);
        if(archive<0){managed_fail(error,"No se pudo preparar la descarga.");goto done;}
        if(!managed_download(archive,m,origin,ca,cancel,progress,error)||!managed_extract(archive,stagefd,m,cancel,error))goto done;
        close(archive);archive=-1;if(unlinkat(stagefd,"archive.download",0))goto done;
        if(progress)g_atomic_int_set(progress,92);
        if(!managed_verify_files(stagefd,m->code,m->name,m->source,cancel,error)||
           !managed_metadata_write(stagefd,m->code,m->name,m->source,m->sha256,FALSE,error)||fsync(stagefd)||managed_cancelled(cancel))goto done;
        if(!managed_publish_stage(&t,stage,m->code,error))goto done;renamed=TRUE;
    }
    if(!managed_launcher_ready(&t,error)||managed_pointer(t.root,"current")!=current||managed_pointer(t.root,"previous")<0||managed_cancelled(cancel)){
        managed_fail(error,"Se canceló o cambió el estado de instalación antes de activar.");goto done;
    }
    if(!managed_switch(t.root,"previous",current,error)||managed_cancelled(cancel)){managed_fail(error,"No se activó la actualización.");goto done;}
    ok=managed_switch(t.root,"current",m->code,error); /* atomic commit; never report a late cancellation after this point */
done:if(archive>=0)close(archive);if(currentfd>=0)close(currentfd);managed_stage_cleanup(&t,stagefd,stage,renamed);g_free(stage);managed_txn_close(&t);
    if(ok&&progress)g_atomic_int_set(progress,100);if(!ok)managed_fail(error,"No se activó la actualización.");return ok;
}
static gboolean managed_rollback(const char*root,gint*cancel,char**error){
    ManagedTxn t;if(!managed_txn_open(&t,root,FALSE,error))return FALSE;
    gint64 current=managed_pointer(t.root,"current"),previous=managed_pointer(t.root,"previous");gboolean ok=FALSE;
    if(current>0&&previous>0&&previous!=current){
        int fd=managed_release_dir(&t,previous);ManagedRelease*m=fd>=0?managed_read_metadata(fd,previous,error):NULL;
        if(m&&m->confirmed&&managed_verify_files(fd,m->code,m->name,m->source,cancel,error)&&!managed_cancelled(cancel)&&managed_pointer(t.root,"current")==current)
            ok=managed_switch(t.root,"current",previous,error);
        managed_release_free(m);if(fd>=0)close(fd);
    }
    managed_txn_close(&t);return ok||managed_fail(error,"No hay una versión anterior confirmada y verificable.");
}
