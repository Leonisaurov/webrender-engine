import {convert} from './convert.ts';
self.onmessage=(event:MessageEvent)=>{
  try {const {source,from,strategy}=event.data??{};const result=convert(source,from,strategy);self.postMessage({ok:true,...result});}
  catch(error:any){self.postMessage({ok:false,message:String(error?.message??error).slice(0,1000)});}
};
