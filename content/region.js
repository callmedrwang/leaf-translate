'use strict';
let cancelSelection=null;
function selectRegion(){
  cancelSelection?.();
  closeBox('crop');closeBox('flag');closeBox('result');
  const p=box('selector');
  p.host.style.cssText='all:initial!important;display:block!important;position:fixed!important;inset:0!important;z-index:2147483647!important;cursor:crosshair!important;touch-action:none!important;user-select:none!important;';
  const surface=make('div'), outline=make('div'), tip=make('div','','拖动框选书页文字　·　Esc 取消');
  p.card.replaceWith(surface);
  surface.style.cssText='position:absolute;inset:0;overflow:hidden;background:#0c282a44;cursor:crosshair;touch-action:none;user-select:none;';
  tip.style.cssText='position:absolute;top:16px;left:50%;transform:translateX(-50%);background:#125e53;color:white;padding:9px 16px;border-radius:12px;font:14px system-ui;pointer-events:none;white-space:nowrap';
  outline.style.cssText='display:none;position:absolute;border:2px solid #55ecba;box-shadow:0 0 0 99999px #0c282a72;pointer-events:none';
  surface.append(outline,tip);
  let start,rect;
  const key=e=>{if(e.key==='Escape'){e.stopPropagation();cancel()}};
  function cancel(){
    document.removeEventListener('keydown',key,true);closeBox('selector');cancelSelection=null;
  }
  document.addEventListener('keydown',key,true);cancelSelection=cancel;
  function update(e){
    if(!start)return;
    const ex=Math.max(0,Math.min(innerWidth,e.clientX)),ey=Math.max(0,Math.min(innerHeight,e.clientY));
    const x=Math.min(start.x,ex),y=Math.min(start.y,ey),w=Math.abs(start.x-ex),h=Math.abs(start.y-ey);
    rect={x,y,w,h,vw:innerWidth,vh:innerHeight};
    Object.assign(outline.style,{display:'block',left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
  }
  surface.onpointerdown=e=>{
    if(!e.isTrusted||e.button!==0)return;
    e.preventDefault();e.stopPropagation();surface.setPointerCapture(e.pointerId);
    start={x:e.clientX,y:e.clientY};tip.hidden=true;surface.style.background='transparent';update(e);
  };
  surface.onpointermove=update;
  surface.onpointercancel=cancel;
  surface.onpointerup=e=>{
    if(!e.isTrusted||!start)return;
    e.stopPropagation();update(e);cancel();
    if(rect.w<10||rect.h<10){notice('选区太小，请按住鼠标拖动框选正文。');return}
    previewRegion(rect);
  };
}
async function previewRegion(rect){
  if(innerWidth!==rect.vw||innerHeight!==rect.vh){selectRegion();return}
  closeBox('crop');
  const hidden=[...panels.values()].map(p=>p.host);
  for(const node of hidden)node.style.setProperty('visibility','hidden','important');
  let image;
  try{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,70))));
    image=await request('crop',{rect});
  }catch(e){notice(e.message);return}
  finally{for(const node of hidden)node.style.removeProperty('visibility')}
  const p=box('crop');
  p.label.textContent='页译  /  选区预览';
  const move=()=>{
    const left=p.host.style.left==='12px';
    p.host.style.setProperty('left',left?'auto':'12px','important');
    p.host.style.setProperty('right',left?'12px':'auto','important');
  };
  if(rect.x+rect.w>innerWidth-375&&rect.x>innerWidth/2-rect.w/2)move();
  p.button(p.head,'⇄',move,'移到另一侧').className='icon';
  p.button(p.head,'−',b=>b.textContent=p.card.classList.toggle('collapsed')?'＋':'−','收起或展开').className='icon';
  dismiss(p,'crop');
  const bitmap=await createImageBitmap(await (await fetch(image)).blob());
  const canvas=make('canvas');
  canvas.width=bitmap.width;canvas.height=bitmap.height;
  canvas.getContext('2d').drawImage(bitmap,0,0);bitmap.close();
  canvas.style.cssText='max-width:100%;max-height:35vh;display:block;margin:0 auto 8px;border:1px solid #e3eee9';
  const hint=make('div','','仅发送上图给设置中的识图模型。');
  hint.style.cssText='font-size:13px;color:#527169';
  p.body.append(canvas,hint);
  function actions(){
    p.button(p.foot,'重截原区域',()=>previewRegion(rect),'截取当前屏幕相同位置，重新预览');
    p.button(p.foot,'重选',selectRegion);
  }
  const send=p.button(p.foot,'发送并翻译',async()=>{
    p.label.textContent='页译  /  正在翻译…';
    p.body.textContent='正在识别选区中的文字…';p.foot.replaceChildren();
    try{
      p.body.textContent=await request('readCrop',{image});
      p.label.textContent='页译  /  书页译文';copyButton(p);
    }catch(e){
      p.label.textContent='页译  /  翻译失败';
      p.body.textContent=e.message;p.body.classList.add('bad');setupButton(p);
    }
    image=null;actions();
  });
  send.style.cssText='background:#11665b;color:white';actions();
}
