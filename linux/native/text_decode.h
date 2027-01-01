/* Native transport encoding boundary. Only a bounded, explicit label set is
 * admitted; HTTP/BOM/meta/@charset are inspected before UTF-8 validation.
 * This scanner only reads encoding metadata, not DOM or CSS semantics. */
#define TEXT_DECODE_LIMIT (6u*1024u*1024u)
#define HTML_ENCODING_SCAN 1024u
static gboolean html_space(unsigned char c){return c==' '||c=='\t'||c=='\r'||c=='\n'||c=='\f';}
static gboolean ascii_at(const guint8*p,gsize n,gsize i,const char*s){
    gsize len=strlen(s);return i<=n&&len<=n-i&&!g_ascii_strncasecmp((const char*)p+i,s,len);
}
static char* trim_copy(const char*p,gsize n){char*s=g_strndup(p,n);return g_strstrip(s);}
static gboolean mime_type_is(const char*mime,const char*type){
    if(!mime)return FALSE;const char*end=strchr(mime,';');char*value=trim_copy(mime,end?(gsize)(end-mime):strlen(mime));
    gboolean ok=!g_ascii_strcasecmp(value,type);g_free(value);return ok;
}
/* Parse charset as a real semicolon-delimited Content-Type parameter.
 * Conflicting duplicates or an unterminated quoted parameter fail closed. */
static char* charset_parameter(const char*value,gboolean*bad){
    if(!value)return NULL;
    if(strlen(value)>4096){*bad=TRUE;return NULL;}
    const char*p=strchr(value,';');char*label=NULL;
    while(p&&*p){
        p++;while(html_space(*p))p++;const char*name=p;
        while(*p&&*p!='='&&*p!=';')p++;
        char*key=trim_copy(name,p-name);gboolean charset=!g_ascii_strcasecmp(key,"charset");g_free(key);
        if(*p!='='){if(charset){*bad=TRUE;break;}if(!*p)break;continue;}
        p++;while(html_space(*p))p++;char*param=NULL;
        if(*p=='"'||*p=='\''){char quote=*p++;const char*start=p;while(*p&&*p!=quote)p++;
            if(!*p){if(charset)*bad=TRUE;break;}param=trim_copy(start,p-start);p++;
            while(html_space(*p))p++;if(*p&&*p!=';'){if(charset)*bad=TRUE;g_free(param);break;}
        }else{const char*start=p;while(*p&&*p!=';')p++;param=trim_copy(start,p-start);}
        if(charset){if(!*param||(label&&g_ascii_strcasecmp(label,param))){*bad=TRUE;g_free(param);break;}
            if(!label)label=param;else g_free(param);
        }else g_free(param);
        if(!*p)break;
    }
    if(*bad)g_clear_pointer(&label,g_free);return label;
}
static gboolean html_name(unsigned char c){return g_ascii_isalnum(c)||c=='-'||c=='_'||c==':';}
/* HTML encoding declarations are recognized only in a complete meta tag
 * within the first 1024 raw bytes; skip comments and raw-text contents.
 * Attribute order, quotes, case and first duplicate attributes are handled. */
static char* meta_charset(const guint8*p,gsize length,gboolean*bad){
    gsize n=MIN(length,(gsize)HTML_ENCODING_SCAN),i=0;
    while(i<n){
        if(p[i]!='<'){i++;continue;}
        if(ascii_at(p,n,i,"<!--")){i+=4;while(i<n&&!ascii_at(p,n,i,"-->"))i++;i=MIN(i+3,n);continue;}
        i++;if(i>=n)break;
        if(p[i]=='/'||p[i]=='!'||p[i]=='?'){while(i<n&&p[i]!='>')i++;i=MIN(i+1,n);continue;}
        gsize start=i;while(i<n&&html_name(p[i]))i++;
        if(i==start)continue;
        char*tag=g_ascii_strdown((const char*)p+start,i-start);
        gboolean meta=!strcmp(tag,"meta"),raw=!strcmp(tag,"script")||!strcmp(tag,"style")||!strcmp(tag,"title")||!strcmp(tag,"textarea");
        char*charset=NULL,*equiv=NULL,*content=NULL;gboolean complete=FALSE;
        while(i<n){
            while(i<n&&html_space(p[i]))i++;
            if(i>=n)break;
            if(p[i]=='>'){i++;complete=TRUE;break;}
            if(p[i]=='/'){i++;continue;}
            start=i;while(i<n&&!html_space(p[i])&&p[i]!='='&&p[i]!='>'&&p[i]!='/')i++;
            if(i==start){i++;continue;}
            char*attr=g_ascii_strdown((const char*)p+start,i-start);
            while(i<n&&html_space(p[i]))i++;
            char*attrval=g_strdup("");
            if(i<n&&p[i]=='='){
                i++;while(i<n&&html_space(p[i]))i++;
                if(i>=n){g_free(attr);g_free(attrval);break;}
                guint8 quote=0;if(p[i]=='"'||p[i]=='\'')quote=p[i++];
                start=i;
                while(i<n&&(quote?p[i]!=quote:!html_space(p[i])&&p[i]!='>'))i++;
                if(quote&&i>=n){g_free(attr);g_free(attrval);break;}
                g_free(attrval);attrval=trim_copy((const char*)p+start,i-start);if(quote)i++;
            }
            if(meta&&!strcmp(attr,"charset")&&!charset)charset=g_steal_pointer(&attrval);
            else if(meta&&!strcmp(attr,"http-equiv")&&!equiv)equiv=g_steal_pointer(&attrval);
            else if(meta&&!strcmp(attr,"content")&&!content)content=g_steal_pointer(&attrval);
            g_free(attr);g_free(attrval);
        }
        if(raw&&complete){
            char*close=g_strdup_printf("</%s",tag);
            while(i<n){gsize end=i+strlen(close);if(ascii_at(p,n,i,close)&&end<n&&(html_space(p[end])||p[end]=='>'||p[end]=='/'))break;i++;}
            if(i<n){i+=strlen(close);while(i<n&&p[i]!='>')i++;i=MIN(i+1,n);}
            g_free(close);
        }
        if(meta&&complete){
            if(charset){if(!*charset)*bad=TRUE;}
            else if(equiv&&content&&!g_ascii_strcasecmp(equiv,"content-type"))charset=charset_parameter(content,bad);
            g_free(equiv);g_free(content);g_free(tag);
            if(*bad){g_free(charset);return NULL;}if(charset)return charset;
        }else{g_free(charset);g_free(equiv);g_free(content);g_free(tag);}
    }
    return NULL;
}
static char* css_charset(const guint8*p,gsize n,gboolean*bad){
    static const char prefix[]="@charset \"";
    if(n<sizeof(prefix)-1||memcmp(p,prefix,sizeof(prefix)-1))return NULL;
    gsize start=sizeof(prefix)-1,i=start;while(i<n&&i<128&&p[i]!='"')i++;
    if(i==start||i+1>=n||i>=128||p[i]!='"'||p[i+1]!=';'){*bad=TRUE;return NULL;}
    return trim_copy((const char*)p+start,i-start);
}
/* A small allowlist, not arbitrary host iconv aliases. HTML's ASCII/Latin-1
 * labels mean Windows-1252, matching the Encoding Standard. */
