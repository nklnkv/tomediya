import {joinDescription,splitDescription} from '../lib.mjs';
import {digest,startAt,paymentIds,linkedShow} from './model.mjs';
import cities from './qtickets-cities.json' with {type:'json'};

const fields=[
  ['name','name','Название'],['eventType','event_type_id','Тип мероприятия'],
  ['venue','place_name','Площадка'],['address','place_address','Адрес'],['description','description','Описание'],
  ['website','site_url','Страница продаж'],['notes','place_description','Уточнения'],['age','age','Возраст']
];
const localTime=new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Tomsk',dateStyle:'short',timeStyle:'short'});
function moscowTime(timestamp){
  return new Date(timestamp+3*3600000).toISOString().slice(0,19)+'+03:00';
}
export function eventDifferences(rows,event){
  if(!event||!rows.length)return [];
  const changes=[];
  function add(label,oldValue,newValue,path,field,data,row){
    changes.push({label,oldValue:String(oldValue??''),newValue:String(newValue??''),path,field,data,row,
      token:digest([event.id,path,field,oldValue,newValue,data])});
  }
  for(const [local,remote,label] of fields){
    const value=local==='description'?joinDescription(rows[0].description,rows[0].disclaimer):rows[0][local]??'',old=event[remote]??'';
    if(local==='description'){
      const incoming=splitDescription(old);
      if(joinDescription(incoming.description,incoming.disclaimer)===value)continue;
    }
    const target=local==='eventType'?(value==='Юмор'?25:18):value;
    if(String(old).trim()!==String(target).trim()){
      const typeLabel=id=>({18:'Стендап',25:'Юмор'})[id]||String(id);
      add(label,local==='eventType'?typeLabel(old):old,value,'events/'+event.id,remote,{[remote]:target});
    }
  }
  const {city,currency,payment}=rows[0],path='events/'+event.id;
  if(event.city&&Object.hasOwn(cities,city)&&Number(event.city.id)!==cities[city])
    add('Город',event.city.name,city,path,'city_id',{city_id:cities[city]});
  if(event.currency_id&&currency==='RUB'&&event.currency_id!==currency)
    add('Валюта',event.currency_id,currency,path,'currency_id',{currency_id:currency});
  if(payment&&Array.isArray(event.payments)){
    let ids;
    try{ids=paymentIds(payment);}catch{/* Imported free text must be corrected before sync. */}
    const oldIds=event.payments.map(p=>Number(p.id)).sort((a,b)=>a-b);
    if(ids&&String(ids)!==String(oldIds))
      add('Получатели платежей',event.payments.map(p=>p.name).join(', '),payment.split('\n').join(', '),path,'payments',{payments:ids});
  }
  for(const row of rows){
    let start;
    try{start=startAt(row);}catch{continue;}
    const show=linkedShow(row,event);
    if(!show)continue;
    const oldStart=Date.parse(show.start_date);
    if(Number.isFinite(oldStart)&&oldStart!==start){
      const shift=start-oldStart,data={start_date:moscowTime(start)};
      for(const field of ['open_date','finish_date','sale_finish_date']){
        if(show[field])data[field]=moscowTime(Date.parse(show[field])+shift);
      }
      add('Начало сеанса',localTime.format(oldStart),localTime.format(start),'shows/'+show.id,'start_date',data,row.row);
    }
    const zones=show.scheme_properties?.zones||{};
    const tables=zones.TABLES;
    const front=tables?.rows?.[1]?.price_id||tables?.price_id;
    const other=[...new Set(Object.values(tables?.rows||{}).map(r=>r?.price_id||tables.price_id).filter(id=>id&&id!==front))];
    const mappings=row.scheme==='Рассадка'?
      [['front','Первый ряд',front],['other','Второй ряд',other.length===1?other[0]:null],['bar','Бар',zones.BAR?.price_id]]:
      [['general','Место в зале',zones['mesto-v-zale']?.price_id]];
    for(const [field,label,id] of mappings){
      const amount=Number(String(row[field]||'').replace(/[\s₽]/g,'').replace(',','.'));
      const price=show.prices?.find(p=>String(p.id)===String(id));
      if(!price||!Number.isFinite(amount)||amount<=0||Number(price.default_price)===amount)continue;
      const prices=show.prices.map(p=>p===price?{id:p.id,default_price:amount}:{id:p.id});
      add(label+' · '+row.date+' '+row.time,price.default_price+' ₽',amount+' ₽','shows/'+show.id,'prices',{prices});
    }
  }
  return changes;
}
export function publicDifference({label,oldValue,newValue,token,row,field}){return {label,oldValue,newValue,token,row,field};}
