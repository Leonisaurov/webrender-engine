// Linux Landlock worker launcher; fail closed. No network policy here:
// the caller must additionally supply an isolated network/PID/mount namespace.
#define _GNU_SOURCE
#include <linux/landlock.h>
#include <sys/syscall.h>
#include <sys/prctl.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#ifndef LANDLOCK_ACCESS_FS_TRUNCATE
#define LANDLOCK_ACCESS_FS_TRUNCATE (1ULL << 14)
#endif
static void fatal(const char *s){perror(s);exit(125);}
static void allow(int rules,const char *p,uint64_t rights,int optional){
 int fd=open(p,O_PATH|O_CLOEXEC);
 if(fd<0){if(optional&&errno==ENOENT)return;fatal(p);}
 struct landlock_path_beneath_attr rule={.allowed_access=rights,.parent_fd=fd};
 if(syscall(SYS_landlock_add_rule,rules,LANDLOCK_RULE_PATH_BENEATH,&rule,0)<0)fatal(p);
 close(fd);
}
int main(int argc,char **argv){
 if(argc<5){fprintf(stderr,"usage: fs-guard workspace output profile command [args...]\n");return 125;}
 int abi=syscall(SYS_landlock_create_ruleset,NULL,0,LANDLOCK_CREATE_RULESET_VERSION);
 if(abi<3){fprintf(stderr,"Landlock ABI >=3 required; found %d\n",abi);return 125;}
 uint64_t ro=LANDLOCK_ACCESS_FS_EXECUTE|LANDLOCK_ACCESS_FS_READ_FILE|LANDLOCK_ACCESS_FS_READ_DIR;
 uint64_t all=ro|LANDLOCK_ACCESS_FS_WRITE_FILE|LANDLOCK_ACCESS_FS_REMOVE_DIR|LANDLOCK_ACCESS_FS_REMOVE_FILE|LANDLOCK_ACCESS_FS_MAKE_CHAR|LANDLOCK_ACCESS_FS_MAKE_DIR|LANDLOCK_ACCESS_FS_MAKE_REG|LANDLOCK_ACCESS_FS_MAKE_SOCK|LANDLOCK_ACCESS_FS_MAKE_FIFO|LANDLOCK_ACCESS_FS_MAKE_BLOCK|LANDLOCK_ACCESS_FS_MAKE_SYM|LANDLOCK_ACCESS_FS_REFER|LANDLOCK_ACCESS_FS_TRUNCATE;
 struct landlock_ruleset_attr attr={.handled_access_fs=all};
 int rules=syscall(SYS_landlock_create_ruleset,&attr,sizeof(attr),0);
 if(rules<0)fatal("create ruleset");
 const char *read_dirs[]={"/usr","/lib","/lib64","/opt","/etc","/proc","/sys","/run","/bin","/sbin",NULL};
 for(int i=0;read_dirs[i];i++)allow(rules,read_dirs[i],ro,1);
 allow(rules,argv[1],ro,0);
 allow(rules,"/dev",ro|LANDLOCK_ACCESS_FS_WRITE_FILE|LANDLOCK_ACCESS_FS_TRUNCATE,0);
 // /tmp must be a private tmpfs installed by the CI mount namespace.
 allow(rules,"/tmp",all,0);
 allow(rules,argv[2],all,0);
 allow(rules,argv[3],all,0);
 if(prctl(PR_SET_NO_NEW_PRIVS,1,0,0,0))fatal("no_new_privs");
 if(syscall(SYS_landlock_restrict_self,rules,0)<0)fatal("restrict self");
 close(rules);
 execvp(argv[4],&argv[4]);fatal("exec");
}
