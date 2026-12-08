(() => {
  'use strict';
  const data = window.CATALOG;
  const $ = (selector) => document.querySelector(selector);
  const icon = (name) => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const updateDate = value => {
    const date=new Date(value);
    return value&&Number.isFinite(date.getTime())?new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(date):'未记录';
  };
  const normalize = (value) => String(value).normalize('NFKC').toLowerCase().replace(/[\s\-_]+/g, '');
  const storageKey = 'subcrew-archive-favorites-v1';
  const knownSkus = new Set(data.products.map(p => p.sku));
  let favorites = new Set();
  try { const saved = JSON.parse(localStorage.getItem(storageKey) || '[]'); if (Array.isArray(saved)) favorites = new Set(saved.filter(sku => window.ARCHIVE_SHARED || knownSkus.has(sku))); } catch (_) { /* Browsing works without storage. */ }
  const state = { query:'', category:'', favoritesOnly:false, sort:'source', view:'grid', current:null, imageIndex:0 };
  const searchIndex = new Map(data.products.map(p => [p.sku, normalize([p.sku, p.brand, ...p.categories, ...p.tags, ...p.orders].join(' '))]));
  const categories = [...new Set(data.products.flatMap(p => p.categories))].map(name => ({ name, count:data.products.filter(p => p.categories.includes(name)).length }));
  let toastTimer;
  let lastOpener;
  const toast = (message) => { $('#toast').textContent = message; $('#toast').classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 2400); };
  function saveFavorites() {
    try { localStorage.setItem(storageKey, JSON.stringify([...favorites])); }
    catch (_) { toast('浏览器无法保存收藏；本次浏览仍可使用'); }
  }
  function toggleFavorite(sku) {
    if (favorites.has(sku)) favorites.delete(sku); else favorites.add(sku);
    saveFavorites();
    render();
    updateDetailFavorite();
  }
  function categoryButton(name, count, mobile=false) {
    const active = state.category === name && !state.favoritesOnly;
    return `<button type="button" data-category="${escape(name)}" class="${active ? 'active' : ''}" aria-pressed="${active}">${escape(name || '全部')}${mobile ? '' : `<b>${count}</b>`}</button>`;
  }
  function renderNavigation() {
    $('#categories').innerHTML = categories.map(c => categoryButton(c.name,c.count)).join('');
    $('#mobile-categories').innerHTML = categoryButton('', data.styleCount, true) + categories.map(c => categoryButton(c.name,c.count,true)).join('');
    $('#all-styles').classList.toggle('active', !state.category && !state.favoritesOnly);
    $('#all-styles').setAttribute('aria-pressed', String(!state.category && !state.favoritesOnly));
    $('#top-favorites').classList.toggle('selected', state.favoritesOnly);
    $('#top-favorites').setAttribute('aria-pressed', String(state.favoritesOnly));
    $('#favorite-count').textContent = favorites.size;
  }
  function filteredProducts() {
    let products = data.products.filter(p => (!state.category || p.categories.includes(state.category)) && (!state.favoritesOnly || favorites.has(p.sku)) && (!state.query.trim() || state.query.trim().split(/[,，;；\n]+/).some(term => term.trim() && searchIndex.get(p.sku).includes(normalize(term)))));
    if (state.sort === 'asc') products.sort((a,b) => a.sku.localeCompare(b.sku, undefined, {numeric:true}));
    if (state.sort === 'desc') products.sort((a,b) => b.sku.localeCompare(a.sku, undefined, {numeric:true}));
    if (state.sort === 'images') products.sort((a,b) => b.images.length - a.images.length);
    products.sort((a,b)=>Number(favorites.has(b.sku))-Number(favorites.has(a.sku)));
    return products;
  }
  function moveTargets(sku){
    if(state.sort!=='source'||state.orderBusy)return {};
    const products=filteredProducts().filter(p=>favorites.has(p.sku)===favorites.has(sku)),index=products.findIndex(p=>p.sku===sku);
    return index<0?{}:{up:products[index-1],down:products[index+1]};
  }
  async function moveCard(sku,direction){
    const neighbor=moveTargets(sku)[direction],product=data.products.find(p=>p.sku===sku);if(!neighbor||!product)return;
    const order=data.products.filter(p=>p.id!==product.id),target=order.findIndex(p=>p.id===neighbor.id);
    order.splice(target+(direction==='down'?1:0),0,product);
    state.orderBusy=true;render();
    try{
      if(window.ARCHIVE_SHARED)await window.ARCHIVE_SHARED.reorder(order.map(p=>p.id));
      else{await window.ARCHIVE.editTools.persistCatalog(order);data.products=order;}
      toast(window.ARCHIVE_SHARED?'顺序已保存；其他设备点击“同步资料”更新':'顺序已保存');
    }catch(error){toast(error.message||'顺序保存失败，请重试');}
    finally{state.orderBusy=false;render();}
  }
  function render() {
    $('#all-count').textContent = data.products.length;
    $('#stat-styles').textContent = data.products.length;
    $('#stat-images').textContent = data.products.filter(p => p.images.length > 0).length;
    renderNavigation();
    const products = filteredProducts();
    const title = state.favoritesOnly ? '我的收藏' : (state.category || '全部款式');
    $('#view-title').textContent = title;
    $('#result-count').textContent = `${products.length} 个款式`;
    $('#clear-search').hidden = !state.query;
    const filters = [];
    if (state.query.trim()) filters.push(`<button class="filter-pill" data-clear="query">搜索：${escape(state.query)} ${icon('close')}</button>`);
    if (state.category) filters.push(`<button class="filter-pill" data-clear="category">${escape(state.category)} ${icon('close')}</button>`);
    if (state.favoritesOnly) filters.push(`<button class="filter-pill" data-clear="favoritesOnly">我的收藏 ${icon('close')}</button>`);
    $('#active-filters').hidden = !filters.length;
    $('#active-filters').innerHTML = filters.join('') + (filters.length > 1 ? '<button class="reset-filters" data-clear="all">清除筛选</button>' : '');
    $('#cards').className = `cards${state.view === 'list' ? ' list' : ''}`;
    $('#cards').innerHTML = products.map((p,i) => `<article class="card"><div class="card-open" role="button" tabindex="0" data-sku="${escape(p.sku)}" aria-label="查看 ${escape(p.sku)}，${p.images.length} 张图片"><div class="card-image"><img src="${escape(p.images[0])}" alt="${escape(p.sku)} ${escape(p.categories.join('、'))}" loading="${i < 8 ? 'eager' : 'lazy'}" decoding="async" width="300" height="300">${p.images.length > 1 ? `<span class="image-count">${icon('copy')}${p.images.length} 张图片</span>` : ''}</div><div class="card-info"><div class="card-meta"><span class="category-tag">${escape(p.categories.join(' / ') || '未分类')}</span><span class="brand-name">${escape(p.brand)}</span></div><h3 class="card-sku"><button type="button" class="card-copy" data-copy-value="${escape(p.sku)}" data-copy-label="款号" title="点击复制款号" aria-label="复制款号 ${escape(p.sku)}">${escape(p.sku)}</button></h3><div class="card-orders"><span>版单号</span><div>${p.orders.length?p.orders.map(order=>`<button type="button" class="card-copy" data-copy-value="${escape(order)}" data-copy-label="版单号" title="点击复制版单号" aria-label="复制版单号 ${escape(order)}">${escape(order)}</button>`).join(''):'<span class="no-order">未填写</span>'}</div></div><div class="card-orders card-updated"><span>更新日期</span><div><time>${updateDate(p.updatedAt)}</time></div></div><div class="card-bottom"><span class="tag-label ${p.tags.length ? '' : 'no-tag'}">${escape(p.tags.join(' · ') || '暂无商品标签')}</span>${icon('arrow')}</div></div></div><button class="favorite-button ${favorites.has(p.sku) ? 'saved' : ''}" data-favorite="${escape(p.sku)}" aria-label="${favorites.has(p.sku) ? '取消收藏' : '收藏'} ${escape(p.sku)}" aria-pressed="${favorites.has(p.sku)}">${icon('heart')}</button></article>`).join('');
    $('#empty').hidden = products.length !== 0;
    $('#empty h3').textContent = state.favoritesOnly && !favorites.size ? '还没有收藏的款式' : '没有找到匹配的款式';
    $('#empty p').textContent = state.favoritesOnly && !favorites.size ? '点击卡片右上角的爱心，把常用款式留在这里。' : '试试部分款号，或清除分类与搜索条件。';
    if(window.ARCHIVE_SHARED&&!data.products.length){
      const loading=!state.sharedStatus||state.sharedStatus==='loading',failed=state.sharedStatus==='error';
      $('#empty h3').textContent=loading?'正在加载共享资料':failed?'共享资料暂时未能加载':'共享资料库还没有卡片';
      $('#empty p').textContent=loading?'正在获取大家共用的卡片和原图，请稍候。':failed?'请检查网络，然后点击“同步资料”重新加载。':'可以点击顶部上传按钮批量导入图片。';
      $('#stat-styles').textContent=$('#stat-images').textContent=loading||failed?'—':'0';
    }
    $('#library-end').textContent = products.length ? `已显示全部 ${products.length} 个款式` : '';
    $('#library-end').hidden = !products.length;
    $('#grid-view').classList.toggle('selected', state.view === 'grid');
    $('#list-view').classList.toggle('selected', state.view === 'list');
    $('#grid-view').setAttribute('aria-pressed', String(state.view === 'grid'));
    $('#list-view').setAttribute('aria-pressed', String(state.view === 'list'));
    window.dispatchEvent(new CustomEvent('archive-render'));
  }
  function reset() { state.query=''; state.category=''; state.favoritesOnly=false; $('#search').value=''; render(); }
  function chooseCategory(category) { state.category=category; state.favoritesOnly=false; render(); }
  $('#all-count').textContent = data.styleCount;
  $('#stat-styles').textContent = data.styleCount;
  $('#stat-images').textContent = data.products.filter(p => p.images.length > 0).length;
  $('#search').addEventListener('input', e => {state.query=e.target.value; render();});
  $('#clear-search').addEventListener('click', () => {state.query=''; $('#search').value=''; render(); $('#search').focus();});
  $('#sort').addEventListener('change', e => {state.sort=e.target.value; render();});
  $('#reset').addEventListener('click', reset);
  $('#all-styles').addEventListener('click', () => chooseCategory(''));
  $('#top-favorites').addEventListener('click', () => {state.favoritesOnly=!state.favoritesOnly; state.category=''; render();});
  for (const selector of ['#categories','#mobile-categories']) $(selector).addEventListener('click', e => { const button=e.target.closest('[data-category]'); if(button) chooseCategory(button.dataset.category); });
  $('#active-filters').addEventListener('click', e => {const button=e.target.closest('[data-clear]'); if(!button)return; const key=button.dataset.clear;if(key==='all')return reset();state[key]=key==='favoritesOnly'?false:'';$('#search').value=state.query;render();});
  $('#grid-view').addEventListener('click', () => {state.view='grid'; render();});
  $('#list-view').addEventListener('click', () => {state.view='list'; render();});
  $('#cards').addEventListener('click', e => {
    const move=e.target.closest('[data-move-sku]');
    if(move){e.preventDefault();e.stopPropagation();moveCard(move.dataset.moveSku,move.dataset.direction);return;}
    const copyButton=e.target.closest('[data-copy-value]');
    if(copyButton){e.preventDefault();e.stopPropagation();copy(copyButton.dataset.copyValue,copyButton.dataset.copyLabel+'已复制');return;}
    const favorite = e.target.closest('[data-favorite]');
    if(favorite) {const sku=favorite.dataset.favorite;toggleFavorite(sku);document.querySelector(`[data-favorite="${CSS.escape(sku)}"]`)?.focus({preventScroll:true});return;}
    const card=e.target.closest('[data-sku]');
    if(card){
      openDetail(card.dataset.sku,card);
      if(matchMedia('(pointer: coarse)').matches||matchMedia('(max-width: 680px)').matches){
        state.viewerOnly=true;
        window.dispatchEvent(new CustomEvent('archive-card-image'));
      }
    }
  });
  $('#cards').addEventListener('keydown',e=>{
    if(e.target.matches('.card-open')&&(e.key==='Enter'||e.key===' ')){e.preventDefault();e.target.click();}
  });
  function setHash(sku) {
    try {const url=new URL(location.href);url.hash=sku ? 'style='+encodeURIComponent(sku) : '';history.replaceState(null,'',url);} catch (_) { /* file preview may restrict history. */ }
  }
  function openDetail(sku, opener=null) {
    const product=data.products.find(p=>p.sku===sku);if(!product)return;
    state.current=product;state.imageIndex=0;lastOpener=opener;
    $('#detail-sku').textContent=product.sku;
    $('#detail-category').innerHTML=product.categories.map(c=>`<span>${escape(c)}</span>`).join('');
    $('#detail-fields').innerHTML=[['品牌',product.brand],['款号',product.sku],['商品标签',product.tags.join('\n')||'原表未填写'],['版单号',product.orders.join('\n')||'原表未填写'],['图片',`${product.images.length} 张`]].map(([name,value])=>`<dt>${name}</dt><dd>${escape(value)}</dd>`).join('');
    const variants=product.variants;
    $('#variant-details').innerHTML=variants.length>1 ? `<details><summary>查看 ${variants.length} 组原始资料对应关系</summary>${variants.map((v,i)=>`<div class="variant"><strong>资料 ${i+1}</strong> · ${escape(v.category||'未分类')}<br>标签：${escape(v.tags||'未填写')}<br>版单号：${escape(v.order||'未填写')}<br>对应图片：${v.images.map(src=>product.images.indexOf(src)+1).join('、')||'无'}</div>`).join('')}</details>`:'';
    updateImage();updateDetailFavorite();
    if(!$('#detail').open) $('#detail').showModal();
    document.body.classList.add('modal-open');setHash(sku);
  }
  function updateDetailFavorite() {
    if(!state.current)return;
    const saved=favorites.has(state.current.sku);
    $('#detail-favorite').classList.toggle('saved',saved);
    $('#detail-favorite').setAttribute('aria-pressed',String(saved));
    $('#detail-favorite span').textContent=saved?'已收藏 · 点击取消':'收藏款式';
  }
  function updateImage() {
    const p=state.current;if(!p)return;
    const src=p.images[state.imageIndex];
    $('#detail-image').src=src;
    $('#detail-image').alt=`${p.sku} 图片 ${state.imageIndex+1}`;
    $('#image-counter').textContent=`${state.imageIndex+1} / ${p.images.length}`;
    $('#prev-image').hidden=$('#next-image').hidden=p.images.length<2;
    $('#thumbnails').hidden=p.images.length<2;
    $('#thumbnails').innerHTML=p.images.map((s,i)=>`<button data-image="${i}" class="${i===state.imageIndex?'active':''}" aria-label="查看第 ${i+1} 张图片" aria-pressed="${i===state.imageIndex}"><img src="${escape(s)}" alt="${escape(p.sku)} 缩略图 ${i+1}" width="50" height="50"></button>`).join('');
    $('#download-image').href=src;
    const extension=src.startsWith('data:') ? ({'image/png':'png','image/webp':'webp','image/jpeg':'jpeg'}[src.slice(5,src.indexOf(';'))]||'jpg') : src.split('.').pop().split('?')[0];
    $('#download-image').download=`${p.sku}-${state.imageIndex+1}.${extension}`;
    window.dispatchEvent(new CustomEvent('archive-image-change'));
  }
  function cycleImage(delta) { if(!state.current)return;state.imageIndex=(state.imageIndex+delta+state.current.images.length)%state.current.images.length;updateImage(); }
  $('#prev-image').addEventListener('click',()=>cycleImage(-1));
  $('#next-image').addEventListener('click',()=>cycleImage(1));
  $('#thumbnails').addEventListener('click',e=>{const button=e.target.closest('[data-image]');if(button){state.imageIndex=Number(button.dataset.image);updateImage();$('#thumbnails').querySelector(`[data-image="${state.imageIndex}"]`)?.focus({preventScroll:true});}});
  $('#detail-favorite').addEventListener('click',()=>toggleFavorite(state.current.sku));
  $('#close-detail').addEventListener('click',()=>$('#detail').close());
  $('#detail').addEventListener('click',e=>{if(e.target!==$('#detail'))return;const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close();});
  $('#detail').addEventListener('close',()=>{document.body.classList.remove('modal-open');state.current=null;setHash('');if(lastOpener?.isConnected)lastOpener.focus({preventScroll:true});else $('#search').focus({preventScroll:true});});
  async function copy(value,message) {
    try {if(navigator.clipboard&&window.isSecureContext) await navigator.clipboard.writeText(value);else{const field=document.createElement('textarea');field.value=value;field.style.cssText='position:fixed;opacity:0';($('#detail').open?$('#detail'):document.body).appendChild(field);field.select();const ok=document.execCommand('copy');field.remove();if(!ok)throw new Error('copy');}toast(message);}catch(_){toast('复制未成功，请长按文字手动复制');}
  }
  $('#copy-sku').addEventListener('click',()=>copy(state.current.sku,'款号已复制'));
  $('#copy-link').addEventListener('click',()=>{if(location.protocol==='file:')return toast('网站发布后即可分享款式链接');copy(location.href,'款式链接已复制');});
  document.addEventListener('keydown',e=>{
    if(document.querySelector('#editor[open],#image-viewer[open],#batch-dialog[open],#delete-dialog[open]'))return;
    if($('#detail').open){if(e.key==='ArrowRight'){e.preventDefault();cycleImage(1);}if(e.key==='ArrowLeft'){e.preventDefault();cycleImage(-1);}return;}
    if(e.key==='/'&&!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName)&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();$('#search').focus();}
  });
  function readHash(){if(location.hash.startsWith('#style=')){try{const sku=decodeURIComponent(location.hash.slice(7));if(knownSkus.has(sku))openDetail(sku);}catch(_){}}else if($('#detail').open)$('#detail').close();}
  window.addEventListener('hashchange',readHash);
  window.addEventListener('storage',e=>{if(e.key!==storageKey)return;try{const saved=JSON.parse(e.newValue||'[]');favorites.clear();if(Array.isArray(saved))for(const sku of saved)if(knownSkus.has(sku))favorites.add(sku);render();updateDetailFavorite();}catch(_){}});
  function reindex() {
    knownSkus.clear();searchIndex.clear();categories.splice(0);
    for(const p of data.products){knownSkus.add(p.sku);searchIndex.set(p.sku,normalize([p.sku,p.brand,...p.categories,...p.tags,...p.orders].join(' ')));}
    for(const name of new Set(data.products.flatMap(p=>p.categories)))categories.push({name,count:data.products.filter(p=>p.categories.includes(name)).length});
    data.styleCount=data.products.length;data.imageCount=new Set(data.products.flatMap(p=>p.images)).size;
  }
  window.ARCHIVE={data,state,render,reindex,openDetail,toast,cycleImage,favorites,saveFavorites,moveTargets,moveCard};
  render();readHash();
})();
