(() => {
  'use strict';
  if(!document.querySelector('meta[name="archive-shared"]'))return;
  let archive,revision=-1,socket,retryTimer,pollTimer,refreshJob,saving=0,loaded=false;
  const backend=['localhost','127.0.0.1'].includes(location.hostname)?null:document.querySelector('meta[name="archive-api"]')?.content;
  const base=backend?new URL(backend).origin:location.origin;
  const API=base+'/api/',uploads=new Map();
  const displaySrc=src=>base!==location.origin&&/^\/media\/[a-f0-9]{64}$/.test(src)?base+src:src;
  const storedSrc=src=>{try{const u=new URL(src,base);if(u.origin===base&&/^\/media\/[a-f0-9]{64}$/.test(u.pathname))return u.pathname;}catch{}return src;};
  function status(message,failed=false){const el=document.querySelector('#cloud-banner');if(el){el.textContent=message;el.classList.toggle('failed',failed);}}
  async function request(path,options={}){
    let response;
    try{response=await fetch(API+path,{...options,cache:'no-store',signal:AbortSignal.timeout(120000)});}catch{throw Error('网络未连接，尚未保存到共享资料库。请恢复网络后重试。');}
    const value=await response.json();if(!response.ok)throw Error(value.error||'共享资料库暂时不可用');return value;
  }
  function apply(snapshot){
    if(snapshot.revision<revision)return;
    for(const p of snapshot.products){p.images=p.images.map(displaySrc);for(const v of p.variants)v.images=v.images.map(displaySrc);}
    const A=archive,oldCurrent=A.state.current?.id;
    revision=snapshot.revision;loaded=true;A.data.products=snapshot.products;A.data.modifiedAt=snapshot.modifiedAt;
    for(const sku of A.favorites)if(!snapshot.products.some(p=>p.sku===sku))A.favorites.delete(sku);
    A.saveFavorites();A.reindex();A.render();
    if(oldCurrent){const current=snapshot.products.find(p=>p.id===oldCurrent);if(current){A.state.imageIndex=Math.min(A.state.imageIndex,current.images.length-1);A.openDetail(current.sku);}else{for(const id of ['detail','image-viewer'])document.querySelector('#'+id)?.close();A.state.current=null;}}
    status('共享资料库 · 所有人使用同一套资料 · 已连接');
  }
  async function refresh(){
    if(saving)return;
    if(refreshJob)return refreshJob;
    refreshJob=request('catalog').then(apply).catch(e=>status(e.message,true)).finally(()=>refreshJob=null);
    return refreshJob;
  }
  function connect(){
    if(socket&&[WebSocket.CONNECTING,WebSocket.OPEN].includes(socket.readyState))return;
    clearTimeout(retryTimer);
    socket=new WebSocket(base.replace(/^http/,'ws')+'/api/events');
    socket.onmessage=event=>{
      if(event.data==='pong')return;
      try{const message=JSON.parse(event.data);if((message.type==='changed'||message.type==='hello')&&message.revision!==revision)refresh();}catch{}
    };
    socket.onopen=()=>{status('共享资料库 · 所有人使用同一套资料 · 已连接');refresh();};
    socket.onerror=()=>status('同步连接中断，正在重连；上传和保存需要联网。',true);
    socket.onclose=()=>{status('同步连接中断，正在重连；上传和保存需要联网。',true);retryTimer=setTimeout(connect,3000);};
    if(!pollTimer)pollTimer=setInterval(()=>{if(document.visibilityState==='visible')refresh();},30000);
  }
  async function upload(src){
    src=storedSrc(src);
    if(/^\/media\/[a-f0-9]{64}$/.test(src))return src;
    if(!src.startsWith('data:image/'))throw Error('图片来源不正确，请重新上传');
    if(!uploads.has(src)){
      const job=(async()=>{const image=await fetch(src).then(r=>r.blob());return(await request('images',{method:'POST',headers:{'Content-Type':image.type},body:image})).src;})();
      uploads.set(src,job);job.catch(()=>uploads.delete(src));
    }
    return uploads.get(src);
  }
  async function persistMany(products){
    if(!loaded)throw Error('共享资料尚未加载，请联网并刷新后再保存');
    saving++;status('正在上传原图并保存到共享资料库…');
    const toSave=[];
    try{
      for(const p of products){
        const value=JSON.parse(JSON.stringify(p)),mapped=new Map();
        for(const src of [...new Set(value.images)])mapped.set(src,await upload(src));
        value.images=value.images.map(src=>mapped.get(src));
        for(const variant of value.variants)variant.images=variant.images.map(src=>mapped.get(src)).filter(Boolean);
        toSave.push(value);
      }
      const snapshot=await request('commit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({upserts:toSave,deletes:[]})});
      apply(snapshot);
      for(const p of products){const saved=snapshot.products.find(s=>s.id===p.id);Object.assign(p,saved);}
      return true;
    }catch(error){status(error.message,true);throw error;}
    finally{saving--;uploads.clear();queueMicrotask(refresh);}
  }
  async function remove(product){
    if(!loaded)throw Error('共享资料尚未加载，请联网并刷新后再删除');
    saving++;
    try{
      const snapshot=await request('commit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({upserts:[],deletes:[{id:product.id,revision:product.revision}]})});
      apply(snapshot);return true;
    }catch(error){status(error.message,true);throw error;}
    finally{saving--;queueMicrotask(refresh);}
  }
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){connect();refresh();}});
  window.addEventListener('online',()=>{connect();refresh();});
  window.ARCHIVE_SHARED={
    async load(A){archive=A;try{apply(await request('catalog'));}catch(e){status(e.message,true);}},
    connect,persistMany,remove,
    async persistCatalog(){throw Error('请使用卡片上的删除按钮修改共享资料库');}
  };
})();
