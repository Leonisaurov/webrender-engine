#define _POSIX_C_SOURCE 200809L
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
#define CAP (2u*1024u*1024u)
#define MAGIC 0x31525541u
static pid_t child=-1;
static void die(const char *msg){perror(msg);if(child>0){kill(child,SIGKILL);waitpid(child,NULL,0);}exit(1);}
static void fail(const char *msg){fprintf(stderr,"%s\n",msg);errno=EINVAL;die("protocol");}
static uint64_t micros(void){struct timespec t;if(clock_gettime(CLOCK_MONOTONIC,&t))die("clock");return (uint64_t)t.tv_sec*1000000u+t.tv_nsec/1000u;}
static void put(uint8_t *p,uint32_t n){for(int i=0;i<4;i++)p[i]=(uint8_t)(n>>(8*i));}
static uint32_t get(const uint8_t *p){return (uint32_t)p[0]|(uint32_t)p[1]<<8|(uint32_t)p[2]<<16|(uint32_t)p[3]<<24;}
static int ready(int fd,short mask){struct pollfd p={.fd=fd,.events=mask};int ret;do ret=poll(&p,1,20000);while(ret<0&&errno==EINTR);if(ret<0)die("poll");if(!ret)fail("IPC deadline");return p.revents;}
static size_t read_exact(int fd,uint8_t *p,size_t n){size_t off=0;while(off<n){ready(fd,POLLIN);ssize_t r=read(fd,p+off,n-off);if(r<0&&errno==EINTR)continue;if(r<0)die("read");if(!r)break;off+=(size_t)r;}return off;}
static void write_exact(int fd,const uint8_t *p,size_t n){size_t off=0;while(off<n){ready(fd,POLLOUT);ssize_t r=write(fd,p+off,n-off);if(r<0&&errno==EINTR)continue;if(r<=0)die("write");off+=(size_t)r;}}
static void send_request(int fd,uint32_t id,uint32_t op,uint32_t len){uint8_t h[16];put(h,MAGIC);put(h+4,id);put(h+8,op);put(h+12,len);write_exact(fd,h,sizeof(h));}
static uint32_t transact(int wr,int rd,uint32_t id,uint32_t op,uint8_t *payload){
 uint64_t t=micros();send_request(wr,id,op,0);
 uint8_t h[20];if(read_exact(rd,h,sizeof(h))!=sizeof(h))fail("truncated response header");
 uint32_t len=get(h+12),work=get(h+16);
 if(get(h)!=MAGIC||get(h+4)!=id||get(h+8)!=0||len>CAP)fail("invalid response header");
 if(read_exact(rd,payload,len)!=len)fail("truncated response payload");
 uint64_t wall=micros()-t;
 printf("{\"id\":%u,\"op\":%u,\"bytes\":%u,\"worker_us\":%u,\"roundtrip_us\":%llu}\n",id,op,len,work,(unsigned long long)wall);fflush(stdout);
 return len;
}
int main(int argc,char **argv){
 if(argc<2||argc>3)fail("usage: native-ipc executable [negative mode]");
 signal(SIGPIPE,SIG_IGN);
 int to[2],from[2];if(pipe(to)||pipe(from))die("pipe");
 child=fork();if(child<0)die("fork");
 if(child==0){
  int in=fcntl(to[0],F_DUPFD,10),out=fcntl(from[1],F_DUPFD,10);
  if(in<0||out<0)_exit(125);
  close(to[0]);close(to[1]);close(from[0]);close(from[1]);
  if(dup2(in,3)<0||dup2(out,4)<0||dup2(STDERR_FILENO,STDOUT_FILENO)<0)_exit(125);
  close(in);close(out);execl(argv[1],argv[1],"--ipc",(char*)NULL);_exit(127);
 }
 close(to[0]);close(from[1]);
 uint8_t *a=malloc(CAP),*b=malloc(CAP);if(!a||!b)die("malloc");
 if(argc==3){
  if(!strcmp(argv[2],"eof")){
   if(transact(to[1],from[0],1,1,a)!=0)fail("nonempty ping");
   close(to[1]);if(read_exact(from[0],a,1)!=0)fail("unexpected EOF response");
   int status;if(waitpid(child,&status,0)<0)die("wait");child=-1;close(from[0]);
   if(!WIFEXITED(status)||WEXITSTATUS(status))fail("normal EOF teardown failed");
   puts("TEARDOWN_PASS eof");return 0;
  }
  if(!strcmp(argv[2],"cancel")){
   if(transact(to[1],from[0],1,1,a)!=0)fail("nonempty ping");
   send_request(to[1],2,2,0);
   struct timespec delay={.tv_sec=0,.tv_nsec=20000000};
   nanosleep(&delay,NULL);
   uint64_t start=micros();
   if(kill(child,SIGTERM))die("cancel SIGTERM");
   int status;if(waitpid(child,&status,0)<0)die("cancel wait");child=-1;
   close(to[1]);close(from[0]);
   if(!WIFSIGNALED(status)&&(!WIFEXITED(status)||WEXITSTATUS(status)==0))fail("cancel did not terminate");
   printf("TEARDOWN_PASS cancel %llu us\\n",(unsigned long long)(micros()-start));return 0;
  }
  if(!strcmp(argv[2],"oversize"))send_request(to[1],1,2,CAP+1);
  else if(!strcmp(argv[2],"unknown"))send_request(to[1],1,99,0);
  else if(!strcmp(argv[2],"replay-first"))send_request(to[1],1,3,0);
  else if(!strcmp(argv[2],"duplicate")){
   if(transact(to[1],from[0],1,1,a)!=0)fail("nonempty ping");
   send_request(to[1],1,1,0);
  }else if(!strcmp(argv[2],"truncated")){
   uint8_t partial[4];put(partial,MAGIC);write_exact(to[1],partial,sizeof(partial));
  }
  else fail("invalid negative test");
  close(to[1]);if(read_exact(from[0],a,1)!=0)fail("negative request produced response");
  int status;if(waitpid(child,&status,0)<0)die("wait");child=-1;close(from[0]);
  if(!WIFEXITED(status)||WEXITSTATUS(status)==0)fail("negative request did not fail closed");
  printf("NEGATIVE_PASS %s\n",argv[2]);return 0;
 }
 uint32_t id=0,len=0;
 if(transact(to[1],from[0],++id,1,a)!=0)fail("nonempty ping");
 for(int i=0;i<5;i++){
  uint32_t n=transact(to[1],from[0],++id,2,b);
  if(n<10000)fail("empty display list");
  if(i==0){memcpy(a,b,n);len=n;}else if(n!=len||memcmp(a,b,n))fail("render drift");
  n=transact(to[1],from[0],++id,3,b);
  if(n!=len||memcmp(a,b,n))fail("replay drift");
  if(transact(to[1],from[0],++id,1,b)!=0)fail("nonempty ping");
 }
 if(transact(to[1],from[0],++id,4,b)!=0)fail("nonempty exit");
 close(to[1]);close(from[0]);int status;if(waitpid(child,&status,0)<0)die("wait");child=-1;
 if(!WIFEXITED(status)||WEXITSTATUS(status))fail("worker failed");
 const char *path=getenv("AURORA_IPC_FRAME");if(!path)fail("frame artifact path missing");
 FILE *f=fopen(path,"wb");if(!f)die("frame");if(fwrite(a,1,len,f)!=len||fclose(f))die("frame write");
 free(a);free(b);return 0;
}
