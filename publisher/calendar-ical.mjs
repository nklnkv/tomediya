import {createHash} from 'node:crypto';
import ical from 'node-ical';
import {readJSON,saveJSON} from './sources.mjs';

const file=owner=>'calendar-feed-'+createHash('sha256').update(owner).digest('hex')+'.json';
const value=field=>typeof field==='string'?field:field?.val||'';
const maxBytes=24*1024*1024;

function feedAddress(input){
  try{
    const url=new URL(input.trim().replace(/^webcal:/i,'https:'));
    const match=/^\/calendar\/ical\/([^/]+)\/(?:private-[a-zA-Z0-9_-]+|public)\/basic\.ics$/.exec(url.pathname);
    if(url.origin==='https://calendar.google.com'&&!url.username&&!url.password&&!url.search&&!url.hash&&match)
      return {url:url.href,calendarId:decodeURIComponent(match[1])};
  }catch{}
  throw Error('Вставьте адрес iCal из раздела «Интеграция календаря» в Google Календаре.');
}

async function download(url){
  let body;
  try{
    const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!r.ok||!r.body)throw Error();
    const chunks=[];
    let size=0;
    for await(const chunk of r.body){
      size+=chunk.length;
      if(size>maxBytes)throw Error();
      chunks.push(chunk);
    }
    body=Buffer.concat(chunks).toString('utf8').trim();
  }catch{throw Error('Не удалось загрузить календарь. Проверьте ссылку iCal и повторите попытку (до 24 МБ).');}
  try{
    if(!/^BEGIN:VCALENDAR\r?\n/i.test(body)||!/(?:^|\n)END:VCALENDAR$/i.test(body))throw Error();
    return await ical.async.parseICS(body);
  }catch{throw Error('По ссылке получен некорректный календарь iCal.');}
}

export async function calendarStatus(owner){
  const feed=await readJSON(file(owner),null);
  return {connected:Boolean(feed),name:feed?.name||''};
}
export async function setCalendarFeed(owner,url){
  const feed=feedAddress(url);
  const calendar=await download(feed.url);
  const name=value(calendar.vcalendar?.['WR-CALNAME'])||feed.calendarId;
  await saveJSON(file(owner),{...feed,name});
  return {connected:true,name};
}

function day(date){
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}
function stamp(date,allDay){
  return allDay?{date:day(date)}:{dateTime:date.toISOString()};
}

// Google uses the original occurrence date in its instance IDs, including after a move.
function eventId(event,instance){
  const uid=/@google\.com$/i.test(event.uid)?event.uid.slice(0,-11):'ical:'+encodeURIComponent(event.uid);
  const original=instance.event.recurrenceid;
  if(!instance.isRecurring&&!original)return uid;
  const date=original||instance.start;
  const key=(date.dateOnly||(!original&&instance.isFullDay)?day(date):date.toISOString()).replace(/[-:]/g,'').replace('.000Z','Z');
  return uid+'_'+key;
}

export function recordsInPeriod(calendar,{start,end,from,to}){
  const timed={from:new Date(start),to:new Date(end-1)};
  const dates={from:new Date(from+'T00:00:00'),to:new Date(to+'T23:59:59.999')};
  const records=[];
  for(const event of Object.values(calendar)){
    if(event.type!=='VEVENT'||!event.uid||!event.start||event.status==='CANCELLED')continue;
    for(const instance of ical.expandRecurringEvent(event,event.start.dateOnly?dates:timed)){
      const item=instance.event;
      if(item.status==='CANCELLED')continue;
      const attendees=[item.attendee??event.attendee??[]].flat();
      records.push({id:eventId(event,instance),summary:value(instance.summary),
        description:value(item.description??event.description),location:value(item.location??event.location),
        start:stamp(instance.start,instance.isFullDay),end:stamp(instance.end,instance.isFullDay),
        attendees:attendees.map(person=>({displayName:person.params?.CN})),url:value(item.url??event.url)});
    }
  }
  return records;
}

export async function readCalendarPeriod(owner,period){
  const feed=await readJSON(file(owner),null);
  if(!feed)throw Error('Сначала подключите календарь по ссылке iCal.');
  const calendar=await download(feed.url);
  return {calendarId:feed.calendarId,records:recordsInPeriod(calendar,period)};
}
