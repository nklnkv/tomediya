import {previousLineupSession} from '../sheet-values.mjs';
import {splitDescription,normalizeDisclaimer,joinDescription} from '../lib.mjs';
import {DatabaseSync} from 'node:sqlite';
import {existsSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {schedulePath} from '../card-data-paths.mjs';
import {fromSheet,groupKey,normalizeName,startAt,digest,checkLineup,unpublishedSessions,linkedShow} from './model.mjs';

export const scheduleFile=schedulePath();
const quote=name=>'"'+name.replaceAll('"','""')+'"';
const columns={
  eventType:'Тип мероприятия',important:'Важное мероприятие',name:'Название',date:'Дата',time:'Начало',template:'Шаблон афиши',caption:'Короткий текст для афиши',
  scheme:'Схема',front:'Первый ряд, ₽',other:'Второй ряд, ₽',bar:'Бар, ₽',general:'Место в зале, ₽',
  venue:'Площадка',address:'Адрес',description:'Описание',disclaimer:'Дисклеймер',poster:'Афиша — ссылка',website:'Страница продаж',
  quantity:'Количество билетов',notes:'Уточнения',city:'Город',age:'Возраст',currency:'Валюта',
  payment:'Получатель платежей',gateway:'Передача по шлюзу',fee:'Сервисный сбор'
};
const participantNames=Array.from({length:8},(_,i)=>'Участник '+(i+1));
const defaults={
  eventType:'Стендап',city:'Томск',address:'просп. Ленина, 85 А',website:'https://vk.com/tomediya',notes:'Вход со двора',
  currency:'RUB',age:'18+',payment:'ИП Николаенков А.В.',gateway:'Все билеты',fee:'10%',scheme:'Место в зале',quantity:'50'
};
function connect(write=false,file=scheduleFile){
  if(!existsSync(file))throw Error('Сначала импортируйте расписание в SQLite.');
  const db=new DatabaseSync(file,{readOnly:!write});db.exec('PRAGMA busy_timeout=5000');return db;
}
function transaction(db,fn){
  db.exec('BEGIN IMMEDIATE');
  try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}
}
export function withScheduleDatabase(write,fn){
  const db=connect(write);
  try{return write?transaction(db,()=>fn(db)):fn(db);}finally{db.close();}
}
// Session participant values double as portrait filenames and generated poster cache keys.
// Only translate names at the panel boundary so renaming cannot orphan existing artwork.
export const participantKey=name=>normalizeName(name.normalize('NFC')).replaceAll('ё','е');
function participantMapper(db,from,to){
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='comedian_profiles'").get())return name=>name;
  const exact=new Map(),normalized=new Map();
  for(const row of db.prepare('SELECT portrait,name FROM comedian_profiles').all()){
    const key=participantKey(row[from]);
    exact.set(row[from],row[to]);
    normalized.set(key,normalized.has(key)?null:row[to]);
  }
  return name=>exact.get(name)??normalized.get(participantKey(name))??name;
}
export function displayParticipant(){
  return withScheduleDatabase(false,db=>participantMapper(db,'portrait','name'));
}
function indexLegacySessions(db){
  db.exec('CREATE TABLE IF NOT EXISTS imported_sessions AS SELECT id, "Название" AS name, "Дата" AS date, "Начало" AS time FROM sessions');
}
export function legacySessionIndex(){
  const db=connect();
  try{return db.prepare('SELECT * FROM imported_sessions').all();}finally{db.close();}
}
export function initializeSchedule(){
  const db=connect(true);
  try{transaction(db,()=>{indexLegacySessions(db);ensureEventColumns(db);});}finally{db.close();}
}
export function importSchedule(values,file=scheduleFile){
  const rows=fromSheet(values),headers=values[0].map(h=>h.trim());
  if(!rows.length||new Set(headers).size!==headers.length||[...Object.values(columns).filter(h=>h!==columns.disclaimer&&h!==columns.eventType&&h!==columns.important),...participantNames,'ID мероприятия Qtickets','ID сеанса Qtickets','Ссылка Qtickets'].some(h=>!headers.includes(h)))throw Error('Проверьте заголовки и строки исходной афиши.');
  mkdirSync(dirname(file),{recursive:true});
  const db=new DatabaseSync(file);
  try{transaction(db,()=>{
    db.exec('CREATE TABLE sessions (id INTEGER PRIMARY KEY AUTOINCREMENT,'+headers.map(h=>quote(h)+" TEXT NOT NULL DEFAULT ''").join(',')+')');
    const insert=db.prepare('INSERT INTO sessions VALUES ('+Array(headers.length+1).fill('?').join(',')+')');
    for(const r of rows)insert.run(r.row,...headers.map((_,i)=>String(values[r.row-1][i]??'')));
    indexLegacySessions(db);
    const copy=grid(db);
    if(JSON.stringify(fromSheet(copy))!==JSON.stringify(rows))throw Error('Строки импорта расходятся с оригиналом.');
  });}finally{db.close();}
  return rows.length;
}
function grid(db){
  const headers=db.prepare('PRAGMA table_info(sessions)').all().slice(1).map(c=>c.name);
  if(!headers.length)throw Error('Расписание ещё не импортировано.');
  const values=[headers];
  for(const record of db.prepare('SELECT * FROM sessions ORDER BY id').all()){
    while(values.length<record.id-1)values.push([]);
    values.push(headers.map(h=>record[h]));
  }
  return values;
}
export function scheduleValues(file=scheduleFile){
  const db=connect(false,file);try{return grid(db);}finally{db.close();}
}
export function readSchedule(){
  const values=scheduleValues();return {source:'SQLite',at:new Date().toISOString(),rows:fromSheet(values),headers:values[0]};
}
function ensureEventColumns(db){
  const headers=db.prepare('PRAGMA table_info(sessions)').all().map(c=>c.name);
  if(!headers.includes(columns.disclaimer)){
    db.exec(`ALTER TABLE sessions ADD COLUMN "Дисклеймер" TEXT NOT NULL DEFAULT ''`);
    const save=db.prepare('UPDATE sessions SET "Описание"=?, "Дисклеймер"=? WHERE id=?');
    for(const row of db.prepare('SELECT id, "Описание" AS text FROM sessions').all()){
      const {description,disclaimer}=splitDescription(row.text);
      if(disclaimer)save.run(description,disclaimer,row.id);
    }
  }
  if(!headers.includes('Ключ карточки'))db.exec("ALTER TABLE sessions ADD COLUMN \"Ключ карточки\" TEXT NOT NULL DEFAULT ''");
  if(!headers.includes(columns.eventType))
    db.exec(`ALTER TABLE sessions ADD COLUMN "Тип мероприятия" TEXT NOT NULL DEFAULT 'Стендап'`);
  if(!headers.includes('Порядок важных мероприятий'))
    db.exec('ALTER TABLE sessions ADD COLUMN "Порядок важных мероприятий" INTEGER');
  if(!headers.includes(columns.important))
    db.exec(`ALTER TABLE sessions ADD COLUMN "Важное мероприятие" TEXT NOT NULL DEFAULT '0'`);
}
function importantGroups(rows){
  const groups=new Map();
  const linked=new Map();
  for(const row of rows){
    if(row.eventId)linked.set(groupKey(row),row.eventId);
  }
  const now=Date.now();
  for(const row of rows){
    if(row.important!=='1')continue;
    const id=row.eventId||linked.get(groupKey(row)),key=id?'id:'+id:'name:'+groupKey(row);
    let group=groups.get(key);
    if(!group){
      group={key,title:row.name,rank:Infinity,next:Infinity,rows:[]};
      groups.set(key,group);
    }
    group.rows.push(row.row);
    group.rank=Math.min(group.rank,row.importantRank||Infinity);
    try{const start=startAt(row);if(start>=now)group.next=Math.min(group.next,start);}catch{/* Undated draft. */}
  }
  return [...groups.values()].sort((a,b)=>a.rank-b.rank||a.next-b.next||a.key.localeCompare(b.key,'ru'));
}
function orderView(groups){
  return {items:groups.map(({key,title})=>({key,title})),revision:digest(groups.map(g=>g.key))};
}
export function importantOrder(){
  return orderView(importantGroups(readSchedule().rows));
}
export function saveImportantOrder({keys,revision,removeKey}){
  return mutate(db=>{
    const groups=importantGroups(fromSheet(grid(db)));
    const byKey=new Map(groups.map(g=>[g.key,g]));
    if(revision!==orderView(groups).revision)throw Error('Список важных мероприятий изменился. Обновите список и повторите действие.');
    if(removeKey!==undefined){
      const group=byKey.get(removeKey);
      if(!group||keys!==undefined)throw Error('Выберите мероприятие из списка важных.');
      for(const row of group.rows)update(db,row,{[columns.important]:'0','Порядок важных мероприятий':null});
      return orderView(groups.filter(g=>g.key!==removeKey));
    }
    if(!Array.isArray(keys)||keys.length!==groups.length||new Set(keys).size!==keys.length||keys.some(k=>!byKey.has(k)))
      throw Error('Проверьте список важных мероприятий.');
    const set=db.prepare('UPDATE sessions SET "Порядок важных мероприятий"=? WHERE id=?');
    keys.forEach((key,i)=>{for(const row of byKey.get(key).rows)set.run(i+1,row);});
    return orderView(keys.map(key=>byKey.get(key)));
  });
}
function mutate(fn){
  return withScheduleDatabase(true,db=>{ensureEventColumns(db);return fn(db);});
}
function update(db,id,fields){
  const keys=Object.keys(fields);
  if(keys.length)db.prepare('UPDATE sessions SET '+keys.map(k=>quote(k)+'=?').join(',')+' WHERE id=?').run(...Object.values(fields),id);
}
const dateInTomsk=new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Tomsk',day:'2-digit',month:'2-digit',year:'numeric'});
const timeInTomsk=new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Tomsk',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function importedFields(event,show,base){
  const zones=show.scheme_properties?.zones||{},tables=zones.TABLES;
  const price=id=>show.prices?.find(p=>String(p.id)===String(id))?.default_price;
  const general=zones['mesto-v-zale'];
  const seated=tables&&String(tables.disabled)!=='1';
  const data={
    name:event.name,eventType:Number(event.event_type_id)===25?'Юмор':'Стендап',venue:event.place_name,address:event.place_address,
    ...splitDescription(event.description),website:event.site_url,notes:event.place_description,city:event.city?.name,
    currency:event.currency_id,age:event.age,payment:event.payments?.map(p=>p.name).join('\n'),
    poster:event.poster?.url,scheme:seated?'Рассадка':general?'Место в зале':'',
    front:price(tables?.rows?.[1]?.price_id??tables?.price_id),other:price(tables?.price_id),bar:price(zones.BAR?.price_id),
    general:price(general?.price_id),quantity:show.scheme_properties?.seats?.['mesto-v-zale-1;1']?.max_quantity
  };
  // A new show inherits editorial settings, never another show's lineup.
  if(base)for(const key of ['name','eventType','venue','address','description','disclaimer','website','notes','city','currency','age','payment','template','caption','important','gateway','fee'])data[key]=base[key];
  return Object.fromEntries(Object.entries(data).map(([k,v])=>[columns[k],String(v??'')]));
}
export function importQticketsShows(events,now=Date.now()){
  return mutate(db=>{
    const retired=retiredBindings(db);
    events=events.filter(e=>!retired.has(String(e.id)));
    const rows=fromSheet(grid(db)),skipped=new Set();
    const known=new Set(rows.filter(r=>r.eventId&&r.showId).map(r=>r.eventId+'/'+r.showId));
    for(const event of events){
      const eventId=String(event.id),name=normalizeName(event.name);
      const linked=rows.filter(r=>r.eventId===eventId);
      const key=linked.length?groupKey(linked[0]):name;
      const group=rows.filter(r=>groupKey(r)===key);
      if(group.some(r=>r.eventId&&r.eventId!==eventId)||(!linked.length&&events.some(e=>e.id!==event.id&&normalizeName(e.name)===key))){
        const localIds=[...new Set(group.map(row=>row.eventId).filter(Boolean))];
        skipped.add(event.name+' (Qtickets '+eventId+(localIds.length?', в панели '+localIds.join(', '):'')+')');continue;
      }
      for(const show of event.shows){
        const showId=String(show.id),pair=eventId+'/'+showId,start=Date.parse(show.start_date);
        if(known.has(pair)||!Number.isFinite(start)||start<=now)continue;
        const ids={'ID мероприятия Qtickets':eventId,'ID сеанса Qtickets':showId};
        const matches=group.filter(r=>String(linkedShow(r,event)?.id)===showId);
        if(matches.length>1){skipped.add(event.name+' (сеанс '+showId+')');continue;}
        const date=dateInTomsk.format(start),time=timeInTomsk.format(start);
        const placeholder=group.find(r=>!r.date&&!r.time&&!r.showId);
        const match=matches[0]||placeholder;
        if(match){
          update(db,match.row,{...ids,...(match===placeholder?{'Дата':date,'Начало':time}:{})});
          Object.assign(match,{eventId,showId});
        }else{
          const fields={...importedFields(event,show,group[0]),...ids,'Ключ карточки':group[0]?.separateKey||'','Дата':date,'Начало':time,'Ссылка Qtickets':event.url||''};
          const keys=Object.keys(fields);
          db.prepare('INSERT INTO sessions ('+keys.map(quote).join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')').run(...Object.values(fields));
        }
        known.add(pair);
      }
    }
    return [...skipped];
  });
}
function retiredBindings(db){
  db.exec('CREATE TABLE IF NOT EXISTS replaced_event_bindings (event_id TEXT PRIMARY KEY)');
  return new Set(db.prepare('SELECT event_id FROM replaced_event_bindings').all().map(row=>row.event_id));
}
export function bindingCandidates(rows,events){
  return events.flatMap(event=>{
    if(rows.some(r=>r.eventId===String(event.id)))return [];
    const local=rows.filter(r=>!r.separateKey&&normalizeName(r.name)===normalizeName(event.name));
    const ids=[...new Set(local.map(r=>r.eventId).filter(Boolean))];
    return ids.length===1?[{name:event.name,id:event.id,oldId:Number(ids[0])}]:[];
  });
}
export function bindingPlan(rows,event,old,oldShows){
  const oldId=String(old.id),newId=String(event.id);
  const group=rows.filter(r=>groupKey(r)===normalizeName(event.name));
  if(oldId===newId||!group.some(r=>r.eventId===oldId)||group.some(r=>r.eventId&&r.eventId!==oldId)||rows.some(r=>r.eventId===newId))
    throw Error('Привязка уже изменилась. Обновите расписание.');
  const pairs=group.map(r=>{
    const previous=oldShows.find(s=>String(s.id)===r.showId);
    const start=previous?.start_date;
    const matches=start?event.shows.filter(s=>Date.parse(s.start_date)===Date.parse(start)):[];
    return {row:r.row,date:r.date,time:r.time,oldShow:r.showId,newShow:matches.length===1?String(matches[0].id):'',start,
      active:previous?Boolean(Number(previous.is_active)):null};
  });
  const canReplace=pairs.every(p=>p.newShow)&&new Set(pairs.map(p=>p.newShow)).size===pairs.length;
  const active=Boolean(Number(old.is_active))&&!old.deleted_at;
  const shows=event.shows.map(s=>({id:String(s.id),start:s.start_date})).sort((a,b)=>a.id.localeCompare(b.id));
  return {name:event.name,oldId:old.id,id:event.id,active,canReplace,pairs,shows,
    token:digest([group,old.id,active,event.id,event.url,shows,pairs])};
}
export function saveBinding(input,event,old,oldShows){
  return mutate(db=>{
    const plan=bindingPlan(fromSheet(grid(db)),event,old,oldShows);
    if(plan.token!==input.token)throw Error('Данные изменились. Откройте сравнение заново.');
    if(input.choice==='replace'&&plan.canReplace){
      for(const pair of plan.pairs)update(db,pair.row,{'ID мероприятия Qtickets':String(event.id),'ID сеанса Qtickets':pair.newShow,'Ссылка Qtickets':event.url||''});
      retiredBindings(db);
      db.prepare('INSERT OR IGNORE INTO replaced_event_bindings VALUES (?)').run(String(old.id));
      return {key:normalizeName(event.name)};
    }
    if(input.choice!=='separate')throw Error('Нет однозначного соответствия сеансов.');
    const key='qtickets:'+event.id;
    for(const show of event.shows){
      const start=Date.parse(show.start_date);
      const fields={...importedFields(event,show),'Дата':dateInTomsk.format(start),'Начало':timeInTomsk.format(start),
        'Ключ карточки':key,'ID мероприятия Qtickets':String(event.id),'ID сеанса Qtickets':String(show.id),'Ссылка Qtickets':event.url||''};
      const keys=Object.keys(fields);
      db.prepare('INSERT INTO sessions ('+keys.map(quote).join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')').run(...Object.values(fields));
    }
    return {key};
  });
}
export function importEventDescription({key,revision},event){
  return mutate(db=>{
    const group=fromSheet(grid(db)).filter(row=>groupKey(row)===key);
    if(!group.length||digest(group)!==revision||group.some(row=>row.eventId&&row.eventId!==String(event.id)))
      throw Error('Расписание изменилось. Обновите сравнение.');
    if(event.description!==null&&typeof event.description!=='string')
      throw Error('Qtickets не вернул поле описания.');
    const {description,disclaimer}=splitDescription(event.description);
    for(const row of group)update(db,row.row,{[columns.description]:description,[columns.disclaimer]:disclaimer});
    return {ok:true};
  });
}
export function editSchedule(input,matchedEvent){
  return mutate(db=>editScheduleIn(db,input,matchedEvent));
}
function editScheduleIn(db,{mode,id,revision,fieldRevision,changes={}},matchedEvent){
    const values=grid(db),rows=fromSheet(values),base=rows.find(r=>r.row===id);
    if(mode==='draft'){
      let name='Новое мероприятие',i=2;
      while(rows.some(r=>normalizeName(r.name)===normalizeName(name)))name='Новое мероприятие '+i++;
      const entries=Object.entries({...defaults,name});
      db.prepare('INSERT INTO sessions ('+entries.map(([k])=>quote(columns[k])).join(',')+') VALUES ('+entries.map(()=>'?').join(',')+')').run(...entries.map(([,v])=>v));
      return {key:normalizeName(name)};
    }
    if(mode!=='new'&&(!base||!['add','event','session','template'].includes(mode)))throw Error('Выберите мероприятие или сеанс.');
    const key=base&&groupKey(base),group=base?rows.filter(r=>groupKey(r)===key):[];
    if(base&&revision!==digest(group)){
      const keys=Object.keys(changes),field=keys[0];
      if(mode!=='event'||keys.length!==1||fieldRevision!==digest(group.map(r=>[r.row,r[field]])))
        throw Error('Расписание изменилось. Обновите данные и повторите правку.');
    }
    const fields={},sessionKeys=['date','time','participants'];
    for(const [k,v] of Object.entries(changes)){
      if(mode==='template'&&k!=='template'||mode==='event'&&sessionKeys.includes(k)||['add','session'].includes(mode)&&!sessionKeys.includes(k))throw Error('Проверьте поля формы.');
      if(k==='eventType'&&!['Юмор','Стендап'].includes(v))throw Error('Выберите тип мероприятия.');
      if(k==='important'&&!['0','1'].includes(v))throw Error('Проверьте отметку важного мероприятия.');
      if(k==='description'&&v.length>1000)throw Error('В описании допускается до 1000 символов.');
      if(k==='website'&&v&&!/^https?:\/\/[^\s/]+(?:[/?#][^\s]*)?$/i.test(v))throw Error('Введите полный адрес страницы продаж.');
      if(k==='quantity'&&v&&(!/^\d+$/.test(v)||!Number.isSafeInteger(Number(v))||Number(v)<1))throw Error('Введите целое положительное количество билетов.');
      if(k==='fee'&&v&&(!/^\d+(?:[.,]\d+)?%?$/.test(v)||Number(v.replace('%','').replace(',','.'))>100))throw Error('Введите процент от 0 до 100.');
      if(['front','other','bar','general'].includes(k)&&v&&!/^\d+(?:[.,]\d{1,2})?$/.test(String(v).replace(/[\s₽]/g,'')))throw Error('Введите цену в рублях.');
      if(k==='participants'){
        if(!Array.isArray(v)||v.length>8||v.some(x=>typeof x!=='string'))throw Error('Можно выбрать до восьми участников.');
        const portrait=participantMapper(db,'name','portrait');
        participantNames.forEach((h,i)=>fields[h]=portrait((v[i]||'').trim()));
      }else if(Object.hasOwn(columns,k)&&typeof v==='string')fields[columns[k]]=k==='disclaimer'?normalizeDisclaimer(v):v.trim();
      else throw Error('Неизвестное поле расписания.');
    }
    if ('description' in changes || 'disclaimer' in changes) {
      if ('description' in changes && splitDescription(changes.description).disclaimer)
        throw Error('Перенесите текст с «Важно!» в поле «Дисклеймер».');
      for (const row of group.length ? group : [{}]) {
        if (joinDescription(changes.description ?? row.description, changes.disclaimer ?? row.disclaimer).length > 1000)
          throw Error('Описание и дисклеймер вместе с разделителем должны помещаться в 1000 символов Qtickets.');
      }
    }
    if(changes.important==='0')fields['Порядок важных мероприятий']=null;
    const name=fields['Название']??base?.name;
    if(!name)throw Error('Укажите название мероприятия.');
    if(['add','new','session'].includes(mode)){
      const session={...base,...changes,name,row:mode==='session'?id:undefined,
        participants:changes.participants??(mode==='session'?base?.participants:[])};
      checkLineup(previousLineupSession(session,rows)||session);
    }
    const newKey=base?.separateKey||normalizeName(name);
    if(newKey!==key&&rows.some(r=>groupKey(r)===newKey))throw Error('Мероприятие с таким названием уже есть.');
    if(matchedEvent){
      if(!['session','event'].includes(mode)||group.some(r=>r.eventId&&r.eventId!==String(matchedEvent.id))||
        (!group.some(r=>r.eventId)&&normalizeName(matchedEvent.name)!==key))
        throw Error('Привязка к Qtickets изменилась. Обновите расписание.');
      for(const row of group){
        const show=linkedShow(row,matchedEvent);
        if(mode==='session'&&id===row.row&&!show)throw Error('Qtickets не подтвердил исходный сеанс. Обновите расписание.');
        update(db,row.row,{'ID мероприятия Qtickets':String(matchedEvent.id),...(!row.showId&&show?{'ID сеанса Qtickets':String(show.id)}:{})});
      }
    }
    if(mode==='session'&&Object.keys(changes).every(k=>k==='participants')){
      update(db,id,fields);
    }else if(mode==='event'||mode==='template'){
      for(const row of group)update(db,row.row,fields);
    }else{
      const date=fields['Дата']??(mode==='session'?base.date:''),time=fields['Начало']??(mode==='session'?base.time:'');
      const start=startAt({date,time});
      if(rows.some(r=>groupKey(r)===newKey&&!(mode==='session'&&r.row===id)&&r.date===date&&startAt(r)===start))throw Error('Такой сеанс уже есть.');
      if(mode==='session')update(db,id,fields);
      else{
        const initial={};
        for(const [k,h] of Object.entries(columns))if(!sessionKeys.includes(k))initial[h]=base?.[k]??defaults[k]??'';
        if(base)initial['ID мероприятия Qtickets']=values[id-1][values[0].indexOf('ID мероприятия Qtickets')];
        if(base?.separateKey)initial['Ключ карточки']=base.separateKey;
        Object.assign(initial,fields);
        const keys=Object.keys(initial);
        db.prepare('INSERT INTO sessions ('+keys.map(quote).join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')').run(...Object.values(initial));
      }
    }
    return {key:newKey};
}
export function calendarImportedIds(calendarId){
  const db=connect();
  try{
    if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='calendar_imports'").get())return new Set();
    return new Set(db.prepare('SELECT event FROM calendar_imports WHERE calendar=?').all(calendarId).map(row=>row.event));
  }finally{db.close();}
}

export function saveCalendarSessions(calendarId,items){
  return mutate(db=>{
    db.exec('CREATE TABLE IF NOT EXISTS calendar_imports (calendar TEXT NOT NULL,event TEXT NOT NULL,PRIMARY KEY(calendar,event))');
    const seen=db.prepare('SELECT 1 FROM calendar_imports WHERE calendar=? AND event=?');
    const remember=db.prepare('INSERT INTO calendar_imports VALUES (?,?)');
    const created=new Map();
    const initial=fromSheet(grid(db));
    let saved=0,skipped=0;
    for(const {sourceId,target,changes} of items){
      if(seen.get(calendarId,sourceId)){skipped++;continue;}
      try{
        const rows=fromSheet(grid(db));
        const key=target?.key??normalizeName(changes.name);
        const group=rows.filter(row=>groupKey(row)===key);
        const session={date:changes.date,time:changes.time,participants:changes.participants};
        if(target){
          if(!group.length||digest(initial.filter(row=>groupKey(row)===key))!==target.revision)
            throw Error('Мероприятие изменилось. Повторите разбор календаря.');
        }else if(group.length&&!created.has(key)){
          throw Error('Название уже занято. Выберите существующее мероприятие.');
        }
        if(!group.length){
          editScheduleIn(db,{mode:'new',changes});
          created.set(key,changes);
        }else{
          if(!target){
            const first=created.get(key);
            if(Object.keys(changes).some(field=>!(field in session)&&changes[field]!==first[field]))
              throw Error('У новых сеансов одного названия разные реквизиты. Сохраните один и добавьте остальные к нему.');
          }
          const base=group.find(row=>!row.date&&!row.time&&!row.showId)??group[0];
          editScheduleIn(db,{mode:!base.date&&!base.time?'session':'add',id:base.row,revision:digest(group),changes:session});
        }
        remember.run(calendarId,sourceId);
        saved++;
      }catch(error){throw Error((changes.name||target?.name||'Сеанс')+' · '+changes.date+': '+error.message);}
    }
    return {saved,skipped};
  });
}
export function isEventDraft(rows){
  return rows.length===1&&!rows[0].date&&!rows[0].time&&!rows[0].eventId&&!rows[0].showId;
}
export function deleteEventDraft({id,key,revision}){
  return mutate(db=>{
    const rows=fromSheet(grid(db)).filter(r=>groupKey(r)===key);
    if(!isEventDraft(rows)||rows[0].row!==id||digest(rows)!==revision)
      throw Error('Удалить можно только актуальный черновик без сеансов.');
    db.prepare('DELETE FROM sessions WHERE id=?').run(id);
    return {ok:true};
  });
}
function removeSessionRow(db,group,id){
  if(group.length===1){
    // Keep event settings on the undated row when removing its final session.
    update(db,id,Object.fromEntries([columns.date,columns.time,'ID сеанса Qtickets',...participantNames].map(h=>[h,''])));
  }else db.prepare('DELETE FROM sessions WHERE id=?').run(id);
  return {ok:true};
}
export async function deactivateSession({id,key,revision,showId},qt){
  const {record,revision:currentRevision}=editorData(id);
  if(currentRevision!==revision||groupKey(record)!==key||!Number.isSafeInteger(showId)||showId<=0||
    (record.showId&&record.showId!==String(showId)))throw Error('Сеанс изменился. Обновите расписание.');
  const fields=['id','event_id','start_date','is_active'];
  const select=fields=>'?payload='+encodeURIComponent(JSON.stringify({select:fields}));
  const path='shows/'+showId;
  const {data:show}=await qt(path+select(fields));
  if(Number(show?.id)!==showId||!Number.isSafeInteger(Number(show.event_id))||Number(show.event_id)<=0||
    Date.parse(show.start_date)!==startAt(record))throw Error('ID или дата сеанса в Qtickets расходятся с расписанием.');
  if(record.eventId?String(show.event_id)!==record.eventId:
    normalizeName((await qt('events/'+show.event_id+select(['id','name']))).data?.name||'')!==key)
    throw Error('Сеанс в Qtickets относится к другому мероприятию.');
  if(![false,0].includes(show.is_active)){
    const {data}=await qt(path,{data:{is_active:false},select:['id','is_active']},'PUT');
    if(Number(data?.id)!==showId||![false,0].includes(data.is_active))throw Error('Qtickets не подтвердил отключение сеанса. Повторите удаление.');
  }
  return mutate(db=>{
    const group=fromSheet(grid(db)).filter(r=>groupKey(r)===key);
    if(digest(group)!==revision)throw Error('Сеанс отключён в Qtickets. Расписание изменилось, обновите страницу.');
    return removeSessionRow(db,group,id);
  });
}
export function deleteUnpublishedSession({id,key,revision},events){
  return mutate(db=>{
    const group=fromSheet(grid(db)).filter(r=>groupKey(r)===key);
    const row=group.find(r=>r.row===id);
    if(!row||digest(group)!==revision)throw Error('Расписание изменилось. Обновите список сеансов.');
    const eventIds=new Set(group.map(r=>r.eventId).filter(Boolean));
    if(row.showId||!unpublishedSessions([row],events).length||events.some(event=>eventIds.has(String(event.id))&&
      event.shows.some(show=>Date.parse(show.start_date)===startAt(row))))throw Error('Удалить можно только неопубликованный сеанс.');
    return removeSessionRow(db,group,id);
  });
}
export function scheduleResult(key,link,header='Ссылка Qtickets'){
  return mutate(db=>{
    const rows=fromSheet(grid(db)).filter(r=>groupKey(r)===key);
    if(!rows.length)throw Error('Мероприятие отсутствует в расписании.');
    for(const r of rows)update(db,r.row,{[header]:link});
  });
}
export function renameTemplate(oldName,newName){
  mutate(db=>{for(const r of fromSheet(grid(db)))if(normalizeName(r.template)===normalizeName(oldName))update(db,r.row,{'Шаблон афиши':newName});});
}
export function storeIds(key,entry,plan){
  mutate(db=>{
    const values=grid(db);
    for(const {range,values:[[value]]} of plan(values,key,entry.eventId,entry.shows)){
      const [,letters,id]=/!([A-Z]+)(\d+)$/.exec(range);
      const index=[...letters].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1;
      update(db,Number(id),{[values[0][index]]:value});
    }
  });
}
export function editorData(id){
  const rows=readSchedule().rows,record=rows.find(r=>r.row===id);
  if(!record)throw Error('Сеанс отсутствует в расписании.');
  return {record,revision:digest(rows.filter(r=>groupKey(r)===groupKey(record)))};
}