static const char* encoding_name(const char*label,gboolean from_meta){
    struct Alias {const char*label,*encoding;};
    static const struct Alias aliases[]={
      {"utf-8","UTF-8"},{"utf8","UTF-8"},{"unicode-1-1-utf-8","UTF-8"},
      {"windows-1252","WINDOWS-1252"},{"cp1252","WINDOWS-1252"},{"iso-8859-1","WINDOWS-1252"},
      {"iso8859-1","WINDOWS-1252"},{"iso_8859-1","WINDOWS-1252"},{"latin1","WINDOWS-1252"},{"latin-1","WINDOWS-1252"},
      {"us-ascii","WINDOWS-1252"},{"ascii","WINDOWS-1252"},{"l1","WINDOWS-1252"},
      {"iso-8859-2","ISO-8859-2"},{"iso-8859-15","ISO-8859-15"},
      {"windows-1250","WINDOWS-1250"},{"windows-1251","WINDOWS-1251"},
      {"utf-16le","UTF-16LE"},{"utf-16be","UTF-16BE"},{"utf-16","UTF-16LE"}
    };
    for(gsize i=0;i<G_N_ELEMENTS(aliases);i++)if(!g_ascii_strcasecmp(label,aliases[i].label)){
        if(from_meta&&g_str_has_prefix(aliases[i].encoding,"UTF-16"))return "UTF-8";
        return aliases[i].encoding;
    }
    return NULL;
}
static char* decode_text(const guint8*p,gsize len,const char*mime,gboolean html,gsize*out_len,char**err){
    if(!p)p=(const guint8*)"";
    const char*encoding=NULL;char*label=NULL;gboolean bad=FALSE,from_meta=FALSE;gsize skip=0;
    if(len>=4&&(!memcmp(p,"\xff\xfe\x00\x00",4)||!memcmp(p,"\x00\x00\xfe\xff",4))){*err=g_strdup("Unsupported UTF-32 byte order mark");return NULL;}
    if(len>=3&&!memcmp(p,"\xef\xbb\xbf",3)){encoding="UTF-8";skip=3;}
    else if(len>=2&&!memcmp(p,"\xff\xfe",2)){encoding="UTF-16LE";skip=2;}
    else if(len>=2&&!memcmp(p,"\xfe\xff",2)){encoding="UTF-16BE";skip=2;}
    if(!encoding){
        label=charset_parameter(mime,&bad);
        if(!label&&!bad){label=html?meta_charset(p,len,&bad):css_charset(p,len,&bad);from_meta=html;}
        if(bad){*err=g_strdup("Malformed or conflicting character encoding declaration");g_free(label);return NULL;}
        encoding=label?encoding_name(label,from_meta):"UTF-8";
        if(!encoding){char*safe=g_strescape(label,NULL);*err=g_strdup_printf("Unsupported character encoding: %.80s",safe);g_free(safe);g_free(label);return NULL;}
    }
    char*decoded=NULL;gsize written=0;
    if(!strcmp(encoding,"UTF-8")){
        if(g_utf8_validate((const char*)p+skip,len-skip,NULL)){written=len-skip;decoded=g_strndup((const char*)p+skip,written);}
    }else{
        GError*convert_error=NULL;gsize read=0;
        decoded=g_convert((const char*)p+skip,len-skip,"UTF-8",encoding,&read,&written,&convert_error);
        if(read!=len-skip||convert_error){g_clear_pointer(&decoded,g_free);g_clear_error(&convert_error);}
    }
    if(!decoded||written>TEXT_DECODE_LIMIT||!g_utf8_validate(decoded,written,NULL)){
        g_clear_pointer(&decoded,g_free);*err=g_strdup_printf("Invalid or oversized %s text",encoding);g_free(label);return NULL;
    }
    for(const char*s=decoded;s<decoded+written;s=g_utf8_next_char(s)){
        gunichar cp=g_utf8_get_char(s);if(g_unichar_iscntrl(cp)&&cp!='\t'&&cp!='\r'&&cp!='\n'&&cp!='\f'){
            g_free(decoded);*err=g_strdup("Invalid control character in decoded text");g_free(label);return NULL;
        }
    }
    g_free(label);*out_len=written;return decoded;
}
