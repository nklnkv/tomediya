import {storeIds} from './schedule-db.mjs';
import {fromSheet,groupKey,startAt} from './model.mjs';

export function idUpdates(values,key,eventId,shows){
  const header=values[0]||[];
  const columns=['ID мероприятия Qtickets','ID сеанса Qtickets'].map(label=>{
    const i=header.indexOf(label);
    if(i<0||header.lastIndexOf(label)!==i)throw Error('Проверьте столбец «'+label+'».');
    let letters='';
    for(let n=i+1;n;n=Math.floor((n-1)/26))letters=String.fromCharCode(65+(n-1)%26)+letters;
    return {i,letters};
  });
  const targets=new Map();
  if(!/^[1-9]\d*$/.test(eventId)||!shows.length)throw Error('Не подтверждены ID Qtickets.');
  for(const show of shows){
    const time=Date.parse(show.start);
    if(!Number.isFinite(time)||!/^[1-9]\d*$/.test(show.id)||targets.has(time))throw Error('Неоднозначные данные сеанса Qtickets.');
    targets.set(time,String(show.id));
  }
  const found=new Set(),updates=[];
  for(const row of fromSheet(values)){
    if(groupKey(row)!==key)continue;
    let time;
    try{time=startAt(row);}catch{continue;}
    if(!targets.has(time))continue;
    found.add(time);
    const ids=[String(eventId),targets.get(time)];
    columns.forEach(({i,letters},index)=>{
      const existing=String(values[row.row-1][i]??'').trim();
      if(existing===ids[index])return;
      if(existing)throw Error('В таблице уже указан другой ID для '+row.date+' '+row.time+'.');
      updates.push({range:"'Афиша'!"+letters+row.row,values:[[ids[index]]]});
    });
  }
  if(found.size!==targets.size)throw Error('Название, дата или время в таблице изменились. Проверьте строки мероприятия.');
  return updates;
}

export async function writeIds(key,entry){storeIds(key,entry,idUpdates);}
