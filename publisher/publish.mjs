import {randomUUID} from 'node:crypto';
import {pricesByStart} from './price-modifiers.mjs';
import {preview} from './model.mjs';

export async function syncIds(key,io,history){
  history??=await io.history();
  const entry=history[key];
  if(entry?.state!=='done'||!entry.idsPending)throw Error('Нет подтверждённых ID для записи.');
  try{await io.writeIds(key,entry);}
  catch(error){throw Error('Qtickets подтвердил сеансы. ID пока не записаны в расписание. '+error.message);}
  delete entry.idsPending;
  await io.save(history);
  return entry;
}

async function confirmed(key,history,io,shows){
  Object.assign(history[key],{state:'done',shows,idsPending:true});
  await io.save(history);
  return syncIds(key,io,history);
}

export async function reconcile(key,io){
  const history=await io.history();
  const entry=history[key];
  if(entry?.state==='pending'&&entry.operation==='addShows'){
    const shows=await io.schedule(entry.eventId);
    if(entry.old.some(s=>!shows.some(n=>s.id===n.id&&Number(s.is_active)===Number(n.is_active)&&Date.parse(s.start_date)===Date.parse(n.start_date))))throw Error('Прежнее расписание изменилось. Сверьте сеансы в кабинете.');
    const matches=entry.starts.map(start=>shows.filter(s=>Date.parse(s.start_date)===start));
    if(matches.some(m=>m.length)&&!matches.every(m=>m.length===1&&Number(m[0].is_active)===1))throw Error('Qtickets подтвердил сеансы частично. Проверьте расписание перед повтором.');
    if(matches.every(m=>m.length===1))await confirmed(key,history,io,matches.map(([s])=>({id:s.id,start:s.start_date})));
    else {entry.state='not_found';await io.save(history);}
    return {ok:true};
  }
  if(entry?.state!=='pending'||!entry.externalId||!entry.title)throw Error('Нет незавершённой отправки для сверки.');
  if(entry.starts?.length){
    const event=await io.findCreated(entry.externalId);
    if(event){
      if(entry.eventId&&entry.eventId!==event.id)throw Error('ID мероприятия изменился. Проверьте результат в Qtickets.');
      const shows=await io.schedule(event.id);
      const matches=entry.starts.map(start=>shows.filter(s=>Date.parse(s.start_date)===start&&Number(s.is_active)===1));
      if(matches.some(m=>m.length!==1))throw Error('Qtickets пока не подтвердил все сеансы.');
      entry.eventId=event.id;
      await confirmed(key,history,io,matches.map(([s])=>({id:s.id,start:s.start_date})));
      return {ok:true};
    }
  }
  const checks=[io.find('external_id',entry.externalId),io.find('name',entry.title)];
  if(entry.eventId)checks.push(io.find('id',entry.eventId));
  const counts=await Promise.all(checks);
  if(!counts.every(count=>count===0))throw Error('В Qtickets найдено совпадение. Сверьте мероприятие в кабинете.');
  history[key]={...entry,state:'not_found',checkedAt:new Date().toISOString()};
  await io.save(history);
  return {ok:true};
}

export async function publishOne(input,io) {
  const {key,revision}=input;
  const [sheet,events,history]=await Promise.all([io.sheet(),io.events(),io.history()]);
  const now=Date.now();
  let group=preview(sheet.rows,events,now).find(g=>g.key===key);
  if(!group||group.revision!==revision)throw Error('Данные изменились. Обновите предпросмотр.');
  if(Object.hasOwn(input,'row')){
    if(!Number.isSafeInteger(input.row)||!group.records.some(r=>r.row===input.row))
      throw Error('Выберите актуальный сеанс этого мероприятия.');
    [group]=preview(sheet.rows,events,now,input.row);
  }
  if(group.issues.length)throw Error(group.issues.join(' '));
  if(history[key]?.idsPending)throw Error('Сначала повторите запись подтверждённых ID в расписание.');
  if(group.kind==='duplicate')return {eventId:group.eventId,shows:group.existing,url:group.url};
  if(input.approveRows!==true)throw Error('Для публикации подтвердите сеансы в предпросмотре.');
  if(sheet.source==='Снимок Google Sheets')throw Error('Для публикации обновите данные из Google Sheets.');
  if(history[key]?.state==='pending')throw Error('Предыдущий запрос ожидает сверки. Проверьте результат в Qtickets до повторной отправки.');
  if(group.kind==='existing'){
    const plan=await io.planAddition(group,input.pricing);
    history[key]={state:'pending',operation:'addShows',eventId:group.eventId,starts:group.shows.map(s=>s.start),old:plan.old};
    await io.save(history);
    const schedule=await io.appendShows(group.eventId,plan);
    const shows=group.shows.map(s=>schedule.filter(n=>Date.parse(n.start_date)===s.start&&Number(n.is_active)===1));
    if(shows.some(m=>m.length!==1))throw Error('Qtickets не подтвердил новые сеансы. Сверьте расписание.');
    history[key].url=group.url;
    return confirmed(key,history,io,shows.map(([s])=>({id:s.id,start:s.start_date})));
  }
  const prices=pricesByStart(group,input.pricing);
  const poster=await io.poster(group.poster,group);
  const data={...group.fields,poster,external_id:'tomediya-'+randomUUID(),shows:group.shows.map(s=>({...s.payload,prices:prices.get(s.start)}))};
  history[key]={state:'pending',title:group.title,externalId:data.external_id,at:new Date().toISOString(),starts:group.shows.map(s=>s.start)};
  await io.save(history);
  let result;
  try{result=await io.create(data);}
  catch(error){
    history[key].error=error.message;
    await io.save(history);
    throw error;
  }
  const event=result?.data;
  if(!event?.id)throw Error('Qtickets не подтвердил ID мероприятия. Требуется сверка.');
  history[key].eventId=event.id;
  await io.save(history);
  const shows=group.shows.map(s=>event.shows?.filter(t=>t.id&&Date.parse(t.start_date)===s.start));
  if(shows.some(s=>s?.length!==1)||!event.url)throw Error('Qtickets принял запрос, но не вернул все сеансы или ссылку. Обновите предпросмотр.');
  history[key].url=event.url;
  return confirmed(key,history,io,shows.map(([s])=>({id:s.id,start:s.start_date})));
}

