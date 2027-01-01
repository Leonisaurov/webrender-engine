/* Optional user-owned desktop integration. The archive remains L6-compatible:
 * icon and desktop-entry generation are built into the native executable. */
#define DESKTOP_ID "io.github.leonisaurov.Aurora"
#define DESKTOP_FILE DESKTOP_ID ".desktop"
#define DESKTOP_ICON_NAME DESKTOP_ID "-web-v1"
#define DESKTOP_ICON DESKTOP_ICON_NAME ".svg"
#define DESKTOP_LEGACY_ID "dev.aurora.Linux"
#define DESKTOP_LEGACY_FILE DESKTOP_LEGACY_ID ".desktop"
#define DESKTOP_LEGACY_ICON DESKTOP_LEGACY_ID ".svg"
#define DESKTOP_STATE "desktop-integration.ini"
static const char desktop_legacy_logo[]=
"<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<svg version=\"1.1\" xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" x=\"0px\" y=\"0px\"\n\t viewBox=\"0 0 30 30\" style=\"enable-background:new 0 0 30 30;\" xml:space=\"preserve\">\n<defs>\n  <style type=\"text/css\">\n    .st194{fill:#2D2D2D;stroke:#FFFFFF;stroke-width:0.6317;stroke-miterlimit:10;}\n    .st23{fill:#FFFFFF;}\n\n    .z-breathe {\n      animation: breathe 2.5s ease-in-out infinite;\n    }\n\n    @keyframes breathe {\n      0%, 100% { opacity: 0.7; }\n      50% { opacity: 1; }\n    }\n  </style>\n</defs>\n\n<g>\n  <path class=\"st194\" d=\"M24.51,28.51H5.49c-2.21,0-4-1.79-4-4V5.49c0-2.21,1.79-4,4-4h19.03c2.21,0,4,1.79,4,4v19.03\n    C28.51,26.72,26.72,28.51,24.51,28.51z\"/>\n  <g class=\"z-breathe\">\n    <path class=\"st23\" d=\"M15.47,7.1l-1.3,1.85c-0.2,0.29-0.54,0.47-0.9,0.47h-7.1V7.09C6.16,7.1,15.47,7.1,15.47,7.1z\"/>\n    <polygon class=\"st23\" points=\"24.3,7.1 13.14,22.91 5.7,22.91 16.86,7.1\"/>\n    <path class=\"st23\" d=\"M14.53,22.91l1.31-1.86c0.2-0.29,0.54-0.47,0.9-0.47h7.09v2.33H14.53z\"/>\n  </g>\n</g>\n</svg>\n";
/* Exact current Pages favicon, public/favicon.svg at 28212822. Verified
 * against deployed index rel=icon and bytes in hosted qualification. */
