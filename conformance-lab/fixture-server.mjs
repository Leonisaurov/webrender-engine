import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const origin='http://127.0.0.1:3000',catalog=[{id:1,name:'Ada',price:4},{id:2,name:'Lin',price:7},{id:3,name:'Sam',price:9}];
const maxBody=4096;
export function fixtureServer(log=()=>{}){
 return createServer({requestTimeout:5000,headersTimeout:5000,maxHeaderSize:8192},async(req,res)=>{
  let url;
  const respond=(status,body='',headers={})=>{res.writeHead(status,{'cache-control':'no-store','content-type':'application/json; charset=utf-8',...headers});res.end(body);log({method:req.method,path:url?.pathname??null,status});};
  try{
   url=new URL(req.url,'http://127.0.0.1');
   // Only origin-form, fixed route and no arbitrary URL forwarding.
   if(!req.url.startsWith('/')||req.url.startsWith('//')||url.search||url.hash)return respond(400,'{}');
   const allowed=new Set(['/ready','/catalog','/echo','/missing','/redirect','/deny']);
   if(!allowed.has(url.pathname))return respond(404,'{}');
   const cors={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type, x-lab-token','access-control-expose-headers':'x-lab-fixture','x-lab-fixture':'d10'};
   if(url.pathname==='/deny')return respond(200,'{"private":true}');
   if(req.headers.origin&&req.headers.origin!==origin)return respond(403,'{}');
   if(req.method==='OPTIONS')return respond(204,'',cors);
   if(url.pathname==='/echo'){
    if(req.method!=='POST')return respond(405,'{}',cors);
    if(Number(req.headers['content-length']??0)>maxBody){req.resume();return respond(413,'{}',cors)}
    let size=0,chunks=[];
    for await(const chunk of req){
     size+=chunk.length;
     if(size>maxBody){chunks=[];break}
     chunks.push(chunk);
    }
    if(size>maxBody)return respond(413,'{}',cors);
    let input;try{input=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{return respond(400,'{}',cors)}
    if(input?.qty!==2||req.headers['x-lab-token']!=='fixture')return respond(422,'{}',cors);
    return respond(201,JSON.stringify({qty:input.qty,accepted:true}),cors);
   }
   if(req.method!=='GET')return respond(405,'{}',cors);
   if(url.pathname==='/ready')return respond(200,'{"ready":true}',cors);
   if(url.pathname==='/catalog')return respond(200,JSON.stringify(catalog),cors);
   if(url.pathname==='/redirect')return respond(302,'',{...cors,location:'/catalog'});
   if(url.pathname==='/missing')return respond(404,'{"error":"missing"}',cors);
   return respond(404,'{}',cors);
  }catch(e){if(!res.headersSent)respond(500,'{}');else res.destroy();}
 });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const s=fixtureServer(r=>console.log(JSON.stringify(r)));
 s.listen(3001,'127.0.0.1',()=>console.log('fixture ready'));
}
