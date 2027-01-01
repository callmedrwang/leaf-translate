'use strict';
// Keep only the digest and the translation. The digest never includes an API key.
const CACHE_MAX_ENTRIES=5000;
const CACHE_TTL_DAYS=90;
const CACHE_TTL_MS=CACHE_TTL_DAYS*24*60*60*1000;
let dbPromise,cacheGeneration=0,pruning=false;
function cacheDB(){
  if(!dbPromise){
    dbPromise=new Promise((resolve,reject)=>{
      const r=indexedDB.open('leaf-translations',1);
      r.onupgradeneeded=()=>r.result.createObjectStore('entries');
      r.onerror=()=>reject(r.error);
      r.onsuccess=()=>{
        r.result.onversionchange=()=>{r.result.close();dbPromise=null};
        resolve(r.result);
      };
    }).catch(e=>{dbPromise=null;throw e});
  }
  return dbPromise;
}
async function cacheOp(mode,fn){
  const db=await cacheDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('entries',mode);
    const requests=fn(tx.objectStore('entries'));
    tx.oncomplete=()=>resolve(requests.map(r=>r.result));
    tx.onabort=()=>reject(tx.error);
  });
}
async function digest(c,text,image,site=''){ 
  const meta=[2,site,endpoint(c),c.lang,c.style,image?'image':'text',image?(c.vision||c.model):c.model];
  const bytes=new TextEncoder().encode(JSON.stringify(meta)+'\n'+text);
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}
async function pruneCache(maxEntries=CACHE_MAX_ENTRIES,ttlMs=CACHE_TTL_MS){
  if(pruning)return;
  pruning=true;
  const version=cacheGeneration;
  const now=Date.now();
  try{
    const kept=[];
    const expired=[];
    await cacheOp('readonly',store=>{
      const request=store.openCursor();
      request.onsuccess=()=>{
        const cursor=request.result;
        if(!cursor)return;
        const record=cursor.value;
        const ts=(record&&typeof record==='object'?(record.accessed||record.created):0)||0;
        if(ts&&now-ts>ttlMs)expired.push(cursor.key);
        else kept.push({key:cursor.key,ts});
        cursor.continue();
      };
      return [];
    });
    if(version!==cacheGeneration)return;
    const toDelete=[...expired];
    if(kept.length>maxEntries){
      kept.sort((a,b)=>a.ts-b.ts);
      for(let i=0;i<kept.length-maxEntries;i++)toDelete.push(kept[i].key);
    }
    if(!toDelete.length)return;
    await cacheOp('readwrite',store=>version!==cacheGeneration?[]:toDelete.map(k=>store.delete(k)));
  }catch{}
  finally{pruning=false}
}
async function touchCache(records,keys,version){
  const now=Date.now();
  const stale=[];
  records.forEach((record,i)=>{
    if(record&&typeof record==='object'&&'value' in record&&(!record.accessed||now-record.accessed>3600000)){
      stale.push({key:keys[i],record:{...record,accessed:now}});
    }
  });
  if(!stale.length||version!==cacheGeneration)return;
  await cacheOp('readwrite',store=>version!==cacheGeneration?[]:stale.map(x=>store.put(x.record,x.key))).catch(()=>{});
}
async function cachedValues(c,items,{image=false,enabled=true,force=false,site=''},load){
  if(!enabled)return load(items);
  const version=cacheGeneration;
  const keys=await Promise.all(items.map(v=>digest(c,v,image,site)));
  let values,records=[];
  try{
    records=force?[]:await cacheOp('readonly',store=>keys.map(k=>store.get(k)));
    values=records.map(record=>record&&typeof record==='object'&&'value' in record?record.value:record);
  }catch{throw Error('本地译文缓存暂时无法读取。请在设置中检查缓存或关闭缓存后重试。')}
  if(records.length)touchCache(records,keys,version);
  const indexes=items.map((_,i)=>i).filter(i=>values[i]===undefined);
  if(!indexes.length)return values;
  const fresh=await load(indexes.map(i=>items[i]));
  if(!fresh)return null;
  indexes.forEach((i,j)=>{values[i]=fresh[j]});
  const now=Date.now();
  try{
    await cacheOp('readwrite',store=>version!==cacheGeneration?[]:indexes.map(i=>store.put({value:values[i],site,created:now,accessed:now},keys[i])));
    const [count]=await cacheOp('readonly',store=>[store.count()]);
    if(count>CACHE_MAX_ENTRIES)pruneCache();
  }catch{
    await chrome.storage.local.set({cacheWarning:'缓存写入失败，部分译文未保存。请检查磁盘剩余空间。'}).catch(()=>{});
  }
  return values;
}
async function cachePrefs(){
  await locked;
  const {reading}=await chrome.storage.local.get('reading');
  return {enabled:true,pace:0,...reading};
}
let forceQueue=Promise.resolve();
function reserveForce(action){
  const work=forceQueue.then(async()=>{
    const armed=!!(await session.get('forceNext')).forceNext;
    if(action==='take'&&armed)await session.remove('forceNext');
    if(typeof action==='boolean')await session.set({forceNext:action});
    return armed;
  });
  forceQueue=work.catch(()=>{});
  return work;
}
async function cacheInfo(){
  const [records]=await cacheOp('readonly',s=>[s.getAll()]);
  const bySite={};
  for(const record of records){const site=record?.site||'旧版本缓存';bySite[site]=(bySite[site]||0)+1}
  const {cacheWarning}=await chrome.storage.local.get('cacheWarning');
  return {count:records.length,maxEntries:CACHE_MAX_ENTRIES,ttlDays:CACHE_TTL_DAYS,bySite,warning:cacheWarning,force:await reserveForce('peek'),...await cachePrefs()};
}
async function cacheClearSite(site){
  if(!site)throw Error('缺少网站域名。');
  await cacheOp('readwrite',store=>{
    const request=store.openCursor(),actions=[];
    request.onsuccess=()=>{
      const cursor=request.result;
      if(!cursor)return;
      if(cursor.value?.site===site)cursor.delete();
      cursor.continue();
    };
    return actions;
  });
}
async function standalone(m,sender,image=false,onDelta,signal){
  const c=await settings();
  endpoint(c);
  const enabled=(await cachePrefs()).enabled&&!sender.tab?.incognito&&!sender.incognito&&!m.privateWindow;
  const force=enabled&&await reserveForce('take');
  const item=image?m.image:cleanText(m.text);
  const sourceUrl=sender.tab?.url||(m.id?await chrome.tabs.get(m.id).then(t=>t.url).catch(()=> ''):'');
  const site=sourceUrl?new URL(sourceUrl).hostname:'';
  const [out]=await cachedValues(c,[item],{enabled,force,image,site},async parts=>
    image?[await picture(c,parts[0],signal,onDelta)]:translate(c,parts,signal,onDelta));
  return out;
}
