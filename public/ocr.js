(() => {
  'use strict';
  let workerPromise, statusListener;
  const blobUrls=[];
  function bytes(base64){return Uint8Array.from(atob(base64),c=>c.charCodeAt(0));}
  function blobUrl(text){const url=URL.createObjectURL(new Blob([text],{type:'application/javascript'}));blobUrls.push(url);return url;}
  async function assets(){
    const embedded=document.querySelector('#ocr-assets');
    if(embedded)return JSON.parse(embedded.textContent);
    const base=new URL('vendor/',location.href);
    const [worker,core,lang]=await Promise.all([
      fetch(new URL('worker.min.js',base)).then(r=>{if(!r.ok)throw Error('worker');return r.text();}),
      fetch(new URL('tesseract-core-lstm.wasm.js',base)).then(r=>{if(!r.ok)throw Error('core');return r.text();}),
      fetch(new URL('eng.traineddata.gz',base)).then(r=>{if(!r.ok)throw Error('language');return r.arrayBuffer();})
    ]);
    let binary='';for(const b of new Uint8Array(lang))binary+=String.fromCharCode(b);
    return {worker,core,language:btoa(binary)};
  }
  async function getWorker(){
    if(!workerPromise)workerPromise=(async()=>{
      if(!window.Tesseract)throw Error('文字识别组件尚未加载');
      statusListener?.('正在初始化本机文字识别组件…');
      const a=await assets();
      const prefix=`const embeddedLanguage=Uint8Array.from(atob(${JSON.stringify(a.language)}),c=>c.charCodeAt(0));const baseFetch=self.fetch.bind(self);self.fetch=(url,...args)=>String(url).startsWith('https://archive-ocr.invalid/')?Promise.resolve(new Response(embeddedLanguage)):baseFetch(url,...args);\n`;
      const workerPath=blobUrl(prefix+a.core+'\n'+a.worker);
      const worker=await Tesseract.createWorker('eng',1,{workerPath,workerBlobURL:false,langPath:'https://archive-ocr.invalid',cacheMethod:'none',logger:m=>{
        const names={'loading tesseract core':'加载识别引擎','loading language traineddata':'加载识别字库','initializing api':'准备文字识别','recognizing text':'识别款号和版单号'};
        if(names[m.status])statusListener?.(`${names[m.status]} ${Math.round((m.progress||0)*100)}%`);
      }});
      await worker.setParameters({tessedit_pageseg_mode:'11',preserve_interword_spaces:'1'});
      return worker;
    })().catch(e=>{workerPromise=null;throw e;});
    return workerPromise;
  }
  function candidates(text,known=[]){
    const raw=String(text).normalize('NFKC').toUpperCase();
    const result=[];const add=s=>{if(s&&!result.includes(s))result.push(s);};
    const normalized=raw.replace(/[\s_-]+/g,'');
    for(const sku of known){if(normalized.includes(sku.toUpperCase().replace(/[\s_-]+/g,'')))add(sku);}
    for(const m of raw.matchAll(/(?:SUB|SU8|5UB)[\s:_-]*([0-9OIL]{3,7})[\s_-]*([SW](?:[0-9]{2})?)?/g)){
      const number=m[1].replace(/O/g,'0').replace(/[IL]/g,'1');add('SUB'+number+(m[2]||''));
    }
    if(!result.length)for(const m of raw.matchAll(/\b([0-9]{3,7})[\s_-]*([SW](?:[0-9]{2})?)\b/g))add('SUB'+m[1]+m[2]);
    return result.slice(0,8);
  }
  function orderCandidates(text){
    const raw=String(text||'').normalize('NFKC').toUpperCase().replace(/[‐‑‒–—−﹣]/g,'-');
    const result=[],digits=s=>s.replace(/O/g,'0').replace(/[IL]/g,'1');
    const add=s=>{if(!result.includes(s))result.push(s);};
    // Keep the whole suffix: DS250901-70 and DS250901-703 are different orders.
    const pattern=/(?:^|[^A-Z0-9])((?:[A-Z]{2,8}|D5|0S))[ \t:]*([0-9OIL]{6}|[0-9OIL]{8})\s*-\s*([0-9OIL]{1,5})(?![A-Z0-9])/g;
    for(const m of raw.matchAll(pattern)){
      if(['SUB','NO','ORDER','NUMBER','CODE','DATE','SIZE','STYLE'].includes(m[1]))continue;
      add((['D5','0S'].includes(m[1])?'DS':m[1])+digits(m[2])+'-'+digits(m[3]));
    }
    for(const m of raw.matchAll(/(?:^|[^A-Z0-9])((?:20)[0-9OIL]{6})\s*-\s*([0-9OIL]{1,5})(?![A-Z0-9])/g)){
      const date=digits(m[1]),year=+date.slice(0,4),month=+date.slice(4,6),day=+date.slice(6,8),parsed=new Date(Date.UTC(year,month-1,day));
      if(parsed.getUTCFullYear()===year&&parsed.getUTCMonth()===month-1&&parsed.getUTCDate()===day)add(date+'-'+digits(m[2]));
    }
    // Some original records use a SKU-shaped order; require an explicit order label.
    for(const m of raw.matchAll(/(?:ORDER\s*(?:NO\.?|NUMBER|CODE)?|版单号)\s*[:：#]?\s*(SUB[0-9]{3,7}[SW](?:[0-9]{2})?)(?![A-Z0-9])/g))add(m[1]);
    return result.slice(0,12);
  }
  async function recognize(src,onStatus=()=>{}){
    statusListener=onStatus;
    const worker=await getWorker();
    onStatus('正在读取图片…');
    const img=new Image();img.src=src;await img.decode();
    const scale=Math.min(3,Math.max(1,1800/img.naturalWidth),3200/Math.max(img.naturalWidth,img.naturalHeight));
    const canvas=document.createElement('canvas');canvas.width=Math.round(img.naturalWidth*scale);canvas.height=Math.round(img.naturalHeight*scale);
    const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
    const result=await worker.recognize(canvas.toDataURL('image/png'));
    return {text:result.data.text,confidence:result.data.confidence};
  }
  window.ARCHIVE_OCR={recognize,candidates,orderCandidates};
})();
