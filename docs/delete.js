(() => {
  'use strict';
  const A=window.ARCHIVE,T=A.editTools,$=s=>document.querySelector(s);
  let target=null,busy=false;
  $('#cards').addEventListener('click',async e=>{
    const button=e.target.closest('[data-delete-sku]');if(!button)return;await T.ready;
    target=A.data.products.find(p=>p.sku===button.dataset.deleteSku);if(!target)return;
    $('#delete-description').textContent=`${target.sku} · ${target.images.length} 张图片`;
    $('#delete-error').hidden=true;$('#delete-dialog').showModal();$('#cancel-delete').focus();
  });
  $('#cancel-delete').addEventListener('click',()=>{if(!busy){target=null;$('#delete-dialog').close();}});
  $('#delete-dialog').addEventListener('cancel',e=>{if(busy)e.preventDefault();else target=null;});
  $('#delete-form').addEventListener('submit',async e=>{
    e.preventDefault();if(!target||busy)return;
    busy=true;$('#confirm-delete').disabled=$('#cancel-delete').disabled=true;$('#confirm-delete').textContent='正在清除…';
    const id=target.id,sku=target.sku;
    try{
      const remaining=A.data.products.filter(p=>p.id!==id);
      const persisted=window.ARCHIVE_SHARED?await window.ARCHIVE_SHARED.remove(target):await T.persistCatalog(remaining);
      A.data.products=window.ARCHIVE_SHARED?A.data.products:remaining;
      A.favorites.delete(sku);A.saveFavorites();
      if(A.state.current?.id===id){if($('#image-viewer').open)$('#image-viewer').close();if($('#detail').open)$('#detail').close();A.state.current=null;}
      $('#detail-image').removeAttribute('src');$('#viewer-image').removeAttribute('src');
      for(const selector of ['#detail-sku','#detail-fields','#detail-category','#variant-details','#thumbnails','#edit-images','#edit-variants','#ocr-candidates'])$(selector).textContent='';
      // Discard image bytes that are no longer referenced by any remaining card.
      if(typeof embeddedImages!=='undefined'){
        const used=new Set(remaining.flatMap(p=>[...p.images,...p.variants.flatMap(v=>v.images)]));
        for(const key of Object.keys(embeddedImages))if(!used.has(embeddedImages[key]))delete embeddedImages[key];
      }
      A.reindex();A.render();target=null;$('#delete-description').textContent='';$('#delete-dialog').close();
      A.toast(window.ARCHIVE_SHARED?'已从共享资料库删除，并清除不再使用的图片':persisted?'卡片和本机保存资料已清除；请导出 HTML 替换旧文件':'当前资料已删除；请立即导出 HTML 替换旧文件');
    }catch(e){$('#delete-error').textContent=window.ARCHIVE_SHARED?e.message:'删除未完成，卡片仍然保留。请检查浏览器存储后重试。';$('#delete-error').hidden=false;}
    finally{busy=false;$('#confirm-delete').disabled=$('#cancel-delete').disabled=false;$('#confirm-delete').textContent='删除并清空资料';}
  });
})();
