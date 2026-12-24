'use strict';
let id,tab,mode,config,view='page',busy=false;
function pick(v){
  mode=v;
  for(const b of document.querySelectorAll('[data-mode]')){
    const selected=b.dataset.mode===mode;
    b.classList.toggle('chosen',selected);b.setAttribute('aria-pressed',selected);
  }
  $('start').textContent=config?.s?'重新开始翻译':mode==='read'?'打开阅读侧栏':'开始翻译';
}
function changeView(v){
  view=v;
  for(const b of document.querySelectorAll('[data-view]')){
    b.classList.toggle('chosen',v===b.dataset.view);$(b.dataset.view).hidden=v!==b.dataset.view;
  }
  $('model').textContent=config.ready?(view==='screen'?config.vision:config.model):'尚未配置';
  $('output').hidden=true;message();
}
function previewOff(){
  $('preview').removeAttribute('src');$('preview').hidden=true;$('send').hidden=true;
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
let siteInfo;
$('siteToggle').onclick=()=>run(async()=>{
  siteInfo=await call('siteRule',{id,allowed:!siteInfo.allowed});
  $('siteHost').textContent=siteInfo.host||'当前网站';
  $('siteState').textContent=siteInfo.allowed?'允许翻译和发送网页内容':'本站已暂停翻译请求';
  $('siteToggle').textContent=siteInfo.allowed?'暂停本站':'开启本站';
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
    if(!image&&!$('source').value.trim())throw Error('请先输入要翻译的文字。');
    $('output').hidden=true;
    message('正在翻译，请保持弹窗打开…');
    const privateWindow=!!tab.incognito;
    const result=image?await call('image',{id,image:$('preview').src,privateWindow}):await call('text',{id,text:$('source').value.trim(),privateWindow});
    if(image)previewOff();
    message();$('result').textContent=result;$('output').hidden=false;
    $('output').scrollIntoView({block:'nearest'});
  });
}
$('send').onclick=()=>translateInput(true);
$('translate').onclick=()=>translateInput(false);
$('copy').onclick=async()=>{
  try{await navigator.clipboard.writeText($('result').textContent);message('已复制')}
  catch{message('请选中译文后复制。',true)}
};
run(async()=>{
  [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  id=tab.id;config=await call('status',{id});
  siteInfo=await call('siteInfo',{id});
  $('siteHost').textContent=siteInfo.host||'当前网站';
  $('siteState').textContent=siteInfo.allowed?'允许翻译和发送网页内容':'本站已暂停翻译请求';
  $('siteToggle').textContent=siteInfo.allowed?'暂停本站':'开启本站';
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
});
