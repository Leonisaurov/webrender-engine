
function mark(id){document.getElementById(id).classList.add('ok')}
window.POLY_PRIVATE='js-only';mark('jsStart');
let denied=0;try{localStorage.setItem('x','x')}catch(e){denied++}
try{document.createElement('div')}catch(e){denied++}
if(denied===2&&typeof __auroraNativeLuaModule==='undefined'&&typeof AuroraAndroid==='undefined')mark('jsBoundary');
document.getElementById('trigger').addEventListener('click',()=>{
 if(window.POLY_PRIVATE==='js-only'&&document.getElementById('luaSawJS').classList.contains('ok'))mark('jsClick');
 queueMicrotask(()=>mark('jsMicro'));setTimeout(()=>mark('jsTimer'),650);
});
document.getElementById('arm').addEventListener('click',()=>{mark('armed');setTimeout(()=>mark('stale'),2500)});
