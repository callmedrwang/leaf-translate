'use strict';
const DEFAULT_SENSITIVE_DOMAINS=[
  '1password.com','bitwarden.com','lastpass.com','dashlane.com','keepersecurity.com','keepass.info','enpass.io',
  'accounts.google.com','account.microsoft.com','login.live.com','login.microsoftonline.com','appleid.apple.com',
  'paypal.com','stripe.com','alipay.com','mybank.cn',
  'bankofamerica.com','chase.com','wellsfargo.com','citibank.com','hsbc.com','barclays.co.uk',
  'icbc.com.cn','ccb.com','abchina.com','boc.cn','cmbchina.com','bankcomm.com','spdb.com.cn','citicbank.com','pingan.com','cib.com.cn'
];
function normalizeHost(input){
  const raw=String(input||'').trim();
  if(!raw)return '';
  try{
    const url=raw.includes('://')?new URL(raw):new URL('https://'+raw);
    const host=url.hostname.toLowerCase().replace(/\.$/,'');
    if(!host||/\s/.test(host)||host.includes('*')||!host.includes('.')&&host!=='localhost')return '';
    return host;
  }catch{return ''}
}
function isSensitiveHost(host){
  const h=String(host||'').toLowerCase().replace(/\.$/,'');
  if(!h)return false;
  if(/(?:^|[.-])(onlinebank|ebank|netbank|mybank|bank|vault|keychain|wallet|password)(?:[.-]|$)/i.test(h)&&!/github|gitlab|stackoverflow|wikipedia|mdn|python/i.test(h))return true;
  return DEFAULT_SENSITIVE_DOMAINS.some(d=>h===d||h.endsWith('.'+d));
}
function evaluateSite(host,rules={},protectSensitive=true){
  const h=String(host||'').toLowerCase().replace(/\.$/,'');
  if(h&&Object.prototype.hasOwnProperty.call(rules,h)){
    if(rules[h]===false)return {host:h,allowed:false,reason:'manual',sensitive:isSensitiveHost(h),label:'本站已暂停翻译请求'};
    if(rules[h]===true)return {host:h,allowed:true,reason:'manual',sensitive:isSensitiveHost(h),label:'已手动允许翻译'};
  }
  const sensitive=isSensitiveHost(h);
  if(protectSensitive&&sensitive){
    return {host:h,allowed:false,reason:'sensitive',sensitive:true,label:'敏感网站保护已拦截'};
  }
  return {host:h,allowed:true,reason:'default',sensitive,label:'允许翻译和发送网页内容'};
}
async function sitePrefs(){
  await locked;
  const {siteRules,privacy}=await chrome.storage.local.get(['siteRules','privacy']);
  return {rules:siteRules||{},protectSensitive:privacy?.protectSensitive!==false};
}
