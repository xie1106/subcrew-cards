import { DurableObject } from 'cloudflare:workers';

const MAX_IMAGE=40*1024*1024,CHUNK=512*1024;
const mediaId=src=>/^\/media\/([a-f0-9]{64})$/.exec(src)?.[1];
const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
function fail(message,status=400){throw Object.assign(new Error(message),{status});}
function strings(value,max=500){if(!Array.isArray(value)||value.length>100)fail('资料格式不正确');return [...new Set(value.map(v=>{if(typeof v!=='string'||v.length>max)fail('资料文字过长');return v.trim();}).filter(Boolean))];}
function product(value){
  if(!value||typeof value.id!=='string'||!/^[\w.-]{1,100}$/.test(value.id))fail('卡片编号不正确');
  const sku=String(value.sku||'').normalize('NFKC').trim().toUpperCase();
  if(!sku||sku.length>100||/[\x00-\x1f<>]/.test(sku))fail('请填写有效款号');
  const images=strings(value.images,80);if(!images.length||images.some(src=>!mediaId(src)))fail('请先上传有效图片');
  if(typeof value.brand!=='string'||value.brand.length>200)fail('品牌格式不正确');
  if(!Array.isArray(value.variants)||value.variants.length>200)fail('资料对应关系不正确');
  const variants=value.variants.map(v=>{
    if(!v||['category','tags','order'].some(k=>typeof v[k]!=='string'||v[k].length>4000))fail('资料对应关系不正确');
    const linked=strings(v.images,80);if(linked.some(src=>!images.includes(src)))fail('关联图片不在卡片中');
    return {category:v.category,tags:v.tags,order:v.order,images:linked};
  });
  return {id:value.id,sku,brand:value.brand.trim(),categories:strings(value.categories),tags:strings(value.tags),orders:strings(value.orders),images,variants,sourceRows:[],updatedAt:Date.now(),revision:0};
}

