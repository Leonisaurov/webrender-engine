(function(){
 var form=document.getElementById('lab-search');if(!form||typeof fetch!=='function')return;
 form.removeAttribute('hidden');
 var cached=null,seq=0;
 form.addEventListener('submit',function(event){
  event.preventDefault();var value=document.getElementById('lab-query').value.trim().toLowerCase(),id=++seq;
  var list=document.getElementById('lab-search-results'),status=document.getElementById('lab-search-status');list.textContent='';if(!value){status.textContent='Escribe un nombre.';return;}
  status.textContent='Buscando…';if(!cached)cached=fetch('search-index.json').then(function(response){if(!response.ok)throw Error('índice no disponible');return response.json();});
  cached.then(function(items){if(seq!==id)return;var found=items.filter(function(item){return (item.name+' '+item.category).toLowerCase().indexOf(value)>=0;});found.slice(0,30).forEach(function(item){var li=document.createElement('li'),a=document.createElement('a');a.href=item.href;a.textContent=item.name+' · '+item.category;li.appendChild(a);list.appendChild(li);});status.textContent=found.length+' coincidencias; '+Math.min(30,found.length)+' visibles.';}).catch(function(){if(seq===id){status.textContent='No se pudo abrir el índice. Usa las categorías.';cached=null;}});
 });
})();
