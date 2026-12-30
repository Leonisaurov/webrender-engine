// Binary-safe response body transfer shared by media segment fixtures and
// the existing QuickJS fetch bridge. The host still enforces network policy.
export async function readBoundedBody(response:Response,limit=16*1024*1024):Promise<Uint8Array<ArrayBuffer>>{
  if(!response.body)return new Uint8Array();
  if(Number(response.headers.get('content-length'))>limit){await response.body.cancel();throw new DOMException('Response byte limit','QuotaExceededError')}
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];
  let size=0;
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)throw new DOMException('Response byte limit','QuotaExceededError');chunks.push(value)}
  }finally{await reader.cancel().catch(()=>{})}
  const bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
  return bytes;
}
