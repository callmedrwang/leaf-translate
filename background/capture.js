'use strict';
async function captureRegion(tab,r){
  const current=async()=>{
    const [active]=await chrome.tabs.query({active:true,windowId:tab.windowId});
    if(active?.id!==tab.id||active.url!==tab.url)throw Error('页面已切换，请重新框选。');
  };
  if(!/^https?:/.test(tab.url||'')||![r.x,r.y,r.w,r.h,r.vw,r.vh].every(Number.isFinite)||
     r.x<0||r.y<0||r.w<8||r.h<8||r.x+r.w>r.vw+1||r.y+r.h>r.vh+1)throw Error('选区无效，请重新框选。');
  await current();
  let url;
  try{url=await chrome.tabs.captureVisibleTab(tab.windowId,{format:'png'})}
  catch{throw Error('未能截图。请点击扩展图标重新框选，或用系统截图后在「截图翻译」中按 Ctrl + V。')}
  await current();
  const source=await createImageBitmap(await (await fetch(url)).blob());
  const sx=source.width/r.vw, sy=source.height/r.vh;
  const w=Math.round(r.w*sx),h=Math.round(r.h*sy);
  const scale=Math.min(1,3200/Math.max(w,h));
  const canvas=new OffscreenCanvas(Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale)));
  const ctx=canvas.getContext('2d');
  ctx.drawImage(source,Math.round(r.x*sx),Math.round(r.y*sy),w,h,0,0,canvas.width,canvas.height);
  source.close();
  const blob=await canvas.convertToBlob({type:'image/jpeg',quality:.94});
  const bytes=new Uint8Array(await blob.arrayBuffer());
  let data='';
  for(let i=0;i<bytes.length;i+=16384)data+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return 'data:image/jpeg;base64,'+btoa(data);
}
