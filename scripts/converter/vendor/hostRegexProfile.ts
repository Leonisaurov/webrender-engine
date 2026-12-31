/** Explicit finite data profiles. Only proven ECMAScript literals are lowered;
 * manifest matching uses bounded, portable Lua operations, not source eval.
 */
export type HostRegexProfile='aurora-nebula-v1'|'aurora-manifest-v1';
export type HostRegexId='nebula-email-v1'|'nebula-group-thousands-v1'|'manifest-adaptation'|'manifest-representation'|'manifest-initialization'|'manifest-segment-url'|'manifest-newline'|'manifest-codecs'|'manifest-resolution'|'manifest-map-uri';
export const HOST_REGEX_MAX_CODE_UNITS=4096;
export const HOST_REGEX_MAX_UTF8_BYTES=16384;
const EMAIL=String.raw`^[^\s@]+@[^\s@]+\.[^\s@]{2,}$`;
const GROUP=String.raw`\B(?=(\d{3})+(?!\d))`;
export function resolveHostRegexLiteral(profile:unknown,source:unknown,flags:unknown):HostRegexId|null{
  if(typeof source!=='string'||typeof flags!=='string')return null;
  if(profile==='aurora-nebula-v1')return source===EMAIL&&flags===''?'nebula-email-v1':source===GROUP&&flags==='g'?'nebula-group-thousands-v1':null;
  if(profile!=='aurora-manifest-v1')return null;
  // The following exact literals map to bounded portable algorithms in the
  // Lua guest. No host RegExp compilation or source eval.
  const forms:readonly [string,string,HostRegexId][]=[
    ['<AdaptationSet([^>]*)>','','manifest-adaptation'],
    [String.raw`<Representation([^>]*)>([\s\S]*?)<\/Representation>`,'g','manifest-representation'],
    [String.raw`<Initialization([^>]*)\/>`,'','manifest-initialization'],
    [String.raw`<SegmentURL([^>]*)\/>`,'g','manifest-segment-url'],
    [String.raw`\r?\n`,'','manifest-newline'],
    ['CODECS="([^"]+)"','','manifest-codecs'],
    [String.raw`RESOLUTION=(\d+)x`,'','manifest-resolution'],
    ['URI="([^"]+)"','','manifest-map-uri'],
  ];
  return forms.find(([pattern,flag])=>pattern===source&&flag===flags)?.[2]??null;
}
function text(input:unknown):string {if(typeof input!=='string'||input.length>HOST_REGEX_MAX_CODE_UNITS)throw new RangeError('Host regex profile requires a string of at most 4096 UTF-16 code units');return input;}
export function testHostRegex(id:unknown,input:unknown):boolean{
  if(id!=='nebula-email-v1')throw new TypeError('Unknown host regex test profile');
  const s=text(input);let at=-1,validDot=false;
  // Exact code-unit semantics: [^\s@]+ permits arbitrary non-whitespace
  // non-@ units, including dots/surrogates; {2,} counts UTF-16 units.
  for(let i=0;i<s.length;i++){
    const c=s[i];if(/\s/.test(c))return false;
    if(c==='@'){if(at!==-1||i===0)return false;at=i;}
    else if(c==='.'&&at!==-1&&i>at+1&&i<s.length-2)validDot=true;
  }
  return at!==-1&&validDot;
}
const digit=(c:string|undefined)=>c!==undefined&&c>='0'&&c<='9';
const word=(c:string|undefined)=>c!==undefined&&(digit(c)||c>='A'&&c<='Z'||c>='a'&&c<='z'||c==='_');
export function replaceHostRegex(id:unknown,input:unknown,replacement:unknown):string{
  if(id!=='nebula-group-thousands-v1'||replacement!=='.')throw new TypeError('Unknown host regex replacement profile');
  const s=text(input);const pieces:string[]=[];
  // The lookahead is true at positions with a positive remaining multiple of
  // three ASCII digits followed by non-digit/end. \B before a digit requires
  // an ASCII word unit on the left. Detect whole runs once, avoiding repeated
  // lookahead/backtracking even for maximum-length adversarial input.
  for(let i=0;i<s.length;){if(!digit(s[i])){pieces.push(s[i++]);continue;}let end=i+1;while(end<s.length&&digit(s[end]))end++;
    while(i<end){if((end-i)%3===0&&word(s[i-1]))pieces.push('.');pieces.push(s[i++]);}
  }
  return pieces.join('');
}
