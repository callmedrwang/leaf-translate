'use strict';
const $=id=>document.getElementById(id);
for(const name of ['简体中文','繁體中文','English','日本語','한국어','Français','Deutsch','Español','Italiano','Português','Русский','العربية','ไทย','Tiếng Việt','Türkçe','Nederlands','हिन्दी'])$('lang').add(new Option(name,name));
async function call(op,params={}){
  const r=await chrome.runtime.sendMessage({op,...params});
  if(!r?.ok)throw Error(r?.error||'扩展连接失败，请重试。');
  return r.data;
}
function message(text='',error=false,id='msg'){
  const el=$(id);
  el.textContent=text;el.hidden=!text;el.classList.toggle('error',error);
}
