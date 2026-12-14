// Navigation is triggered by guest APIs, not by a lab-side substitute.
const doc=body=>'<!doctype html><meta charset="utf-8"><style>body{margin:0;background:white}</style>'+body;
const target='upstream/lab-navigation/next.html';
const initial=doc('<div id="page">A</div>');
const next=doc('<div id="page">B</div><script>globalThis.__labNext=[typeof globalThis.__labPrevious,document.getElementById("page")?.textContent,localStorage.getItem("lab-nav-key"),location.origin,location.pathname];</script>');
export const guestNavigationCases=[
 ...['same-origin','cross-origin'].map(mode=>({
  id:'nav-guest-'+mode,spec:'HTML Navigation',module:'web/navigation',suite:'local-app',kind:'guest-navigation',
  fixture:'upstream/lab-navigation/'+mode+'.html',html:initial,resources:{[target]:next},
  crossOrigin:mode==='cross-origin',targetFixture:target,
  expectedPrevious:'undefined',expectedPage:'B',expectedStorage:mode==='cross-origin'?null:'persisted',foreground:true
 }))
];
export function navigationExpectation(t,base){
 const u=new URL(base+'/lab-fixtures/'+t.targetFixture);
 if(t.crossOrigin)u.hostname='localhost';
 return {url:u.href,origin:u.origin,path:u.pathname,values:[t.expectedPrevious,t.expectedPage,t.expectedStorage,u.origin,u.pathname]};
}
export function navigationVerdict(reference,actual,expected){
 const matches=r=>r?.targetObserved===true&&r.url===expected.url&&JSON.stringify(r.values)===JSON.stringify(expected.values);
 return {status:!matches(reference)?'blocked':matches(actual)?'passed':'failed',blockKind:!matches(reference)?'infrastructure':undefined,referenceValid:matches(reference),actualValid:matches(actual)};
}
