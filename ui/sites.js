'use strict';
const reportSites=(text,bad=false)=>message(text,bad,'sitesMsg');
function renderSitesInfo(info){
  $('protectSensitive').checked=info.protectSensitive!==false;
  const count=Array.isArray(info.defaults)?info.defaults.length:0;
  $('sensitiveSummary').textContent='已内置 '+count+' 个常见敏感域名（并自动识别包含 onlinebank、ebank、vault、wallet、password 等关键词的域名）。';
  const list=$('siteRulesList');
  list.replaceChildren();
  const entries=Object.entries(info.rules||{}).sort((a,b)=>a[0].localeCompare(b[0]));
  if(!entries.length){
    const empty=document.createElement('p');
    empty.textContent='暂无自定义站点规则。';
    list.append(empty);
    return;
  }
  for(const [host,allowed] of entries){
    const row=document.createElement('div');row.className='cacheline';
    const label=document.createElement('strong');
    label.textContent=host;
    const badge=document.createElement('span');
    badge.className='badge'+(allowed?'':' deny');
    badge.textContent=allowed?'强制允许':'已暂停';
    label.append(badge);
    const remove=document.createElement('button');
    remove.className='light right';
    remove.textContent='移除';
    remove.onclick=async()=>{
      remove.disabled=true;
      try{
        renderSitesInfo(await call('siteRuleRemove',{host}));
        reportSites('已移除 '+host+' 的规则。');
      }catch(e){reportSites(e.message,true)}
      finally{remove.disabled=false}
    };
    row.append(label,remove);
    list.append(row);
  }
}
window.redrawSites=async()=>{
  try{renderSitesInfo(await call('siteRulesInfo'))}
  catch(e){reportSites(e.message,true)}
};
$('protectSensitive').onchange=async()=>{
  try{
    const enabled=$('protectSensitive').checked;
    renderSitesInfo(await call('sensitiveToggle',{enabled}));
    reportSites(enabled?'已开启敏感网站保护。':'已关闭敏感网站默认保护。');
  }catch(e){reportSites(e.message,true)}
};
$('siteAdd').onclick=async()=>{
  const host=$('siteInput').value.trim();
  const allowed=$('siteAction').value==='allow';
  $('siteAdd').disabled=true;
  try{
    renderSitesInfo(await call('siteRuleSet',{host,allowed}));
    $('siteInput').value='';
    reportSites('已保存 '+host+' 的'+(allowed?'允许':'暂停')+'规则。');
  }catch(e){reportSites(e.message,true)}
  finally{$('siteAdd').disabled=false}
};