export class SharedLibrary extends DurableObject {
  constructor(ctx,env){
    super(ctx,env);this.sql=ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY,value INTEGER NOT NULL)');
    this.sql.exec("INSERT OR IGNORE INTO meta VALUES ('revision',0)");
    this.sql.exec('CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY,sku TEXT UNIQUE NOT NULL,data TEXT NOT NULL,revision INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY,type TEXT NOT NULL,size INTEGER NOT NULL,created INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS chunks (image_id TEXT NOT NULL,part INTEGER NOT NULL,data BLOB NOT NULL,PRIMARY KEY(image_id,part))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS refs (product_id TEXT NOT NULL,image_id TEXT NOT NULL,PRIMARY KEY(product_id,image_id))');
    this.sql.exec('CREATE INDEX IF NOT EXISTS refs_image ON refs(image_id)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS card_order (product_id TEXT PRIMARY KEY,position INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS favorites (product_id TEXT PRIMARY KEY)');
  }
  revision(){return this.sql.exec("SELECT value FROM meta WHERE key='revision'").one().value;}
  catalog(){return {products:[...this.sql.exec('SELECT p.data FROM products p LEFT JOIN card_order o ON o.product_id=p.id ORDER BY COALESCE(o.position,2147483647),p.rowid')].map(row=>JSON.parse(row.data)),favorites:[...this.sql.exec('SELECT product_id FROM favorites')].map(row=>row.product_id),revision:this.revision(),modifiedAt:Date.now()};}
  broadcast(){const message=JSON.stringify({type:'changed',revision:this.revision()});for(const ws of this.ctx.getWebSockets()){try{ws.send(message);}catch{}}}
  cleanupImages(){
    let removedImages=0,removedBytes=0;
    // Keep the existing upload window so another person's in-progress upload is safe.
    this.ctx.storage.transactionSync(()=>{
      const expired=[...this.sql.exec('SELECT id,size FROM images WHERE created<? AND id NOT IN (SELECT image_id FROM refs)',Date.now()-3600000)];
      for(const {id,size} of expired){this.sql.exec('DELETE FROM chunks WHERE image_id=?',id);this.sql.exec('DELETE FROM images WHERE id=?',id);removedImages++;removedBytes+=size;}
    });
    const storedImages=this.sql.exec('SELECT COUNT(*) AS count FROM images').one().count;
    const referencedImages=this.sql.exec('SELECT COUNT(DISTINCT image_id) AS count FROM refs').one().count;
    return {removedImages,removedBytes,storedImages,referencedImages,pendingUploads:storedImages-referencedImages,cards:this.sql.exec('SELECT COUNT(*) AS count FROM products').one().count};
  }
  async fetch(request){
    try{
      const url=new URL(request.url),path=url.pathname;
      if(path==='/api/events'){
        if(request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return json({error:'需要 WebSocket 连接'},426);
        const [client,server]=Object.values(new WebSocketPair());this.ctx.acceptWebSocket(server);
        server.send(JSON.stringify({type:'hello',revision:this.revision()}));
        return new Response(null,{status:101,webSocket:client});
      }
      if(path==='/api/catalog'&&request.method==='GET')return json(this.catalog());
      if(path==='/api/favorites'&&request.method==='POST'){
        if(Number(request.headers.get('Content-Length')||0)>2*1024*1024)fail('收藏资料过多',413);
        const change=await request.json();
        if(!Array.isArray(change.changes)||!change.changes.length||change.changes.length>10000||change.changes.some(v=>!v||typeof v.id!=='string'||typeof v.saved!=='boolean'))fail('收藏格式不正确');
        this.ctx.storage.transactionSync(()=>{
          for(const {id,saved} of change.changes){
            if(![...this.sql.exec('SELECT id FROM products WHERE id=?',id)].length)fail('卡片已删除，请点击“同步资料”后重试',409);
            if(saved)this.sql.exec('INSERT OR IGNORE INTO favorites VALUES (?)',id);
            else this.sql.exec('DELETE FROM favorites WHERE product_id=?',id);
          }
          this.sql.exec("UPDATE meta SET value=? WHERE key='revision'",this.revision()+1);
        });
        this.broadcast();return json(this.catalog());
      }
      if(path==='/api/order'&&request.method==='POST'){
        if(Number(request.headers.get('Content-Length')||0)>2*1024*1024)fail('排序资料过多',413);
        const change=await request.json();
        if(!Array.isArray(change.ids)||change.ids.length>10000||change.ids.some(id=>typeof id!=='string')||new Set(change.ids).size!==change.ids.length||!Number.isInteger(change.revision))fail('卡片顺序格式不正确');
        this.ctx.storage.transactionSync(()=>{
          if(change.revision!==this.revision())fail('共享资料刚被其他人修改，请点击“同步资料”后再调整顺序',409);
          const ids=new Set([...this.sql.exec('SELECT id FROM products')].map(p=>p.id));
          if(ids.size!==change.ids.length||change.ids.some(id=>!ids.has(id)))fail('卡片已发生变化，请点击“同步资料”后重试',409);
          this.sql.exec('DELETE FROM card_order');
          change.ids.forEach((id,index)=>this.sql.exec('INSERT INTO card_order VALUES (?,?)',id,index));
          this.sql.exec("UPDATE meta SET value=? WHERE key='revision'",this.revision()+1);
        });
        this.broadcast();return json(this.catalog());
      }
      if(path==='/api/health')return json({ok:true,storage:'sqlite',revision:this.revision()});
      if(path==='/api/cleanup-images'&&request.method==='POST')return json(this.cleanupImages());
      const match=/^\/media\/([a-f0-9]{64})$/.exec(path);
      if(match&&['GET','HEAD'].includes(request.method)){
        const image=[...this.sql.exec('SELECT * FROM images WHERE id=?',match[1])][0];
        if(!image)return json({error:'图片已删除或不存在'},404);
        const headers={'Content-Type':image.type,'Content-Length':String(image.size),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
        if(request.method==='HEAD')return new Response(null,{headers});
        // Read one bounded chunk at a time instead of loading a full image into memory.
        let part=0;const sql=this.sql,id=image.id;
        return new Response(new ReadableStream({pull(controller){const row=[...sql.exec('SELECT data FROM chunks WHERE image_id=? AND part=?',id,part++)][0];if(row)controller.enqueue(new Uint8Array(row.data));else controller.close();}}),{headers});
      }
      if(path==='/api/images'&&request.method==='POST'){
        const type=request.headers.get('Content-Type')?.split(';')[0];
        if(!['image/jpeg','image/png','image/webp'].includes(type))fail('请选择 JPG、PNG 或 WebP 图片');
        if(Number(request.headers.get('Content-Length')||0)>MAX_IMAGE)fail('单张图片不能超过 40MB',413);
        const buffer=await request.arrayBuffer();if(!buffer.byteLength||buffer.byteLength>MAX_IMAGE)fail('图片为空或超过 40MB',413);
        const head=new Uint8Array(buffer,0,Math.min(buffer.byteLength,12));
        const valid=type==='image/jpeg'?head[0]===255&&head[1]===216&&head[2]===255:type==='image/png'?[137,80,78,71,13,10,26,10].every((v,i)=>head[i]===v):new TextDecoder().decode(head).startsWith('RIFF')&&new TextDecoder().decode(head.slice(8))==='WEBP';
        if(!valid)fail('图片内容与文件格式不符');
        const id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)),b=>b.toString(16).padStart(2,'0')).join('');
        this.ctx.storage.transactionSync(()=>{
          if([...this.sql.exec('SELECT id FROM images WHERE id=?',id)].length)return;
          this.sql.exec('INSERT INTO images VALUES (?,?,?,?)',id,type,buffer.byteLength,Date.now());
          for(let offset=0,part=0;offset<buffer.byteLength;offset+=CHUNK,part++)this.sql.exec('INSERT INTO chunks VALUES (?,?,?)',id,part,buffer.slice(offset,offset+CHUNK));
        });
        if(await this.ctx.storage.getAlarm()===null)await this.ctx.storage.setAlarm(Date.now()+3600000);
        return json({src:'/media/'+id,size:buffer.byteLength});
      }
      if(path==='/api/commit'&&request.method==='POST'){
        if(Number(request.headers.get('Content-Length')||0)>4*1024*1024)fail('单次资料过多，请分批保存',413);
        const change=await request.json();
        if(!Array.isArray(change.upserts)||!Array.isArray(change.deletes)||change.upserts.length+change.deletes.length>500)fail('保存格式不正确');
        const incoming=change.upserts.map(raw=>({value:product(raw),baseRevision:raw.revision??0}));
        const remove=change.deletes;
        if(new Set([...incoming.map(p=>p.value.id),...remove.map(p=>p.id)]).size!==incoming.length+remove.length)fail('一张卡片不能重复保存或同时删除');
        this.ctx.storage.transactionSync(()=>{
          for(const entry of [...incoming.map(p=>({id:p.value.id,revision:p.baseRevision})),...remove]){
            if(typeof entry.id!=='string'||!Number.isInteger(entry.revision))fail('保存版本格式不正确');
            const old=[...this.sql.exec('SELECT revision FROM products WHERE id=?',entry.id)][0];
            if((old?.revision??0)!==entry.revision)fail('此卡片刚被其他人修改或删除，请关闭编辑，刷新资料后重试',409);
          }
          for(const {value:p} of incoming){
            const duplicate=[...this.sql.exec('SELECT id FROM products WHERE sku=? AND id<>?',p.sku,p.id)][0];
            if(duplicate&&!remove.some(d=>d.id===duplicate.id))fail('款号已被其他人收录，请刷新后追加到已有卡片',409);
            for(const src of p.images)if(![...this.sql.exec('SELECT id FROM images WHERE id=?',mediaId(src))].length)fail('图片已被删除，请重新上传',409);
          }
          const candidates=new Set();
          for(const id of [...incoming.map(p=>p.value.id),...remove.map(p=>p.id)]){
            for(const row of this.sql.exec('SELECT image_id FROM refs WHERE product_id=?',id))candidates.add(row.image_id);
            this.sql.exec('DELETE FROM refs WHERE product_id=?',id);
          }
          for(const entry of remove){this.sql.exec('DELETE FROM products WHERE id=?',entry.id);this.sql.exec('DELETE FROM card_order WHERE product_id=?',entry.id);this.sql.exec('DELETE FROM favorites WHERE product_id=?',entry.id);}
          const revision=this.revision()+1;
          for(const {value:p} of incoming){
            p.revision=revision;
            this.sql.exec('INSERT INTO products VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET sku=excluded.sku,data=excluded.data,revision=excluded.revision',p.id,p.sku,JSON.stringify(p),revision);
            for(const src of p.images)this.sql.exec('INSERT INTO refs VALUES (?,?)',p.id,mediaId(src));
          }
          for(const id of candidates){if(![...this.sql.exec('SELECT product_id FROM refs WHERE image_id=? LIMIT 1',id)].length){this.sql.exec('DELETE FROM chunks WHERE image_id=?',id);this.sql.exec('DELETE FROM images WHERE id=?',id);}}
          this.sql.exec("UPDATE meta SET value=? WHERE key='revision'",revision);
        });
        this.broadcast();return json(this.catalog());
      }
      return json({error:'接口不存在'},404);
    }catch(error){return json({error:error.status?error.message:'保存或读取失败，请稍后重试'},error.status||500);}
  }
  webSocketMessage(ws,message){if(message==='ping')ws.send('pong');}
  webSocketClose(ws,code,reason){if(code!==1006)ws.close(code>=1000&&code<5000&&![1004,1005,1015].includes(code)?code:1000,reason);}
  async alarm(){
    this.cleanupImages();
    if([...this.sql.exec('SELECT id FROM images WHERE id NOT IN (SELECT image_id FROM refs) LIMIT 1')].length)await this.ctx.storage.setAlarm(Date.now()+3600000);
  }
}

