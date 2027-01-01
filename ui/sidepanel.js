'use strict';
let tab=null, config=null, siteInfo=null, view='read', busy=false, currentJob=null, readState=null, fontSize=16;
function changeView(v,keepOutput=false){
  view=v;
  for(const b of document.querySelectorAll('[data-view]')){
    b.classList.toggle('chosen',v===b.dataset.view);$(b.dataset.view).hidden=v!==b.dataset.view;
  }
  if(config)$('model').textContent=config.ready?(view==='screen'?config.vision:config.model):'尚未配置';
  if(!keepOutput&&v==='read'){$('output').hidden=true;message()}
}
function renderSiteBox(info){
  siteInfo=info;
  $('siteHost').textContent=info?.host||'当前网站';
  $('siteState').textContent=info?.label||(info?.allowed?'允许翻译和发送网页内容':'本站已暂停翻译请求');
  $('siteToggle').textContent=info?.allowed?'暂停本站':'开启本站';
  $('siteBox').classList.toggle('sensitive',!info?.allowed&&info?.reason==='sensitive');
}
function renderReader(r){
  readState=r||null;
  const active=!!r;
  $('startRead').textContent=active?'重新开始':'开启阅读';
  $('pauseRead').hidden=!active;
  $('stopRead').hidden=!active;
  $('pauseRead').textContent=r?.paused?'继续':'暂停';
  $('retryRead').hidden=!r?.error;
  const box=$('readerBox');
  box.style.fontSize=fontSize+'px';
  if(!r){
    box.replaceChildren(Object.assign(document.createElement('p'),{className:'muted',textContent:'点击「开启阅读」，译文会跟随当前标签页的翻页和滚动实时显示在这里。'}));
    return;
  }
  const nodes=[];
  if(r.error)nodes.push(Object.assign(document.createElement('p'),{className:'error',textContent:r.error}));
  if(r.lines?.length){
    for(const line of r.lines)nodes.push(Object.assign(document.createElement('p'),{textContent:line}));
  }else if(!r.error){
    const text=r.paused?'已暂停。继续后会读取当前可见的书页。':r.busy?'正在翻译当前页…':'暂未找到可见正文。请翻页或滚动试试。图片书页可切到「截图翻译」。';
    nodes.push(Object.assign(document.createElement('p'),{className:'muted',textContent:text}));
  }
  box.replaceChildren(...nodes);
  $('hint').textContent=r.paused?'已暂停':r.busy?'翻译中…':'阅读侧栏 · '+r.lang;
}
function previewOff(){
  $('preview').removeAttribute('src');$('preview').hidden=true;$('send').hidden=true;
}
function applyPopupJob(job,switchView=false){
  currentJob=job||null;
  if(!job)return;
  if(switchView&&['manual','screen'].includes(job.view))changeView(job.view,true);
  if(job.kind==='text'&&job.source&&!$('source').value)$('source').value=job.source;
  if(job.status==='pending'){
    $('clearOutput').textContent='取消翻译';
    $('copy').hidden=true;
    $('result').textContent=job.result||'正在等待模型响应…';
    $('output').hidden=false;
    message(job.result?'正在流式输出…':'正在后台翻译…');
  }else if(job.status==='done'){
    $('clearOutput').textContent='清除结果';
    $('copy').hidden=false;
    message();
    $('result').textContent=job.result||'';
    $('output').hidden=false;
  }else if(job.status==='error'){
    $('clearOutput').textContent='清除结果';
    $('copy').hidden=false;
    $('output').hidden=true;
    message(job.error||'翻译失败，请重试。',true);
  }
}
async function run(fn){
  if(busy)return;
  busy=true;
  const buttons=[...document.querySelectorAll('main button,main select')];
  buttons.forEach(b=>b.disabled=true);
  try{await fn()}
  catch(e){message(e.message,true)}
  finally{busy=false;buttons.forEach(b=>b.disabled=false)}
}
async function syncTab(){
  const [active]=await chrome.tabs.query({active:true,currentWindow:true});
  if(!active)return;
  tab=active;
  config=await call('status',{id:tab.id});
  $('lang').value=config.lang;
  $('model').textContent=config.ready?(view==='screen'?config.vision:config.model):'尚未配置';
  renderSiteBox(await call('siteInfo',{id:tab.id}));
  renderReader(await call('readingState',{id:tab.id}));
  if(!tab.incognito&&view!=='read'){
    const job=await call('popupTaskGet').catch(()=>null);
    if(job)applyPopupJob(job);
  }
}
$('options').onclick=()=>chrome.runtime.openOptionsPage();
$('siteToggle').onclick=()=>run(async()=>{
  if(!tab)return;
  renderSiteBox(await call('siteRule',{id:tab.id,allowed:!siteInfo?.allowed}));
  renderReader(await call('readingState',{id:tab.id}));
});
for(const b of document.querySelectorAll('[data-view]'))b.onclick=()=>changeView(b.dataset.view);
$('lang').onchange=()=>run(async()=>{
  await call('lang',{lang:$('lang').value});
  if(config?.s)message('已保存，重新开始阅读即可切换语言。');
});
$('startRead').onclick=()=>run(async()=>{
  if(!tab)return;
  message();
  await call('start',{id:tab.id,mode:'read',nativeSide:true});
  renderReader(await call('readingState',{id:tab.id}));
});
$('pauseRead').onclick=()=>run(async()=>{
  if(!tab||!readState)return;
  await call('pause',{id:tab.id,token:readState.token,paused:!readState.paused});
  renderReader(await call('readingState',{id:tab.id}));
});
$('stopRead').onclick=()=>run(async()=>{
  if(!tab)return;
  await call('stop',{id:tab.id});
  renderReader(null);
});
$('retryRead').onclick=()=>run(async()=>{
  if(!tab||!readState)return;
  await call('retry',{id:tab.id,token:readState.token});
});
$('fontDown').onclick=()=>{fontSize=Math.max(12,fontSize-1);$('readerBox').style.fontSize=fontSize+'px'};
$('fontUp').onclick=()=>{fontSize=Math.min(30,fontSize+1);$('readerBox').style.fontSize=fontSize+'px'};
$('copyRead').onclick=async()=>{
  try{await navigator.clipboard.writeText($('readerBox').innerText);message('已复制阅读译文')}
  catch{message('请选中译文后复制。',true)}
};
$('capture').onclick=()=>run(async()=>{
  previewOff();$('output').hidden=true;
  if(!tab||!/^https?:/.test(tab.url||''))throw Error('请在普通网页或在线阅读器中截图。');
  let data;
  try{data=await chrome.tabs.captureVisibleTab(tab.windowId,{format:'jpeg',quality:86})}
  catch{throw Error('浏览器未允许截图。请先用系统截图工具截取书页，回到这里按 Ctrl + V。')}
  $('preview').src=data;$('preview').hidden=false;$('send').hidden=false;
});
document.addEventListener('paste',e=>{
  if(view!=='screen'||busy||!e.isTrusted)return;
  const file=[...e.clipboardData.files].find(f=>f.type.startsWith('image/'));
  if(!file){message('剪贴板中没有图片。',true);return}
  e.preventDefault();
  run(async()=>{
    previewOff();$('output').hidden=true;
    if(file.size>25000000)throw Error('请截取更小的图片。');
    const bitmap=await createImageBitmap(file);
    const scale=Math.min(1,3200/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
    $('preview').src=canvas.toDataURL('image/jpeg',.9);
    $('preview').hidden=false;$('send').hidden=false;
  });
});
function translateInput(image){
  return run(async()=>{
    if(!tab)return;
    const text=$('source').value.trim();
    if(!image&&!text)throw Error('请先输入要翻译的文字。');
    $('output').hidden=true;
    const privateWindow=!!tab.incognito;
    if(privateWindow){
      message('正在翻译…');
      const result=image?await call('image',{id:tab.id,image:$('preview').src,privateWindow}):await call('text',{id:tab.id,text,privateWindow});
      if(image)previewOff();
      message();$('result').textContent=result;$('output').hidden=false;
      return;
    }
    const payload=image?{id:tab.id,kind:'image',image:$('preview').src,privateWindow}:{id:tab.id,kind:'text',text,privateWindow};
    if(image)previewOff();
    applyPopupJob(await call('popupTaskStart',payload));
  });
}
$('send').onclick=()=>translateInput(true);
$('translate').onclick=()=>translateInput(false);
$('copy').onclick=async()=>{
  try{await navigator.clipboard.writeText($('result').textContent);message('已复制')}
  catch{message('请选中译文后复制。',true)}
};
$('clearOutput').onclick=async()=>{
  $('output').hidden=true;$('result').textContent='';message();
  currentJob=null;
  if(!tab?.incognito)await call('popupTaskClear').catch(()=>{});
};
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area!=='session')return;
  if(tab&&changes['read'+tab.id])renderReader(changes['read'+tab.id].newValue||null);
  if(changes.popupJob&&!tab?.incognito){
    const next=changes.popupJob.newValue;
    if(next&&(view===next.view||currentJob?.jobId===next.jobId))applyPopupJob(next);
  }
});
chrome.tabs.onActivated.addListener(()=>{syncTab().catch(()=>{})});
chrome.tabs.onUpdated.addListener((tabId,info)=>{if(tab?.id===tabId&&(info.status==='complete'||info.url))syncTab().catch(()=>{})});
syncTab().catch(e=>message(e.message,true));
