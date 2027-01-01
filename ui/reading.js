'use strict';
const modeNames={read:'阅读侧栏',dual:'双语对照',only:'仅看译文'};
const reportReading=(text,bad=false)=>message(text,bad,'readingMsg');
let refreshing=false;
async function redraw(){
  if(refreshing||$('readingPanel').hidden)return;
  refreshing=true;
  try{
    const [info,list]=await Promise.all([call('cacheInfo'),call('sessions')]);
    const cap=info.maxEntries?' / '+info.maxEntries.toLocaleString():'';
    $('entryCount').textContent=info.count.toLocaleString()+cap+' 条译文';
    $('cacheEnabled').checked=info.enabled;
    $('forceNext').checked=info.force;
    $('forceNext').disabled=!info.enabled;
    $('pace').value=String(info.pace);
    const siteList=$('siteCacheList');siteList.replaceChildren();
    for(const [site,count] of Object.entries(info.bySite||{}).sort((a,b)=>b[1]-a[1])){
      const row=document.createElement('div');row.className='cacheline';
      const name=document.createElement('strong');name.textContent=site+' · '+count+' 条';
      const clear=document.createElement('button');clear.className='light';clear.textContent='清除此站';
      clear.onclick=()=>action(clear,async()=>{if(!confirm('清除 '+site+' 的本地译文？'))return;await call('cacheClearSite',{site});return site+' 缓存已清除。'});
      row.append(name,clear);siteList.append(row);
    }
    if(info.warning)reportReading(info.warning,true);
    const sig=JSON.stringify(list);
    if($('running').dataset.state===sig)return;
    $('running').dataset.state=sig;
    $('running').replaceChildren();
    if(!list.length)$('running').textContent='暂无正在翻译的网页。';
    for(const s of list){
      const row=document.createElement('div'),label=document.createElement('div');
      const title=document.createElement('b'),note=document.createElement('small');
      row.className='runningItem';title.textContent=title.title=s.title;
      note.textContent=modeNames[s.mode]+' · '+(s.paused?'已暂停':'已开启')+' · 已请求 '+s.calls+' 批';
      label.append(title,note);row.append(label);
      const button=(text,cb)=>{
        const b=document.createElement('button');b.className='light';b.textContent=text;
        b.onclick=()=>action(b,cb);row.append(b);
      };
      const ref={id:s.id,token:s.token};
      button(s.paused?'继续':'暂停',async()=>{
        await call('pause',{...ref,paused:!s.paused});return s.paused?'已继续翻译。':'已暂停，当前译文保留。';
      });
      button('强制重译',async()=>{
        if(!confirm('重新启动这个标签页的翻译？本次将跳过已有缓存，并产生新的 API 费用。'))return;
        await call('refreshPage',ref);return '已启动重译。请切回对应标签页阅读。';
      });
      $('running').append(row);
    }
  }catch(e){reportReading(e.message,true)}
  finally{refreshing=false}
}
async function action(el,cb){
  el.disabled=true;
  try{const msg=await cb();if(msg)reportReading(msg)}
  catch(e){reportReading(e.message,true)}
  finally{el.disabled=false;await redraw()}
}
function switchOptionsTab(name){
  $('modelPanel').hidden=name!=='model';
  $('readingPanel').hidden=name!=='reading';
  $('sitesPanel').hidden=name!=='sites';
  $('modelTab').classList.toggle('chosen',name==='model');
  $('cacheTab').classList.toggle('chosen',name==='reading');
  $('sitesTab').classList.toggle('chosen',name==='sites');
  if(name==='reading')redraw();
  if(name==='sites'&&window.redrawSites)window.redrawSites();
}
$('cacheTab').onclick=()=>switchOptionsTab('reading');
$('modelTab').onclick=()=>switchOptionsTab('model');
$('sitesTab').onclick=()=>switchOptionsTab('sites');
for(const k of ['pace','cacheEnabled'])$(k).onchange=()=>action($(k),async()=>{
  await call('reading',{enabled:$('cacheEnabled').checked,pace:Number($('pace').value)});
  return '已保存，下次启动翻译时生效。';
});
$('forceNext').onchange=()=>action($('forceNext'),async()=>{
  const armed=$('forceNext').checked;
  await call('forceNext',{armed});return armed?'已开启一次强制重译。':'已取消强制重译。';
});
$('cacheClear').onclick=()=>action($('cacheClear'),async()=>{
  if(!confirm('清空所有语言的本地译文并停止正在进行的网页翻译？此操作无法撤销，密钥和设置会保留。'))return;
  await call('cacheClear');return '译文缓存已清空，密钥和设置已保留。';
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)redraw()});
setInterval(()=>{if(!document.hidden)redraw()},3000);
