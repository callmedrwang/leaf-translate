'use strict';
const isTop=window===window.top;
let active=null, generation=0;
const skip='script,style,noscript,template,textarea,input,select,option,pre,code,kbd,samp,svg,math,canvas,audio,video,iframe,[hidden],[aria-hidden="true"],[translate="no"],.notranslate,[data-leaf-ui],[data-leaf-translation]';
const controls='nav,header,footer,aside,button,[role="navigation"],[role="toolbar"],[role="menu"],[role="button"]';
const reports=new Map();
function render(){
  if(!active||!isTop)return;
  const items=[...reports.values()];
  const err=items.find(x=>x.error)?.error;
  if(active.mode!=='read'){
    const p=panels.get('status');
    if(!p)return;
    const n=items.reduce((a,v)=>a+(v.count||0),0);
    p.label.textContent=err||(!n&&!items.some(v=>v.busy)?'未找到可翻译正文':'页译 · '+(items.some(v=>v.busy)?'翻译中 ':'已翻译 ')+n+' 段');
    if(active.paused&&!err)p.label.textContent='已暂停 · '+n+' 段';
    p.label.classList.toggle('bad',!!err);
    return;
  }
  const best=items.filter(v=>v.score).sort((a,b)=>b.score-a.score)[0];
  const failure=best?.error||(!best&&err);
  const rawLines=best?.lines?.length?best.lines:[];
  const syncKey=JSON.stringify([rawLines,!!best?.busy,failure||'']);
  if(active.syncKey!==syncKey){
    active.syncKey=syncKey;
    request('readingSync',{token:active.token,report:{score:best?.score||0,lines:rawLines,busy:!!best?.busy,error:failure||''}}).catch(()=>{});
  }
  const p=panels.get('read');
  if(!p)return;
  const lines=rawLines.length?rawLines:failure?[]:[active.paused?'已暂停。继续后会读取当前可见的书页。':best?.busy?'正在翻译当前页…':'暂未找到可见正文。请翻页或滚动试试。图片书页可从扩展菜单使用「截图翻译」。'];
  const key=JSON.stringify([lines,failure]);
  if(p.key!==key){
    const previous=p.body.scrollTop;
    const extendsText=p.firstLine&&lines[0]?.startsWith(p.firstLine);
    p.firstLine=lines[0];
    p.key=key;
    p.body.replaceChildren(...lines.map(line=>make('p','',line)));
    if(failure){
      p.body.prepend(make('p','bad',failure));
      p.button(p.body,'重试当前页',async b=>{
        b.disabled=true;
        try{await request('retry',{token:active.token})}
        catch(e){notice(e.message)}
        finally{b.disabled=false}
      });
    }
    p.body.scrollTop=extendsText?previous:0;
  }
  p.label.textContent=active.paused?'页译 · 已暂停':'页译  /  '+active.lang+(best?.busy?' · 翻译中':'');
}
function report(a,info){
  if(active!==a)return;
  if(isTop){reports.set(0,info);render()}
  else request('relay',{token:a.token,report:info}).catch(()=>{});
}
function viewport(){
  let x=0,y=0,w=innerWidth,h=innerHeight,f=window,dx=0,dy=0;
  try{
    while(f!==f.top && f.frameElement){
      const frame=f.frameElement,r=frame.getBoundingClientRect();
      if(!r.width||!r.height||!frame.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return {x:0,y:0,w:0,h:0};
      dx+=r.left+frame.clientLeft;dy+=r.top+frame.clientTop;
      f=f.parent;
      x=Math.max(x,-dx);y=Math.max(y,-dy);
      w=Math.min(w,f.innerWidth-dx);h=Math.min(h,f.innerHeight-dy);
      for(let el=frame.parentElement;el;el=el.parentElement){
        const cs=f.getComputedStyle(el);
        if(cs.overflowX==='visible'&&cs.overflowY==='visible')continue;
        const clip=el.getBoundingClientRect();
        if(cs.overflowX!=='visible'){x=Math.max(x,clip.left-dx);w=Math.min(w,clip.right-dx)}
        if(cs.overflowY!=='visible'){y=Math.max(y,clip.top-dy);h=Math.min(h,clip.bottom-dy)}
      }
    }
  }catch{}
  return {x,y,w,h};
}
function collect(a){
  const read=a.mode==='read',only=a.mode==='only',view=viewport();
  if(read&&(view.w<=view.x||view.h<=view.y))return [];
  const result=[];
  let group=null;
  function walk(el,block,depth){
    if(depth>100||result.length>=6000||el.matches(skip)||el.isContentEditable||read&&el.matches(controls))return;
    const style=getComputedStyle(el);
    if(style.display==='none'||style.visibility==='hidden'||style.opacity==='0')return;
    const own=!['inline','contents','ruby','ruby-text'].includes(style.display);
    const interactive=only&&!own&&el.matches('a[href],button,label');
    if(own){block=el;group=null}
    else if(interactive)group=null;
    if(el.shadowRoot){
      a.observe(el.shadowRoot);
      for(const child of el.shadowRoot.children)walk(child,block,depth+1);
    }
    for(let n=el.firstChild;n;n=n.nextSibling){
      if(n.nodeType===1){
        if(n.localName==='br'){group=null;continue}
        walk(n,block,depth+1);continue;
      }
      if(n.nodeType!==3||!n.data)continue;
      if(!n.data.trim()){
        if(group)group.raw+=' ';
        continue;
      }
      if(only&&a.changed.get(n)?.value===n.data)continue;
      if(!group||group.owner!==block||group.raw.length+n.data.length>4000){
        group={owner:block,raw:'',nodes:[],visible:false};
        result.push(group);
      }
      group.raw+=n.data;group.nodes.push([n,n.data]);
    }
    if(own||interactive)group=null;
  }
  walk(document.body,document.body,0);
  const range=document.createRange();
  const items=result.filter(g=>{
    g.text=g.raw.replace(/[\uD800-\uDFFF]/gu,'\uFFFD').replace(/[\x00-\x1f\x7f]/g,' ').trim().replace(/\s+/gu,' ');
    if(!/\p{L}/u.test(g.text))return false;
    const first=g.nodes[0][0],last=g.nodes.at(-1)[0];
    if(a.mode==='dual'){
      const old=a.added.get(first);
      if(old?.span.isConnected&&old.text===g.text)return false;
    }
    try{
      range.setStart(first,0);range.setEnd(last,last.length);
      const rects=range.getClientRects();
      if(!rects.length)return false;
      for(const r of rects){
        if(r.width>0&&r.height>0&&r.right>view.x&&r.bottom>view.y&&r.top<view.h&&r.left<view.w){
          g.visible=true;break;
        }
      }
    }catch{return false}
    return !a.visibleOnly||g.visible;
  });
  if(!read){
    const attrSelector='[title],[aria-label],input[placeholder],textarea[placeholder],img[alt]';
    for(const el of document.querySelectorAll(attrSelector)){
      if(el.matches('[data-leaf-ui],script,style,[hidden]')||el.closest('[data-leaf-ui],[data-leaf-translation],[translate="no"],.notranslate'))continue;
      const r=el.getBoundingClientRect();
      const visible=r.width>0&&r.height>0&&r.right>view.x&&r.bottom>view.y&&r.top<view.h&&r.left<view.w;
      if(a.visibleOnly&&!visible)continue;
      const saved=a.changedAttributes.get(el);
      for(const attr of ['title','aria-label','placeholder','alt']){
        const raw=el.getAttribute(attr);
        if(!raw)continue;
        const value=raw.replace(/[\uD800-\uDFFF]/gu,'\uFFFD').replace(/[\x00-\x1f\x7f]/g,' ').trim().replace(/\s+/gu,' ');
        if(!/\p{L}/u.test(value)||value.length>500)continue;
        if(saved?.[attr]?.value===raw)continue;
        items.push({kind:'attribute',owner:el,attr,raw,text:value,nodes:[],visible});
      }
    }
  }
  return items.sort((x,y)=>Number(y.visible)-Number(x.visible));
}
function restore(a){
  for(const {span} of a.added.values())span.remove();
  for(const [n,v] of a.changed)if(n.data===v.value)n.data=v.source;
  for(const saved of a.changedAttributes.values()){
    for(const v of Object.values(saved)){
      if(v.owner.isConnected&&v.owner.getAttribute(v.attr)===v.value)v.owner.setAttribute(v.attr,v.source);
    }
  }
}
function end(){
  generation++;
  if(active){
    clearTimeout(active.timer);clearInterval(active.tick);
    active.observer.disconnect();
    restore(active);active=null;
  }
  reports.clear();closeBox('read');closeBox('status');
}
function insert(a,g,value){
  if(g.kind==='attribute'){
    if(!g.owner.isConnected||g.owner.getAttribute(g.attr)!==g.raw)return;
    g.owner.setAttribute(g.attr,value);
    let saved=a.changedAttributes.get(g.owner);
    if(!saved){saved={};a.changedAttributes.set(g.owner,saved)}
    saved[g.attr]={owner:g.owner,attr:g.attr,source:g.raw,value};
    a.count++;return;
  }
  if(!g.nodes.every(([node,v])=>node.isConnected&&node.data===v))return;
  const n=g.nodes[0][0];
  if(a.mode==='only'){
    const lead=g.nodes[0][1].match(/^\s*/u)[0];
    const trail=g.nodes.at(-1)[1].match(/\s*$/u)[0];
    n.data=lead+value+trail;
    a.changed.set(n,{source:g.nodes[0][1],value:n.data});
    for(let i=1;i<g.nodes.length;i++){
      const [peer,orig]=g.nodes[i];
      peer.data='';
      a.changed.set(peer,{source:orig,value:''});
    }
  }else{
    a.added.get(n)?.span.remove();
    const span=make('span','',value);
    span.setAttribute('data-leaf-translation','');span.setAttribute('translate','no');
    span.setAttribute('dir','auto');
    span.style.cssText='display:block!important;margin:.28em 0 .6em!important;font-size:.96em!important;line-height:1.65!important;font-weight:400!important;letter-spacing:normal!important;color:inherit!important;opacity:.88!important;border-inline-start:2px solid #4b9d87!important;padding-inline-start:.65em!important;white-space:pre-wrap!important;overflow-wrap:anywhere!important;';
    let anchor=g.nodes.at(-1)[0];
    while(anchor.parentElement&&anchor.parentElement!==g.owner&&anchor.parentElement!==document.body)anchor=anchor.parentElement;
    anchor.after(span);
    a.added.set(n,{span,text:g.text,nodes:g.nodes});
  }
  a.count++;
}
function prune(a){
  for(const [n,item] of a.added){
    if(!item.span.isConnected||item.nodes.some(([node,v])=>!node.isConnected||node.data!==v)){
      item.span.remove();a.added.delete(n);
    }
  }
  for(const [n,item] of a.changed)if(!n.isConnected||n.data!==item.value)a.changed.delete(n);
  for(const [el,saved] of a.changedAttributes){
    if(!el.isConnected){a.changedAttributes.delete(el);continue}
    for(const [attr,v] of Object.entries(saved)){
      if(el.getAttribute(attr)!==v.value)delete saved[attr];
    }
    if(!Object.keys(saved).length)a.changedAttributes.delete(el);
  }
}
function splitLong(text,limit=3200){
  const parts=[];
  while(text.length>limit){
    const head=text.slice(0,limit);
    let cut=Math.max(head.lastIndexOf(' '),head.lastIndexOf('。'),head.lastIndexOf('.'));
    if(cut<limit/2)cut=limit-2;
    if(/[\uD800-\uDBFF]/.test(text[cut]))cut--;
    parts.push(text.slice(0,cut+1));text=text.slice(cut+1);
  }
  if(text.trim())parts.push(text);
  return parts;
}
async function scan(a){
  if(active!==a||a.paused||a.failed||!document.body||document.hidden)return;
  if(a.running){a.again=true;return}
  a.running=true;
  const read=a.mode==='read';
  const lines=[];
  let score=0;
  try{
    prune(a);
    const groups=collect(a);
    if(read){
      const signature=JSON.stringify(groups.map(g=>g.text));
      if(a.signature===signature)return;
      a.signature=signature;
      score=groups.reduce((total,g)=>total+g.text.length,0);
    }
    const todo=[];
    for(const g of groups){
      g.parts=splitLong(g.text,read?1200:3200);
      for(const part of g.parts)if(!a.cache.has(part))todo.push(part);
    }
    const pending=[...new Set(todo)];
    const finish=()=>{
      if(read)lines.length=0;
      for(const g of groups){
        if(read){
          const ready=[];
          for(const part of g.parts){
            if(!a.cache.has(part))break;
            ready.push(a.cache.get(part));
          }
          if(ready.length)lines.push(ready.join(''));
          if(ready.length!==g.parts.length)break;
          continue;
        }
        if(g.done)continue;
        if(!g.parts.every(v=>a.cache.has(v)))continue;
        const value=g.parts.map(v=>a.cache.get(v)).join('');
        insert(a,g,value);
        g.done=true;
      }
      report(a,{score,count:a.count,lines:[...lines],busy:pending.length>0});
    };
    finish();
    while(pending.length&&active===a&&!a.paused){
      const list=[pending.shift()];
      let size=list[0].length;
      const maxItems=a.batchCap||((read?4:12));
      while(!a.single&&pending.length&&list.length<maxItems&&size+pending[0].length<(read?1400:3400)){
        size+=pending[0].length;list.push(pending.shift());
      }
      let output;
      try{output=await request('batch',{list,token:a.token})}
      catch(e){
        if(active!==a)return;
        if(e.canSplit&&list.length>1&&!a.single){
          a.splitCount=(a.splitCount||0)+1;
          if(a.splitCount>=2||list.length<=2)a.single=true;
          else a.batchCap=Math.max(2,Math.floor(list.length/2));
          pending.unshift(...list);continue;
        }
        throw e;
      }
      if(active!==a)return;
      if(!output){a.signature=null;return}
      if(list.length>1)a.splitCount=0;
      list.forEach((x,i)=>a.cache.set(x,output[i]));
      finish();
      if(read&&a.again&&pending.length){a.signature=null;break}
    }
  }catch(e){
    a.failed=true;report(a,{error:e.message,score,lines});
  }finally{
    a.running=false;
    if(a.again&&active===a){a.again=false;a.schedule()}
  }
}
function begin(s){
  if(active?.token===s.token)return;
  end();
  const a=active={...s,cache:new Map(),changed:new Map(),changedAttributes:new Map(),added:new Map(),count:0,visibleOnly:!!s.visibleOnly};
  if(isTop&&!a.nativeSide)showMode(a);
  a.schedule=()=>{
    if(a.timer||a.paused||a.failed||active!==a)return;
    a.timer=setTimeout(()=>{a.timer=null;scan(a)},220);
  };
  a.observer=new MutationObserver(a.schedule);
  a.observe=root=>a.observer.observe(root,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['hidden','aria-hidden','class','style']});
  a.observe(document.documentElement);
  if(a.mode==='read'&&!isTop)a.tick=setInterval(a.schedule,1400);
  a.schedule();
}
for(const type of ['scroll','resize','visibilitychange','pageshow'])window.addEventListener(type,()=>active?.schedule(),{capture:true,passive:true});
window.addEventListener('pagehide',()=>{
  if(active&&!isTop)report(active,{});
  end();
});
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
  switch(m.op){
    case 'ping':break;
    case 'region':if(isTop)selectRegion();break;
    case 'pref':enableFlag=m.select;break;
    case 'start':begin(m.s);break;
    case 'paused':
      if(active?.token===m.token){
        active.paused=m.paused;
        const p=panels.get(active.mode==='read'?'read':'status');
        if(p?.pause)p.pause.textContent=m.paused?'继续':'暂停';
        if(!m.paused){active.signature=null;active.schedule()}
        render();
      }
      break;
    case 'retry':
      if(active?.token===m.token&&active.failed){
        active.signature=null;active.failed=false;active.schedule();
      }
      break;
    case 'stop':end();break;
    case 'selected':if(document.hasFocus())selection(window.getSelection()?.toString());break;
    case 'selection':selection(m.text);break;
    case 'notice':notice(m.text);break;
    case 'report':
      if(active?.token===m.token){reports.set(m.frame,m);render()}
      break;
    default:return;
  }
  reply(true);
});
const initial=generation;
request('init').then(({select,s})=>{
  enableFlag=select;
  if(!isTop&&s&&generation===initial)begin(s);
}).catch(()=>{});
