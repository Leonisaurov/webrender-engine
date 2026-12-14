import {spawn} from 'node:child_process';
import {appendFileSync,readdirSync,readFileSync} from 'node:fs';
const executable=process.env.LAB_REAL_CHROMIUM;
if(!executable||!process.env.LAB_CHROME_PIDS)throw Error('Missing lab Chromium environment');
const leader=process.pid;
function members(){
 const result=[];
 for(const dir of readdirSync('/proc')){
  if(!/^\d+$/.test(dir)||+dir===leader)continue;
  try{const stat=readFileSync('/proc/'+dir+'/stat','utf8');const fields=stat.slice(stat.lastIndexOf(')')+2).split(' ');if(+fields[2]===leader&&fields[0]!=='Z')result.push(+dir)}catch{}
 }
 return result;
}
const self=readFileSync('/proc/self/stat','utf8');if(+self.slice(self.lastIndexOf(')')+2).split(' ')[2]!==leader)throw Error('Chromium wrapper needs an isolated process group');
appendFileSync(process.env.LAB_CHROME_PIDS,leader+'\n');
const child=spawn(executable,process.argv.slice(2),{stdio:'inherit'});
let stopping=false,requested=null;
const signalMembers=s=>{for(const pid of members())try{process.kill(pid,s)}catch(e){if(e.code!=='ESRCH')throw e}};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function drain(code){
 if(stopping)return;stopping=true;
 signalMembers('SIGTERM');
 for(let i=0;i<20&&members().length;i++)await pause(20);
 if(members().length){signalMembers('SIGKILL');for(let i=0;i<20&&members().length;i++)await pause(20)}
 if(members().length){console.error('Chromium group did not drain');process.exitCode=1}else process.exitCode=requested?0:(code??1);
}
for(const s of ['SIGTERM','SIGINT','SIGHUP'])process.on(s,()=>{requested=s;signalMembers('SIGTERM');void drain(0)});
child.on('error',e=>{console.error(e);void drain(1)});
child.on('exit',(code)=>{void drain(code)});
