import {siteArtwork,bundledBanner,bundledOpenGraph,frameQuizPortraits} from './web-template.mjs';
import {scheduleValues} from './publisher/schedule-db.mjs';
import {readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {participantColumns,participantsFromRow,posterParticipants,usesGroupPhoto,portraitSlots,posterPhotoKeys,sessionPosterRow,isSoloTemplate} from './sheet-values.mjs';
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
  const webTemplates=new Map();
  for(const entry of JSON.parse(index)){
    const key=norm(entry.key);
    if(!entry.deleted&&entry.webFormats?.length){
      const set=JSON.parse(await readFile(join(local,entry.id+'.json'),'utf8'));
      for(const layout of Object.values(set.web||{})){
        if(layout?.html)layout.html=frameQuizPortraits(layout.html,key);
      }
      if (set.web?.site) set.web.site = siteArtwork(set.web.site);
      webTemplates.set(key,{id:entry.id,layouts:set.web,importantFlow:usesGroupPhoto(set.web?.important?.html)});
    }
    if(entry.deleted)templates.delete(key);
    else if(Object.hasOwn(entry,'siteLayout'))templates.set(key,entry.siteLayout);
  }
  return {values,templates,webTemplates,portraits,photos};
}

export function applyCardLibrary(events,library){
  const files=new Map(), rows=new Map(), byEvent=new Map(),schedule=[];
  const webFiles=new Map(),previews=new Map(),eventTemplates=new Map();
  const ranks=new Map();
  const importantIds=new Set(), importantNames=new Set(), linkedNames=new Set();
  const header=library?.values[0]||[];
  const idx=name=>header.indexOf(name);
  if(library){
    const event=idx('ID мероприятия Qtickets'),show=idx('ID сеанса Qtickets'),layout=idx('Шаблон афиши'),caption=idx('Короткий текст для афиши');
    if([event,show,layout].includes(-1))throw Error('В таблице отсутствуют столбцы для блоков сайта.');
    const participants=participantColumns(header);
    for(const row of library.values.slice(1)){
      const id=String(row[event]||'').trim();
      const templateKey=norm(row[layout]);
      const importedSolo=isSoloTemplate(templateKey)&&library.webTemplates?.has(templateKey);
      const template=library.templates.get(templateKey)||(importedSolo?templateKey:null);
      if(id&&templateKey){
        if(!eventTemplates.has(id))eventTemplates.set(id,new Set());
        eventTemplates.get(id).add(templateKey);
      }
      const session={eventId:id,templateKey,separateKey:row[idx('Ключ карточки')]||'',row:schedule.length+2,template,caption:row[caption],participants:participantsFromRow(row,participants),
        name:String(row[idx('Название')]||''),date:String(row[idx('Дата')]||''),time:String(row[idx('Начало')]||'')};
      schedule.push(session);
      if(id)linkedNames.add(norm(session.name));
      if(row[idx('Важное мероприятие')]==='1'){
        const rank=Number(row[idx('Порядок важных мероприятий')]);
        const key=id?'id:'+id:'name:'+norm(session.name);
        if(rank>0)ranks.set(key,Math.min(rank,ranks.get(key)??Infinity));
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
    const eventId=event.id.split('-')[0],name=norm(event.title);
    const important=importantIds.has(eventId)||(!linkedNames.has(name)&&importantNames.has(name));
    const options=byEvent.get(eventId);
    let record=rows.get(event.id);
    const template=record?.template||(options?.size===1?[...options][0]:null);
    if(!record&&layouts[template]==='best'&&Number.isFinite(Date.parse(event.start))){
      // Qtickets can list a new session before its show ID is linked in the panel.
      const linked=schedule.filter(r=>r.eventId===eventId);
      const group=linked[0];
      if(group&&linked.every(r=>(r.separateKey||norm(r.name))===(group.separateKey||norm(group.name)))){
        const start=new Date(event.start),zone={timeZone:'Asia/Tomsk'};
        const date=start.toLocaleDateString('ru-RU',zone);
        const time=start.toLocaleTimeString('ru-RU',{...zone,hour:'2-digit',minute:'2-digit'});
        record=linked.find(r=>r.date===date&&r.time.replace(/^(\d{1,2}:\d{2}):00$/,'$1').padStart(5,'0')===time)||
          {name:group.name,separateKey:group.separateKey,eventId,template,date,time,participants:[]};
      }
    }
    const row=record&&sessionPosterRow(record,schedule);
    const variant=layouts[template];
    const keys=eventTemplates.get(eventId);
    const key=row?.templateKey||(keys?.size===1?[...keys][0]:'');
    const web=library?.webTemplates?.get(key);
    const banner=web?.layouts.banner??bundledBanner(key)??bundledBanner(template);
    const preview=web?.layouts.opengraph??bundledOpenGraph(key)??bundledOpenGraph(template);
    if(preview)previews.set(event.id,{layout:preview,times:row?.posterTimes});
    const bannerNeedsPhoto=banner?.html.includes('{{PHOTO}}');
    const composition=web?.layouts.site?.html??banner?.html??preview?.html;
    const slots=portraitSlots(composition);
    const names=posterParticipants(row?.participants||[],template,slots);
    let file;
    if(variant==='best'||variant==='solo'||bannerNeedsPhoto||preview?.html.includes('{{PHOTO}}')||(web&&Object.values(web.layouts).some(v=>v.html.includes('{{PHOTO}}')))){
      const people=names.length?names:variant==='solo'?[event.title]:[];
      const lineupKey=people.map(n=>norm(n).replaceAll('ё','е')).join('|');
      const keys=row?posterPhotoKeys({...row,groupPhoto:usesGroupPhoto(composition)},lineupKey):[lineupKey];
      const photoKey=keys.map(key=>hash(key)+'.png').find(key=>library.photos.includes(key));
      if((!slots||people.length===slots)&&people.length&&photoKey)file=join(posterPhotoDirectory,photoKey);
      else if(!slots&&people.length===1){
        const original=library.portraits.find(p=>norm(p)===norm(people[0])+'.png');
        if(original)file=join(portraitDirectory(),original);
      }
    }
    const photo=file?'/event-photo/'+hash(file)+'.png':null;
    if(photo)files.set(photo,file);
    const webLayouts={};
    for(const format of ['site','important','banner']){
      const layout=format==='banner'?banner:web?.layouts?.[format];
      if(!layout||(format==='banner'&&bannerNeedsPhoto&&!photo))continue;
      const path='/event-layout/'+event.id+'/'+(web?.id||'builtin')+'/'+format;
      webFiles.set(path,{eventId:event.id,layout,times:row?.posterTimes});
      webLayouts[format]=path;
    }
    return {...event,importantRank:ranks.get(importantIds.has(eventId)?'id:'+eventId:'name:'+name),webLayouts,importantFlow:web?.importantFlow,siteFlow:web?.layouts?.site?.siteFlow,fieldColors:web?.layouts?.site?.fieldColors,important,template:template||'',caption:row?.caption||(row?.photoSource?'':names.join(', ')),photo};
  });
  return {cards,files,webFiles,previews};
}
