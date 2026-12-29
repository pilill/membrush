// Injected in the extension's isolated world only on explicit popup opening.
(() => {
  if (location.origin !== 'https://garticphone.com' || window !== top || globalThis.memBrushDriver) return;
  globalThis.memBrushDriver=true;
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const q=(s,root=document)=>root.querySelector(s);
  let job=null, host=null, dismiss;
  function findBoard(){
    const canvas=q('.draw .drawingContainer canvas:last-of-type');
    const base=canvas?.previousElementSibling;
    if(!canvas||!(base instanceof HTMLCanvasElement))return null;
    const rect=canvas.getBoundingClientRect();
    if(rect.width<180||rect.height<100||canvas.width<360||canvas.height<200||
      canvas.width!==base.width||canvas.height!==base.height||canvas.width>4096||canvas.height>4096)return null;
    const scope=canvas.closest('.draw'),tool=q('.tools .tool.lin',scope);
    const color=q('.colors input[type="color"]',scope);
    const sizes=[...scope.querySelectorAll('button.thickness')];
    const opacity=q('.bxopacity input[type="range"]',scope);
    if(!tool||tool.disabled||!color||sizes.length!==5)return null;
    return {canvas,base,rect,scope,tool,color,sizes,opacity,round:q('.step',scope)?.textContent,url:location.href};
  }
  function view(){
    const b=findBoard();
    return b ? {ready:true,width:b.canvas.width,height:b.canvas.height,round:b.round,url:b.url}
      : {ready:false,draw:!!q('.draw')};
  }
  function removeNotice(){host?.remove();host=null;clearTimeout(dismiss);}
  function notice(label,active=false){
    removeNotice();
    host=document.createElement('div');
    host.style.cssText='all:initial;position:fixed;left:12px;bottom:12px;z-index:2147483647;pointer-events:none';
    const root=host.attachShadow({mode:'closed'});
    const style=document.createElement('style');
    style.textContent='section{box-sizing:border-box;max-width:min(360px,92vw);padding:13px 15px;border-radius:16px;background:#1a2039;color:white;font:600 14px/1.35 "Segoe UI",sans-serif;box-shadow:0 6px 26px #090a2435} strong{color:#c3ff78} button{cursor:pointer;pointer-events:auto;font:inherit;color:#fff;background:#ffffff20;border:none;padding:6px 10px;border-radius:8px;margin-left:12px} button:hover{background:#a2314b} aside{margin-top:5px;font-weight:400} progress{width:100%;height:6px;display:block;margin-top:10px;accent-color:#c3ff78}';
    const box=document.createElement('section'),title=document.createElement('strong');
    title.textContent='Мемограф';
    box.append(title);
    if(active) {
      const stop=document.createElement('button');
      stop.textContent='Стоп · Esc';
      stop.onclick=()=>cancel();
      box.append(stop);
    }
    const status=document.createElement('aside');
    status.textContent=label;box.append(status);
    const gauge=document.createElement('progress');
    if(active){gauge.max=1;gauge.value=0;box.append(gauge);}
    root.append(style,box);document.documentElement.append(host);
    if(!active)dismiss=setTimeout(removeNotice,6500);
    return {status,gauge};
  }
  function cancel(){
    if(!job||job.canceled)return;
    job.canceled=true;
    job.notice.status.textContent='Останавливаю…';
    chrome.runtime.sendMessage({type:'cancel'}).catch(()=>finish('Рисование прервано.'));
  }
  function onKey(e){if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel();}}
  function onMove(e){
    // Our line moves always carry the left button and the planned destination.
    if(!job||!e.isTrusted||e.pointerType!=='mouse'||!(e.movementX||e.movementY))return;
    if(e.buttons===1&&job.expected?.some(([x,y])=>Math.abs(e.clientX-x)<2&&Math.abs(e.clientY-y)<2))return;
    cancel();
  }
  function changed(j){
    return document.hidden||j.url!==location.href||!j.canvas.isConnected||!j.base.isConnected||
      j.round!==q('.step',j.scope)?.textContent||j.canvas!==q('.drawingContainer canvas:last-of-type',j.scope);
  }
  function setValue(input,value){
    const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
    setter.call(input,value);
    for(const name of ['input','change'])input.dispatchEvent(new Event(name,{bubbles:true}));
  }
  function check(){
    const j=job;
    if(!j||j.canceled)throw Error('Рисование остановлено.');
    if(changed(j))throw Error('WAIT');
    if(!j.tool.classList.contains('sel')||!j.sizes[j.size].classList.contains('sel')||
        j.canvas.width!==j.width||j.canvas.height!==j.height)
      throw Error('Поменялся инструмент или размер холста.');
    const r=j.canvas.getBoundingClientRect();
    if(r.width<180||r.height<100||r.left<0||r.top<0||r.right>innerWidth+1||r.bottom>innerHeight+1)
      throw Error('Холст должен быть виден целиком. Сбрось масштаб игры.');
    return r;
  }
  function restore(j){
    if(j.canvas.isConnected && j.url===location.href && j.round===q('.step',j.scope)?.textContent) {
      const s=j.before;
      if(s.color&&j.color.isConnected)setValue(j.color,s.color);
      if(j.opacity&&s.opacity)setValue(j.opacity,s.opacity);
      if(s.size?.isConnected)s.size.click();
      if(s.tool?.isConnected&&!s.tool.classList.contains('sel'))s.tool.click();
    }
  }
  function finish(label){
    const old=job;job=null;
    window.removeEventListener('keydown',onKey,true);
    window.removeEventListener('pointermove',onMove,true);
    if(old)restore(old);
    notice(label);
  }
  async function begin(m){
    if(job)throw Error('Рисование уже идёт.');
    const b=findBoard();
    if(!b||document.hidden||b.url!==m.url||b.round!==m.round||b.canvas.width!==m.width||b.canvas.height!==m.height)
      throw Error('Холст изменился. Открой расширение заново.');
    const before={
      tool:q('.tool.sel',b.scope),color:b.color.value,
      size:b.sizes.find(e=>e.classList.contains('sel')),opacity:b.opacity?.value
    };
    job={...b,before,width:m.width,height:m.height,size:m.size,count:m.count,
      notice:notice('Готовлю инструмент…',true)};
    window.addEventListener('keydown',onKey,true);
    window.addEventListener('pointermove',onMove,true);
    return prepare(job);
  }
  async function prepare(b){
    checkActive(b);
    if(!b.tool.classList.contains('sel'))b.tool.click();
    await wait(35);
    checkActive(b);
    b.sizes[b.size].click();
    if(b.opacity&&b.opacity.value!==b.opacity.max)setValue(b.opacity,b.opacity.max);
    await wait(60);
    check();
    return {ok:true};
  }
  function checkActive(b){
    if(job!==b||b.canceled||changed(b))throw Error('WAIT');
  }
  async function next(m){
    const j=job;
    if(!j)throw Error('Холст больше не доступен.');
    if(changed(j)||j.waiting){
      j.waiting=true;
      j.notice.status.textContent='Жду холст · '+m.index+' из '+j.count;
      const b=!document.hidden&&findBoard();
      if(!b||b.canvas.width!==j.width||b.canvas.height!==j.height)return {waiting:true};
      if(j.candidate!==b.canvas){j.candidate=b.canvas;return {waiting:true};}
      const prior=j.canvas===b.canvas&&j.round===b.round&&j.url===b.url?j.before:{
        tool:q('.tool.sel',b.scope),color:b.color.value,
        size:b.sizes.find(e=>e.classList.contains('sel')),opacity:b.opacity?.value
      };
      Object.assign(j,b,{before:prior,colorNow:null,candidate:null});
      await prepare(j);
      j.waiting=false;
    }
    if(m.color!==j.colorNow) {
      check();
      setValue(j.color,m.color);
      j.colorNow=m.color;
      await wait(28);
    }
    const r=check();
    if(j.color.value.toLowerCase()!==m.color)throw Error('Не удалось выбрать цвет.');
    const coords=[];
    for(let i=0;i<4;i+=2){
      const x=r.left+r.width*m.line[i]/j.width,y=r.top+r.height*m.line[i+1]/j.height;
      if(document.elementFromPoint(x,y)!==j.canvas)
        throw Error('Часть холста перекрыта. Закрой меню поверх игры.');
      coords.push(x,y);
    }
    if(m.index%5===0||m.index===j.count-1) {
      j.notice.status.textContent=(m.index+1)+' из '+j.count+' · '+Math.floor(m.index*100/j.count)+' %';
      j.notice.gauge.value=m.index/j.count;
    }
    j.expected=[coords.slice(2),[(coords[0]+coords[2])/2,(coords[1]+coords[3])/2]];
    return {coords};
  }
  async function verify({line,color}){
    check();
    const ctx=job.base.getContext('2d');
    if(!ctx)throw Error('Не удалось проверить рисунок.');
    const rgb=color.slice(1).match(/../g).map(x=>parseInt(x,16));
    const x=Math.floor((line[0]+line[2])/2),y=Math.floor((line[1]+line[3])/2);
    for(let i=0;i<3;i++){
      await wait(i===0?18:55);
      check();
      const p=ctx.getImageData(x-2,y-2,5,5).data;
      for(let k=0;k<p.length;k+=4)
        if(p[k+3]>185 && rgb.every((v,n)=>Math.abs(p[k+n]-v)<24))return {ok:true};
    }
    throw Error('Игра не подтвердила штрих. Проверь холст и непрозрачность.');
  }
  async function command(m){
    switch(m.cmd){
      case 'view':return view();
      case 'begin':return begin(m);
      case 'next':return next(m);
      case 'verify':return verify(m);
      case 'finish':finish(m.text);return {ok:true};
      default:throw Error('Неизвестная команда.');
    }
  }
  chrome.runtime.onMessage.addListener((m,who,reply)=>{
    if(!m.cmd||who.id!==chrome.runtime.id)return;
    command(m).then(reply,e=>{
      if(e.message==='WAIT'&&job){job.waiting=true;reply({waiting:true});}
      else reply({error:e.message});
    });
    return true;
  });
})();
