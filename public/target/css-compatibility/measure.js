(function(){
 var props=['box-sizing','font-size','font-style','font-weight','font-family','font-stretch','line-height','font-variant-numeric','width','height','color','background-color','background-image','background-position','background-size','margin-top','padding-top','border-top-width','border-top-style','border-image-source','--Size','--size','--lab-length','--a','--b'];
 var ids=['narrow-control','wide-control','stretch-condensed','stretch-expanded','stretch-calc','stretch-49','stretch-200','stretch-infinity','font-order','font-slash','font-reset','font-negative','lh-percent','lh-number','lh-calc','lh-child-parent','lh-child','calc-width','variable-width','invalid-width','var-case','var-cycle','var-color','registered-parent','registered-child','registered-frac','input-box','input-default','input-invalid-type','input-text','input-email','input-password','input-textarea','input-search','margin-recovery','padding-negative','border-recovery','border-image-reset','bg-positive','bg-invalid','pos-0','pos-1','pos-2','pos-3','pos-4','pos-5','pos-6','pos-7'];
 window.cssLabMeasure=function(){
  var values={},support={};
  ids.forEach(function(id){var el=document.getElementById(id),style=getComputedStyle(el),rect=el.getBoundingClientRect(),record={};props.forEach(function(prop){record[prop]=style.getPropertyValue(prop);});values[id]={style:record,rect:{x:rect.x,y:rect.y,width:rect.width,height:rect.height}};});
  [
    ['font-stretch','-0.1%'],['font-stretch','201%'],['font-stretch','calc(100% - 25%)'],['font-stretch','calc(50% / 50%)'],['font-stretch','calc(1px + 1px)'],['font-stretch','calc(100% / 0)'],
    ['font','700 italic 16px serif'],['font','16px / 1.5 serif'],['font','16px/-1 serif'],['font','calc(1px + 1) serif'],['width','invalid'],
    ['margin','1px 2px 3px 4px 5px'],['padding','-2px'],['border','2px definitely-not-a-color'],['background','linear-gradient(red,red) nonsense'],['background-position','left 10px bottom'],['object-position','left 10px bottom'],['perspective-origin','left 10px bottom'],['mask-position','left 10px bottom']
  ].forEach(function(pair){support[pair.join(': ')]=CSS.supports(pair[0],pair[1]);});
  return {values:values,support:support};
 };
 var button=document.getElementById('measure-button');if(button)button.addEventListener('click',function(){document.getElementById('live-report').textContent=JSON.stringify(window.cssLabMeasure(),null,2);});
})();
