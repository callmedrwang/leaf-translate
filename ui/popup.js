'use strict';
let id,tab,mode,config,view='page',busy=false,currentJob=null;
function pick(v){
  mode=v;
  for(const b of document.querySelectorAll('[data-mode]')){
    const selected=b.dataset.mode===mode;
    b.classList.toggle('chosen',selected);b.setAttribute('aria-pressed',selected);
  }
  $('start').textContent=config?.s?'重新开始翻译':mode==='read'?'打开阅读侧栏':'开始翻译';
}
function changeView(v,keepOutput=false){
  view=v;
  for(const b of document.querySelectorAll('[data-view]')){
    b.classList.toggle('chosen',v===b.dataset.view);$(b.dataset.view).hidden=v!==b.dataset.view;
  }
  $('model').textContent=config.ready?(view==='screen'?config.vision:config.model):'尚未配置';
  if(!keepOutput){$('output').hidden=true;message()}
}
function previewOff(){
  $('preview').removeAttribute('src');$('preview').hidden=true;$('send').hidden=true;
}
function renderSiteBox(info){
  siteInfo=info;
  $('siteHost').textContent=info.host||'当前网站';
  $('siteState').textContent=info.label||(info.allowed?'允许翻译和发送网页内容':'本站已暂停翻译请求');
  $('siteToggle').textContent=info.allowed?'暂停本站':'开启本站';
  $('siteBox').classList.toggle('sensitive',!info.allowed&&info.reason==='sensitive');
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
    message(job.result?'正在流式输出，关闭弹窗也不会中断…':'正在后台翻译，关闭弹窗也不会中断…');
  }else if(job.status==='done'){
    $('clearOutput').textContent='清除结果';
    $('copy').hidden=false;
    message();
    $('result').textContent=job.result||'';
    $('output').hidden=false;
    $('output').scrollIntoView({block:'nearest'});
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
  message();
  try{await fn()}
  catch(e){message(e.message,true)}
  finally{busy=false;buttons.forEach(b=>b.disabled=false)}
}
$('options').onclick=$('configure').onclick=()=>chrome.runtime.openOptionsPage();
$('openSide').onclick=async()=>{
  try{
    if(!chrome.sidePanel?.open)throw Error('当前浏览器版本暂不支持原生侧栏，请升级 Chrome 或 Edge。');
    await chrome.sidePanel.open({windowId:tab.windowId});
    window.close();
  }catch(e){message(e.message,true)}
};
let siteInfo;
$('siteToggle').onclick=()=>run(async()=>{
  renderSiteBox(await call('siteRule',{id,allowed:!siteInfo.allowed}));
});
for(const b of document.querySelectorAll('[data-mode]'))b.onclick=()=>pick(b.dataset.mode);
for(const b of document.querySelectorAll('[data-view]'))b.onclick=()=>changeView(b.dataset.view);
$('lang').onchange=()=>run(async()=>{
  await call('lang',{lang:$('lang').value});
  if(config.s)message('已保存，重新开始翻译即可切换语言。');
});
$('start').onclick=()=>run(async()=>{
  await call('start',{id,mode});window.close();
});
$('stop').onclick=()=>run(async()=>{await call('stop',{id});window.close()});
$('pause').onclick=()=>run(async()=>{
  await call('pause',{id,token:config.s.token,paused:!config.s.paused});window.close();
});
$('region').onclick=()=>run(async()=>{
  await call('region',{id});window.close();
});
$('capture').onclick=()=>run(async()=>{
  previewOff();$('output').hidden=true;
  const [now]=await chrome.tabs.query({active:true,currentWindow:true});
  if(now?.id!==id||!/^https?:/.test(now.url||''))throw Error('请在普通网页或在线阅读器中截图。');
  let data;
  try{data=await chrome.tabs.captureVisibleTab(tab.windowId,{format:'jpeg',quality:86})}
  catch{throw Error('浏览器未允许截图。请先用系统截图工具截取书页，重新打开此页并按 Ctrl + V。')}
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
    const text=$('source').value.trim();
    if(!image&&!text)throw Error('请先输入要翻译的文字。');
    $('output').hidden=true;
    const privateWindow=!!tab.incognito;
    if(privateWindow){
      message('正在翻译，请保持弹窗打开…');
      const result=image?await call('image',{id,image:$('preview').src,privateWindow}):await call('text',{id,text,privateWindow});
      if(image)previewOff();
      message();$('result').textContent=result;$('output').hidden=false;
      $('output').scrollIntoView({block:'nearest'});
      return;
    }
    const payload=image?{id,kind:'image',image:$('preview').src,privateWindow}:{id,kind:'text',text,privateWindow};
    if(image)previewOff();
    const job=await call('popupTaskStart',payload);
    applyPopupJob(job);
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
  if(area!=='session'||!changes.popupJob||tab?.incognito)return;
  const next=changes.popupJob.newValue;
  if(!next)return;
  if(view===next.view||currentJob?.jobId===next.jobId)applyPopupJob(next);
});
run(async()=>{
  [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  id=tab.id;config=await call('status',{id});
  renderSiteBox(await call('siteInfo',{id}));
  $('welcome').hidden=config.ready;
  $('lang').value=config.lang;
  $('stop').hidden=!config.s;
  $('pause').hidden=!config.s;
  $('pause').textContent=config.s?.paused?'继续翻译':'暂停翻译';
  const book=/^https?:\/\/reader\.z-lib\./i.test(tab.url||'')||/litera reader/i.test(tab.title||'');
  if(book)$('bookTip').textContent='LITERA Reader · 放大书页后框选一栏，预览确认后只发送框内图片。可以选中文字的书也可用「网页 → 阅读侧栏」。';
  pick(config.s?.mode||(book?'read':config.mode));changeView(book&&!config.s?'screen':'page');
  if(config.s)$('hint').textContent=(config.s.paused?'已暂停 · ':'')+'已发送 '+config.s.used+' 字符';
  if(config.armed&&!tab.incognito)$('hint').textContent='下次强制重译 · 跳过缓存';
  if(!tab.incognito){
    const job=await call('popupTaskGet').catch(()=>null);
    if(job&&(!config.s||job.status==='pending'))applyPopupJob(job,true);
  }
});
