import {posterPixels} from './poster-pixels.mjs';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {GoogleAuth} from 'google-auth-library';
import sharp from 'sharp';
import {loadCurrentEvents, stagingQticketsRead, readStagingQtickets} from '../qtickets.mjs';
import {normalizeName} from './model.mjs';

import {sheetId} from '../sheet-values.mjs';
import {readSchedule,scheduleResult} from './schedule-db.mjs';
export {sheetId};
import {publisherStateDirectory as dataDir} from '../card-data-paths.mjs';
export {dataDir};
const hasGoogle=()=>Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS);
const auth=new GoogleAuth({scopes:['https://www.googleapis.com/auth/spreadsheets','https://www.googleapis.com/auth/drive.readonly']});
export async function googleHeaders(){
  const token=await auth.getAccessToken();
  if(!token) throw Error('Не удалось получить доступ Google.');
  return {Authorization:'Bearer '+token};
}
export async function saveJSON(name,data){
  await mkdir(dataDir,{recursive:true});
  const temp=join(dataDir,randomUUID()+'.tmp');
  await writeFile(temp,JSON.stringify(data),{mode:0o600});
  await rename(temp,join(dataDir,name));
}
export async function readJSON(name,fallback){
  try{return JSON.parse(await readFile(join(dataDir,name),'utf8'));}
  catch(e){if(e.code==='ENOENT')return fallback;throw e;}
}
export const loadSheet=async()=>readSchedule();
export async function qt(path,body,method=body?'POST':'GET'){
  if(stagingQticketsRead){
    if(method!=='GET'||body)throw Error('На тестовом стенде Qtickets подключён только для чтения.');
    return readStagingQtickets('/api/rest/v1/'+path);
  }
  if(!process.env.QTICKETS_TOKEN)throw Error('В .env отсутствует QTICKETS_TOKEN.');
  const res=await fetch('https://qtickets.ru/api/rest/v1/'+path,{
    method,headers:{Authorization:'Bearer '+process.env.QTICKETS_TOKEN,'Content-Type':'application/json',Accept:'application/json'},
    body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(25000)
  });
  const data=await res.json().catch(()=>null);
  if(!res.ok||data?.error){
    const message=[data?.error,data?.message].find(v=>typeof v==='string'&&v.trim());
    const detail=message?.replace(/data:image\/[^\s"]+/gi,'[изображение]').replace(/[\w+\/=.-]{48,}/g,'[…]')
      .replaceAll(process.env.QTICKETS_TOKEN,'[ключ]').slice(0,500);
    throw Error('Qtickets · '+(body?'отправка':'чтение')+' · HTTP '+res.status+(detail?' — '+detail:'.'));
  }
  if(!data)throw Error('Qtickets вернул пустой или нечитаемый ответ.');
  return data;
}
export const current=()=>loadCurrentEvents(path=>qt(path),Date.now(),true);
export async function findAttempts(column,value){
  const payload={where:[{column,value},{column:'deleted_at',operator:'null'}],select:['id','external_id','name'],perPage:2};
  const result=await qt('events?payload='+encodeURIComponent(JSON.stringify(payload)));
  if(!Array.isArray(result.data)||!Number.isInteger(result.paging?.total)||result.paging.total<result.data.length)
    throw Error('Qtickets не подтвердил результат сверки.');
  return result.paging.total;
}
export async function saveSheetResult(sheet,group){
  if(group.kind!=='duplicate'||group.issues.length||!group.url||group.existing.length!==group.records.length)
    throw Error('Не все сеансы подтверждены в Qtickets.');
  scheduleResult(group.key,group.url);
}
export async function writePosterLink(event,link){
  scheduleResult(event.separateKey||normalizeName(event.name),link,'Афиша — ссылка');
}
export async function posterData(link){
  const u=new URL(link);
  if(u.protocol!=='https:'||u.username||u.password) throw Error('Для афиши нужна HTTPS-ссылка.');
  let bytes;
  if(u.hostname==='drive.google.com'){
    const id=u.pathname.match(/^\/file\/d\/([\w-]+)(?:\/|$)/)?.[1]||u.searchParams.get('id');
    if(!id||!/^[\w-]+$/.test(id))throw Error('Проверьте ссылку на изображение Google Диска.');
    const headers=hasGoogle()?await googleHeaders():{Authorization:'Bearer '+await (await import('./drive.mjs')).driveAccessToken()};
    const res=await fetch('https://www.googleapis.com/drive/v3/files/'+id+'?alt=media',{headers,signal:AbortSignal.timeout(18000)});
    if(!res.ok)throw Error('Google Диск не открыл афишу. Проверьте доступ к файлу.');
    bytes=Buffer.from(await res.arrayBuffer());
  }else if(u.hostname==='qtickets.ru'&&u.pathname.startsWith('/storage/')){
    const res=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(18000)});
    if(!res.ok)throw Error('Не удалось скачать афишу Qtickets.');
    bytes=Buffer.from(await res.arrayBuffer());
  }else throw Error('Используйте ссылку Google Диска или ссылку на афишу Qtickets.');
  return qticketsPosterData(bytes);
}
export async function qticketsPosterData(bytes){
  // Leave room for base64 expansion and the other fields in the API request.
  const budget=240*1024;
  const [width,height]=posterPixels.qtickets;
  const meta=await sharp(bytes).metadata();
  if(meta.width===width&&meta.height===height&&bytes.length<=budget)return imageData(bytes);
  const image=sharp(bytes).rotate().resize(width,height,{fit:'contain',background:'#ffffff'}).flatten({background:'#ffffff'});
  for(const quality of [90,80,65,50,35]){
    const compact=await image.clone().jpeg({quality,mozjpeg:true}).toBuffer();
    if(compact.length<=budget)return imageData(compact);
  }
  throw Error('Не удалось уменьшить афишу до размера для отправки в Qtickets.');
}
export function imageData(bytes){
  const mime=bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'image/png':bytes.subarray(0,3).toString('hex')==='ffd8ff'?'image/jpeg':null;
  if(!mime||bytes.length>10*1024*1024)throw Error('Нужен PNG или JPEG до 10 МБ.');
  return 'data:'+mime+';base64,'+bytes.toString('base64');
}


