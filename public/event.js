import {eventPhotos} from '/event-photos.js';
import * as booking from '/booking.js';
﻿const id=location.pathname.split('/')[2];
const select=s=>document.querySelector(s);
const status=select('#detail-status');
const back=select('.detail-back');
if(document.referrer && new URL(document.referrer).origin===location.origin && new URL(document.referrer).pathname==='/' && history.length>1){
  back.onclick=e=>{if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey){e.preventDefault();history.back();}};
}
select('#year').textContent=new Intl.DateTimeFormat('ru',{timeZone:'Asia/Tomsk',year:'numeric'}).format(new Date());


function animateDisclaimer(box) {
  const svg = box.querySelector('.disclaimer-outline');
  const animation = svg.querySelector('animate');
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  let width, height, from, to;

  function outline(offsets) {
    const corners = [[0,0], [width,0], [width,height], [0,height]];
    const [topLeft, topRight, bottomRight, bottomLeft] = corners.map(([x,y], i) =>
      [x + offsets[i][0], y + offsets[i][1]]);
    const point = ([x,y], dx = 0, dy = 0) => `${x + dx} ${y + dy}`;
    return `M ${point(topLeft,8)} L ${point(topRight,-8)} Q ${point(topRight)} ${point(topRight,0,8)}
      L ${point(bottomRight,0,-8)} Q ${point(bottomRight)} ${point(bottomRight,-8)}
      L ${point(bottomLeft,8)} Q ${point(bottomLeft)} ${point(bottomLeft,0,-8)}
      L ${point(topLeft,0,8)} Q ${point(topLeft)} ${point(topLeft,8)} Z`;
  }

  function updatePaths() {
    animation.setAttribute('values', outline(from) + ';' + outline(to));
  }

  function drift() {
    if (!motion.matches || !width || !height) return;
    from = to ?? Array.from({length:4}, () => [0,0]);
    to = from.map(() => {
      const angle = Math.random() * 2 * Math.PI;
      const radius = 4 * Math.sqrt(Math.random());
      return [radius * Math.cos(angle), radius * Math.sin(angle)];
    });
    updatePaths();
    animation.setAttribute('dur', (6 + Math.random() * 4) + 's');
    animation.beginElement();
    box.classList.add('has-outline');
  }

  animation.addEventListener('endEvent', drift);
  const observer = new ResizeObserver(([entry]) => {
    ({width, height} = entry.contentRect);
    if (!motion.matches || !width || !height) return;
    if (to) updatePaths();
    else drift();
  });
  function updateMotion() {
    if (motion.matches) observer.observe(svg);
    else {
      observer.disconnect();
      box.classList.remove('has-outline');
      if (to) animation.endElement();
      to = null;
    }
  }
  motion.addEventListener('change', updateMotion);
  updateMotion();
}

async function playPhotos(container,placeholder) {
  let deck=[], current=null;
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const available=[...eventPhotos];
  while(container.isConnected && available.length){
    if (!deck.length) {
      deck=[...available];
      for(let i=deck.length-1;i>0;i--){
        const j=Math.floor(Math.random()*(i+1));
        [deck[i],deck[j]]=[deck[j],deck[i]];
      }
      if(deck.length>1 && deck.at(-1)===current?.getAttribute('src'))
        [deck[0],deck[deck.length-1]]=[deck.at(-1),deck[0]];
    }
    const url=deck.pop(), next=new Image();
    next.alt='';
    next.src=url;
    try {
      await Promise.all([next.decode(),current ? wait(3000) : Promise.resolve()]);
    } catch {
      available.splice(available.indexOf(url),1);
      continue;
    }
    container.append(next);
    if(!current)placeholder.remove();
    if(current){
      if(!matchMedia('(prefers-reduced-motion: reduce)').matches)
        await next.animate([{opacity:0},{opacity:1}],{duration:300,easing:'linear'}).finished;
      current.remove();
    }
    current=next;
    if(available.length===1)break;
  }
  if(!current)placeholder.remove();
}

