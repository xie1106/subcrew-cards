(() => {
  'use strict';
  const A=window.ARCHIVE,$=s=>document.querySelector(s);
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const clone=v=>JSON.parse(JSON.stringify(v));
  const lines=v=>[...new Set(String(v).split(/[\r\n]+/).map(s=>s.trim()).filter(Boolean))];
  const normalizeSku=v=>String(v).normalize('NFKC').trim().toUpperCase();
  const skuKey=v=>normalizeSku(v).replace(/[\s_-]+/g,'');
  const skuStem=v=>skuKey(v).replace(/^(SUB\d{3,7}[SW])\d{2}$/,'$1');
  function findExisting(sku,orders=[],exclude=null){
    const others=A.data.products.filter(p=>p.id!==exclude),key=skuKey(sku);
    const exact=others.find(p=>skuKey(p.sku)===key);if(exact)return exact;
    const orderKeys=new Set(orders.map(skuKey));
    const matches=others.filter(p=>skuStem(p.sku)===skuStem(sku)&&p.orders.some(order=>orderKeys.has(skuKey(order))));
    return matches.length===1?matches[0]:null;
  }
  function confirmOverwrite(skus){
    if(!skus.length)return Promise.resolve(true);
    const dialog=$('#overwrite-dialog');$('#overwrite-list').textContent=skus.join('、');
    $('#overwrite-count').textContent=`发现 ${skus.length} 个已有款号，是否覆盖更新？`;
    return new Promise(resolve=>{dialog.addEventListener('close',()=>resolve(dialog.returnValue==='confirm'),{once:true});dialog.returnValue='cancel';dialog.showModal();});
  }
  const tagOptions=['1个膜','2个膜','3个膜','4个膜','车1标','车2标','车3标','车4标'];
  const splitTags=v=>[...new Set((Array.isArray(v)?v.join(','):String(v||'')).split(/[,，、;；\r\n]+/).map(s=>s.trim()).filter(Boolean))];
  function tagChoices(values){const selected=splitTags(values),options=[...new Set([...tagOptions,...selected])];return options.map(t=>`<label><input type="checkbox" data-tag-choice value="${esc(t)}" ${selected.includes(t)?'checked':''}><span>${esc(t)}</span></label>`).join('');}
  const readTags=el=>[...el.querySelectorAll('[data-tag-choice]:checked')].map(input=>input.value);
  const baseTemplate=document.documentElement.cloneNode(true);
  for(const s of ['#cards','#categories','#mobile-categories','#thumbnails','#active-filters','#detail-sku','#detail-category','#detail-fields','#variant-details','#edit-images','#edit-variants','#ocr-candidates','#batch-rows','#catalog-data']){const el=baseTemplate.querySelector(s);if(el)el.innerHTML='';}
  for(const image of baseTemplate.querySelectorAll('#detail-image,#viewer-image'))image.removeAttribute('src');
  A.data.products.forEach(p=>{p.id=p.id||p.sku;});
  let db=null,draft=null,replaceKey=null,editorEpoch=0,ocrQueue=Promise.resolve(),saveBusy=false,uploadsPending=0,originalDraft=null,lastAutomaticSku='',skuTouched=false,ordersTouched=false;
  const ready=(window.ARCHIVE_SHARED?window.ARCHIVE_SHARED.load(A):new Promise(resolve=>{
    try{
      const request=indexedDB.open('subcrew-archive-edits-v1',2);
      request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('products'))request.result.createObjectStore('products',{keyPath:'id'});if(!request.result.objectStoreNames.contains('catalog'))request.result.createObjectStore('catalog');};
      request.onerror=()=>resolve();request.onblocked=()=>resolve();
      request.onsuccess=()=>{
        db=request.result;
        const transaction=db.transaction(['products','catalog'],'readonly');
        const get=transaction.objectStore('products').getAll();const snapshot=transaction.objectStore('catalog').get('current');
        transaction.onerror=()=>resolve();
        transaction.oncomplete=()=>{
          if(snapshot.result&&(snapshot.result.updatedAt||0)>(A.data.modifiedAt||0)){
            A.data.products=snapshot.result.products;A.data.modifiedAt=snapshot.result.updatedAt;resolve();return;
          }
          for(const p of get.result||[]){
            const i=A.data.products.findIndex(existing=>existing.id===p.id);
            if(i<0){if(!A.data.products.some(existing=>existing.sku===p.sku))A.data.products.push(p);}
            else if((p.updatedAt||0)>(A.data.products[i].updatedAt||0))A.data.products[i]=p;
          }
          resolve();
        };
      };
    }catch(_){resolve();}
  })).then(()=>{A.reindex();A.render();if(A.state.current){const sku=A.state.current.sku;if(A.data.products.some(p=>p.sku===sku))A.openDetail(sku);else $('#detail').close();}const source=$('#catalog-data');if(source)source.textContent='';document.body.dataset.editorReady='true';});
  async function persistCatalog(products){
    if(window.ARCHIVE_SHARED)return window.ARCHIVE_SHARED.persistCatalog(products);
    const updatedAt=Date.now();
    if(!db){A.data.modifiedAt=updatedAt;return false;}
    await new Promise((resolve,reject)=>{
      const tx=db.transaction(['products','catalog'],'readwrite');
      tx.objectStore('products').clear();
      tx.objectStore('catalog').put({products,updatedAt},'current');
      tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('保存中断'));
    });
    A.data.modifiedAt=updatedAt;return true;
  }
  async function persist(product){
    return persistMany([product]);
  }
  async function persistMany(products,deletes=[]){
    if(window.ARCHIVE_SHARED)return window.ARCHIVE_SHARED.persistMany(products,deletes);
    const changes=new Map(products.map(p=>[p.id,p]));
    const next=A.data.products.filter(p=>!deletes.some(d=>d.id===p.id)).map(p=>changes.get(p.id)||p);for(const p of products)if(!A.data.products.some(old=>old.id===p.id))next.push(p);
    return persistCatalog(next);
  }
  function error(message){$('#edit-error').textContent=message;$('#edit-error').hidden=!message;}
  function status(message,busy=false){$('#ocr-status').textContent=message;$('#ocr-status').classList.toggle('busy',busy);}
  function imageKey(){return 'img-'+crypto.randomUUID();}
  function readImage(src){return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve({width:img.naturalWidth,height:img.naturalHeight});img.onerror=()=>reject(Error('图片读取失败，请选择有效的 JPG、PNG 或 WebP 图片'));img.src=src;});}
  function fileData(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(Error('文件读取失败'));r.readAsDataURL(file);});}
  function selectedImages(){return draft?.images||[];}
  function collectVariants(){
    if(!draft)return;
    for(const field of document.querySelectorAll('[data-variant-field]')){
      const v=draft.variants[Number(field.dataset.variant)];if(v)v[field.dataset.variantField]=field.value;
    }
    for(const field of document.querySelectorAll('[data-variant-tags]')){const v=draft.variants[Number(field.dataset.variantTags)];if(v)v.tags=readTags(field).join('、');}
    for(let i=0;i<draft.variants.length;i++)draft.variants[i].keys=[...document.querySelectorAll(`[data-variant-image="${i}"]:checked`)].map(e=>e.value);
  }
  function renderImages(){
    $('#edit-images').innerHTML=selectedImages().map((img,i)=>`<div class="edit-image"><img src="${esc(img.src)}" alt="待保存图片 ${i+1}"><div class="edit-image-meta"><strong>图片 ${i+1}${i===0?' · 封面':''}${img.name?' · '+esc(img.name):''}</strong><span>${img.width&&img.height?`${img.width} × ${img.height} 像素`:'正在读取尺寸'}${img.width&&Math.max(img.width,img.height)<800?' · 原图较小':''}</span><div class="edit-image-actions"><button type="button" data-image-action="replace" data-key="${img.key}">替换</button><button type="button" data-image-action="cover" data-key="${img.key}" ${i===0?'disabled':''}>设为封面</button><button type="button" data-image-action="up" data-key="${img.key}" ${i===0?'disabled':''}>前移</button><button type="button" data-image-action="remove" data-key="${img.key}" class="remove-image" ${draft.images.length===1?'disabled':''}>移除</button></div></div></div>`).join('');
    $('#recognize-again').hidden=!draft.images.length;
    renderVariants();
  }
  function renderVariants(){
    $('#edit-variants-details').hidden=!draft.variants.length;
    $('#edit-variants').innerHTML=draft.variants.map((v,i)=>`<section class="variant-editor"><h4>原始资料 ${i+1}</h4>${[['category','分类'],['order','版单号']].map(([key,label])=>`<label>${label}<input data-variant="${i}" data-variant-field="${key}" value="${esc(v[key])}"></label>`).join('')}<fieldset class="tag-field"><legend>商品标签（可多选）</legend><div class="tag-choices" data-variant-tags="${i}">${tagChoices(v.tags)}</div></fieldset><div class="variant-image-choices">关联图片：${draft.images.map((img,j)=>`<label><input type="checkbox" data-variant-image="${i}" value="${img.key}" ${v.keys.includes(img.key)?'checked':''}>图片 ${j+1}</label>`).join('')}</div></section>`).join('');
  }
  function fillFields(){
    $('#edit-sku').value=draft.sku;$('#edit-brand').value=draft.brand;
    for(const key of ['categories','orders'])$('#edit-'+key).value=draft[key].join('\n');
    $('#edit-tags').innerHTML=tagChoices(draft.tags);
    duplicateHint();
  }
  function duplicateHint(){
    if(!draft)return;
    const sku=normalizeSku($('#edit-sku').value);
    const match=findExisting(sku,lines($('#edit-orders').value),draft.id);
    $('#duplicate-sku').hidden=!match;
    $('#duplicate-sku span').textContent=match?`已收录 ${match.sku}，保存时将提示确认覆盖。`:'';
    $('#merge-existing').hidden=!match;
  }
  function startEdit(product=null,additional=[]){
    editorEpoch++;skuTouched=false;ordersTouched=false;lastAutomaticSku='';originalDraft=product?clone(product):null;
    const images=(product?.images||[]).map(src=>({key:imageKey(),src,name:'',width:0,height:0}));
    draft={id:product?.id||null,sku:product?.sku||'',brand:product?.brand||'SUBCREW',categories:clone(product?.categories||[]),tags:clone(product?.tags||[]),orders:clone(product?.orders||[]),images,variants:(product?.variants||[]).map(v=>({...clone(v),keys:v.images.map(src=>images.find(i=>i.src===src)?.key).filter(Boolean)}))};
    draft.images.push(...additional);
    const epoch=editorEpoch;
    $('#editor-title').textContent=product?'编辑图片与资料':'上传图片 · 自动识别款号和版单号';
    $('#save-edit').textContent=product?'保存修改':'保存卡片';
    error('');fillFields();renderImages();$('#ocr-candidates').innerHTML='';
    status('上传图片后自动识别款号和版单号。请核对结果；所有资料都可修改，标签可勾选。');
    if(!$('#editor').open)$('#editor').showModal();
    for(const img of images)readImage(img.src).then(size=>{if(editorEpoch!==epoch)return;Object.assign(img,size);collectVariants();renderImages();}).catch(()=>{});
  }
  async function upload(files,replace=false){
    const epoch=editorEpoch;if(!draft)return;
    error('');const valid=[...files];if(!valid.length)return;
    if(valid.some(f=>!['image/jpeg','image/png','image/webp'].includes(f.type))){error('请选择 JPG、PNG 或 WebP 图片。');return;}
    if(valid.some(f=>f.size>40*1024*1024)){error('单张图片请控制在 40MB 以内。');return;}
    uploadsPending++;$('#save-edit').disabled=true;status('正在读取上传原图…',true);
    try{
      const items=await Promise.all(valid.map(async file=>{const src=await fileData(file);const size=await readImage(src);return{key:imageKey(),src,name:file.name,...size};}));
      if(epoch!==editorEpoch||!draft)return;
      collectVariants();
      if(replace){const index=draft.images.findIndex(i=>i.key===replaceKey);if(index<0)return;items[0].key=replaceKey;draft.images[index]=items[0];}
      else draft.images.push(...items);
      renderImages();scheduleRecognition(items[0]);
    }catch(e){if(epoch===editorEpoch){error(e.message);status('读取失败，请重新选择图片。');}}
    finally{uploadsPending--;$('#save-edit').disabled=uploadsPending>0;}
  }
  function applyCandidate(sku){$('#edit-sku').value=sku;lastAutomaticSku=sku;skuTouched=false;duplicateHint();}
  function showCandidates(candidates,orders=[]){
    $('#ocr-candidates').innerHTML=candidates.map(sku=>`<button type="button" data-candidate="${esc(sku)}">使用款号 ${esc(sku)}</button>`).join('')+orders.map(order=>`<button type="button" data-order-candidate="${esc(order)}">添加版单号 ${esc(order)}</button>`).join('');
  }
  function addOrders(orders){$('#edit-orders').value=[...new Set([...lines($('#edit-orders').value),...orders])].join('\n');}
  function scheduleRecognition(img){
    const epoch=editorEpoch;
    const nameCandidates=ARCHIVE_OCR.candidates(img.name||'',A.data.products.map(p=>p.sku));
    const nameOrders=ARCHIVE_OCR.orderCandidates(img.name||'');
    showCandidates(nameCandidates,nameOrders);
    if(nameCandidates.length&&!draft.id&&!skuTouched&&(!$('#edit-sku').value||$('#edit-sku').value===lastAutomaticSku))applyCandidate(nameCandidates[0]);
    if(!ordersTouched)addOrders(nameOrders);
    status('正在识别图片中的款号和版单号…',true);
    ocrQueue=ocrQueue.catch(()=>{}).then(async()=>{
      if(epoch!==editorEpoch)return;
      try{
        const result=await ARCHIVE_OCR.recognize(img.src,message=>{if(epoch===editorEpoch)status(message,true);});
        if(epoch!==editorEpoch||!draft)return;
        const candidates=[...new Set([...nameCandidates,...ARCHIVE_OCR.candidates(result.text,A.data.products.map(p=>p.sku))])];
        const orders=[...new Set([...nameOrders,...ARCHIVE_OCR.orderCandidates(result.text)])];
        showCandidates(candidates,orders);
        if(candidates.length&&!draft.id&&!skuTouched&&(!$('#edit-sku').value||$('#edit-sku').value===lastAutomaticSku))applyCandidate(candidates[0]);
        if(!ordersTouched)addOrders(orders);
        status(`识别完成：${candidates.length?'款号请核对':'未识别到款号，可手动填写'}；${orders.length?'版单号请核对':'未识别到版单号，可手动填写'}。手动修改的内容会保留。`);
      }catch(e){if(epoch===editorEpoch)status('图片文字识别未完成，已保留文件名识别结果；款号和版单号可手动填写或重试。');console.warn('OCR:',e.message||String(e));}
    });
  }
  A.editTools={ready,persistMany,persistCatalog,readImage,fileData,normalizeSku,findExisting,confirmOverwrite,tagChoices,readTags,enqueue:job=>(ocrQueue=ocrQueue.catch(()=>{}).then(job))};
  const editButton=document.createElement('button');editButton.type='button';editButton.id='edit-card';editButton.className='secondary-button edit-card-button';editButton.textContent='编辑图片与资料';
  $('.detail-actions').prepend(editButton);editButton.addEventListener('click',()=>{if(A.state.current)startEdit(A.state.current);});
  function addCardEditButtons(){
    for(const card of document.querySelectorAll('.card')){
      if(card.querySelector('.card-edit'))continue;
      const sku=card.querySelector('[data-sku]')?.dataset.sku;
      if(!sku)continue;
      const button=document.createElement('button');button.type='button';button.className='card-edit';button.textContent='编辑';button.dataset.editSku=sku;button.setAttribute('aria-label','编辑 '+sku+' 的图片与资料');card.append(button);
      const remove=document.createElement('button');remove.type='button';remove.className='card-delete';remove.textContent='删除';remove.dataset.deleteSku=sku;remove.setAttribute('aria-label','删除 '+sku);card.append(remove);
      const moves=document.createElement('div');moves.className='card-order-controls';moves.setAttribute('aria-label','调整卡片顺序');
      const targets=A.moveTargets(sku);
      for(const [direction,label,symbol] of [['up','前移','↑'],['down','后移','↓']]){const button=document.createElement('button');button.type='button';button.dataset.moveSku=sku;button.dataset.direction=direction;button.textContent=symbol;button.disabled=!targets[direction];button.setAttribute('aria-label',label+' '+sku);button.title=A.state.sort==='source'?label+'（收藏款式保持置顶）':'选择“手动顺序”后可调整';moves.append(button);}
      card.append(moves);
    }
  }
  window.addEventListener('archive-render',addCardEditButtons);addCardEditButtons();
  $('#cards').addEventListener('click',async e=>{const button=e.target.closest('[data-edit-sku]');if(!button)return;await ready;const product=A.data.products.find(p=>p.sku===button.dataset.editSku);if(product)startEdit(product);});
  $('#upload-images').addEventListener('change',e=>{upload(e.target.files);e.target.value='';});
  function clipboardFiles(data){
    const files=[...(data?.files||[])].filter(file=>file.type.startsWith('image/'));
    if(files.length)return files;
    return [...(data?.items||[])].filter(item=>item.kind==='file'&&item.type.startsWith('image/')).map(item=>item.getAsFile()).filter(Boolean);
  }
  $('#editor').addEventListener('paste',e=>{
    if(!draft||saveBusy)return;
    const files=clipboardFiles(e.clipboardData);if(!files.length)return;
    e.preventDefault();upload(files);
  });
  $('#paste-images').addEventListener('click',async()=>{
    if(!draft||saveBusy)return;
    const epoch=editorEpoch,button=$('#paste-images');button.disabled=true;error('');
    try{
      if(!navigator.clipboard?.read){status('请复制图片后，在此窗口按 Ctrl+V / ⌘V 粘贴；手机可使用系统粘贴操作。');return;}
      const items=await navigator.clipboard.read(),files=[];
      for(const item of items){const type=['image/png','image/jpeg','image/webp'].find(type=>item.types.includes(type));if(type){const blob=await item.getType(type);files.push(new File([blob],`粘贴图片-${files.length+1}.${type.split('/')[1]}`,{type}));}}
      if(epoch!==editorEpoch||!draft)return;
      if(!files.length){status('剪贴板中没有可用图片，请先复制图片或截图，再粘贴。');return;}
      await upload(files);
    }catch(e){if(epoch===editorEpoch)status('未能读取剪贴板，请允许浏览器读取，或直接按 Ctrl+V / ⌘V 粘贴图片。');}
    finally{button.disabled=false;}
  });
  $('#replace-image').addEventListener('change',e=>{upload(e.target.files,true);e.target.value='';});
  $('#add-card').addEventListener('click',async()=>{await ready;startEdit();});
  const zone=$('#upload-zone');for(const name of ['dragenter','dragover'])zone.addEventListener(name,e=>{e.preventDefault();zone.classList.add('dragging');});
  for(const name of ['dragleave','drop'])zone.addEventListener(name,e=>{e.preventDefault();zone.classList.remove('dragging');if(name==='drop')upload(e.dataTransfer.files);});
  $('#edit-images').addEventListener('click',e=>{
    const button=e.target.closest('[data-image-action]');if(!button)return;
    const index=draft.images.findIndex(i=>i.key===button.dataset.key);if(index<0)return;collectVariants();
    const action=button.dataset.imageAction;
    if(action==='replace'){replaceKey=button.dataset.key;$('#replace-image').click();return;}
    if(action==='remove'&&draft.images.length>1){draft.images.splice(index,1);for(const v of draft.variants)v.keys=v.keys.filter(k=>k!==button.dataset.key);}
    if(action==='cover'&&index>0)draft.images.unshift(draft.images.splice(index,1)[0]);
    if(action==='up'&&index>0)[draft.images[index],draft.images[index-1]]=[draft.images[index-1],draft.images[index]];
    renderImages();
  });
  $('#ocr-candidates').addEventListener('click',e=>{const b=e.target.closest('[data-candidate]'),o=e.target.closest('[data-order-candidate]');if(b){applyCandidate(b.dataset.candidate);skuTouched=true;}if(o){addOrders([o.dataset.orderCandidate]);ordersTouched=true;}});
  $('#edit-sku').addEventListener('input',()=>{skuTouched=true;duplicateHint();});
  $('#edit-orders').addEventListener('input',()=>{ordersTouched=true;duplicateHint();});
  $('#recognize-again').addEventListener('click',()=>{if(draft?.images.length)scheduleRecognition(draft.images[0]);});
  $('#merge-existing').addEventListener('click',()=>{const match=findExisting($('#edit-sku').value,lines($('#edit-orders').value),draft.id);if(match){$('#edit-sku').value=match.sku;duplicateHint();status('已使用已有款号，保留当前上传图片和填写信息；保存前会提示确认覆盖。');}});
  function cancel(){if(saveBusy)return;editorEpoch++;$('#editor').close();draft=null;}
  $('#cancel-edit').addEventListener('click',cancel);$('#cancel-edit-top').addEventListener('click',cancel);
  $('#editor').addEventListener('cancel',e=>{if(saveBusy)e.preventDefault();else{editorEpoch++;draft=null;}});
  $('#edit-form').addEventListener('submit',async e=>{
    e.preventDefault();if(saveBusy||!draft||uploadsPending)return;error('');
    let sku=normalizeSku($('#edit-sku').value);
    if(!sku){error('请填写或确认款号。');$('#edit-sku').focus();return;}
    if(/[\x00-\x1f<>]/.test(sku)){error('款号中请勿包含换行、尖括号或控制字符。');return;}
    if(!draft.images.length){error('请至少上传一张款式图片。');return;}
    const match=findExisting(sku,lines($('#edit-orders').value),draft.id);
    if(match){saveBusy=true;let accepted;try{accepted=await confirmOverwrite([`${sku} → ${match.sku}`]);}finally{saveBusy=false;}if(!accepted||!draft)return;sku=match.sku;}
    collectVariants();
    const product={...(originalDraft||{}),id:draft.id||'user-'+crypto.randomUUID(),sku,brand:$('#edit-brand').value.trim(),categories:lines($('#edit-categories').value),tags:readTags($('#edit-tags')),orders:lines($('#edit-orders').value),images:draft.images.map(i=>i.src),sourceRows:originalDraft?.sourceRows||[],variants:draft.variants.map(v=>({category:v.category.trim(),tags:v.tags.trim(),order:v.order.trim(),images:v.keys.map(k=>draft.images.find(i=>i.key===k)?.src).filter(Boolean)})),updatedAt:Date.now()};
    const deletes=match&&draft.id?[{id:draft.id,revision:originalDraft.revision??0}]:[];
    if(match){product.id=match.id;product.revision=match.revision??0;}
    if(!product.variants.length)product.variants=[{category:product.categories.join('、'),tags:product.tags.join('、'),order:product.orders.join('、'),images:[...product.images]}];
    saveBusy=true;$('#editor').classList.add('saving');$('#save-edit').textContent='正在保存原图…';
    let saved=false;
    try{saved=await persistMany([product],deletes);}catch(e){error(window.ARCHIVE_SHARED?e.message:'浏览器保存空间不足或不可用，请导出已有修改后重试。');saveBusy=false;$('#editor').classList.remove('saving');$('#save-edit').textContent='重试保存';return;}
    if(deletes.length)A.data.products=A.data.products.filter(p=>!deletes.some(d=>d.id===p.id));
    const oldSku=originalDraft?.sku;const index=A.data.products.findIndex(p=>p.id===product.id);
    if(index<0)A.data.products.push(product);else A.data.products[index]=product;
    if(oldSku&&oldSku!==sku&&A.favorites.has(oldSku)){A.favorites.delete(oldSku);A.favorites.add(sku);A.saveFavorites();}
    A.state.query='';A.state.category='';A.state.favoritesOnly=false;$('#search').value='';
    A.reindex();A.render();saveBusy=false;$('#editor').classList.remove('saving');cancel();A.openDetail(sku);
    A.toast(window.ARCHIVE_SHARED?'已保存到共享资料库；其他设备请点击“同步资料”更新':saved?'已保存图片与资料；可导出 HTML 保存完整版本':'已应用修改；浏览器未能持久保存，请立即导出 HTML');
  });
  // Full-size image viewer uses the original pixel data without resampling it into a thumbnail.
  let zoom=1,fitZoom=1,viewerEpoch=0,rotation=0,panX=0,panY=0,gesture=null,touchMoved=false,suppressClick=false;
  const pointers=new Map();
  function paintViewer(){
    const img=$('#viewer-image'),box=$('#image-viewer'),turned=rotation%180!==0;
    const maxX=Math.max(0,((turned?img.naturalHeight:img.naturalWidth)*zoom-box.clientWidth)/2),maxY=Math.max(0,((turned?img.naturalWidth:img.naturalHeight)*zoom-box.clientHeight)/2);
    panX=Math.max(-maxX,Math.min(maxX,panX));panY=Math.max(-maxY,Math.min(maxY,panY));
    img.style.width=img.naturalWidth*zoom+'px';img.style.height=img.naturalHeight*zoom+'px';
    img.style.transform=`translate(${panX}px, ${panY}px) rotate(${rotation}deg)`;
    img.style.cursor=zoom>fitZoom*1.01?'grab':'zoom-in';
  }
  function zoomTo(value,clientX,clientY){
    const box=$('#image-viewer').getBoundingClientRect(),x=(clientX??box.left+box.width/2)-box.left-box.width/2,y=(clientY??box.top+box.height/2)-box.top-box.height/2;
    const next=Math.max(fitZoom,Math.min(Math.max(8,fitZoom*8),value)),ratio=next/zoom;
    panX=x-(x-panX)*ratio;panY=y-(y-panY)*ratio;zoom=next;paintViewer();
  }
  function fitViewer(){const img=$('#viewer-image'),box=$('#image-viewer');if(!img.naturalWidth)return;rotation=box.classList.contains('full-landscape')&&box.clientHeight>box.clientWidth?90:0;const turned=rotation%180!==0,w=turned?img.naturalHeight:img.naturalWidth,h=turned?img.naturalWidth:img.naturalHeight;fitZoom=Math.min((box.clientWidth-16)/w,(box.clientHeight-16)/h);panX=panY=0;zoom=fitZoom;paintViewer();}
  async function viewerImage(){
    if(!A.state.current)return;
    const epoch=++viewerEpoch,p=A.state.current;const src=p.images[A.state.imageIndex];
    const img=$('#viewer-image');img.src=src;img.alt=p.sku+' 原始图片';
    try{await img.decode();}catch(_){return;}if(epoch!==viewerEpoch)return;
    rotation=0;fitViewer();
  }
  function openViewer(){if(!A.state.current)return;touchMoved=suppressClick=false;pointers.clear();gesture=null;$('#image-viewer').showModal();viewerImage();}
  window.addEventListener('archive-card-image',openViewer);
  $('#detail-image').addEventListener('click',openViewer);$('.image-note').addEventListener('click',openViewer);
  $('#viewer-landscape').addEventListener('click',()=>{
    const enabled=$('#image-viewer').classList.toggle('full-landscape');
    $('#viewer-landscape').textContent=enabled?'恢复竖屏':'横屏查看';
    $('#viewer-landscape').setAttribute('aria-label',enabled?'恢复竖屏':'横屏查看');
    $('#viewer-landscape').setAttribute('aria-pressed',String(enabled));
    fitViewer();
    // Rotate immediately even when mobile browsers do not support fullscreen or orientation locking.
    if(enabled){try{if(!document.fullscreenElement)document.documentElement.requestFullscreen().catch(()=>{});}catch{}}
  });
  $('#image-viewer').addEventListener('click',e=>{if(e.target.id==='viewer-landscape')return;if(touchMoved||suppressClick){e.preventDefault();suppressClick=false;return;}$('#image-viewer').close();});
  $('#image-viewer').addEventListener('close',()=>{if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});$('#image-viewer').classList.remove('full-landscape');$('#viewer-landscape').textContent='横屏查看';$('#viewer-landscape').setAttribute('aria-label','横屏查看');$('#viewer-landscape').setAttribute('aria-pressed','false');if(A.state.viewerOnly){A.state.viewerOnly=false;$('#detail').close();}});
  window.addEventListener('resize',()=>{if($('#image-viewer').open)fitViewer();});
  function beginGesture(){
    const points=[...pointers.values()];if(!points.length){gesture=null;return;}
    const [a,b]=points,x=b?(a.x+b.x)/2:a.x,y=b?(a.y+b.y)/2:a.y;
    gesture={x,y,zoom,panX,panY,distance:b?Math.hypot(a.x-b.x,a.y-b.y):0};
  }
  $('#image-viewer').addEventListener('pointerdown',e=>{
    if(e.target.id==='viewer-landscape'||(e.pointerType==='mouse'&&e.button!==0))return;
    if(!pointers.size)touchMoved=suppressClick=false;
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});$('#image-viewer').setPointerCapture(e.pointerId);
    if(pointers.size>1)touchMoved=true;beginGesture();
  });
  $('#image-viewer').addEventListener('pointermove',e=>{
    if(!pointers.has(e.pointerId)||!gesture)return;
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    const [a,b]=[...pointers.values()],x=b?(a.x+b.x)/2:a.x,y=b?(a.y+b.y)/2:a.y;
    if(b){
      touchMoved=true;
      const box=$('#image-viewer').getBoundingClientRect(),distance=Math.hypot(a.x-b.x,a.y-b.y);
      const next=Math.max(fitZoom,Math.min(Math.max(8,fitZoom*8),gesture.zoom*distance/Math.max(gesture.distance,1))),ratio=next/gesture.zoom;
      panX=x-box.left-box.width/2-(gesture.x-box.left-box.width/2-gesture.panX)*ratio;
      panY=y-box.top-box.height/2-(gesture.y-box.top-box.height/2-gesture.panY)*ratio;zoom=next;
    }else{
      const dx=x-gesture.x,dy=y-gesture.y;
      if(Math.hypot(dx,dy)>6)touchMoved=true;
      if(touchMoved){panX=gesture.panX+dx;panY=gesture.panY+dy;}
    }
    if(touchMoved){e.preventDefault();paintViewer();}
  });
  function endPointer(e){if(!pointers.has(e.pointerId))return;if(touchMoved||e.type==='pointercancel')suppressClick=true;pointers.delete(e.pointerId);beginGesture();}
  $('#image-viewer').addEventListener('pointerup',endPointer);
  $('#image-viewer').addEventListener('pointercancel',endPointer);
  $('#image-viewer').addEventListener('touchend',e=>{
    if(e.target.id==='viewer-landscape'){e.preventDefault();$('#viewer-landscape').click();return;}
    if(!e.touches.length&&!touchMoved&&!suppressClick){e.preventDefault();$('#image-viewer').close();}
  },{passive:false});
  $('#image-viewer').addEventListener('wheel',e=>{if(e.target.id==='viewer-landscape')return;e.preventDefault();zoomTo(zoom*Math.exp(-e.deltaY*.002),e.clientX,e.clientY);},{passive:false});
  window.addEventListener('archive-image-change',()=>{
    const img=$('#detail-image');img.onload=()=>{$('.image-note').textContent=`原图 ${img.naturalWidth} × ${img.naturalHeight} · 点击放大 / 查看原图${Math.max(img.naturalWidth,img.naturalHeight)<800?' · 可替换高清图':''}`;};
    if($('#image-viewer').open)viewerImage();
  });
  document.addEventListener('keydown',e=>{if($('#image-viewer').open){if(e.key==='Escape'){e.preventDefault();$('#image-viewer').close();}else if(e.key==='ArrowRight')A.cycleImage(1);else if(e.key==='ArrowLeft')A.cycleImage(-1);}});
  // An exported HTML contains the edited catalog, original image bytes and OCR engine.
  async function srcData(src){if(src.startsWith('data:'))return src;const r=await fetch(new URL(src,location.href));if(!r.ok)throw Error('图片读取失败');return fileData(await r.blob());}
  $('#export-html')?.addEventListener('click',async()=>{
    const button=$('#export-html');button.disabled=true;
    try{
      await ready;A.toast('正在整理图片和修改后的资料…');
      const snapshot=clone(A.data);snapshot.styleCount=snapshot.products.length;
      const sourceImages=[...new Set(snapshot.products.flatMap(p=>[...p.images,...p.variants.flatMap(v=>v.images)]))];
      const allImages={};const refs=new Map();let counter=0;
      for(const src of sourceImages){const key='embedded-'+(++counter);allImages[key]=await srcData(src);refs.set(src,key);}
      for(const p of snapshot.products){p.images=p.images.map(src=>refs.get(src));for(const v of p.variants)v.images=v.images.map(src=>refs.get(src));}
      const html=baseTemplate.cloneNode(true);html.querySelector('body').classList.remove('modal-open');delete html.querySelector('body').dataset.editorReady;
      // Inline scripts after this editor may not have been parsed when its template was captured.
      const scriptKeys=new Set([...html.querySelectorAll('script')].map(s=>s.id||s.getAttribute('src')).filter(Boolean));
      for(const script of document.querySelectorAll('script')){const key=script.id||script.getAttribute('src');if(key&&!scriptKeys.has(key)){html.querySelector('body').appendChild(script.cloneNode(true));scriptKeys.add(key);}}
      for(const dialog of html.querySelectorAll('dialog'))dialog.removeAttribute('open');html.querySelector('meta[name="archive-shared"]')?.remove();html.querySelector('meta[name="archive-api"]')?.remove();html.querySelector('#cloud-banner')?.remove();for(const script of html.querySelectorAll('script[src^="cloud.js"],#cloud-script'))script.remove();
      html.querySelector('#toast')?.classList.remove('visible');
      for(const note of html.querySelectorAll('.editor-footer>p'))if(note.textContent.includes('同步给所有人'))note.textContent='这是离线副本，修改保存在当前浏览器。导出 HTML 可保存完整版本。';const dataNode=html.querySelector('#catalog-data,script[src="data.js"]');
      const inline=document.createElement('script');inline.id='catalog-data';
      const safe=v=>JSON.stringify(v).replace(/</g,'\\u003c');
      inline.textContent='window.CATALOG='+safe(snapshot)+';const embeddedImages='+safe(allImages)+';for(const p of CATALOG.products){p.images=p.images.map(s=>embeddedImages[s]);for(const v of p.variants)v.images=v.images.map(s=>embeddedImages[s]);}';
      dataNode.replaceWith(inline);
      for(const link of html.querySelectorAll('link[rel="stylesheet"]')){const r=await fetch(new URL(link.getAttribute('href'),location.href));if(!r.ok)throw Error('样式读取失败');const style=document.createElement('style');style.textContent=await r.text();link.replaceWith(style);}
      for(const script of html.querySelectorAll('script[src]')){const r=await fetch(new URL(script.getAttribute('src'),location.href));if(!r.ok)throw Error('脚本读取失败');script.textContent=(await r.text()).replace(/<\/script/gi,'<\\/script');script.removeAttribute('src');script.removeAttribute('defer');}
      if(!html.querySelector('#ocr-assets')){const r=await fetch(new URL('vendor/ocr-assets.json',location.href));if(!r.ok)throw Error('识别组件读取失败');const script=document.createElement('script');script.id='ocr-assets';script.type='application/json';script.textContent=(await r.text()).replace(/</g,'\\u003c');html.querySelector('body').appendChild(script);}
      // Scripts in the head must wait for the complete body when exported inline.
      for(const script of [...html.querySelectorAll('head script')])html.querySelector('body').appendChild(script);
      const favicon=html.querySelector('link[rel="icon"]');if(favicon&&!favicon.href.startsWith('data:')){const r=await fetch(new URL(favicon.getAttribute('href'),location.href));favicon.href=await fileData(await r.blob());}
      const url=URL.createObjectURL(new Blob(['<!doctype html>\n'+html.outerHTML],{type:'text/html;charset=utf-8'}));
      const link=document.createElement('a');link.href=url;link.download='加工设计制单-已更新.html';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);A.toast('完整 HTML 已导出，包含本次修改和所有图片');
    }catch(e){A.toast('导出失败：'+e.message);}finally{button.disabled=false;}
  });
})();


