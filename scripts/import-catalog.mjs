import fs from 'node:fs/promises';
import path from 'node:path';
// Usage: node scripts/import-catalog.mjs <site-url> <catalog.json> <image-root>
const [site,source,imageRoot]=process.argv.slice(2);
if(!site||!source||!imageRoot)throw Error('需要网址、资料 JSON、原图片目录三个参数');
const base=new URL(site),catalog=JSON.parse(await fs.readFile(source,'utf8'));
async function api(route,options={}){
 const response=await fetch(new URL(route,base),{...options,signal:AbortSignal.timeout(120000)});
 const result=await response.json();if(!response.ok)throw Error(result.error||String(response.status));return result;
}
const current=await api('/api/catalog');
if(current.products.length)throw Error('共享资料库已有数据，已停止导入，避免覆盖');
const mapping=new Map(),images=[...new Set(catalog.products.flatMap(p=>p.images))];
let done=0;
async function next(){while(images.length){const name=images.shift(),type=/\.png$/i.test(name)?'image/png':/\.webp$/i.test(name)?'image/webp':'image/jpeg';const data=await fs.readFile(path.join(imageRoot,name));const result=await api('/api/images',{method:'POST',headers:{'Content-Type':type},body:data});mapping.set(name,result.src);done++;if(done%25===0)console.log('已导入图片 '+done);}}
await Promise.all([next(),next(),next()]);
const upserts=catalog.products.map(p=>({...p,id:p.id||p.sku,images:p.images.map(src=>mapping.get(src)),variants:p.variants.map(v=>({...v,images:v.images.map(src=>mapping.get(src)).filter(Boolean)})),revision:0}));
const result=await api('/api/commit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({upserts,deletes:[]})});
console.log(JSON.stringify({imported:result.products.length,images:done,revision:result.revision}));
