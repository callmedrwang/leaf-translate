'use strict';
const session=chrome.storage.session, jobs=new Map();
const slot=id=>'tab'+id;
const hold=id=>'hold'+id;
const readSlot=id=>'read'+id;
const POPUP_JOB_KEY='popupJob';
let popupController=null;
async function state(id){
  const current=await session.get([slot(id),hold(id)]);
  const s=current[slot(id)];
  if(s)s.paused=current[hold(id)]===s.token;
  return s;
}
async function siteOf(id){
  try{return new URL((await chrome.tabs.get(id)).url||'').hostname.toLowerCase()}catch{return ''}
}
async function siteAllowed(id){
  const host=await siteOf(id);
  const {rules,protectSensitive}=await sitePrefs();
  return evaluateSite(host,rules,protectSensitive);
}
async function pauseTab(id,token,paused){
  const s=await state(id);
  if(!s||s.token!==token)throw Error('本次翻译已结束。');
  if(paused)await session.set({[hold(id)]:token});
  else await session.remove(hold(id));
  await tell(id,{op:'paused',token,paused}).catch(()=>{});
  const r=(await session.get(readSlot(id)))[readSlot(id)];
  if(r&&r.token===token)await session.set({[readSlot(id)]:{...r,paused,updatedAt:Date.now()}});
  return paused;
}
const tell=(id,message,frameId)=>chrome.tabs.sendMessage(id,message,frameId===undefined?{}:{frameId});
const topSend=(id,message)=>tell(id,message,0).catch(()=>{});
function cancel(id){
  jobs.get(id)?.controller.abort();
  jobs.delete(id);
}
async function forget(id){
  cancel(id);
  await session.remove([slot(id),hold(id),readSlot(id)]);
}
chrome.tabs.onRemoved.addListener(forget);
chrome.webNavigation.onCommitted.addListener(e=>{if(e.frameId===0)forget(e.tabId)});
chrome.runtime.onInstalled.addListener(()=>{
  chrome.contextMenus.removeAll(()=>{
    for(const [id,title,contexts] of [
      ['select','用页译翻译所选文字',['selection']],['toggle','翻译网页 / 恢复原文',['page','frame']],
      ['read','打开 / 关闭阅读侧栏',['page','frame']]]){
      chrome.contextMenus.create({id,title,contexts});
    }
  });
});
async function stop(id){
  await forget(id);
  await tell(id,{op:'stop'}).catch(()=>{});
}
async function stopAll(){
  const states=await session.get(null);
  await Promise.all(Object.keys(states).filter(k=>/^tab\d+$/.test(k)).map(k=>stop(Number(k.slice(3)))));
}
const noPage='无法连接网页，请刷新后重试。浏览器内部页面和部分 PDF 可使用手动翻译。';
async function start(id,mode,refresh=false,nativeSide=false){
  const c=await settings();
  endpoint(c);
  const site=await siteAllowed(id);
  if(!site.allowed){
    throw Error(site.reason==='sensitive'
      ?'当前网站触发了敏感网站保护（网银 / 密码管理器 / 支付等）。如确需翻译，请在弹窗「本站设置」或设置页「站点与隐私」中手动允许。'
      :'本站已暂停翻译。请在插件弹窗的「本站设置」或设置页「站点与隐私」中重新开启。');
  }
  if(!['read','dual','only'].includes(mode))throw Error('请选择翻译模式。');
  try{await tell(id,{op:'ping'},0)}catch{throw Error(noPage)}
  const prefs=await cachePrefs();
  const enabled=prefs.enabled&&!(await chrome.tabs.get(id)).incognito;
  const force=enabled&&(await reserveForce('take')||refresh);
  cancel(id);
  const s={mode,nativeSide:!!nativeSide,token:crypto.randomUUID(),lang:c.lang,single:!!c.single,used:0,calls:0,paused:false,pace:prefs.pace,enabled,force,site:site.host,visibleOnly:!!c.visibleOnly};
  await session.set({[slot(id)]:s,[readSlot(id)]:{token:s.token,mode,lang:s.lang,paused:false,lines:[],busy:true,error:'',score:0,updatedAt:Date.now()}});
  try{await tell(id,{op:'start',s})}catch{await forget(id);throw Error(noPage)}
  return s;
}
async function command(id,cmd,info){
  try{
    if(cmd==='select'){
      if(info?.selectionText)await tell(id,{op:'selection',text:info.selectionText},info.frameId||0);
      else await tell(id,{op:'selected'});
      return;
    }
    const active=await state(id);
    if(active && (cmd==='toggle'||active.mode==='read'))return stop(id);
    await start(id,cmd==='read'?'read':(await settings()).mode);
  }catch(e){
    await topSend(id,{op:'notice',text:e.message});
  }
}
chrome.contextMenus.onClicked.addListener((info,tab)=>command(tab.id,info.menuItemId,info));
chrome.commands.onCommand.addListener(async cmd=>{
  const [tab]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
  if(tab)await command(tab.id,cmd);
});
function validate(list){
  if(!Array.isArray(list)||!list.length||list.length>15||list.some(x=>typeof x!=='string'||!x.trim())||list.join('').length>8500)throw Error('请选取 8500 字以内的文字。');
}
async function batch(id,m){
  validate(m.list);
  const s=await state(id);
  if(!s||m.token!==s.token)throw Error('已停止。');
  if(s.paused)return null;
  let job=jobs.get(id);
  if(!job || job.token!==s.token){
    job={...s,controller:new AbortController(),cache:new Map(),tail:Promise.resolve()};
    jobs.set(id,job);
  }
  const work=job.tail.then(async()=>{
    if(job.controller.signal.aborted)throw Error('已停止。');
    const missing=[...new Set(m.list.filter(x=>!job.cache.has(x)))];
    if(missing.length){
      const c={...await settings(),lang:s.lang};
      let sent=false;
      const translated=await cachedValues(c,missing,{...s,site:s.site},async parts=>{
        const size=parts.join('').length;
        if(job.used+size>80000||job.calls>=150)throw Error('已达本次翻译上限，重新启动翻译可继续。');
        const now=await state(id);
        if(now?.token!==job.token||job.controller.signal.aborted)throw Error('已停止。');
        if(now.paused)return null;
        job.calls++;
        job.used+=size;
        sent=true;
        const response=translate(c,parts,job.controller.signal);
        const accounting=session.set({[slot(id)]:{...now,used:job.used,calls:job.calls}});
        return (await Promise.all([response,accounting]))[0];
      });
      if(!translated)return null;
      missing.forEach((x,i)=>job.cache.set(x,translated[i]));
      if(sent&&s.pace&&job.calls%s.pace===0&&!job.controller.signal.aborted){
        await pauseTab(id,s.token,true);
      }
    }
    return m.list.map(x=>job.cache.get(x));
  });
  job.tail=work.catch(()=>{});
  return work;
}
async function startPopupTask(m,sender){
  const image=m.kind==='image';
  if(!image)validate([m.text]);
  popupController?.abort();
  const ctl=popupController=new AbortController();
  const jobId=crypto.randomUUID();
  const base={
    jobId,
    status:'pending',
    kind:image?'image':'text',
    view:image?'screen':'manual',
    source:image?'':m.text,
    result:'',
    updatedAt:Date.now()
  };
  await session.set({[POPUP_JOB_KEY]:base});
  let lastPush=0, chain=Promise.resolve();
  const onDelta=partial=>{
    const now=Date.now();
    if(now-lastPush<80)return;
    lastPush=now;
    chain=chain.then(async()=>{
      const current=(await session.get(POPUP_JOB_KEY))[POPUP_JOB_KEY];
      if(current?.jobId===jobId&&current.status==='pending'){
        await session.set({[POPUP_JOB_KEY]:{...base,result:partial,updatedAt:now}});
      }
    }).catch(()=>{});
  };
  standalone(m,sender,image,onDelta,ctl.signal).then(
    async result=>{
      await chain;
      if(popupController===ctl)popupController=null;
      const current=(await session.get(POPUP_JOB_KEY))[POPUP_JOB_KEY];
      if(current?.jobId===jobId){
        await session.set({[POPUP_JOB_KEY]:{...base,status:'done',result,updatedAt:Date.now()}});
      }
    },
    async e=>{
      await chain;
      if(popupController===ctl)popupController=null;
      const current=(await session.get(POPUP_JOB_KEY))[POPUP_JOB_KEY];
      if(current?.jobId===jobId){
        await session.set({[POPUP_JOB_KEY]:{...base,status:'error',error:e.message,updatedAt:Date.now()}});
      }
    }
  );
  return base;
}
async function saveReadingReport(id,s,report){
  if(s.mode!=='read')return;
  const prev=(await session.get(readSlot(id)))[readSlot(id)];
  if(!report.aggregated&&prev?.token===s.token&&prev.score>(report.score||0)&&!report.error&&!(report.lines?.length))return;
  await session.set({[readSlot(id)]:{
    token:s.token,
    mode:s.mode,
    lang:s.lang,
    paused:!!s.paused,
    score:report.score||0,
    lines:Array.isArray(report.lines)?report.lines.slice(0,200):[],
    busy:!!report.busy,
    error:report.error||'',
    updatedAt:Date.now()
  }});
}
async function handle(m,sender){
  const ui=sender.url?.startsWith(chrome.runtime.getURL(''));
  const id=ui?m.id:sender.tab?.id;
  if(m.op==='options')return chrome.runtime.openOptionsPage();
  if(m.op==='init'){
    const c=await settings();
    const site=await siteAllowed(id);
    return {select:c.select,s:await state(id),site};
  }
  if(m.op==='stop')return stop(id);
  if(m.op==='pause'&&(ui||sender.frameId===0))return pauseTab(id,m.token,!!m.paused);
  if(m.op==='retry'&&(ui||sender.frameId===0)){
    const s=await state(id);
    if(s?.mode==='read'&&s.token===m.token)return tell(id,{op:'retry',token:s.token});
    throw Error('请重新打开阅读侧栏。');
  }
  if(m.op==='batch')return batch(id,m);
  if(m.op==='relay'&&!ui){
    const s=await state(id);
    if(s&&s.token===m.token){
      await saveReadingReport(id,s,m.report||{});
      return topSend(id,{op:'report',frame:sender.frameId,...m.report,token:m.token});
    }
    return;
  }
  if(m.op==='readingSync'&&!ui&&sender.frameId===0){
    const s=await state(id);
    if(s&&s.token===m.token)await saveReadingReport(id,s,{...(m.report||{}),aggregated:true});
    return;
  }
  if(m.op==='text'){
    validate([m.text]);
    return standalone(m,sender);
  }
  if(!ui&&sender.frameId===0&&m.op==='crop')return captureRegion(sender.tab,m.rect);
  if(!ui&&sender.frameId===0&&m.op==='readCrop')return standalone(m,sender,true);
  if(!ui)throw Error('此操作仅限扩展设置页。');
  if(m.op==='popupTaskStart')return startPopupTask(m,sender);
  if(m.op==='popupTaskGet')return (await session.get(POPUP_JOB_KEY))[POPUP_JOB_KEY]||null;
  if(m.op==='popupTaskClear'){
    popupController?.abort();
    popupController=null;
    return session.remove(POPUP_JOB_KEY);
  }
  if(m.op==='readingState')return (await session.get(readSlot(id)))[readSlot(id)]||null;
  if(m.op==='cacheInfo')return cacheInfo();
  if(m.op==='siteInfo')return siteAllowed(id);
  if(m.op==='siteRule'){
    const host=await siteOf(id);if(!host)throw Error('当前页面没有可识别的网站域名。');
    const {rules,protectSensitive}=await sitePrefs();
    rules[host]=!!m.allowed;
    await chrome.storage.local.set({siteRules:rules});
    if(!m.allowed)await stop(id);
    return evaluateSite(host,rules,protectSensitive);
  }
  if(m.op==='siteRulesInfo'){
    const {rules,protectSensitive}=await sitePrefs();
    return {rules,protectSensitive,defaults:DEFAULT_SENSITIVE_DOMAINS};
  }
  if(m.op==='siteRuleSet'){
    const host=normalizeHost(m.host);
    if(!host)throw Error('请输入有效的域名，例如 example.com。');
    const {rules,protectSensitive}=await sitePrefs();
    rules[host]=!!m.allowed;
    await chrome.storage.local.set({siteRules:rules});
    return {rules,protectSensitive,defaults:DEFAULT_SENSITIVE_DOMAINS};
  }
  if(m.op==='siteRuleRemove'){
    const host=normalizeHost(m.host);
    const {rules,protectSensitive}=await sitePrefs();
    delete rules[host];
    await chrome.storage.local.set({siteRules:rules});
    return {rules,protectSensitive,defaults:DEFAULT_SENSITIVE_DOMAINS};
  }
  if(m.op==='sensitiveToggle'){
    await locked;
    const {rules}=await sitePrefs();
    const protectSensitive=!!m.enabled;
    await chrome.storage.local.set({privacy:{protectSensitive}});
    return {rules,protectSensitive,defaults:DEFAULT_SENSITIVE_DOMAINS};
  }
  if(m.op==='reading'){
    await locked;
    const reading={enabled:!!m.enabled,pace:[1,3,5].includes(m.pace)?m.pace:0};
    await chrome.storage.local.set({reading});
    if(!reading.enabled)await reserveForce(false);
    return reading;
  }
  if(m.op==='forceNext'){await reserveForce(!!m.armed);return}
  if(m.op==='cacheClear'){
    await stopAll();
    cacheGeneration++;
    await cacheOp('readwrite',store=>[store.clear()]);
    await chrome.storage.local.remove('cacheWarning');
    await reserveForce(false);
    return;
  }
  if(m.op==='cacheClearSite'){
    await cacheClearSite(m.site);
    return cacheInfo();
  }
  if(m.op==='sessions'){
    const tabs=await chrome.tabs.query({});
    const states=await session.get(null);
    return tabs.filter(t=>!t.incognito&&states[slot(t.id)]).map(t=>{
      const s=states[slot(t.id)];
      return {id:t.id,title:t.title||'网页',token:s.token,paused:states[hold(t.id)]===s.token,calls:s.calls,mode:s.mode};
    });
  }
  if(m.op==='refreshPage'){
    const s=await state(id);
    if(!s||m.token!==s.token)throw Error('请刷新设置页后重试。');
    return start(id,s.mode,true);
  }
  if(m.op==='region'){
    endpoint(await settings());
    try{await tell(id,{op:'region'},0)}catch{throw Error(noPage)}
    return;
  }
  if(m.op==='config')return settings();
  if(m.op==='suiteExport')return buildLeafSuiteExport(await settings(),!!m.includeKey);
  if(m.op==='suiteImport'){
    const current=await settings();
    const patch=parseLeafSuiteImport(m.raw);
    const merged={...defaults,...current,...patch};
    const prevOrigin=(()=>{try{return new URL(current.url).origin}catch{return ''}})();
    const nextOrigin=(()=>{try{return new URL(merged.url).origin}catch{return ''}})();
    if(!patch.key&&prevOrigin&&nextOrigin&&prevOrigin!==nextOrigin)merged.key='';
    if(merged.url)endpoint({...merged,key:merged.key||'sk-placeholder',model:merged.model||'model'});
    await locked;
    await stopAll();
    await chrome.storage.local.set({config:merged});
    for(const tab of await chrome.tabs.query({})){
      if(tab.id>=0)tell(tab.id,{op:'pref',select:merged.select}).catch(()=>{});
    }
    return merged;
  }
  if(m.op==='models')return models(m.c);
  if(m.op==='save'||m.op==='test'){
    const c={...defaults,...m.c};
    const url=endpoint(c);
    if(m.op==='test'){
      const sample=await translate(c,c.single?['Hello, world!']:['Hello, world!','Welcome to the library.']);
      return sample.join('  ');
    }
    await locked;
    await stopAll();
    await chrome.storage.local.set({config:c});
    for(const tab of await chrome.tabs.query({})){
      if(tab.id>=0)tell(tab.id,{op:'pref',select:c.select}).catch(()=>{});
    }
    return url;
  }
  if(m.op==='clear'){
    await stopAll();
    await chrome.storage.local.remove('config');
    return;
  }
  if(m.op==='status'){
    const c=await settings();
    let ready=true;
    try{endpoint(c)}catch{ready=false}
    return {s:await state(id),ready,lang:c.lang,mode:c.mode,model:c.model,vision:c.vision||c.model,armed:await reserveForce('peek')};
  }
  if(m.op==='lang'){
    const c=await settings();
    await chrome.storage.local.set({config:{...c,lang:m.lang}});
    return;
  }
  if(m.op==='start')return start(id,m.mode,false,!!m.nativeSide);
  if(m.op==='image')return standalone(m,sender,true);
  throw Error('未知请求。');
}
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
  handle(m,sender).then(data=>reply({ok:true,data}),e=>reply({ok:false,error:e.message,canSplit:!!e.canSplit}));
  return true;
});
