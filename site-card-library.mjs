import {scheduleValues} from './publisher/schedule-db.mjs';
import {readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {participantColumns,participantsFromRow,posterParticipants,posterPhotoKeys,soloPosterRow} from './sheet-values.mjs';
import {layouts} from './public/event-cards/card.js';
import {templateDirectory,portraitDirectory,posterPhotoDirectory} from './card-data-paths.mjs';

const norm=value=>String(value??'').trim().normalize('NFC').replace(/\s+/g,' ').toLocaleLowerCase('ru');
const hash=value=>createHash('sha256').update(value).digest('hex');
async function optional(read,fallback){
  try{return await read;}catch(error){if(error.code!=='ENOENT')throw error;return fallback;}
}
export async function loadCardLibrary(){
  const local=templateDirectory();
  const [values,index,portraits,photos]=await Promise.all([
    scheduleValues(),optional(readFile(join(local,'index.json'),'utf8'),'[]'),
    optional(readdir(portraitDirectory()),[]),optional(readdir(posterPhotoDirectory),[])
  ]);
  const templates=new Map(Object.keys(layouts).map(key=>[key,key]));
  for(const entry of JSON.parse(index)){
    const key=norm(entry.key);
    if(entry.deleted)templates.delete(key);
    else if(Object.hasOwn(entry,'siteLayout'))templates.set(key,entry.siteLayout);
  }
  return {values,templates,portraits,photos};
}

export function applyCardLibrary(events,library){
  const files=new Map(), rows=new Map(), byEvent=new Map(),schedule=[];
  const importantIds=new Set(), importantNames=new Set(), linkedNames=new Set();
  const header=library?.values[0]||[];
  const idx=name=>header.indexOf(name);
  if(library){
    const event=idx('ID мероприятия Qtickets'),show=idx('ID сеанса Qtickets'),layout=idx('Шаблон афиши'),caption=idx('Короткий текст для афиши');
    if([event,show,layout].includes(-1))throw Error('В таблице отсутствуют столбцы для блоков сайта.');
    const participants=participantColumns(header);
    for(const row of library.values.slice(1)){
      const id=String(row[event]||'').trim();
      const template=library.templates.get(norm(row[layout]));
      const session={separateKey:row[idx('Ключ карточки')]||'',row:schedule.length+2,template,caption:row[caption],participants:participantsFromRow(row,participants),
        name:String(row[idx('Название')]||''),date:String(row[idx('Дата')]||''),time:String(row[idx('Начало')]||'')};
      schedule.push(session);
      if(id)linkedNames.add(norm(session.name));
      if(row[idx('Важное мероприятие')]==='1'){
        if(id)importantIds.add(id);
        else importantNames.add(norm(session.name));
      }
      if(!id)continue;
      if(template){
        if(!byEvent.has(id))byEvent.set(id,new Set());
        byEvent.get(id).add(template);
      }
      if(row[show])rows.set(id+'-'+String(row[show]).trim(),session);
    }
  }
  const cards=events.map(event=>{
    const record=rows.get(event.id);
    const row=record&&soloPosterRow(record,schedule);
    const eventId=event.id.split('-')[0],name=norm(event.title);
    const important=importantIds.has(eventId)||(!linkedNames.has(name)&&importantNames.has(name));
    const options=byEvent.get(eventId);
    const template=row?.template||(options?.size===1?[...options][0]:null);
    const variant=layouts[template],names=posterParticipants(row?.participants||[],template);
    let file;
    if(variant==='best'||variant==='solo'){
      const people=names.length?names:variant==='solo'?[event.title]:[];
      const lineupKey=people.map(n=>norm(n).replaceAll('ё','е')).join('|');
      const keys=row?posterPhotoKeys(row,lineupKey):[lineupKey];
      const photoKey=keys.map(key=>hash(key)+'.png').find(key=>library.photos.includes(key));
      if(people.length&&photoKey)file=join(posterPhotoDirectory,photoKey);
      else if(people.length===1){
        const original=library.portraits.find(p=>norm(p)===norm(people[0])+'.png');
        if(original)file=join(portraitDirectory(),original);
      }
    }
    const photo=file?'/event-photo/'+hash(file)+'.png':null;
    if(photo)files.set(photo,file);
    return {...event,important,template:template||'',caption:row?.caption||names.join(', '),photo};
  });
  return {cards,files};
}
