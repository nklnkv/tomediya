import * as booking from '/booking.js';
﻿const id=location.pathname.split('/')[2];
const select=s=>document.querySelector(s);
const status=select('#detail-status');
const back=select('.detail-back');
if(document.referrer && new URL(document.referrer).origin===location.origin && new URL(document.referrer).pathname==='/' && history.length>1){
  back.onclick=e=>{if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey){e.preventDefault();history.back();}};
}
select('#year').textContent=new Intl.DateTimeFormat('ru',{timeZone:'Asia/Tomsk',year:'numeric'}).format(new Date());


try{
  const response=await fetch('/api/events');
  if(!response.ok)throw Error();
  const data=await response.json(),event=data.events.find(e=>e.id===id);
  if(!event){
    status.textContent='Этого сеанса больше нет в актуальной афише. ';
    const link=document.createElement('a');link.href='/';link.textContent='К расписанию';status.append(link);
  }else{
    document.title=event.title+' — Томедия';
    const start=new Date(event.start), date=new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Tomsk',month:'long',day:'numeric'}).format(start);
    const time=new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Tomsk',hour:'2-digit',minute:'2-digit'}).format(start);
    select('h1').textContent=event.title;
    select('time').textContent=date+' в '+time;select('time').dateTime=event.start;
    select('.description').textContent=event.description||event.caption||'';
    status.hidden=true;select('#detail').hidden=false;
    const showId=event.id.split('-')[1];
    const buy=select('.buy-tickets');
    const prepare=()=>booking.prepareBooking?.(showId,event);
    buy.addEventListener('pointerenter',prepare);
    buy.addEventListener('focus',prepare);
    buy.onclick=()=>booking.openBooking(showId,event);
    prepare();
  }
}catch{status.textContent='Не удалось загрузить мероприятие. ';const retry=document.createElement('button');retry.textContent='Повторить';retry.onclick=()=>location.reload();status.append(retry);}
