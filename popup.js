'use strict';
const $=id=>document.getElementById(id);
const defaults={x:0,y:0,scale:100,color:true,skipWhite:true,threshold:145,detail:1,brush:-1,turbo:true};
const session=globalThis.chrome?.storage?.session;
let fastMs=133,normalMs=188;
let cfg={...defaults},image=null,plan=null,tabId,source='',view={},generation=0,drag=null,checking=false,starting=false;
const syncControls=()=>{
  for(const name of ['color','skipWhite','turbo'])$(name).checked=cfg[name];
  $('brush').value=String(cfg.brush);
  $('brush').options[0].textContent='Авто · '+[28,20,12][cfg.detail]+' px';
  for(const name of ['scale','threshold'])$(name).value=cfg[name];
  document.querySelectorAll('#details button').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.level===cfg.detail)));
  $('scaleBox').hidden=!image;
  $('thresholdBox').hidden=cfg.color;
  $('reset').textContent=cfg.scale+' %';
  $('thresholdValue').textContent=cfg.threshold;
};
function hint(value,error=false){
  $('hint').textContent=value;$('hint').classList.toggle('error',error);
}
function ui(){
  const running=!!view.running;
  $('status').classList.toggle('ready',!!view.ready||running);
  $('status').lastElementChild.textContent=running?'Рисую':view.ready?'Холст найден':view.inGame?'Жду холст':'Нет холста';
  $('start').disabled=starting||(!running&&(!view.ready||!plan?.count));
  $('start').classList.toggle('stop',running);
  $('start').firstElementChild.toggleAttribute('hidden',running);
  $('start').querySelector('span').textContent=running?'Остановить · '+view.done+' / '+view.count:starting?'Подключаюсь…':'Нарисовать';
  if(running)hint('Для остановки пошевели мышью над игрой или нажми Esc');
  else if(image&&!plan?.count)hint('Нет штрихов. Сбрось масштаб или включи белый.',true);
  else if(!view.inGame)hint('Открой garticphone.com и нажми на значок расширения');
  else if(!view.ready)hint(view.draw?'Нужен обычный холст с инструментом «Линия»':'Загрузи мем заранее и дождись раунда рисования');
  else if(image)hint('Перетащи мем в превью. При рисовании не двигай мышь.');
  else hint('Можно вставить PNG, JPEG, WebP или GIF');
}
function render(){
  syncControls();
  $('pick').hidden=!!image;
  $('actions').hidden=$('preview').hidden=!image;
  $('drop').classList.toggle('loaded',!!image);
  plan=image?Planner.build(image,cfg,view.width,view.height):null;
  if(plan)Planner.preview($('preview'),plan);
  const approx=plan?Math.ceil(2+plan.count*(cfg.turbo?fastMs:normalMs)/1000):0;
  $('stats').textContent=plan?'Линий '+plan.count.toLocaleString('ru')+'  ·  ≈ '+approx+' с':'';
  ui();
}
function save(){
  if(!session)return;
  session.set({settings:cfg}).catch(()=>{});
}
function recenter(){
  Object.assign(cfg,{x:0,y:0,scale:100});
  render();save();
}
function clear(){
  generation++;image=null;source='';
  session?.remove('memImage');
  recenter();
}
async function load(file,restoring=false){
  const token=++generation;
  if(!file||!/^image\/(png|jpeg|webp|gif|avif|bmp)$/i.test(file.type)){
    hint('Нужен файл изображения или скопированная картинка.',true);return;
  }
  if(file.size>35*1024*1024){hint('Выбери файл до 35 МБ.',true);return;}
  hint('Подготавливаю картинку…');
  try{
    const bitmap=await createImageBitmap(file);
    if(token!==generation){bitmap.close();return;}
    const canvas=document.createElement('canvas'),s=Math.min(1,1200/Math.max(bitmap.width,bitmap.height));
    canvas.width=Math.max(1,Math.round(bitmap.width*s));canvas.height=Math.max(1,Math.round(bitmap.height*s));
    const ctx=canvas.getContext('2d');
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
    image=canvas;
    if(restoring)render();
    else {
      recenter();
      source=canvas.toDataURL('image/png');
      if(source.length>2700000)source=canvas.toDataURL('image/webp',.965);
      if(session)await session.set({memImage:source}).catch(()=>{
        session.remove('memImage');hint('Картинка доступна до закрытия окна расширения.');
      });
    }
  }catch{if(token===generation)hint('Не удалось прочитать файл. Попробуй PNG или JPEG.',true);}
}
async function restore(){
  if(!session)return;
  const token=generation;
  const saved=await session.get(['settings','memImage','fastMs','normalMs']);
  fastMs=Math.max(100,saved.fastMs||fastMs);
  normalMs=Math.max(160,saved.normalMs||normalMs);
  if(token!==generation)return;
  Object.assign(cfg,saved.settings||{});
  if(saved.memImage){
    source=saved.memImage;
    const bin=atob(source.split(',')[1]);
    const file=new Blob([Uint8Array.from(bin,c=>c.charCodeAt(0))],{type:source.startsWith('data:image/png')?'image/png':'image/webp'});
    await load(file,true);
  } else render();
}
async function ask(type,extra={}){
  const res=await chrome.runtime.sendMessage({type,id:tabId,...extra});
  if(res?.error)throw Error(res.error);
  return res;
}
async function check(manual=false){
  if(checking||starting||!globalThis.chrome?.tabs)return;
  checking=true;
  try{
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    tabId=tab?.id;
    const prev=view;
    view=tab?.url&&new URL(tab.url).origin==='https://garticphone.com'?
      {...await ask('view'),inGame:true}:{};
    if(manual||prev.ready!==view.ready||prev.inGame!==view.inGame||prev.running!==view.running||
       prev.height!==view.height||prev.width!==view.width)render();
    else if(view.running)ui();
  }catch{
    view={};ui();hint('Нет связи с игрой. Обнови вкладку и открой расширение.',true);
  }finally{checking=false;}
}
$('status').onclick=()=>check(true);
$('file').onchange=e=>{const f=e.target.files[0];if(f)load(f);e.target.value='';};
$('pick').onclick=$('replace').onclick=()=>$('file').click();
$('clear').onclick=clear;
$('reset').onclick=recenter;
for(const name of ['scale','threshold','color','skipWhite','brush','turbo']){
  $(name).oninput=e=>{
    cfg[name]=e.target.type==='checkbox'?e.target.checked:+e.target.value;
    render();save();
  };
}
for(const button of document.querySelectorAll('#details button')){
  button.onclick=()=>{cfg.detail=+button.dataset.level;render();save();};
}
document.addEventListener('paste',e=>{
  const file=Array.from(e.clipboardData.files).find(f=>f.type.startsWith('image/'));
  if(file){e.preventDefault();load(file);}
  else hint('Скопируй саму картинку, а не ссылку.',true);
});
document.addEventListener('dragover',e=>{e.preventDefault();$('drop').classList.add('drag');});
document.addEventListener('dragleave',e=>{if(!e.relatedTarget)$('drop').classList.remove('drag');});
document.addEventListener('drop',e=>{
  e.preventDefault();$('drop').classList.remove('drag');
  load(e.dataTransfer.files[0]);
});
const cv=$('preview');
cv.onpointerdown=e=>{
  if(e.button!==0||!image)return;
  cv.setPointerCapture(e.pointerId);
  drag={x:e.clientX,y:e.clientY,dx:cfg.x,dy:cfg.y};
};
let frame=0;
cv.onpointermove=e=>{
  if(!drag)return;
  const clamp=x=>Math.max(-.49,Math.min(.49,x));
  cfg.x=clamp(drag.dx+(e.clientX-drag.x)/cv.clientWidth);
  cfg.y=clamp(drag.dy+(e.clientY-drag.y)/cv.clientHeight);
  if(!frame)frame=requestAnimationFrame(()=>{frame=0;render();});
};
cv.onlostpointercapture=()=>{drag=null;save();};
cv.ondblclick=recenter;
$('start').onclick=async()=>{
  if(starting)return;
  if(view.running){await ask('cancel');window.close();return;}
  if(!plan?.count||!view.ready)return;
  starting=true;ui();
  try{
    await ask('start',{plan,url:view.url,round:view.round,turbo:cfg.turbo});
    window.close();
  }catch(e){starting=false;ui();hint(e.message,true);}
};
render();
restore().catch(()=>hint('Загрузи картинку ещё раз.',true));
check();
setInterval(()=>{if(view.running||view.inGame&&!view.ready)check();},1200);
