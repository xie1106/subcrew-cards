(() => {
  'use strict';
  const A=window.ARCHIVE,T=A.editTools,$=s=>document.querySelector(s);
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const clean=T.normalizeSku;
  const split=v=>[...new Set(String(v||'').split(/[\r\n;；]+/).map(s=>s.trim()).filter(Boolean))];
  const merge=(a,b)=>[...new Set([...a,...b])];
  let rows=[],epoch=0,saving=false,loading=0,confirming=false;
  function confirmOverwrite(skus){
    if(!skus.length)return Promise.resolve(true);
    const dialog=$('#overwrite-dialog');$('#overwrite-list').textContent=skus.join('、');
    $('#overwrite-count').textContent=`发现 ${skus.length} 个已有款号，是否覆盖更新？`;
    return new Promise(resolve=>{dialog.addEventListener('close',()=>resolve(dialog.returnValue==='confirm'),{once:true});dialog.returnValue='cancel';dialog.showModal();});
  }
  function showError(message){$('#batch-error').textContent=message;$('#batch-error').hidden=!message;}
  function existing(sku,order=''){return T.findExisting(sku,split(order));}
  function targetSku(row){return existing(row.sku,row.order)?.sku||clean(row.sku);}
  function validSku(sku){return sku&&sku.length<=100&&!/[\x00-\x1f<>]/.test(sku);}
  function summary(){
    const active=rows.filter(r=>r.include&&r.src&&!r.readError),groups=new Set(active.map(targetSku).filter(Boolean));
    const missing=active.filter(r=>!validSku(clean(r.sku))).length;
    const working=rows.filter(r=>r.phase==='queued'||r.phase==='recognizing'||r.phase==='reading').length;
    const complete=rows.length-working;
    const old=[...groups].filter(sku=>existing(sku)).length;
    $('#batch-progress').max=Math.max(rows.length,1);$('#batch-progress').value=complete;
    $('#batch-status').textContent=loading?'正在读取上传原图…':working?`已处理 ${complete} / ${rows.length} 张，正在逐张识别…`:`已处理 ${rows.length} 张，请核对款号和版单号后保存。`;
    $('#batch-summary').textContent=rows.length?`已选 ${active.length} 张 · 新建 ${groups.size-old} 个款号 · 将覆盖 ${old} 个已有款号${missing?` · ${missing} 张待填写款号`:''}`:'还没有待导入的图片。';
    $('#save-batch').disabled=saving||loading>0||working>0||!active.length||missing>0;
    $('#batch-files').disabled=saving;
    for(const button of [$('#close-batch'),$('#cancel-batch')])button.disabled=saving;
    for(const r of rows){const target=document.querySelector(`[data-batch-row="${r.id}"] .batch-target`);if(target){const sku=clean(r.sku),match=existing(sku,r.order);target.textContent=sku?(match?`已有款号 ${match.sku} · 保存前确认覆盖${clean(match.sku)!==sku?'（款号后缀不同，版单号相同）':''}`:`新款号${active.filter(a=>targetSku(a)===targetSku(r)).length>1?' · 同款图片合并':''}`):'请填写款号';}}
  }
  function rowStatus(row,message,busy=false){row.message=message;const label=document.querySelector(`[data-batch-row="${row.id}"] .batch-row-status`);if(label){label.textContent=message;label.classList.toggle('busy',busy);}summary();}
  function renderRow(row){
    const el=document.createElement('article');el.className='batch-row';el.dataset.batchRow=row.id;
    el.innerHTML=`<div class="batch-image"><label><input type="checkbox" data-batch-field="include" checked aria-label="导入 ${esc(row.name)}"><span>导入</span></label><img alt="${esc(row.name)}" hidden><strong>${esc(row.name)}</strong><span class="batch-dimensions">读取图片中…</span></div><div class="batch-row-main"><div class="batch-primary-fields"><label>款号 <b>*</b><input data-batch-field="sku" maxlength="100" placeholder="识别中，可手动填写" spellcheck="false" aria-label="${esc(row.name)} 的款号"></label><label>版单号<input data-batch-field="order" maxlength="500" placeholder="自动识别，可手动修改" spellcheck="false" aria-label="${esc(row.name)} 的版单号"></label><span class="batch-target">请填写款号</span></div><div class="batch-row-status" role="status">等待识别…</div><div class="batch-candidates"></div><fieldset class="tag-field"><legend>商品标签（可多选）</legend><div class="tag-choices" data-batch-tags>${T.tagChoices([])}</div></fieldset><details><summary>编辑品牌、分类</summary><div class="batch-fields">${[['brand','品牌','默认 SUBCREW'],['category','分类','例如 长袖T']].map(([key,label,placeholder])=>`<label>${label}<input data-batch-field="${key}" placeholder="${placeholder}" maxlength="500"></label>`).join('')}</div></details><button type="button" class="batch-retry text-button" data-batch-retry="${row.id}" hidden>重新识别此图</button></div>`;
    $('#batch-rows').append(el);return el;
  }
  function candidates(row,values,orders=[]){
    row.candidates=values;
    const el=document.querySelector(`[data-batch-row="${row.id}"] .batch-candidates`);
    if(el)el.innerHTML=values.map(sku=>`<button data-batch-candidate="${esc(sku)}" type="button">款号 ${esc(sku)}</button>`).join('')+orders.map(order=>`<button data-batch-order="${esc(order)}" type="button">版单号 ${esc(order)}</button>`).join('');
  }
  function suggest(row,sku){
    if(row.touched)return;
    row.sku=sku;
    const input=document.querySelector(`[data-batch-row="${row.id}"] [data-batch-field="sku"]`);if(input)input.value=sku;
  }
  function suggestOrders(row,orders){
    if(row.orderTouched||!orders.length)return;
    row.order=orders.join(';');
    const input=document.querySelector(`[data-batch-row="${row.id}"] [data-batch-field="order"]`);if(input)input.value=row.order;
  }
  function queueOCR(row,token){
    row.phase='queued';summary();
    return T.enqueue(async()=>{
      if(epoch!==token)return;
      if(!row.include){row.phase='done';rowStatus(row,'已跳过；可勾选后手动填写款号或重新识别');const retry=document.querySelector(`[data-batch-row="${row.id}"] .batch-retry`);if(retry)retry.hidden=false;return;}
      row.phase='recognizing';rowStatus(row,'正在识别图片中的款号和版单号…',true);
      const fromName=ARCHIVE_OCR.candidates(row.name,A.data.products.map(p=>p.sku));
      const nameOrders=ARCHIVE_OCR.orderCandidates(row.name);
      try{
        const result=await ARCHIVE_OCR.recognize(row.src,message=>{if(epoch===token)rowStatus(row,message,true);});
        if(epoch!==token)return;
        const values=merge(fromName,ARCHIVE_OCR.candidates(result.text,A.data.products.map(p=>p.sku)));
        const orders=merge(nameOrders,ARCHIVE_OCR.orderCandidates(result.text));
        candidates(row,values,orders);if(values.length)suggest(row,values[0]);suggestOrders(row,orders);
        row.phase='done';rowStatus(row,`${values.length?'款号请核对':'未识别到款号，请填写或跳过'}；${orders.length?'版单号请核对':'未识别到版单号，可手动填写'}。均可直接修改。`);
      }catch(e){if(epoch!==token)return;row.phase='done';rowStatus(row,fromName.length?'已从文件名提取款号，请核对；图片文字识别未完成。':'图片文字识别未完成，请手动填写或重试。');}
      const retry=document.querySelector(`[data-batch-row="${row.id}"] .batch-retry`);if(retry)retry.hidden=false;
    });
  }
  async function addFiles(files){
    if(saving)return;
    const token=epoch,list=[...files];if(!list.length)return;
    showError('');loading++;summary();
    // Read files sequentially so large batches do not decode every original at once.
    try{
      for(const file of list){
        if(epoch!==token)return;
        const row={id:crypto.randomUUID(),name:file.name,sku:'',brand:'',category:'',tags:'',order:'',include:true,touched:false,orderTouched:false,phase:'reading',src:'',readError:false};
        rows.push(row);const el=renderRow(row);summary();
        try{
          if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('不支持此文件，请选择 JPG、PNG 或 WebP 图片。');
          if(file.size>40*1024*1024)throw Error('此图片超过 40MB，请减小后重试。');
          row.src=await T.fileData(file);const dimensions=await T.readImage(row.src);
          if(epoch!==token)return;
          Object.assign(row,dimensions);el.querySelector('img').src=row.src;el.querySelector('img').hidden=false;el.querySelector('.batch-dimensions').textContent=`${row.width} × ${row.height} 像素`;
          const guesses=ARCHIVE_OCR.candidates(row.name,A.data.products.map(p=>p.sku)),orders=ARCHIVE_OCR.orderCandidates(row.name);candidates(row,guesses,orders);if(guesses.length)suggest(row,guesses[0]);suggestOrders(row,orders);
          rowStatus(row,guesses.length?'已从文件名提取款号，等待核对图片文字…':'等待识别图片文字…');queueOCR(row,token);
        }catch(e){if(epoch!==token)return;row.readError=true;row.include=false;row.phase='error';el.querySelector('[data-batch-field="include"]').checked=false;el.querySelector('[data-batch-field="include"]').disabled=true;el.querySelector('.batch-dimensions').textContent='无法导入';rowStatus(row,e.message);}
      }
    }finally{if(epoch===token){loading--;summary();}}
  }
  async function open(){
    await T.ready;epoch++;rows=[];loading=0;$('#batch-rows').innerHTML='';showError('');summary();$('#batch-dialog').showModal();$('#batch-files').click();
  }
  function close(){if(saving)return;epoch++;rows=[];loading=0;$('#batch-dialog').close();}
  $('#upload-card').addEventListener('click',open);
  $('#close-batch').addEventListener('click',close);$('#cancel-batch').addEventListener('click',close);
  $('#batch-dialog').addEventListener('cancel',e=>{if(saving)e.preventDefault();else{epoch++;rows=[];loading=0;}});
  $('#batch-files').addEventListener('change',e=>{addFiles(e.target.files);e.target.value='';});
  const zone=$('#batch-drop');for(const event of ['dragenter','dragover'])zone.addEventListener(event,e=>{e.preventDefault();zone.classList.add('dragging');});
  for(const event of ['drop','dragleave'])zone.addEventListener(event,e=>{e.preventDefault();zone.classList.remove('dragging');if(event==='drop')addFiles(e.dataTransfer.files);});
  $('#batch-rows').addEventListener('input',e=>{
    if(e.target.matches('[data-tag-choice]')){const container=e.target.closest('[data-batch-row]'),row=rows.find(r=>r.id===container?.dataset.batchRow);if(row)row.tags=T.readTags(container.querySelector('[data-batch-tags]')).join(';');return;}
    const key=e.target.dataset.batchField;if(!key)return;
    const row=rows.find(r=>r.id===e.target.closest('[data-batch-row]')?.dataset.batchRow);if(!row)return;
    row[key]=key==='include'?e.target.checked:e.target.value;
    if(key==='sku')row.touched=true;if(key==='order')row.orderTouched=true;showError('');summary();
  });
  $('#batch-rows').addEventListener('click',e=>{
    const candidate=e.target.closest('[data-batch-candidate]'),order=e.target.closest('[data-batch-order]'),retry=e.target.closest('[data-batch-retry]');
    if(candidate){const row=rows.find(r=>r.id===candidate.closest('[data-batch-row]').dataset.batchRow);if(row){row.touched=false;suggest(row,candidate.dataset.batchCandidate);row.touched=true;summary();}}
    if(order){const row=rows.find(r=>r.id===order.closest('[data-batch-row]').dataset.batchRow);if(row){row.orderTouched=false;suggestOrders(row,[order.dataset.batchOrder]);row.orderTouched=true;}}
    if(retry){const row=rows.find(r=>r.id===retry.dataset.batchRetry);if(row&&!['queued','recognizing'].includes(row.phase)){retry.hidden=true;queueOCR(row,epoch);}}
  });
  $('#save-batch').addEventListener('click',async()=>{
    if(saving||confirming||$('#save-batch').disabled)return;
    const selected=rows.filter(r=>r.include&&!r.readError&&r.src);
    const invalid=selected.find(r=>!validSku(clean(r.sku)));if(invalid){showError('请为每张勾选的图片填写有效款号。');return;}
    const groups=new Map();let appended=0,created=0;
    for(const row of selected){
      const sku=targetSku(row);let p=groups.get(sku);
      if(!p){const old=existing(sku);p={id:old?.id||'user-'+crypto.randomUUID(),revision:old?.revision||0,sku,brand:row.brand.trim()||'SUBCREW',categories:[],tags:[],orders:[],images:[],variants:[],sourceRows:[]};if(old)appended++;else created++;groups.set(sku,p);}
      if(row.brand.trim())p.brand=row.brand.trim();
      p.categories=merge(p.categories,split(row.category));p.tags=merge(p.tags,split(row.tags));p.orders=merge(p.orders,split(row.order));
      if(!p.images.includes(row.src))p.images.push(row.src);
      const variant={category:row.category.trim(),tags:row.tags.trim(),order:row.order.trim(),images:[row.src]};
      if(!p.variants.some(v=>JSON.stringify(v)===JSON.stringify(variant)))p.variants.push(variant);
      p.updatedAt=Date.now();
    }
    confirming=true;let accepted;try{accepted=await confirmOverwrite([...groups.keys()].filter(sku=>existing(sku)).map(sku=>{const inputs=[...new Set(selected.filter(r=>targetSku(r)===sku).map(r=>clean(r.sku)))];return inputs.every(s=>s===sku)?sku:`${inputs.join('、')} → ${sku}`;}));}finally{confirming=false;}if(!accepted)return;
    saving=true;$('#batch-dialog').classList.add('batch-saving');$('#save-batch').textContent='正在批量保存原图…';summary();showError('');
    let persisted=false;
    try{
      persisted=await T.persistMany([...groups.values()]);
      for(const p of groups.values()){const index=A.data.products.findIndex(old=>old.id===p.id);if(index<0)A.data.products.push(p);else A.data.products[index]=p;}
      A.state.query='';A.state.category='';A.state.favoritesOnly=false;$('#search').value='';A.reindex();A.render();
      saving=false;$('#batch-dialog').classList.remove('batch-saving');$('#save-batch').textContent='确认并批量保存';close();
      A.toast(`已导入 ${selected.length} 张图片，新建 ${created} 个款号、覆盖更新 ${appended} 个款号${window.ARCHIVE_SHARED?'；已同步到共享资料库':persisted?'；可导出 HTML 保存完整版本':'；请立即导出 HTML 保存修改'}`);
    }catch(e){saving=false;$('#batch-dialog').classList.remove('batch-saving');$('#save-batch').textContent='重试批量保存';showError(window.ARCHIVE_SHARED?e.message:'批量保存失败，未写入本批资料。请减少图片大小或数量后重试。');summary();}
  });
})();