static const char desktop_logo[]="<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 64 64\" role=\"img\" aria-label=\"Aurora\">\n  <defs><linearGradient id=\"aurora\" x1=\"0\" y1=\"1\" x2=\"1\" y2=\"0\" gradientUnits=\"objectBoundingBox\"><stop stop-color=\"#63f4c6\"/><stop offset=\"0.55\" stop-color=\"#60baff\"/><stop offset=\"1\" stop-color=\"#b49bff\"/></linearGradient></defs>\n  <rect width=\"64\" height=\"64\" rx=\"13\" fill=\"#101527\"/>\n  <path d=\"M12 49 30 13c.9-1.8 3.1-1.8 4 0l18 36h-8l-5.5-11.5H25.5L20 49zm17-19h6l-3-6.5z\" fill=\"url(#aurora)\"/>\n  <path d=\"M22 49c10-9 20-10 29-5\" fill=\"none\" stroke=\"#d6ffd9\" stroke-width=\"2.6\" stroke-linecap=\"round\"/>\n</svg>\n";
typedef struct DesktopIntegration {
    GtkWidget *window,*owner,*status,*path,*open_button,*install,*terminal,*remove,*skip;
    char *root,*bundle;
    guint prompt_source;
    gboolean closing,evidence;
    guint bounds_source;
} DesktopIntegration;
typedef struct { gboolean decided,desktop,legacy_owned; gint desktop_revision; char*terminal; } DesktopState;
static void desktop_state_clear(DesktopState*s){g_free(s->terminal);memset(s,0,sizeof(*s));}
static gboolean desktop_owner_dir(int fd){
    struct stat s;return fd>=0&&!fstat(fd,&s)&&S_ISDIR(s.st_mode)&&s.st_uid==geteuid()&&!(s.st_mode&022);
}
static int desktop_child(int fd,const char*name,gboolean create){
    if(create&&mkdirat(fd,name,0755)&&errno!=EEXIST)return -1;
    int child=openat(fd,name,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);
    if(!desktop_owner_dir(child)){if(child>=0)close(child);return -1;}return child;
}
static gboolean desktop_state_load(ManagedTxn*t,DesktopState*s,char**error){
    memset(s,0,sizeof(*s));struct stat st;
    if(fstatat(t->root,DESKTOP_STATE,&st,AT_SYMLINK_NOFOLLOW)){
        if(errno==ENOENT)return TRUE;return managed_fail(error,"No se pudo leer la configuración de integración.");
    }
    GBytes*b=managed_read(t->root,DESKTOP_STATE,8192,FALSE,error);if(!b)return FALSE;
    gsize n;const char*p=g_bytes_get_data(b,&n);GKeyFile*k=g_key_file_new();GError*e=NULL;
    gboolean ok=g_key_file_load_from_data(k,p,n,G_KEY_FILE_NONE,&e);
    if(ok){s->decided=g_key_file_get_boolean(k,"Integration","decided",&e);ok=!e;}
    if(ok){s->desktop=g_key_file_get_boolean(k,"Integration","desktop",&e);ok=!e;}
    if(ok){s->terminal=g_key_file_get_string(k,"Integration","terminal",&e);ok=!e&&s->terminal&&strlen(s->terminal)<=4096&&(!*s->terminal||g_path_is_absolute(s->terminal));}
    if(ok){
        s->desktop_revision=s->desktop?1:0;s->legacy_owned=s->desktop;
        if(g_key_file_has_key(k,"Integration","desktopRevision",NULL)){
            s->desktop_revision=g_key_file_get_integer(k,"Integration","desktopRevision",&e);
            ok=!e&&s->desktop_revision>=0&&s->desktop_revision<=2&&((s->desktop_revision>0)==s->desktop);
        }
        if(ok&&g_key_file_has_key(k,"Integration","legacyOwned",NULL)){s->legacy_owned=g_key_file_get_boolean(k,"Integration","legacyOwned",&e);ok=!e;}
        if(ok&&s->desktop_revision==1&&!s->legacy_owned)ok=FALSE;
    }
    g_key_file_unref(k);g_bytes_unref(b);g_clear_error(&e);
    if(!ok){desktop_state_clear(s);return managed_fail(error,"Configuración de integración inválida; no se modificó.");}return TRUE;
}
static gboolean desktop_state_save(ManagedTxn*t,const DesktopState*s,char**error){
    GKeyFile*k=g_key_file_new();g_key_file_set_boolean(k,"Integration","decided",s->decided);g_key_file_set_boolean(k,"Integration","desktop",s->desktop);g_key_file_set_string(k,"Integration","terminal",s->terminal?s->terminal:"");g_key_file_set_integer(k,"Integration","desktopRevision",s->desktop_revision);g_key_file_set_boolean(k,"Integration","legacyOwned",s->legacy_owned);
    gsize n;char*data=g_key_file_to_data(k,&n,NULL);g_key_file_unref(k);
    char*uuid=g_uuid_string_random(),*tmp=g_strdup_printf(".desktop-state-%s",uuid);g_free(uuid);
    gboolean ok=managed_write_file(t->root,tmp,(const guint8*)data,n,0600,error)&&!renameat(t->root,tmp,t->root,DESKTOP_STATE);
    if(ok){if(fsync(t->root))g_warning("Desktop integration state committed, directory fsync failed");}
    else {unlinkat(t->root,tmp,0);managed_fail(error,"No se pudo guardar el estado de integración.");}
    g_free(tmp);g_free(data);return ok;
}
static char*desktop_entry(const char*root,gboolean legacy){
    char*launcher=g_build_filename(root,"run.sh",NULL);
    GString*exec=g_string_new("\"");
    for(const char*p=launcher;*p;p++){
        if(*p=='"'||*p=='\\'||*p=='$'||*p=='\x60')g_string_append_c(exec,'\\');
        if(*p=='%')g_string_append_c(exec,'%');g_string_append_c(exec,*p);
    }
    g_string_append_c(exec,'"');g_free(launcher);
    GKeyFile*k=g_key_file_new();g_key_file_set_string(k,"Desktop Entry","Type","Application");g_key_file_set_string(k,"Desktop Entry","Name","Aurora");
    g_key_file_set_string(k,"Desktop Entry","GenericName","Web Browser");g_key_file_set_string(k,"Desktop Entry","Comment","Aurora native browser");
    g_key_file_set_string(k,"Desktop Entry","Exec",exec->str);
    char*data_dir=g_path_get_dirname(root),*icon=g_build_filename(data_dir,"icons","hicolor","scalable","apps",DESKTOP_ICON,NULL);g_free(data_dir);
    g_key_file_set_string(k,"Desktop Entry","Icon",legacy?DESKTOP_LEGACY_ID:icon);g_free(icon);
    g_key_file_set_boolean(k,"Desktop Entry","Terminal",FALSE);g_key_file_set_boolean(k,"Desktop Entry","StartupNotify",FALSE);g_key_file_set_string(k,"Desktop Entry","StartupWMClass",legacy?DESKTOP_LEGACY_ID:DESKTOP_ID);
    const char*categories[]={"Network","WebBrowser"};g_key_file_set_string_list(k,"Desktop Entry","Categories",categories,2);
    char*data=g_key_file_to_data(k,NULL,NULL);g_key_file_unref(k);g_string_free(exec,TRUE);return data;
}
/* Return 0 absent, 1 exact recorded bytes, -1 unrelated/unsafe. */
static int desktop_file_state(int fd,const char*name,const char*expected,gboolean owned){
    struct stat s;if(fstatat(fd,name,&s,AT_SYMLINK_NOFOLLOW))return errno==ENOENT?0:-1;
    if(!owned)return -1;
    GBytes*b=managed_read(fd,name,65536,FALSE,NULL);if(!b)return -1;
    gsize n;const char*p=g_bytes_get_data(b,&n);gboolean equal=n==strlen(expected)&&!memcmp(p,expected,n);g_bytes_unref(b);return equal?1:-1;
}
typedef struct { int apps,icons; char*apps_path,*icon_path; } DesktopDirs;
static void desktop_dirs_close(DesktopDirs*d){if(d->apps>=0)close(d->apps);if(d->icons>=0)close(d->icons);g_free(d->apps_path);g_free(d->icon_path);d->apps=d->icons=-1;d->apps_path=d->icon_path=NULL;}
static gboolean desktop_dirs(const char*root,gboolean create,DesktopDirs*d,char**error){
    d->apps=d->icons=-1;d->apps_path=d->icon_path=NULL;
    char*data=g_path_get_dirname(root);int parent=open(data,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);
    if(!desktop_owner_dir(parent)){if(parent>=0)close(parent);g_free(data);return managed_fail(error,"Directorio XDG inseguro.");}
    d->apps=desktop_child(parent,"applications",create);
    int icons=desktop_child(parent,"icons",create),hicolor=icons>=0?desktop_child(icons,"hicolor",create):-1;
    int scalable=hicolor>=0?desktop_child(hicolor,"scalable",create):-1;
    d->icons=scalable>=0?desktop_child(scalable,"apps",create):-1;
    if(icons>=0)close(icons);if(hicolor>=0)close(hicolor);if(scalable>=0)close(scalable);close(parent);
    d->apps_path=g_build_filename(data,"applications",NULL);d->icon_path=g_build_filename(data,"icons","hicolor",NULL);g_free(data);
    if(d->apps<0||d->icons<0){desktop_dirs_close(d);return managed_fail(error,"No se pudieron abrir los directorios XDG propios.");}return TRUE;
}
static void desktop_cache_done(GPid pid,gint status,gpointer opaque){
    char*program=opaque;GError*e=NULL;gboolean ok=g_spawn_check_wait_status(status,&e);
    if(program){g_print("DESKTOP_CACHE_FINISHED program=%s ok=%d\n",program,ok);fflush(stdout);}
    g_clear_error(&e);g_free(program);g_spawn_close_pid(pid);
}
static void desktop_cache(const DesktopDirs*d,gboolean evidence){
    const char*programs[]={"/usr/bin/update-desktop-database","/usr/bin/gtk-update-icon-cache"};
    for(int i=0;i<2;i++){
        struct stat s;if(stat(programs[i],&s)||!S_ISREG(s.st_mode)||s.st_uid||s.st_mode&022||!(s.st_mode&0111))continue;
        char*args0[]={(char*)programs[i],d->apps_path,NULL};
        char*args1[]={(char*)programs[i],"-f","-t",d->icon_path,NULL};
        GError*e=NULL;GPid pid=0;gboolean ok=g_spawn_async(NULL,i?args1:args0,NULL,G_SPAWN_DO_NOT_REAP_CHILD|G_SPAWN_STDOUT_TO_DEV_NULL|G_SPAWN_STDERR_TO_DEV_NULL,NULL,NULL,&pid,&e);
        if(ok)g_child_watch_add(pid,desktop_cache_done,evidence?g_strdup(programs[i]):NULL);
        if(evidence){g_print("DESKTOP_CACHE program=%s invoked=%d\n",programs[i],ok);fflush(stdout);}g_clear_error(&e);
    }
}
static void desktop_refresh_window_icon(DesktopIntegration*u){
    GtkRoot*root=gtk_widget_get_root(u->owner);
    if(GTK_IS_WINDOW(root))gtk_window_set_icon_name(GTK_WINDOW(root),DESKTOP_ICON_NAME);
    GtkIconTheme*theme=gtk_icon_theme_get_for_display(gtk_widget_get_display(u->owner));
    if(theme){char*data=g_path_get_dirname(u->root),*icons=g_build_filename(data,"icons",NULL);gtk_icon_theme_add_search_path(theme,icons);g_free(icons);g_free(data);
        if(u->evidence){g_print("DESKTOP_ICON_THEME name=%s available=%d\n",DESKTOP_ICON_NAME,gtk_icon_theme_has_icon(theme,DESKTOP_ICON_NAME));fflush(stdout);}}
}
static gboolean desktop_install(DesktopIntegration*u,char**error){
    ManagedTxn t;if(!managed_txn_open(&t,u->root,FALSE,error))return FALSE;
    DesktopState s;gboolean ok=FALSE;DesktopDirs d;char*entry=NULL,*legacy=NULL;
    if(!desktop_state_load(&t,&s,error))goto done;
    if(!managed_launcher_ready(&t,error)||!desktop_dirs(u->root,TRUE,&d,error))goto clear;
    entry=desktop_entry(u->root,FALSE);legacy=desktop_entry(u->root,TRUE);
    gboolean new_owned=s.desktop&&s.desktop_revision==2;
    int icon=desktop_file_state(d.icons,DESKTOP_ICON,desktop_logo,new_owned),app=desktop_file_state(d.apps,DESKTOP_FILE,entry,new_owned);
    int old_icon=0,old_app=0;gboolean new_icon=FALSE,new_app=FALSE;
    if(s.legacy_owned){
        old_icon=desktop_file_state(d.icons,DESKTOP_LEGACY_ICON,desktop_legacy_logo,TRUE);
        old_app=desktop_file_state(d.apps,DESKTOP_LEGACY_FILE,legacy,TRUE);
        if(old_icon<0||old_app<0){managed_fail(error,"La integración anterior cambió; se conservó sin modificar.");goto dirs;}
    }
    if(icon<0||app<0){managed_fail(error,"Ya existe un archivo de escritorio o icono ajeno. No se sobrescribió.");goto dirs;}
    if(!icon){new_icon=managed_write_file(d.icons,DESKTOP_ICON,(const guint8*)desktop_logo,strlen(desktop_logo),0644,error);if(!new_icon)goto dirs;}
    if(!app){new_app=managed_write_file(d.apps,DESKTOP_FILE,(const guint8*)entry,strlen(entry),0644,error);if(!new_app)goto rollback;}
    s.desktop=TRUE;s.decided=TRUE;s.desktop_revision=2;
    /* Record both owners before removing old exact files. If interrupted,
     * the next explicit repair or startup resumes only verified cleanup. */
    if(!desktop_state_save(&t,&s,error))goto rollback;
    if(s.legacy_owned){
        if((old_app==1&&(desktop_file_state(d.apps,DESKTOP_LEGACY_FILE,legacy,TRUE)!=1||unlinkat(d.apps,DESKTOP_LEGACY_FILE,0)))||
           (old_icon==1&&(desktop_file_state(d.icons,DESKTOP_LEGACY_ICON,desktop_legacy_logo,TRUE)!=1||unlinkat(d.icons,DESKTOP_LEGACY_ICON,0)))){
            managed_fail(error,"La nueva integración es válida; no se retiraron todos los archivos anteriores.");goto dirs;
        }
        s.legacy_owned=FALSE;if(!desktop_state_save(&t,&s,error))goto dirs;
    }
    fsync(d.icons);fsync(d.apps);desktop_cache(&d,u->evidence);desktop_refresh_window_icon(u);ok=TRUE;goto dirs;
rollback:
    if(new_app&&desktop_file_state(d.apps,DESKTOP_FILE,entry,TRUE)==1)unlinkat(d.apps,DESKTOP_FILE,0);
    if(new_icon&&desktop_file_state(d.icons,DESKTOP_ICON,desktop_logo,TRUE)==1)unlinkat(d.icons,DESKTOP_ICON,0);
dirs:desktop_dirs_close(&d);g_free(entry);g_free(legacy);
clear:desktop_state_clear(&s);
done:managed_txn_close(&t);return ok;
}
static char*desktop_default_bin(void){return g_build_filename(g_get_home_dir(),".local","bin",NULL);}
static int desktop_bin(const char*input,gboolean create_default,char**canonical,char**error){
    *canonical=NULL;if(!input||!g_path_is_absolute(input)||strlen(input)>4096||strchr(input,'\n')||strchr(input,'\r')){managed_fail(error,"Selecciona una ruta absoluta de directorio bin.");return -1;}
    char*def=desktop_default_bin();int fd=-1;
    if(create_default&&!strcmp(input,def)){
        int home=open(g_get_home_dir(),O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);
        if(desktop_owner_dir(home)){int local=desktop_child(home,".local",TRUE);if(local>=0){fd=desktop_child(local,"bin",TRUE);close(local);}}
        if(home>=0)close(home);
    }else{
        char*real=realpath(input,NULL);if(real){fd=open(real,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);free(real);}
        if(!desktop_owner_dir(fd)){if(fd>=0)close(fd);fd=-1;}
    }
    g_free(def);
    if(fd<0){managed_fail(error,"El directorio bin debe existir, ser propio y no compartido para escritura.");return -1;}
    char*real=realpath(input,NULL);if(!real){close(fd);managed_fail(error,"No se pudo resolver el directorio bin.");return -1;}
    *canonical=g_strdup(real);free(real);return fd;
}
static int desktop_link_state(int fd,const char*target,gboolean owned){
    struct stat st;if(fstatat(fd,"aurora",&st,AT_SYMLINK_NOFOLLOW))return errno==ENOENT?0:-1;
    if(!owned||st.st_uid!=geteuid()||!S_ISLNK(st.st_mode))return -1;
    char b[8192];ssize_t n=readlinkat(fd,"aurora",b,sizeof(b)-1);if(n<0||n>=(ssize_t)sizeof(b)-1)return -1;b[n]=0;
    return !strcmp(b,target)?1:-1;
}
static gboolean desktop_on_path(const char*dir){
    const char*path=g_getenv("PATH");if(!path)return FALSE;char**parts=g_strsplit(path,":",-1);gboolean yes=FALSE;
    for(int i=0;parts[i];i++){char*r=realpath(parts[i],NULL);if(r&&!strcmp(r,dir))yes=TRUE;free(r);}g_strfreev(parts);return yes;
}
static gboolean desktop_terminal(DesktopIntegration*u,const char*input,char**detail,char**error){
    ManagedTxn t;if(!managed_txn_open(&t,u->root,FALSE,error))return FALSE;
    DesktopState s;gboolean ok=FALSE;char*canonical=NULL,*target=NULL;int fd=-1;
    if(!desktop_state_load(&t,&s,error))goto done;
    if(!managed_launcher_ready(&t,error))goto clear;
    fd=desktop_bin(input,TRUE,&canonical,error);if(fd<0)goto clear;
    if(s.terminal&&*s.terminal&&strcmp(s.terminal,canonical)){managed_fail(error,"Primero quita el comando registrado antes de elegir otro directorio.");goto clear;}
    target=g_build_filename(u->root,"run.sh",NULL);
    int existing=desktop_link_state(fd,target,s.terminal&&*s.terminal);
    if(existing<0){managed_fail(error,"Ya existe un comando aurora ajeno; no se sobrescribió.");goto clear;}
    gboolean created=FALSE;
    if(!existing){if(symlinkat(target,fd,"aurora")){managed_fail(error,"No se pudo crear el enlace de terminal.");goto clear;}created=TRUE;}
    g_free(s.terminal);s.terminal=g_strdup(canonical);s.decided=TRUE;
    if(!desktop_state_save(&t,&s,error)){if(created&&desktop_link_state(fd,target,TRUE)==1)unlinkat(fd,"aurora",0);goto clear;}
    fsync(fd);ok=TRUE;*detail=g_strdup_printf("Comando creado en %s/aurora.%s",canonical,desktop_on_path(canonical)?"":" Ese directorio no está en PATH; no lo modificamos.");
clear:if(fd>=0)close(fd);g_free(target);g_free(canonical);desktop_state_clear(&s);
done:managed_txn_close(&t);return ok;
}
static gboolean desktop_remove(DesktopIntegration*u,char**error){
    ManagedTxn t;if(!managed_txn_open(&t,u->root,FALSE,error))return FALSE;
    DesktopState s;gboolean ok=FALSE;
    if(!desktop_state_load(&t,&s,error))goto done;
    DesktopDirs d={.apps=-1,.icons=-1};char*entry=NULL,*legacy=NULL,*canonical=NULL,*target=NULL;int bin=-1,app=0,icon=0,old_app=0,old_icon=0,link=0;
    if(s.desktop||s.legacy_owned){
        if(!desktop_dirs(u->root,FALSE,&d,error))goto cleanup;
        if(s.desktop_revision==2){entry=desktop_entry(u->root,FALSE);app=desktop_file_state(d.apps,DESKTOP_FILE,entry,TRUE);icon=desktop_file_state(d.icons,DESKTOP_ICON,desktop_logo,TRUE);}
        if(s.legacy_owned){legacy=desktop_entry(u->root,TRUE);old_app=desktop_file_state(d.apps,DESKTOP_LEGACY_FILE,legacy,TRUE);old_icon=desktop_file_state(d.icons,DESKTOP_LEGACY_ICON,desktop_legacy_logo,TRUE);}
        if(app<0||icon<0||old_app<0||old_icon<0){managed_fail(error,"Un archivo registrado cambió; se conservó.");goto cleanup;}
    }
    if(s.terminal&&*s.terminal){
        bin=desktop_bin(s.terminal,FALSE,&canonical,error);if(bin<0||strcmp(canonical,s.terminal))goto cleanup;
        target=g_build_filename(u->root,"run.sh",NULL);link=desktop_link_state(bin,target,TRUE);
        if(link<0){managed_fail(error,"El enlace registrado cambió; se conservó.");goto cleanup;}
    }
    if((app==1&&unlinkat(d.apps,DESKTOP_FILE,0))||(icon==1&&unlinkat(d.icons,DESKTOP_ICON,0))||
       (old_app==1&&unlinkat(d.apps,DESKTOP_LEGACY_FILE,0))||(old_icon==1&&unlinkat(d.icons,DESKTOP_LEGACY_ICON,0))||
       (link==1&&unlinkat(bin,"aurora",0))){managed_fail(error,"No se pudieron quitar todos los archivos registrados.");goto cleanup;}
    if(s.desktop||s.legacy_owned)desktop_cache(&d,u->evidence);
    s.desktop=FALSE;s.desktop_revision=0;s.legacy_owned=FALSE;s.decided=TRUE;g_clear_pointer(&s.terminal,g_free);
    ok=desktop_state_save(&t,&s,error);
cleanup:if(bin>=0)close(bin);if(d.apps>=0||d.icons>=0)desktop_dirs_close(&d);g_free(entry);g_free(legacy);g_free(canonical);g_free(target);desktop_state_clear(&s);
done:managed_txn_close(&t);return ok;
}
static gboolean desktop_skip(DesktopIntegration*u,char**error){
    ManagedTxn t;if(!managed_txn_open(&t,u->root,FALSE,error))return FALSE;
    DesktopState s;gboolean ok=desktop_state_load(&t,&s,error);
    if(ok){s.decided=TRUE;ok=desktop_state_save(&t,&s,error);desktop_state_clear(&s);}managed_txn_close(&t);return ok;
}
static gboolean desktop_bounds(gpointer opaque);
static void desktop_message(DesktopIntegration*u,const char*kind,gboolean ok,const char*msg){
    gtk_label_set_text(GTK_LABEL(u->status),msg?msg:"Operación rechazada; no se modificó.");
    if(u->evidence){g_print("DESKTOP_RESULT action=%s ok=%d message=%s\n",kind,ok,msg?msg:"-");fflush(stdout);if(u->bounds_source)g_source_remove(u->bounds_source);u->bounds_source=g_timeout_add(150,desktop_bounds,u);}
}
static void desktop_install_clicked(GtkButton*b,gpointer opaque){(void)b;DesktopIntegration*u=opaque;char*e=NULL;gboolean ok=desktop_install(u,&e);desktop_message(u,"desktop",ok,ok?"Aurora está disponible en el menú de aplicaciones.":e);g_free(e);}
static void desktop_terminal_clicked(GtkButton*b,gpointer opaque){(void)b;DesktopIntegration*u=opaque;char*e=NULL,*detail=NULL;gboolean ok=desktop_terminal(u,gtk_editable_get_text(GTK_EDITABLE(u->path)),&detail,&e);desktop_message(u,"terminal",ok,ok?detail:e);g_free(e);g_free(detail);}
static void desktop_remove_clicked(GtkButton*b,gpointer opaque){(void)b;DesktopIntegration*u=opaque;char*e=NULL;gboolean ok=desktop_remove(u,&e);desktop_message(u,"remove",ok,ok?"Integración quitada; Aurora y sus versiones se conservaron.":e);g_free(e);}
static void desktop_skip_clicked(GtkButton*b,gpointer opaque){(void)b;DesktopIntegration*u=opaque;char*e=NULL;gboolean ok=desktop_skip(u,&e);desktop_message(u,"skip",ok,ok?"Preferencia guardada.":e);g_free(e);if(ok)gtk_widget_set_visible(u->window,FALSE);}
static gboolean desktop_close(GtkWindow*w,gpointer opaque){(void)w;desktop_skip_clicked(NULL,opaque);return TRUE;}
static gboolean desktop_bounds(gpointer opaque){
    DesktopIntegration*u=opaque;u->bounds_source=0;if(u->closing||!u->window||!gtk_widget_get_mapped(u->window))return G_SOURCE_REMOVE;
    GtkWidget*widgets[]={u->install,u->path,u->terminal,u->remove,u->skip};const char*tags[]={"DESKTOP_INSTALL_BOUNDS","DESKTOP_PATH_BOUNDS","DESKTOP_TERMINAL_BOUNDS","DESKTOP_REMOVE_BOUNDS","DESKTOP_SKIP_BOUNDS"};
    for(int i=0;i<5;i++){graphene_rect_t b;if(gtk_widget_compute_bounds(widgets[i],u->window,&b))g_print("%s %d %d %d %d\n",tags[i],(int)b.origin.x,(int)b.origin.y,(int)b.size.width,(int)b.size.height);}
    fflush(stdout);return G_SOURCE_REMOVE;
}
static void desktop_open(DesktopIntegration*u,gboolean automatic){
    gint64 current=managed_active(u->root,NULL);
    if(current!=AURORA_LINUX_VERSION_CODE||!managed_running_path(u->root,u->bundle,current))return;
    char*migration_error=NULL;
    if(automatic){
        ManagedTxn t;char*e=NULL;if(!managed_txn_open(&t,u->root,FALSE,&e)){g_free(e);return;}
        DesktopState s;gboolean ok=desktop_state_load(&t,&s,&e),decided=ok&&s.decided,needs_migration=ok&&s.desktop&&(s.desktop_revision==1||s.legacy_owned);
        if(ok)desktop_state_clear(&s);managed_txn_close(&t);g_free(e);if(!ok)return;
        if(needs_migration){
            gboolean migrated=desktop_install(u,&migration_error);
            if(u->evidence){g_print("DESKTOP_MIGRATION ok=%d detail=%s\n",migrated,migration_error?migration_error:"-");fflush(stdout);}
            if(migrated){g_free(migration_error);return;}
        }else if(decided)return;
    }
    if(!u->window){
        u->window=gtk_window_new();gtk_window_set_title(GTK_WINDOW(u->window),"Aurora — Integración de escritorio");gtk_window_set_default_size(GTK_WINDOW(u->window),460,320);
        GtkRoot*root=gtk_widget_get_root(u->owner);if(GTK_IS_WINDOW(root))gtk_window_set_transient_for(GTK_WINDOW(u->window),GTK_WINDOW(root));
        GtkWidget*box=gtk_box_new(GTK_ORIENTATION_VERTICAL,8);gtk_widget_set_margin_top(box,16);gtk_widget_set_margin_bottom(box,16);gtk_widget_set_margin_start(box,16);gtk_widget_set_margin_end(box,16);
        GtkWidget*intro=gtk_label_new("Opcional: añade Aurora al menú de aplicaciones y crea un comando de terminal. Solo para tu usuario; sin sudo ni cambios de PATH.");gtk_label_set_wrap(GTK_LABEL(intro),TRUE);gtk_box_append(GTK_BOX(box),intro);
        GtkWidget*install=u->install=gtk_button_new_with_label("Añadir o reparar menú de aplicaciones");gtk_box_append(GTK_BOX(box),install);g_signal_connect(install,"clicked",G_CALLBACK(desktop_install_clicked),u);
        GtkWidget*label=gtk_label_new("Directorio bin propio (por defecto ~/.local/bin)");gtk_label_set_xalign(GTK_LABEL(label),0);gtk_box_append(GTK_BOX(box),label);
        u->path=gtk_entry_new();char*def=desktop_default_bin();gtk_editable_set_text(GTK_EDITABLE(u->path),def);g_free(def);gtk_box_append(GTK_BOX(box),u->path);
        GtkWidget*terminal=u->terminal=gtk_button_new_with_label("Crear o reparar comando aurora");gtk_box_append(GTK_BOX(box),terminal);g_signal_connect(terminal,"clicked",G_CALLBACK(desktop_terminal_clicked),u);
        GtkWidget*remove=u->remove=gtk_button_new_with_label("Quitar integración registrada");gtk_box_append(GTK_BOX(box),remove);g_signal_connect(remove,"clicked",G_CALLBACK(desktop_remove_clicked),u);
        u->status=gtk_label_new("Puedes omitirlo o configurarlo más adelante desde Versiones.");gtk_label_set_wrap(GTK_LABEL(u->status),TRUE);gtk_box_append(GTK_BOX(box),u->status);
        GtkWidget*skip=u->skip=gtk_button_new_with_label("Omitir / cerrar");gtk_box_append(GTK_BOX(box),skip);g_signal_connect(skip,"clicked",G_CALLBACK(desktop_skip_clicked),u);
        gtk_window_set_child(GTK_WINDOW(u->window),box);g_signal_connect(u->window,"close-request",G_CALLBACK(desktop_close),u);
    }
    if(migration_error){gtk_label_set_text(GTK_LABEL(u->status),migration_error);g_free(migration_error);}
    gtk_window_present(GTK_WINDOW(u->window));if(u->evidence){g_print("DESKTOP_PROMPT mode=%s\n",automatic?"automatic":"manual");fflush(stdout);if(u->bounds_source)g_source_remove(u->bounds_source);u->bounds_source=g_timeout_add(150,desktop_bounds,u);}
}
static void desktop_open_clicked(GtkButton*b,gpointer opaque){(void)b;desktop_open(opaque,FALSE);}
static gboolean desktop_auto(gpointer opaque){DesktopIntegration*u=opaque;u->prompt_source=0;if(!u->closing)desktop_open(u,TRUE);return G_SOURCE_REMOVE;}
static void desktop_init(DesktopIntegration*u,GtkWidget*owner,GtkWidget*button,const char*root,const char*bundle,gboolean evidence){
    u->owner=owner;u->open_button=button;u->root=g_strdup(root);u->bundle=g_strdup(bundle);u->evidence=evidence;
    g_signal_connect(button,"clicked",G_CALLBACK(desktop_open_clicked),u);
    gboolean managed=managed_active(root,NULL)==AURORA_LINUX_VERSION_CODE&&managed_running_path(root,bundle,AURORA_LINUX_VERSION_CODE);
    gtk_widget_set_visible(button,managed);
#ifdef AURORA_UPDATE_TESTING
    if(g_getenv("AURORA_DESKTOP_TEST_DISABLE_PROMPT"))managed=FALSE;
#endif
    if(managed)u->prompt_source=g_timeout_add(800,desktop_auto,u);
}
static void desktop_shutdown(DesktopIntegration*u){
    u->closing=TRUE;if(u->prompt_source)g_source_remove(u->prompt_source);if(u->bounds_source)g_source_remove(u->bounds_source);
    if(u->window)gtk_window_destroy(GTK_WINDOW(u->window));g_free(u->root);g_free(u->bundle);
}