function showDaySessions(event,events){
  const zone={timeZone:'Asia/Tomsk'};
  const dayFormat=new Intl.DateTimeFormat('sv-SE',zone);
  const timeFormat=new Intl.DateTimeFormat('ru-RU',{...zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const start=new Date(event.start),day=dayFormat.format(start);
  const group=session=>session.sessionGroup??session.id.split('-')[0];
  const sessions=events.filter(session=>group(session)===group(event)&&dayFormat.format(new Date(session.start))===day)
    .sort((a,b)=>a.start.localeCompare(b.start));
  const times=sessions.map(session=>timeFormat.format(new Date(session.start)));
  const date=document.createElement('time');
  date.dateTime=day;
  date.textContent=new Intl.DateTimeFormat('ru-RU',{...zone,day:'numeric',month:'long'}).format(start);
  const list=new Intl.ListFormat('ru',{type:'conjunction'}).format([...new Set(times)]);
  select('.detail-start').replaceChildren(date,' '+list);

  const buttons=document.createDocumentFragment();
  const template=select('#session-ticket').content.firstElementChild;
  sessions.forEach((session,index)=>{
    const button=template.cloneNode(true);
    if(sessions.length>1)button.querySelector('.ticket-button-label').textContent='Купить билет на '+times[index];
    const [eventId,showId]=session.id.split('-');
    if(eventId==='0'){
      button.disabled=true;
      button.title='Сеанс ещё не опубликован в Qtickets';
    }else{
      const prepare=()=>booking.prepareBooking?.(showId,session);
      button.addEventListener('pointerenter',prepare);
      button.addEventListener('focus',prepare);
      button.onclick=()=>booking.openBooking(showId,session);
      if(session.id===event.id)prepare();
    }
    buttons.append(button);
  });
  // Keep the server-rendered ticket link until the booking controls are ready.
  select('.session-tickets').replaceChildren(buttons);
  select('.detail-info').hidden=true;
}

try{
  const response=await fetch('/api/events');
  if(!response.ok)throw Error();
  const data=await response.json(),event=data.events.find(e=>e.id===id);
  if(!event){
    select('#detail').hidden=true;
    status.hidden=false;
    status.textContent='Этого сеанса больше нет в актуальной афише. ';
    const link=document.createElement('a');link.href='/';link.textContent='К расписанию';status.append(link);
  }else{
    select('h1').textContent=event.title;
    showDaySessions(event,data.events);
    select('.description').textContent=event.description||event.caption||'';
    select('.disclaimer').hidden=!event.disclaimer;
    if(event.disclaimer){
      select('.disclaimer p').textContent=event.disclaimer;
      const box=select('.disclaimer');
      animateDisclaimer(box);
    }
    const hero=select('.detail-photos');
    const placeholder=select('.detail-hero > .placeholder-block');
    if(event.webLayouts?.banner){
      const banner=document.createElement('iframe');
      banner.setAttribute('sandbox','');
      banner.tabIndex=-1;
      banner.addEventListener('load',()=>placeholder.remove(),{once:true});
      banner.src=event.webLayouts.banner;
      hero.append(banner);
      // WebKit can paint positioned HTML inside an SVG foreignObject at its
      // original size. Scale the entire sandbox from the design canvas instead.
      new ResizeObserver(([entry])=>{
        banner.style.transform='scale('+entry.contentRect.width/banner.offsetWidth+')';
      }).observe(hero);
    }else{
      void playPhotos(hero,placeholder);
    }
  }
}catch{
  select('.detail-hero').hidden=true;
  status.hidden=false;
  status.textContent='Не удалось обновить данные сеанса. ';
  const retry=document.createElement('button');
  retry.textContent='Повторить';
  retry.onclick=()=>location.reload();
  status.append(retry);
}
