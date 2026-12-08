import {showTimes} from './model.mjs';
import {qt} from './sources.mjs';

const query=payload=>'?payload='+encodeURIComponent(JSON.stringify(payload));
export async function schedule(eventId){
  const rows=[];
  for(let page=1;;page++){
    const r=await qt('shows'+query({select:['id','event_id','start_date','is_active'],where:[
      {column:'event_id',value:eventId},{column:'deleted_at',operator:'null'}
    ],orderBy:{id:'asc'},perPage:100,page}));
    if(!Array.isArray(r.data)||!Number.isInteger(r.paging?.total)||r.data.some(s=>s.event_id!==eventId||!Number.isInteger(s.id)))throw Error('Не удалось проверить расписание мероприятия.');
    rows.push(...r.data);
    if(new Set(rows.map(s=>s.id)).size!==rows.length||rows.length>r.paging.total)throw Error('Расписание изменилось. Обновите панель.');
    if(rows.length===r.paging.total)return rows;
    if(!r.data.length)throw Error('Qtickets вернул неполное расписание.');
  }
}
export async function planAddition(group){
  const old=await schedule(group.eventId);
  if(old.some(s=>group.shows.some(n=>n.start===Date.parse(s.start_date))))throw Error('Сеанс на это время уже существует. Проверьте расписание, включая неактивные сеансы.');
  const donor=old.filter(s=>Number(s.is_active)===1&&Date.parse(s.start_date)>Date.now()).sort((a,b)=>Date.parse(a.start_date)-Date.parse(b.start_date)||a.id-b.id)[0];
  if(!donor||donor.id!==group.donorId)throw Error('Ближайший сеанс изменился. Обновите предпросмотр.');
  const {data}=await qt('shows/'+donor.id+query({select:['id','event_id','prices.id','prices.default_price','prices.color_theme','prices.modifiers','scheme_properties']}));
  if(data?.event_id!==group.eventId||!data.prices?.length||!data.scheme_properties?.zones)throw Error('Qtickets не вернул тарифы или настройки мест.');
  if(data.prices.some(p=>p.modifiers?.length))throw Error('У ближайшего сеанса есть ценовые модификаторы. Проверьте условия для новой даты в кабинете Qtickets.');
  const prices=data.prices.map(({default_price,color_theme})=>({default_price,color_theme}));
  if(JSON.stringify(prices.map(p=>p.default_price))!==JSON.stringify(group.donorPrices))throw Error('Цены изменились. Обновите предпросмотр.');
  const scheme=JSON.parse(JSON.stringify(data.scheme_properties),(k,v)=>{
    if(k!=='price_id'||v===''||v===null)return v;
    const index=data.prices.findIndex(p=>String(p.id)===String(v));
    if(index<0)throw Error('В схеме есть неизвестная цена. Проверьте настройки в Qtickets.');
    return '#'+index;
  });
  return {old,shows:[...old.map(({id})=>({id})),...group.shows.map(s=>({...showTimes(s.start),prices,scheme_properties:scheme}))]};
}
export async function appendShows(id,plan){
  await qt('events/'+id,{data:{shows:plan.shows},select:['id']},'PUT');
  const shows=await schedule(id);
  if(plan.old.some(s=>!shows.some(n=>n.id===s.id&&Date.parse(n.start_date)===Date.parse(s.start_date)&&Number(n.is_active)===Number(s.is_active))))throw Error('Qtickets не подтвердил прежнее расписание. Проверьте мероприятие в кабинете.');
  return shows;
}
