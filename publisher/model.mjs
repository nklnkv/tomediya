import {createHash} from 'node:crypto';
import {posterUrl,splitDescription,joinDescription,normalizeDisclaimer} from '../lib.mjs';
import {participantColumns,participantsFromRow} from '../sheet-values.mjs';
import cities from './qtickets-cities.json' with {type:'json'};
import form from './qtickets-form.json' with {type:'json'};

export function paymentIds(value=''){
  const names=value.split('\n').map(s=>s.trim()).filter(Boolean);
  if(!names.length||names.some(name=>!Object.hasOwn(form.payments,name)))throw Error('Выберите получателей платежей из списка Qtickets.');
  return [...new Set(names.map(name=>form.payments[name]))].sort((a,b)=>a-b);
}

export const normalizeName = value => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru');
export const groupKey = row => row.separateKey || normalizeName(row.name);
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const lineupFormats=new Set(['лучший стендап','сольный стендап','сольный концерт']);
export function requiresLineup(row){
  return [row.name,row.template].some(value=>lineupFormats.has(normalizeName(value||'')));
}
export function checkLineup(row){
  if(requiresLineup(row)&&!row.participants?.some(name=>name.trim()))
    throw Error('Укажите хотя бы одного комика в составе сеанса.');
}

const columns = {
  name:'Название', date:'Дата', time:'Начало', scheme:'Схема',
  front:'Первый ряд, ₽', other:'Второй ряд, ₽', bar:'Бар, ₽', general:'Место в зале, ₽',
  description:'Описание', poster:'Афиша — ссылка', venue:'Площадка', address:'Адрес',
  website:'Страница продаж', notes:'Уточнения', city:'Город', age:'Возраст', currency:'Валюта',
  payment:'Получатель платежей', gateway:'Передача по шлюзу', quantity:'Количество билетов', fee:'Сервисный сбор'
};
export function fromSheet(values) {
  const header = (values[0] || []).map(x=>String(x).trim());
  const fields = Object.entries(columns).map(([key,name])=>{
    const index=header.indexOf(name);
    if(index<0 || header.lastIndexOf(name)!==index) throw Error('Проверьте заголовок столбца «'+name+'» на листе «Афиша».');
    return [key,index];
  });
  const disclaimerIndex=header.indexOf('Дисклеймер');
  const descriptionIndex=header.indexOf(columns.description);
  const participantIndices=participantColumns(header);
  return values.slice(1).map((cells,i)=>({
    row:i+2,separateKey:String(cells[header.indexOf('Ключ карточки')]||''),...Object.fromEntries(fields.map(([key,index])=>[key,String(cells[index]??'').trim()])),
    ...(disclaimerIndex<0 ? splitDescription(cells[descriptionIndex]) : {disclaimer:normalizeDisclaimer(String(cells[disclaimerIndex]??''))}),
    eventId:String(cells[header.indexOf('ID мероприятия Qtickets')]??'').trim(),
    eventType:String(cells[header.indexOf('Тип мероприятия')]||'Стендап'),
    importantRank:Number(cells[header.indexOf('Порядок важных мероприятий')])||null,
    important:cells[header.indexOf('Важное мероприятие')]==='1'?'1':'0',
    showId:String(cells[header.indexOf('ID сеанса Qtickets')]??'').trim(),
    template:String(cells[header.indexOf('Шаблон афиши')]??'').trim(),
    caption:String(cells[header.indexOf('Короткий текст для афиши')]??'').trim(),
    participants:participantsFromRow(cells,participantIndices)
  })).filter(r=>r.name && values[r.row-1][header.indexOf('Статус')]!=='Пример');
}
export function startAt(row) {
  const d=/^(\d{2})\.(\d{2})\.(\d{4})$/.exec(row.date);
  const h=/^(\d{1,2}):(\d{2})(?::00)?$/.exec(row.time);
  if(!d || !h || +h[1]>23 || +h[2]>59) throw Error('Проверьте дату и время начала.');
  const local=Date.UTC(+d[3],+d[2]-1,+d[1],+h[1],+h[2]);
  if(new Date(local).getUTCMonth()!==+d[2]-1 || new Date(local).getUTCDate()!==+d[1]) throw Error('Несуществующая дата.');
  return local-7*3600000;
}
function number(value,label) {
  const raw=value.replace(/[\s₽]/g,'').replace(',','.');
  if(!/^\d+(?:\.\d{1,2})?$/.test(raw)||!Number.isSafeInteger(Math.round(Number(raw)*100))||Number(raw)<=0) throw Error('Укажите «'+label+'».');
  return Number(raw);
}
export function ticketSettings(r) {
  const zones={},seats={};
  const zone = index => ({disabled:'0',shared:'1',price_id:'#'+index});
  let prices;
  if(r.scheme==='Рассадка'){
    prices=[number(r.front,'Первый ряд'),number(r.other,'Второй ряд'),number(r.bar,'Бар')];
    zones.TABLES={...zone(1),rows:Object.fromEntries([1,2,3,4,5].map(i=>[i,{price_id:'#0'}]))};
    zones.BAR=zone(2);
  } else if(r.scheme==='Место в зале'){
    prices=[number(r.general,'Место в зале, ₽')];
    const count=number(r.quantity||'50','Количество билетов');
    if(!Number.isSafeInteger(count)) throw Error('Количество билетов должно быть целым.');
    zones['mesto-v-zale']=zone(0);
    zones.TABLES={disabled:'1'}; zones.BAR={disabled:'1'};
    seats['mesto-v-zale-1;1']={max_quantity:String(count),shared_max_quantity:String(count)};
  } else throw Error('Выберите поддерживаемую схему зала.');
  return {prices:prices.map((default_price,i)=>({default_price,color_theme:i+1})),scheme_properties:{zones,seats}};
}
export function eventFields(r) {
  for(const key of ['venue','address','poster','description']) if(!r[key]&&!(key==='poster'&&r.template?.trim())) throw Error('Заполните «'+columns[key]+'».');
  const description=joinDescription(r.description,r.disclaimer);
  if(description.length>1000) throw Error('Описание длиннее 1000 символов.');
  if(!Object.hasOwn(cities,r.city)||r.currency!=='RUB')throw Error('Проверьте город и валюту мероприятия.');
  if(r.age&&!form.ages.includes(r.age))throw Error('Выберите возрастное ограничение Qtickets.');
  if(r.gateway!=='Все билеты'||!/^10(?:[.,]0+)?\s*%?$/.test(r.fee)) throw Error('Для публикации через API используются все билеты и сбор аккаунта 10%. Индивидуальный сбор задаётся в кабинете Qtickets.');
  if(r.website && !/^https?:\/\//i.test(r.website)) throw Error('Проверьте адрес страницы продаж.');
  return {
    name:r.name,is_active:true,event_type_id:r.eventType==='Юмор'?25:18,city_id:cities[r.city],age:r.age||'18+',
    currency_id:r.currency,payments:paymentIds(r.payment),mail_template_id:31,ticket_id:35,
    scheme_id:r.scheme==='Рассадка'?57942:25207,place_name:r.venue,place_address:r.address,
    place_description:r.notes,description,site_url:r.website||null
  };
}
export function showTimes(start) {
  // Qtickets принимает время записи по Москве и возвращает его со смещением +03:00.
  const at = minutes=>new Date(start+minutes*60000+3*3600000).toISOString().slice(0,19)+'+03:00';
  return {is_active:true,start_date:at(0),open_date:at(-60),sale_finish_date:at(60),finish_date:at(90)};
}
export function linkedShow(row,event){
  if(row.showId)return event.shows.find(s=>String(s.id)===String(row.showId));
  let start;
  try{start=startAt(row);}catch{return;}
  const matches=event.shows.filter(s=>Date.parse(s.start_date)===start);
  if(matches.length===1)return matches[0];
}
export function showFields(start,r){return {...showTimes(start),...ticketSettings(r)};}
export function unpublishedSessions(rows,events,now=Date.now()){
  const starts=new Set(),eventStarts=new Set();
  for(const event of events){
    for(const show of event.shows){
      eventStarts.add(JSON.stringify([String(event.id),Date.parse(show.start_date)]));
      starts.add(JSON.stringify([normalizeName(event.name),Date.parse(show.start_date)]));
    }
  }
  const missing=[];
  for(const row of rows){
    let start;
    try{start=startAt(row);}catch{continue;}
    const key=groupKey(row);
    if(start<=now||row.showId||(row.eventId?eventStarts.has(JSON.stringify([String(row.eventId),start])):starts.has(JSON.stringify([key,start]))))continue;
    missing.push({row:row.row,title:row.name,key,date:row.date,time:row.time,start});
  }
  return missing.sort((a,b)=>a.start-b.start||a.title.localeCompare(b.title,'ru')||a.row-b.row);
}
export function preview(rows,events,now=Date.now(),selectedRow) {
  const groups=new Map();
  for(const r of rows){
    try{
      if(startAt(r)<=now)continue;
    }catch{
      // Keep malformed rows visible so their validation errors can be corrected.
    }
    const key=groupKey(r);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(r);
  }
  return [...groups].filter(([,rows])=>selectedRow===undefined||rows.some(r=>r.row===selectedRow)).map(([key,eventRows])=>{
    const records=selectedRow===undefined?eventRows:eventRows.filter(r=>r.row===selectedRow);
    const group={key,title:records[0].name,records:records.map(r=>({
      row:r.row,showId:r.showId?Number(r.showId):undefined,date:r.date,time:r.time,template:r.template,
      requiresLineup:requiresLineup(r),participants:(r.participants||[]).filter(Boolean)
    })),kind:'new',issues:[],shows:[],existing:[]};
    const ids=new Set(eventRows.map(r=>String(r.eventId||'')).filter(Boolean));
    const matches=events.filter(e=>ids.size?ids.has(String(e.id)):normalizeName(e.name)===key);
    const first=records[0]; group.poster=first.poster;group.venue=first.venue;group.scheme=first.scheme;
    try{
      if(ids.size>1||ids.size&&!matches.length)throw Error('Проверьте привязку мероприятия к ID Qtickets.');
      if(matches.length>1) throw Error('В Qtickets несколько одноимённых мероприятий: '+matches.map(e=>e.id).join(', ')+'. Уточните целевое мероприятие.');
      const event=matches[0]; let signature;
      if(event){
        group.kind='existing';group.url=event.url;group.eventId=event.id;
        group.publishedPoster=posterUrl(typeof event.poster==='string'?event.poster:event.poster?.url||event.poster?.path);
        for(const record of records){
          const show=linkedShow(record,event);
          if(show)group.existing.push({row:record.row,id:show.id});
        }
      }
      const existingRows=new Set(group.existing.map(show=>show.row));
      for(const r of records){
        if(existingRows.has(r.row))continue;
        const start=startAt(r);
        checkLineup(r);
        if(r.showId)throw Error('В таблице указан ID сеанса, но отсутствует среди актуальных. Проверьте дату и название.');
        if(!event){
          const fields=eventFields(r),tickets=ticketSettings(r);
          const fingerprint=digest([{...fields,name:key},tickets,r.poster]);
          if(signature && fingerprint!==signature)throw Error('У сеансов одного мероприятия расходятся условия. Согласуйте значения в таблице.');
          signature=fingerprint;
          group.fields??=fields;
        }
        if(!group.shows.some(s=>s.start===start))group.shows.push({start,payload:event?null:showFields(start,r)});
      }
      if(event&&group.shows.length){
        const donor=[...event.shows].sort((a,b)=>Date.parse(a.start_date)-Date.parse(b.start_date)||a.id-b.id)[0];
        group.donorId=donor?.id;group.donorPrices=donor?.prices?.map(p=>p.default_price)||[];
        if(!group.donorPrices.length)group.issues.push('У ближайшего сеанса нет доступных тарифов.');
      }
      if(!group.shows.length)group.kind='duplicate';
    }catch(e){group.issues.push(e.message);}
    group.revision=digest([records,group.kind,group.eventId,group.existing,group.shows,group.issues,group.donorId,group.donorPrices]);
    return group;
  });
}

