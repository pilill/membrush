// Only the bundled popup can start a job. No page messages, network, or game protocol.
const popupURL = chrome.runtime.getURL('popup.html');
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
let current=null;

async function gameTab(id) {
  const tab=await chrome.tabs.get(id);
  if(!tab.active||!tab.url||new URL(tab.url).origin!=='https://garticphone.com')
    throw Error('Открой Gartic Phone в активной вкладке.');
  return tab;
}
async function call(id,cmd,fields={}) {
  let res;
  try { res=await chrome.tabs.sendMessage(id,{cmd,...fields},{frameId:0}); }
  catch { throw Error('Связь с холстом потеряна. Открой расширение заново.'); }
  if(!res||res.error)throw Error(res?.error||'Нет ответа от страницы.');
  return res;
}
function stop(text){
  if(current&&!current.stopped)current.stopped=text||'Остановлено. Уже нарисованные линии остались на холсте.';
}
function guard(j){
  if(j!==current||j.stopped)throw Error(j.stopped||'Рисование прервано.');
}
chrome.tabs.onRemoved.addListener(id=>{if(current?.id===id)stop();});
chrome.tabs.onUpdated.addListener((id,changes)=>{
  if(current?.id===id && changes.url && new URL(changes.url).origin!=='https://garticphone.com')stop('Вкладка покинула Gartic Phone.');
});
chrome.debugger.onDetach.addListener(({tabId})=>{
  if(current?.id===tabId)stop('Управление мышью отключено.');
});
function valid(plan,view){
  if(!view.ready||plan?.width!==view.width||plan.height!==view.height||
    ![0,1,2,3,4].includes(plan.size)||!Array.isArray(plan.groups)||plan.groups.length>24)return false;
  let n=0;
  for(const g of plan.groups){
    if(!/^#[a-f0-9]{6}$/.test(g.color)||!Array.isArray(g.points))return false;
    for(const l of g.points){
      if(++n>150000||!Array.isArray(l)||l.length!==4||
        !l.every((v,i)=>Number.isFinite(v)&&v>0&&v<(i%2?plan.height:plan.width)))return false;
    }
  }
  return n>0&&n===plan.count;
}
async function stroke(j,coords){
  if(coords?.length!==4||!coords.every(n=>Number.isFinite(n)&&n>=0))throw Error('Неверные координаты.');
  const [x,y,a,b]=coords;
  // This is the only DevTools command in the extension.
  const mouse=(type,x,y,buttons)=>chrome.debugger.sendCommand(j.target,'Input.dispatchMouseEvent',{
    type,x,y,button:'left',buttons,clickCount:type==='mouseMoved'?0:1,pointerType:'mouse'
  });
  guard(j);
  await mouse('mousePressed',x,y,1);
  try {
    if(x!==a||y!==b)await mouse('mouseMoved',a,b,1);
  } finally {await mouse('mouseReleased',a,b,0);}
}
async function draw(j,plan,v) {
  let attached=false,started=false,text;
  try{
    guard(j);
    await gameTab(j.id);
    try {await chrome.debugger.attach(j.target,'1.3');attached=true;}
    catch {throw Error('Не удалось подключить мышь. Закрой DevTools на вкладке игры и попробуй снова.');}
    // Allow the debugger infobar and the game layout to settle.
    await delay(460);
    guard(j);
    await gameTab(j.id);
    started=true;
    await call(j.id,'begin',{width:plan.width,height:plan.height,round:v.round,url:v.url,size:plan.size,count:plan.count});
    let lastBadge=-1, batchStart=performance.now(), elapsed=0, measured=0;
    for(const group of plan.groups){
      for(let i=0;i<group.points.length;i++){
        guard(j);
        const tick=performance.now();
        const line=group.points[i],color=group.color;
        let coords,paused=false;
        for(;;){
          guard(j);
          const result=await call(j.id,'next',{line,color,index:j.done});
          if(!result.waiting){coords=result.coords;break;}
          paused=true;
          await delay(350);
        }
        await stroke(j,coords);
        j.done++;
        if(i===0||j.done%65===0||j.done===plan.count)await call(j.id,'verify',{line,color});
        const percent=Math.floor(j.done*100/plan.count);
        if(percent!==lastBadge){
          lastBadge=percent;
          chrome.action.setBadgeText({tabId:j.id,text:percent+'%'}).catch(()=>{});
        }
        // Keep input sequential. Amortize timer overhead across small groups.
        if(j.turbo){
          if(j.done%8===0){
            const remaining=80-(performance.now()-batchStart);
            if(remaining>0)await delay(remaining);
            batchStart=performance.now();
          }
        }else{
          const remaining=27-(performance.now()-tick);
          if(remaining>0)await delay(remaining);
        }
        if(!paused&&i>0){
          elapsed+=performance.now()-tick;
          measured++;
          if(measured%100===0||measured>=40&&j.done===plan.count){
            const ms=Math.min(120,Math.max(9,elapsed/measured));
            chrome.storage.session.set({[j.turbo?'fastMs':'normalMs']:ms}).catch(()=>{});
          }
        }
      }
    }
    guard(j);
    text='Нарисовано! Проверь картинку и нажми «Готово» в игре.';
  }catch(e){text=j.stopped||e.message||'Рисование прервано.';}
  finally{
    try{
      if(started||!j.stopped)await call(j.id,'finish',{text});
    }catch{}
    if(attached)await chrome.debugger.detach(j.target).catch(()=>{});
    await chrome.action.setBadgeText({tabId:j.id,text:''}).catch(()=>{});
    if(current===j)current=null;
  }
}
async function handle(m,sender){
  if(sender.id!==chrome.runtime.id)return;
  if(m.type==='cancel' && (sender.url===popupURL||sender.tab?.id===current?.id)){
    stop();return {ok:true};
  }
  if(sender.url!==popupURL||!Number.isInteger(m.id))return;
  const tab=await gameTab(m.id);
  if(m.type==='view'){
    if(current?.id===m.id)return {running:true,done:current.done,count:current.count};
    await chrome.scripting.executeScript({target:{tabId:m.id},files:['driver.js']});
    return await call(m.id,'view');
  }
  if(m.type==='start'){
    const v=await call(m.id,'view');
    if(current)throw Error('Уже рисую. Остановить можно клавишей Esc.');
    if(v.url!==m.url||v.round!==m.round||!valid(m.plan,v))throw Error('Холст изменился. Открой расширение заново.');
    current={id:m.id,windowId:tab.windowId,target:{tabId:m.id},count:m.plan.count,done:0,turbo:m.turbo===true};
    void draw(current,m.plan,v);
    return {ok:true};
  }
}
chrome.runtime.onMessage.addListener((m,s,reply)=>{
  handle(m,s).then(reply,e=>reply({error:e.message}));
  return true;
});
