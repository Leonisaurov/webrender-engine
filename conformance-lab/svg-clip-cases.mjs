// Independent analytic solid-color sentinels for root SVG viewport clipping.
const doc=(overflow)=>'<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#fff}svg{position:absolute;left:60px;top:40px;'+(overflow?'overflow:'+overflow+';':'')+'}</style><svg width="80" height="60" viewBox="0 0 80 60"><rect x="-20" y="-10" width="120" height="80" fill="#00aa00"/></svg>';
const green=[0,170,0,255],white=[255,255,255,255];
export const svgClipCases=['default','hidden','visible'].map(mode=>{
 const outside=mode==='visible'?green:white;
 return {id:'svg-viewport-clip-'+mode,spec:'SVG 2',module:'svg/viewport',html:doc(mode==='default'?null:mode),expression:null,expected:null,visual:true,samples:[[70,50,green],[50,50,outside],[150,50,outside],[70,35,outside],[70,105,outside],[20,20,white]],foreground:true};
});
