import {legacySessionIndex,readSchedule} from './schedule-db.mjs';
import {readdir,readFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {normalizeName} from './model.mjs';
import {posterFile} from './render-posters.mjs';
import {qticketsPosterData} from './sources.mjs';

import {posterOutputDirectory as root} from '../card-data-paths.mjs';

const key=(name,date,time)=>JSON.stringify([normalizeName(name),date,time]);

export async function savedCovers(){
  const dirs=await readdir(root,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
  const legacy=new Map(legacySessionIndex().map(r=>[key(r.name,r.date,r.time),r.id]));
  const sessions=new Map(readSchedule().rows.map(r=>[r.row,r]));
  const latest=new Map();
  for(const dir of dirs){
    if(!dir.isDirectory()||!/^[a-f0-9-]{36}$/.test(dir.name))continue;
    try{
      const event=JSON.parse(await readFile(join(root,dir.name,'event.json'),'utf8'));
      const row=sessions.get(event.sessionId??legacy.get(key(event.name,event.date,event.time)));
      if(row)Object.assign(event,{name:row.name,date:row.date,time:row.time});
      if(event.scope==='session'){
        const bundleKey='session:'+key(event.name,event.date,event.time);
        const at=(await stat(join(root,dir.name,'event.json'))).mtimeMs;
        if(!latest.has(bundleKey)||latest.get(bundleKey).at<at){
          latest.set(bundleKey,{id:dir.name,at,formats:event.formats??['post','story'],labels:event.labels});
        }
      }
      const file=await stat(posterFile(dir.name,'qtickets.png'));
      const session=normalizeName(event.name)==='лучший стендап'
        ?key(event.name,event.date,event.time):normalizeName(event.name);
      if(!latest.has(session)||latest.get(session).at<file.mtimeMs)latest.set(session,{id:dir.name,at:file.mtimeMs});
    }catch(e){if(e.code!=='ENOENT')throw e;}
  }
  return latest;
}

export function attachCovers(group,events,covers){
  group.coverId=covers.get(group.key)?.id;
  for(const r of group.records){
    const session=key(group.title,r.date,r.time);
    r.coverId=covers.get(session)?.id;
    r.bundle=covers.get('session:'+session);
  }
  const event=events.find(e=>e.id===group.eventId);
  const nearest=event?.shows.filter(s=>Date.parse(s.start_date)>=Date.now())
    .sort((a,b)=>Date.parse(a.start_date)-Date.parse(b.start_date)||a.id-b.id)[0];
  if(nearest){
    const matches=group.existing.filter(s=>s.id===nearest.id);
    if(matches.length===1)group.nearestRow=matches[0].row;
  }
  return group;
}

export async function publishCover(group,input,send){
  const row=group?.records.find(r=>r.row===group.nearestRow);
  const coverId=group?.key==='лучший стендап'?row?.coverId:group?.coverId;
  if(!coverId||group.eventId!==input.eventId||coverId!==input.coverId)
    throw Error('Ближайший сеанс или его афиша изменились. Обновите расписание.');
  const poster=await qticketsPosterData(await readFile(posterFile(coverId,'qtickets.png')));
  const result=await send('events/'+group.eventId,{data:{poster},select:['id','poster.url']},'PUT');
  if(String(result.data?.id)!==String(group.eventId)||!result.data?.poster?.url)
    throw Error('Qtickets не подтвердил обновление афиши. Проверьте мероприятие.');
  return {date:row?.date,time:row?.time};
}