export default {
  async fetch(request,env){
    const url=new URL(request.url);
    if(url.pathname.startsWith('/api/')||url.pathname.startsWith('/media/')){
      const origin=request.headers.get('Origin');
      const pagesOrigin='https://xie1106.github.io';
      const allowed=!origin||origin===url.origin||origin===pagesOrigin;
      if(!allowed)return json({error:'不接受来自其他网站的写入'},403);
      if(!['GET','HEAD'].includes(request.method)&&request.headers.get('Sec-Fetch-Site')==='cross-site'&&origin!==pagesOrigin)return json({error:'不接受来自其他网站的写入'},403);
      const cors=origin===pagesOrigin?{'Access-Control-Allow-Origin':pagesOrigin,'Vary':'Origin'}:{};
      if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...cors,'Access-Control-Allow-Methods':'GET, HEAD, POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Access-Control-Max-Age':'600'}});
      const library=env.LIBRARY.get(env.LIBRARY.idFromName('subcrew-main'));
      const response=await library.fetch(request);
      if(response.status===101)return response;
      const headers=new Headers(response.headers);for(const [k,v] of Object.entries(cors))headers.set(k,v);
      return new Response(response.body,{status:response.status,headers});
    }
    const response=await env.ASSETS.fetch(request);
    const headers=new Headers(response.headers);
    headers.set('X-Content-Type-Options','nosniff');headers.set('Referrer-Policy','strict-origin-when-cross-origin');
    headers.set('Content-Security-Policy',"default-src 'self'; script-src 'self' blob: 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; base-uri 'self'; object-src 'none'; frame-ancestors 'self'");
    if(/\.(js|css)$/.test(url.pathname)||!url.pathname.split('/').pop().includes('.'))headers.set('Cache-Control','no-cache');
    return new Response(response.body,{status:response.status,headers});
  }
};
