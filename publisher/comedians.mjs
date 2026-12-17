import {mkdir,readdir,readFile,writeFile,rm} from 'node:fs/promises';
import {linkSync,renameSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {portraitDirectory} from '../card-data-paths.mjs';
import {randomUUID} from 'node:crypto';
import {PNG} from 'pngjs';
import {withScheduleDatabase,participantKey} from './schedule-db.mjs';

const folder=portraitDirectory();
function filename(name){
  if(typeof name!=='string'||!name.trim()||name.length>100||/[<>:"/\\|?*\x00-\x1f]/.test(name)||/[. ]$/.test(name)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name))throw Error('Проверьте имя комика.');
  return name.normalize('NFC')+'.png';
}
function portraitBytes(bytes){
  if(typeof bytes!=='string')throw Error('Выберите портрет в формате PNG.');
  const data=Buffer.from(bytes,'base64');
  if(data.length<33||data.length>10*1024*1024||data.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||data.readUInt32BE(16)*data.readUInt32BE(20)>16_777_216)throw Error('Нужен PNG до 10 МБ и 16 мегапикселей.');
  try{PNG.sync.read(data);}catch{throw Error('Не удалось прочитать PNG.');}
  return data;
}

const reserved=new Set(['www','stage','staging','panel','admin','api','mail','smtp','imap','ftp','cdn','static','assets','test','dev','localhost','ns1','ns2','autodiscover']);
const latin='a b v g d e yo zh z i y k l m n o p r s t u f kh ts ch sh shch  y  e yu ya'.split(' ');
function suggestAlias(name,used){
  const slug=name.toLowerCase().replace(/[а-яё]/g,c=>latin['абвгдеёжзийклмнопрстуфхцчшщъыьэюя'.indexOf(c)])
    .replace(/[^a-z0-9]+/g,'-').slice(0,56).replace(/^-|-$/g,'')||'comic';
  let alias=slug;
  for(let i=2;used.has(alias)||reserved.has(alias);i++)alias=slug+'-'+i;
  return alias;
}
function socialLink(raw,telegram){
  if(!raw)return '';
  const error='Укажите ссылку на '+(telegram?'Telegram (t.me).':'YouTube (youtube.com или youtu.be).');
  if(telegram&&/^@[a-z0-9_]+$/i.test(raw))raw='t.me/'+raw.slice(1);
  let url;
  try{url=new URL(/^https?:\/\//i.test(raw)?raw:'https://'+raw);}catch{throw Error(error);}
  const hosts=telegram?['t.me','telegram.me']:['youtube.com','m.youtube.com','youtu.be'];
  if(!hosts.includes(url.hostname.replace(/^www\./,''))||url.username||url.password||url.port||url.pathname==='/'||/\s/.test(raw))throw Error(error);
  url.protocol='https:';
  return url.href;
}
const profiles=db=>db.prepare('SELECT * FROM comedian_profiles').all().map(row=>({...row,archived:Boolean(row.archived)}));
export async function initializeComedians(){
  await mkdir(folder,{recursive:true});
  const files=await readdir(folder,{withFileTypes:true});
  const names=files.filter(f=>f.isFile()&&f.name.endsWith('.png')).map(f=>f.name.slice(0,-4)).sort();
  withScheduleDatabase(true,db=>{
    db.exec(`CREATE TABLE IF NOT EXISTS comedian_profiles (
      id TEXT PRIMARY KEY, portrait TEXT UNIQUE NOT NULL, name TEXT UNIQUE NOT NULL, alias TEXT UNIQUE NOT NULL,
      description TEXT NOT NULL DEFAULT '', youtube TEXT NOT NULL DEFAULT '', telegram TEXT NOT NULL DEFAULT '',
      archived INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1)`);
    const all=profiles(db),used=new Set(all.map(p=>p.alias)),known=new Set(all.flatMap(p=>[p.portrait,p.name]));
    const add=db.prepare('INSERT INTO comedian_profiles(id,portrait,name,alias) VALUES(?,?,?,?)');
    for(const name of names){
      if(known.has(name))continue;
      const alias=suggestAlias(name,used);
      add.run(randomUUID(),name,name,alias);
      used.add(alias);
    }
  });
}
export function listProfiles(){
  return withScheduleDatabase(false,profiles).sort((a,b)=>a.name.localeCompare(b.name,'ru'));
}
export function listComedians(){
  return listProfiles().filter(p=>!p.archived).map(p=>p.name);
}
export const portraitPath=name=>join(folder,filename(name));
export function readComedian(name){
  const key=withScheduleDatabase(false,db=>db.prepare('SELECT portrait FROM comedian_profiles WHERE name=?').get(name)?.portrait);
  return readFile(portraitPath(key??name));
}

function saveFields(db,input){
  const {id,revision,archived=false}=input;
  const all=profiles(db),current=all.find(p=>p.id===id);
  if(id!==undefined&&(!current||current.revision!==revision))throw Error('Профиль изменился. Обновите страницу и повторите правку.');
  function field(key,max){
    const value=input[key]??'';
    if(typeof value!=='string'||value.trim().length>max)throw Error('Проверьте поля профиля и длину текста.');
    return value.trim();
  }
  const name=field('name',100).normalize('NFC').replace(/\s+/g,' ');
  filename(name);
  if(name!==current?.name&&all.some(p=>p!==current&&[p.name,p.portrait].some(n=>participantKey(n)===participantKey(name))))
    throw Error('Такое имя уже используется. Проверьте также архив.');
  const used=new Set(all.filter(p=>p!==current).map(p=>p.alias));
  const alias=field('alias',63).toLowerCase()||(current?'':suggestAlias(name,used));
  if(!alias)throw Error('Введите алиас комика.');
  if(!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(alias)||alias.startsWith('xn--'))throw Error('Алиас может содержать латинские буквы, цифры и дефисы между ними.');
  if(used.has(alias)||reserved.has(alias))throw Error('Этот алиас занят. Выберите другой.');
  if(typeof archived!=='boolean')throw Error('Проверьте статус комика.');
  const profile={id:current?.id??randomUUID(),portrait:current?.portrait??name,name,alias,archived,
    description:field('description',5000),youtube:socialLink(field('youtube',1024),false),
    telegram:socialLink(field('telegram',1024),true),revision:(current?.revision??0)+1};
  db.prepare(`INSERT INTO comedian_profiles (id,portrait,name,alias,archived,description,youtube,telegram,revision)
    VALUES ($id,$portrait,$name,$alias,$archived,$description,$youtube,$telegram,$revision)
    ON CONFLICT(id) DO UPDATE SET name=$name,alias=$alias,archived=$archived,description=$description,
    youtube=$youtube,telegram=$telegram,revision=$revision`).run({...profile,archived:Number(archived)});
  return profile;
}

export async function saveProfile(input){
  if(input.id===undefined&&input.bytes===undefined)throw Error('Добавьте портрет комика.');
  if(input.bytes===undefined)return withScheduleDatabase(true,db=>saveFields(db,input));
  const data=portraitBytes(input.bytes);
  const temp=join(folder,randomUUID()+'.tmp'),backup=temp+'.bak';
  let target,installed=false;
  try{
    await writeFile(temp,data,{flag:'wx'});
    return withScheduleDatabase(true,db=>{
      const profile=saveFields(db,input);
      target=join(folder,filename(profile.portrait));
      if(input.id===undefined)linkSync(temp,target);
      else{
        linkSync(target,backup);
        renameSync(temp,target);
      }
      installed=true;
      return profile;
    });
  }catch(e){
    if(installed){
      if(input.id===undefined)unlinkSync(target);
      else renameSync(backup,target);
    }
    throw e;
  }finally{await Promise.all([temp,backup].map(file=>rm(file,{force:true})));}
}

// Keep the original PNG upload endpoints usable by earlier panel versions.
export async function replacePortrait({name,bytes}){
  const profile=listProfiles().find(p=>p.name===name);
  if(!profile)throw Error('Комик не найден.');
  await saveProfile({...profile,bytes});
  return {name};
}
export async function addComedian({name,bytes}){
  const profile=listProfiles().find(p=>p.name===name);
  if(profile){
    if(!portraitBytes(bytes).equals(await readComedian(name)))throw Error('Под этим именем уже сохранён другой портрет.');
  }else await saveProfile({name,bytes});
  return {name};
}
