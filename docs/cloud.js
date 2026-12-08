(() => {
  'use strict';
  if(!document.querySelector('meta[name="archive-shared"]'))return;
  let archive,revision=-1,socket,retryTimer,pollTimer,refreshJob,saving=0,loaded=false,connection='loading';
  const backend=location.hostname==='xie1106.github.io'?document.querySelector('meta[name="archive-api"]')?.content:null;
  const origins=backend?backend.split(',').map(url=>new URL(url.trim()).origin):[location.origin];
  let base=origins[0];
  const uploads=new Map();
  const displaySrc=src=>base!==location.origin&&/^\/media\/[a-f0-9]{64}$/.test(src)?base+src:src;
  const storedSrc=src=>{try{const u=new URL(src,base);if(origins.includes(u.origin)&&/^\/media\/[a-f0-9]{64}$/.test(u.pathname))return u.pathname;}catch{}return src;};
  function status(message,failed=false){const el=document.querySelector('#cloud-banner');if(el){const label=el.querySelector('#cloud-message');if(label)label.textContent=message;else el.textContent=message;el.classList.toggle('failed',failed);}}
  function state(value){connection=value;if(archive){archive.state.sharedStatus=value;archive.render();}document.querySelector('#cards')?.setAttribute('aria-busy',String(value==='loading'));}
  async function fetchJSON(origin,path,options={},timeout=15000){
    const controller=new AbortController();let timer;
    try{
      return await Promise.race([(async()=>{
        const response=await fetch(origin+'/api/'+path,{...options,cache:'no-store',signal:controller.signal});
        const value=await response.json();if(!response.ok)throw Error(value.error||'共享资料库暂时不可用');return value;
      })(),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('共享资料连接超时，请点击重试。'));},timeout);})]);
    }catch(error){if(error.name==='TypeError'||error.name==='AbortError')throw Error('无法连接共享资料，请点击重试，或在系统浏览器中打开。');throw error;}
    finally{clearTimeout(timer);}
  }
  function request(path,options={}){return fetchJSON(base,path,options,options.method?120000:10000);}
  function discover(){
    // Both addresses reach the same database; only the successful connection is used.
    return new Promise((resolve,reject)=>{
      let pending=origins.length,lastError;
      for(const origin of origins)fetchJSON(origin,'catalog',{},10000).then(snapshot=>{
        if(!Array.isArray(snapshot.products)||!Number.isInteger(snapshot.revision))throw Error('共享资料响应异常，请重试。');
        resolve({origin,snapshot});
      }).catch(error=>{lastError=error;if(!--pending)reject(lastError);});
    });
  }
  function apply(snapshot){
    if(snapshot.revision<revision)return;
    for(const p of snapshot.products){p.images=p.images.map(displaySrc);for(const v of p.variants)v.images=v.images.map(displaySrc);}
    const A=archive,oldCurrent=A.state.current?.id;
    revision=snapshot.revision;loaded=true;connection='ready';A.state.sharedStatus='ready';A.data.products=snapshot.products;A.data.modifiedAt=snapshot.modifiedAt;
    for(const sku of A.favorites)if(!snapshot.products.some(p=>p.sku===sku))A.favorites.delete(sku);
    A.saveFavorites();A.reindex();A.render();
    if(oldCurrent){const current=snapshot.products.find(p=>p.id===oldCurrent);if(current){A.state.imageIndex=Math.min(A.state.imageIndex,current.images.length-1);A.openDetail(current.sku);}else{for(const id of ['detail','image-viewer'])document.querySelector('#'+id)?.close();A.state.current=null;}}
    status('共享资料库 · 所有人使用同一套资料 · 已连接');
    document.querySelector('#cards')?.setAttribute('aria-busy','false');
  }
  async function refresh(){
    if(saving)return;
    if(refreshJob)return refreshJob;
    if(!loaded){state('loading');status('正在连接共享资料库…');}
    refreshJob=(loaded?request('catalog').then(snapshot=>({origin:base,snapshot})).catch(discover):discover()).then(({origin,snapshot})=>{
      const changed=base!==origin;base=origin;apply(snapshot);
      if(changed&&socket){socket.onclose=null;socket.close();socket=null;connect();}
    }).catch(e=>{state('error');status(e.message,true);}).finally(()=>refreshJob=null);
    return refreshJob;
  }
  function connect(){
    if(socket&&[WebSocket.CONNECTING,WebSocket.OPEN].includes(socket.readyState))return;
    clearTimeout(retryTimer);
    if(!loaded)return;
    try{socket=new WebSocket(base.replace(/^http/,'ws')+'/api/events');}catch{status('资料已加载；实时连接不可用，正在定时同步。');return;}
    socket.onmessage=event=>{
      if(event.data==='pong')return;
      try{const message=JSON.parse(event.data);if((message.type==='changed'||message.type==='hello')&&message.revision!==revision)refresh();}catch{}
    };
    socket.onopen=()=>{if(connection==='ready')status('共享资料库 · 所有人使用同一套资料 · 已连接');refresh();};
    socket.onerror=()=>{if(connection==='ready')status('资料已加载；实时连接重连中，正在定时同步。');};
    socket.onclose=()=>{if(connection==='ready')status('资料已加载；实时连接重连中，正在定时同步。');retryTimer=setTimeout(connect,5000);};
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
    async load(A){archive=A;if(!pollTimer)pollTimer=setInterval(()=>{if(document.visibilityState==='visible'){refresh().then(connect);}},15000);document.querySelector('#cloud-retry')?.addEventListener('click',()=>refresh().then(connect));await refresh();},
    connect,persistMany,remove,
    async persistCatalog(){throw Error('请使用卡片上的删除按钮修改共享资料库');}
  };
})();
