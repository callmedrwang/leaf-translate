'use strict';
async function request(op,data={}){
  let r;
  try{r=await chrome.runtime.sendMessage({op,...data})}catch{throw Error('扩展已更新，请刷新页面。')}
  if(!r?.ok)throw Object.assign(Error(r?.error||'连接已断开，请刷新后重试。'),{canSplit:!!r?.canSplit});
  return r.data;
}
function make(tag,cls,text){
  const e=document.createElement(tag);
  if(cls)e.className=cls;
  if(text)e.textContent=text;
  return e;
}
const panels=new Map();
function closeBox(id){
  panels.get(id)?.host.remove();panels.delete(id);
}
function box(id,x,y){
  closeBox(id);
  const host=make('div');
  host.setAttribute('data-leaf-ui','');
  host.style.cssText='all:initial!important;position:fixed!important;z-index:2147483647!important;display:block!important;width:max-content!important;max-width:98vw!important;line-height:normal!important;color-scheme:light dark!important;';
  const shadow=host.attachShadow({mode:'closed'});
  const style=make('style','',[
    '*{box-sizing:border-box} .card{width:min(356px,95vw);background:#fcfdfb;color:#183b36;border:1px solid #d1e1db;border-radius:16px;box-shadow:0 6px 34px #09271d26;overflow:hidden;font:14px/1.7 system-ui,"Microsoft YaHei",sans-serif;text-align:left;letter-spacing:normal;direction:ltr}',
    '.head,.foot{display:flex;align-items:center;gap:5px;padding:10px 12px}.head{border-bottom:1px solid #e2ebe5}.head b{flex:1;padding-left:4px;font-size:14px}.foot{padding-top:5px}',
    'button{font:500 13px/1.5 system-ui,"Microsoft YaHei",sans-serif;cursor:pointer;color:#125f54;background:#edf4ef;border:none;border-radius:8px;padding:5px 9px}button:hover{background:#d6ece0}.icon{font-size:17px;padding:2px 8px}.flag{background:#106458;color:white;box-shadow:0 2px 12px #0c433345;font-size:16px;font-weight:700}.flag:hover{background:#084b43}',
    '.body{white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;overscroll-behavior:contain;max-height:min(52vh,460px);padding:12px 16px;font-size:16px;user-select:text}.reader{max-height:calc(100vh - 155px);font-size:17px;line-height:1.9}.reader p{margin:0 0 14px}.reader p:last-child{margin:0}',
    '.slim{width:auto}.slim .head{border:0;padding:6px 9px}.slim b{font-weight:500;font-size:13px}.slim .body,.slim .foot{display:none}.bad{color:#983f2a}.collapsed{width:auto}.collapsed .body,.collapsed .foot{display:none}.collapsed .head{border:none}',
    '@media(prefers-color-scheme:dark){.card{background:#18201d;color:#e5efe9;border-color:#2c3b35;box-shadow:0 8px 34px #0009}.head{border-color:#293731}button{color:#6fd0b8;background:#22302b}button:hover{background:#2b3e37}.flag{background:#1b7d6d;color:#fff}.flag:hover{background:#239481}.bad{color:#f39c86}}'
  ].join(''));
  const card=make('section','card'),head=make('div','head'),label=make('b'),body=make('div','body'),foot=make('div','foot');
  const button=(parent,text,cb,title='')=>{
    const b=make('button','',text);b.type='button';b.title=title||text;
    b.addEventListener('click',e=>{e.stopPropagation();cb(b)});
    parent.append(b);return b;
  };
  head.append(label);card.append(head,body,foot);shadow.append(style,card);
  host.style.setProperty('right','12px','important');host.style.setProperty('bottom','14px','important');
  if(id==='read'){
    host.style.setProperty('bottom','auto','important');
    host.style.setProperty('top','14px','important');
  }
  if(x!=null){
    const width=id==='flag'?54:370;
    host.style.setProperty('right','auto','important');host.style.setProperty('bottom','auto','important');
    host.style.setProperty('left',Math.max(3,Math.min(x,innerWidth-width))+'px','important');
    host.style.setProperty('top',Math.max(3,Math.min(y+9,innerHeight-(id==='flag'?42:Math.min(innerHeight*.52,460)+115)))+'px','important');
  }
  (document.fullscreenElement||document.documentElement).append(host);
  const obj={host,card,head,body,foot,label,button};
  panels.set(id,obj);
  return obj;
}
function copyButton(p){
  p.button(p.foot,'复制译文',async b=>{
    try{await navigator.clipboard.writeText(p.body.innerText);b.textContent='已复制'}catch{b.textContent='请选中文字复制'}
    setTimeout(()=>b.textContent='复制译文',1600);
  });
}
function setupButton(p){p.button(p.foot,'设置',()=>request('options'))}
function dismiss(p,id,stop=false){
  p.button(p.head,'×',()=>{closeBox(id);if(stop)request('stop')},stop?'停止并恢复原文':'关闭').className='icon';
}
function showMode(s){
  const read=s.mode==='read',p=box(read?'read':'status');
  p.label.textContent=read?'页译  /  '+s.lang:'页译 · 正在查找正文…';
  p.pause=p.button(p.head,s.paused?'继续':'暂停',async b=>{
    b.disabled=true;
    try{await request('pause',{token:s.token,paused:!s.paused})}
    catch(e){notice(e.message)}
    finally{b.disabled=false}
  },'暂停或继续自动翻译，保留现有译文');
  if(read){
    p.body.classList.add('reader');p.body.textContent='正在读取当前页…';
    p.button(p.head,'⇄',()=>{
      const st=p.host.style,left=st.left==='12px';
      st.setProperty('left',left?'auto':'12px','important');
      st.setProperty('right',left?'12px':'auto','important');
    },'移到另一侧').className='icon';
    p.button(p.head,'−',b=>b.textContent=p.card.classList.toggle('collapsed')?'＋':'−','收起或展开').className='icon';
    copyButton(p);
    let size=17;
    for(const delta of [-1,1])p.button(p.foot,delta>0?'A+':'A−',()=>{size=Math.max(12,Math.min(32,size+delta));p.body.style.fontSize=size+'px'});
    setupButton(p);
  }else{
    p.card.classList.add('slim');p.button(p.head,'恢复原文',()=>request('stop'));
  }
  dismiss(p,read?'read':'status',true);
}
function notice(text){
  const p=box('notice');
  p.label.textContent='页译';p.body.textContent=text;
  dismiss(p,'notice');setupButton(p);
}
async function selection(text,x,y){
  closeBox('flag');
  if(!text?.trim())return;
  if(x==null||y==null){
    try{
      const sel=window.getSelection?.();
      if(sel?.rangeCount){
        const r=sel.getRangeAt(0).getBoundingClientRect();
        if(r.width||r.height){x=r.left;y=r.bottom}
      }
    }catch{}
  }
  const p=box('result',x,y);
  p.label.textContent='页译  /  划词翻译';p.body.textContent='正在翻译…';
  dismiss(p,'result');setupButton(p);
  try{p.body.textContent=await request('text',{text:text.trim()});copyButton(p)}
  catch(e){p.body.textContent=e.message;p.body.classList.add('bad')}
}
let enableFlag=false;
document.addEventListener('pointerup',e=>{
  if(!enableFlag||!e.isTrusted||e.button!==0||e.target.closest?.('[data-leaf-ui],input,textarea,[contenteditable]'))return;
  const x=e.clientX,y=e.clientY;
  setTimeout(()=>{
    const text=window.getSelection()?.toString().trim();
    if(!text || !enableFlag)return;
    const p=box('flag',x,y);
    p.card.style.display='none';
    p.button(p.card.parentNode,'译',()=>selection(text,x,y),'翻译所选文字').className='flag';
  },15);
},true);
document.addEventListener('pointerdown',e=>{
  if(!e.target.closest?.('[data-leaf-ui]'))closeBox('flag');
},true);
document.addEventListener('keydown',e=>{
  if(e.key==='Escape')for(const name of ['flag','result','notice'])closeBox(name);
},true);
