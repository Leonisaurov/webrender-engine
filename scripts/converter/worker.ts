import {convert} from './convert.ts';
self.onmessage=(event:MessageEvent)=>{
  try {const {source,from}=event.data??{};const result=convert(source,from);self.postMessage({ok:true,...result});}
  catch(error:any){self.postMessage({ok:false,message:String(error?.message??error).slice(0,1000)});}
};
