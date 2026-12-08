(() => {
  'use strict';
  const A=window.ARCHIVE,grid=document.querySelector('#cards');
  let drag=null,suppressUntil=0;
  const sku=card=>card.querySelector('[data-sku]').dataset.sku;
  function cancel(){
    if(!drag)return;
    clearTimeout(drag.timer);cancelAnimationFrame(drag.frame);
    drag.card.classList.remove('card-dragging');drag.ghost?.remove();
    document.body.classList.remove('sorting-cards');drag=null;
  }
  function begin(){
    if(!drag||!drag.card.isConnected)return cancel();
    drag.active=true;suppressUntil=Date.now()+700;
    const rect=drag.card.getBoundingClientRect();
    drag.dx=drag.x-rect.left;drag.dy=drag.y-rect.top;
    drag.ghost=drag.card.cloneNode(true);drag.ghost.classList.add('card-drag-ghost');
    drag.ghost.setAttribute('aria-hidden','true');drag.ghost.inert=true;
    drag.ghost.style.width=rect.width+'px';drag.ghost.style.height=rect.height+'px';
    document.body.append(drag.ghost);drag.card.classList.add('card-dragging');
    document.body.classList.add('sorting-cards');navigator.vibrate?.(25);
    tick();
  }
  function tick(){
    if(!drag?.active)return;
    const d=drag;
    d.ghost.style.transform=`translate(${d.x-d.dx}px,${d.y-d.dy}px)`;
    const top=Math.max(70,document.querySelector('.workspace-toolbar')?.getBoundingClientRect().bottom||0);
    if(d.y<top+45)window.scrollBy(0,-Math.min(16,(top+45-d.y)/3));
    else if(d.y>innerHeight-65)window.scrollBy(0,Math.min(16,(d.y-innerHeight+65)/3));
    const target=document.elementFromPoint(d.x,d.y)?.closest('#cards .card');
    if(target&&target!==d.card&&A.favorites.has(sku(target))===A.favorites.has(d.sku)){
      const r=target.getBoundingClientRect();
      const after=A.state.view==='list'?d.y>r.top+r.height/2:d.x>r.left+r.width/2;
      grid.insertBefore(d.card,after?target.nextSibling:target);
    }
    d.frame=requestAnimationFrame(tick);
  }
  function start(e,x,y,touch){
    if(drag||A.state.sort!=='source'||A.state.orderBusy||e.target.closest('button,input,a,select,textarea'))return;
    const card=e.target.closest('#cards .card');if(!card)return;
    drag={card,sku:sku(card),x,y,startX:x,startY:y,touch,active:false};
    if(touch)drag.timer=setTimeout(begin,420);
  }
  function move(e,x,y){
    if(!drag)return;
    drag.x=x;drag.y=y;
    if(!drag.active&&Math.hypot(x-drag.startX,y-drag.startY)>8){
      if(drag.touch){cancel();return;}begin();
    }
    if(drag?.active&&e.cancelable)e.preventDefault();
  }
  function finish(cancelled=false){
    if(!drag)return;
    const d=drag;
    if(!d.active){cancel();return;}
    suppressUntil=Date.now()+700;
    const group=[...grid.children].filter(c=>A.favorites.has(sku(c))===A.favorites.has(d.sku));
    const index=group.indexOf(d.card),next=group[index+1],previous=group[index-1];
    cancel();
    // Restore the authoritative view before saving; failed/conflicting saves keep the old order.
    A.render();
    if(!cancelled&&(next||previous))A.moveCard(d.sku,sku(next||previous),!next);
  }
  grid.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&e.button===0)start(e,e.clientX,e.clientY,false);});
  document.addEventListener('pointermove',e=>{if(e.pointerType==='mouse')move(e,e.clientX,e.clientY);});
  document.addEventListener('pointerup',e=>{if(e.pointerType==='mouse')finish();});
  document.addEventListener('pointercancel',e=>{if(e.pointerType==='mouse')finish(true);});
  grid.addEventListener('touchstart',e=>{if(e.touches.length===1)start(e,e.touches[0].clientX,e.touches[0].clientY,true);else finish(true);},{passive:true});
  document.addEventListener('touchmove',e=>{if(e.touches.length!==1)return finish(true);move(e,e.touches[0].clientX,e.touches[0].clientY);},{passive:false});
  document.addEventListener('touchend',()=>finish());
  document.addEventListener('touchcancel',()=>finish(true));
  grid.addEventListener('contextmenu',e=>{if(drag?.touch||A.state.sort==='source'&&e.target.closest('.card-image'))e.preventDefault();});
  grid.addEventListener('dragstart',e=>e.preventDefault());
  grid.addEventListener('click',e=>{if(Date.now()<suppressUntil){e.preventDefault();e.stopImmediatePropagation();}},{capture:true});
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&drag){e.preventDefault();finish(true);return;}
    // A keyboard alternative without adding visible arrow controls.
    if(!e.altKey||!e.target.matches('#cards .card-open')||A.state.sort!=='source')return;
    const delta=['ArrowLeft','ArrowUp'].includes(e.key)?-1:['ArrowRight','ArrowDown'].includes(e.key)?1:0;
    if(!delta)return;e.preventDefault();
    const source=e.target.dataset.sku,group=[...grid.children].filter(c=>A.favorites.has(sku(c))===A.favorites.has(source));
    const neighbor=group[group.indexOf(e.target.closest('.card'))+delta];
    if(neighbor)A.moveCard(source,sku(neighbor),delta>0).then(()=>grid.querySelector(`[data-sku="${CSS.escape(source)}"]`)?.focus({preventScroll:true}));
  });
  window.addEventListener('blur',()=>finish(true));
  window.addEventListener('archive-render',()=>{if(drag)cancel();grid.classList.toggle('can-sort',A.state.sort==='source'&&!A.state.orderBusy);});
  grid.classList.toggle('can-sort',A.state.sort==='source');
})();
