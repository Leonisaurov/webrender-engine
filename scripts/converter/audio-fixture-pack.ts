/** Lossless bounded packing of large literal fixture text for editable converted
 * scripts. No substitution of source bytes: the original string is rebuilt
 * using literal runs and backreferences (16-bit distance and length). */
export const AUDIO_FIXTURE_MAX=512*1024;
export function packAudioFixture(text:string):string {
  if(typeof text!=='string'||!text.length||text.length>AUDIO_FIXTURE_MAX||!/^[A-Za-z0-9+/]*={0,2}$/.test(text))throw new Error('Audio fixture must be bounded literal Base64');
  const last=new Map<string,number>(),out:number[]=[];let i=0,literalStart=0;
  const word=(v:number)=>{out.push(v&255,(v>>>8)&255)};
  const flush=(end:number)=>{while(literalStart<end){const count=Math.min(end-literalStart,65535);out.push(0);word(count);for(let k=0;k<count;k++)out.push(text.charCodeAt(literalStart+k));literalStart+=count;}};
  while(i<text.length){
    const key=text.slice(i,i+8),prev=last.get(key);let length=0;
    if(prev!==undefined&&i-prev<=65535){const limit=Math.min(65535,text.length-i);while(length<limit&&text.charCodeAt(prev+length)===text.charCodeAt(i+length))length++;}
    if(length>=8){
      flush(i);out.push(1);word(i-prev!);word(length);
      for(let p=i;p<i+length;p++)last.set(text.slice(p,p+8),p);
      i+=length;literalStart=i;
    }else{last.set(key,i);i++;}
  }
  flush(i);
  if(out.length>128*1024)throw new Error('Audio fixture packing exceeds the editable output budget');
  let ascii='';for(let at=0;at<out.length;at+=8192)ascii+=String.fromCharCode(...out.slice(at,at+8192));return btoa(ascii);
}
export function audioFixturePrelude(packed:string,expectedLength:number):string{
  if(!/^[A-Za-z0-9+/]*={0,2}$/.test(packed)||packed.length>180000||!Number.isInteger(expectedLength)||expectedLength<=0||expectedLength>AUDIO_FIXTURE_MAX)throw new Error('Invalid packed audio fixture');
  return `-- Exact lossless reconstruction of the original audio-fixture.js literal.
do
  local packed = window:decodeBase64Loop('pcm-base64-loop-v1', "${packed}")
  local bytes=packed.bytes:sub(1,packed.length)
  local pages,total,at={},0,1
  local PAGE,EXPECTED=4096,${expectedLength}
  local function append(raw)
    if total+#raw>EXPECTED then error('Audio fixture output bound exceeded') end
    local p=1
    while p<=#raw do
      local slot=total//PAGE+1
      local base=pages[slot] or ''
      local n=math.min(PAGE-#base,#raw-p+1)
      pages[slot]=base..raw:sub(p,p+n-1);p=p+n;total=total+n
    end
  end
  local function slice(start,n)
    if start<0 or start+n>total then error('Invalid audio fixture backreference') end
    local chunks={}
    while n>0 do
      local slot=start//PAGE+1
      local offset=start%PAGE
      local part=math.min(n,PAGE-offset)
      chunks[#chunks+1]=pages[slot]:sub(offset+1,offset+part)
      start=start+part;n=n-part
    end
    return table.concat(chunks)
  end
  while at<=#bytes do
    local op=bytes:byte(at);at=at+1
    if op==0 then
      local n;n,at=string.unpack('<I2',bytes,at)
      if n==0 or at+n-1>#bytes then error('Invalid audio fixture literal') end
      append(bytes:sub(at,at+n-1));at=at+n
    elseif op==1 then
      local distance,n;distance,n,at=string.unpack('<I2I2',bytes,at)
      if distance==0 or distance>total or n<8 then error('Invalid audio fixture copy') end
      local seed=slice(total-distance,math.min(distance,n))
      if n>distance then seed=(string.rep(seed,n//distance)..seed:sub(1,n%distance)) end
      append(seed)
    else error('Invalid audio fixture token') end
  end
  if total~=EXPECTED then error('Invalid audio fixture output length') end
  local original=table.concat(pages)
  _G.__AuroraAudioFixture=J.sinReceptor(function() return original end)
end
`;
}
