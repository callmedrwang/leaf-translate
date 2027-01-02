'use strict';
const presets={
  openai:['https://api.openai.com/v1','gpt-4o-mini'],
  deepseek:['https://api.deepseek.com','deepseek-chat'],
  qwen:['https://dashscope.aliyuncs.com/compatible-mode/v1','qwen-plus'],
  local:['http://127.0.0.1:11434/v1','']
};
const fields=['url','key','model','vision','lang','mode','style','select','single','visibleOnly','stream'];
function read(){
  return Object.fromEntries(fields.map(k=>[k,$(k).type==='checkbox'?$(k).checked:$(k).value.trim()]));
}
let lastOrigin='';
function urlChange(){
  $('chooser').hidden=true;message('',false,'listResult');
  let u;
  try{u=new URL($('url').value)}catch{}
  if(lastOrigin&&u?.origin!==lastOrigin)$('key').value='';
  lastOrigin=u?.origin||'';
  $('destination').textContent=u?'请求将发送到 '+u.origin+'，自动补全 /chat/completions。':'请填写完整地址，含 https:// 或本机 http://。';
  $('preset').value=u?.origin==='https://api.deepseek.com'?'deepseek':Object.keys(presets).find(k=>presets[k][0]===$('url').value)||'custom';
}
$('url').oninput=urlChange;
$('preset').onchange=()=>{
  const pair=presets[$('preset').value];
  if(!pair)return;
  $('url').value=pair[0];$('model').value=pair[1];$('vision').value='';
  urlChange();
};
$('reveal').onclick=()=>{
  const b=$('key').type==='password';
  $('key').type=b?'text':'password';$('reveal').textContent=b?'隐藏':'显示';
};
$('form').oninput=()=>{message();message('',false,'testResult')};
$('key').oninput=()=>{$('chooser').hidden=true;message('',false,'listResult')};
$('models').onclick=async()=>{
  const c=read();
  $('models').disabled=true;$('chooser').hidden=true;
  message('正在读取可用模型…',false,'listResult');
  try{
    const ids=await call('models',{c});
    if(read().url!==c.url||read().key!==c.key)return;
    $('available').replaceChildren(new Option('请选择模型',''),...ids.map(id=>new Option(id,id)));
    const valid=ids.includes(c.model);
    if(valid)$('available').value=c.model;
    $('chooser').hidden=false;
    message(valid?'当前文本模型在可用列表中。':'请选择接口返回的文本模型。',!valid,'listResult');
  }catch(e){message(e.message,true,'listResult')}
  finally{$('models').disabled=false}
};
$('available').onchange=()=>{
  if($('available').value)$('model').value=$('available').value;
  message('请测试连接后保存。',false,'listResult');
};
$('test').onclick=async()=>{
  if(!$('form').reportValidity())return;
  $('test').disabled=true;message('正在翻译测试短句…',false,'testResult');
  try{message('连接成功 · '+await call('test',{c:read()}),false,'testResult')}
  catch(e){message(e.message,true,'testResult')}
  finally{$('test').disabled=false}
};
$('form').onsubmit=async e=>{
  e.preventDefault();
  try{await call('save',{c:read()});message('已保存，重新开始翻译即可生效。')}
  catch(e){message(e.message,true)}
};
$('clear').onclick=async()=>{
  if(confirm('清除本机保存的密钥和翻译偏好？')){await call('clear');location.reload()}
};
function fillForm(c){
  let u;
  try{u=new URL(c.url||'')}catch{}
  lastOrigin=u?.origin||'';
  for(const k of fields){
    const el=$(k);
    if(el.type==='checkbox')el.checked=!!c[k];else el.value=c[k]||'';
  }
  urlChange();
}
$('suiteExport').onclick=async()=>{
  try{
    const payload=await call('suiteExport',{includeKey:$('exportIncludeKey').checked});
    const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json;charset=utf-8'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;a.download='leaf-suite-config.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
    message($('exportIncludeKey').checked?'已导出含密钥的 leaf-suite/v1 配置，请妥善保管。':'已导出 leaf-suite/v1 配置（不含密钥）。',false,'suiteMsg');
  }catch(e){message(e.message,true,'suiteMsg')}
};
$('suiteImport').onclick=()=>$('suiteFile').click();
$('suiteFile').onchange=async e=>{
  const file=e.target.files?.[0];
  e.target.value='';
  if(!file)return;
  try{
    const merged=await call('suiteImport',{raw:await file.text()});
    fillForm(merged);
    message(merged.key?'已导入并保存配置（可直接用于页译）。':'已导入配置（文件中不含密钥，如更换了服务商请补充 API Key 后保存）。',false,'suiteMsg');
  }catch(err){message(err.message,true,'suiteMsg')}
};
call('config').then(fillForm).catch(e=>message(e.message,true));
