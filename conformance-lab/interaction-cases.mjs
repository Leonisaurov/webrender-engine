// Authored device-input probes; no synthetic guest dispatch or value injection.
const doc=(body,css,script)=>'<!doctype html><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:white}'+css+'</style>'+body+'<script>'+script+'</script>';
const click=(x,y)=>({type:'click',x,y});
const key=key=>({type:'key',key});
const make=(id,html,actions,expected,extra={})=>({id:'input-'+id,spec:'HTML / DOM Events',module:'interaction/input',suite:'local-interaction',kind:'device-input',html,actions,expected,foreground:true,...extra});
const field='<input id="field" type="text" autocomplete="off">';
const fieldCSS='#field{position:absolute;left:20px;top:20px;width:160px;height:30px;box-sizing:border-box}';
export const interactionCases=[
 make('click-bubble',doc('<div id="outer"><div id="target"></div></div>','#outer{position:absolute;left:20px;top:20px;width:120px;height:100px;background:#eee}#target{position:absolute;left:20px;top:20px;width:60px;height:40px;background:#00aa00}',
 "const outer=document.getElementById('outer'),target=document.getElementById('target'),events=[];target.addEventListener('click',e=>{events.push(['target',e.target.id,e.clientX,e.clientY]);target.style.backgroundColor='#0000ff'});outer.addEventListener('click',e=>events.push(['outer',e.target.id,e.clientX,e.clientY]));globalThis.__labInputRead=()=>events;"),
 [click(60,50)],[['target','target',60,50],['outer','target',60,50]],{afterVisual:{samples:[[60,50,[0,0,255,255]],[30,30,[238,238,238,255]],[180,150,[255,255,255,255]]],exact:true}}),
 make('stacking-pointer-events',doc('<div id="base"></div><div id="top"></div>','#base,#top{position:absolute;left:30px;top:30px;width:100px;height:80px}#base{background:green;z-index:1}#top{background:blue;z-index:2}',
 "const base=document.getElementById('base'),topBox=document.getElementById('top'),events=[];base.addEventListener('click',()=>events.push('base'));topBox.addEventListener('click',()=>{events.push('top');topBox.style.pointerEvents='none'});globalThis.__labInputRead=()=>events;"),[click(70,60),click(70,60)],['top','base']),
 make('checkbox-default',doc('<input id="check" type="checkbox">','#check{position:absolute;left:20px;top:20px;margin:0;width:30px;height:30px}',
 "const el=document.getElementById('check'),changes=[];el.addEventListener('change',()=>changes.push(el.checked));globalThis.__labInputRead=()=>[el.checked,changes];"),[click(35,35),click(35,35)],[false,[true,false]]),
 make('text-edit',doc(field,fieldCSS,"const el=document.getElementById('field'),keys=[],values=[];el.addEventListener('keydown',e=>keys.push(e.key));el.addEventListener('input',()=>values.push(el.value));globalThis.__labInputRead=()=>[el.value,keys,values,document.activeElement?.id];"),[click(50,35),key('a'),key('b'),key('Backspace')],['a',['a','b','Backspace'],['a','ab','a'],'field']),
 make('cancel-keydown',doc(field,fieldCSS,"const el=document.getElementById('field'),keys=[],values=[];el.addEventListener('keydown',e=>{keys.push(e.key);if(e.key==='x')e.preventDefault()});el.addEventListener('input',()=>values.push(el.value));globalThis.__labInputRead=()=>[el.value,keys,values];"),[click(50,35),key('x'),key('y')],['y',['x','y'],['y']])
];
