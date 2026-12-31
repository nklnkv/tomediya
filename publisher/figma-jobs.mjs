import sharp from 'sharp';
import {imageProvider,portraitModel,providerJson,ProviderError} from './image-providers.mjs';
import {posterPixels} from './poster-pixels.mjs';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile,stat,mkdir,writeFile,rename,access} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {constants} from 'node:fs';
import {loadSheet} from './sources.mjs';
import {isSoloTemplate,sessionPosterRow,formatPosterTimes} from '../sheet-values.mjs';

export const sizes={qtickets:[640,379],post:[1080,1350],story:[1080,1920]};
const jobs=new Map();
const driveFolder=()=>resolve(process.env.POSTER_DRIVE_FOLDER||'G:/My Drive/ChatGPT/Томедия — афиши');
export function pngBytes(value,[width,height]){
  if(typeof value!=='string'||value.length>28_000_000)throw Error('Неверные данные PNG.');
  const bytes=Buffer.from(value,'base64');
  if(bytes.length<33||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||bytes.readUInt32BE(16)!==width||bytes.readUInt32BE(20)!==height)
    throw Error('Ожидался PNG '+width+'×'+height+'.');
  return bytes;
}
export async function beginPoster(input){
  const sheet=await loadSheet();
  const row=sheet.rows.find(r=>r.row===input.row&&r.name===input.title&&r.date===input.date&&r.time===input.time);
  if(!row)throw Error('Сеанс изменился. Обновите таблицу в панели.');
  if(!(await stat(driveFolder()).catch(()=>null))?.isDirectory())throw Error('Подключите Google Диск для компьютера или задайте POSTER_DRIVE_FOLDER.');
  await access(driveFolder(),constants.W_OK);
  for(const [k,j] of jobs)if(Date.now()>j.expires)jobs.delete(k);
  const code=randomBytes(18).toString('base64url');
  const poster=sessionPosterRow(row,sheet.rows);
  const event={name:row.name,date:row.date,time:formatPosterTimes(poster.posterTimes)||row.time,template:row.template,caption:poster.caption,participants:poster.participants};
  jobs.set(code,{event,id:randomUUID(),expires:Date.now()+2*3600000});
  return {code};
}
export async function pluginRequest(action,code,input){
  const job=jobs.get(code);
  if(!job||Date.now()>job.expires)throw Error('Код истёк или введён неверно. Получите код в панели.');
  if(action==='event')return {event:job.event,jobId:job.id};
  if(job.busy)throw Error('Дождитесь завершения операции.');
  job.busy=true;
  try{
    if(action==='photo'){
      if(job.photo)return {image:job.photo};
      if(job.photoStarted)throw Error('Результат предыдущей генерации не подтверждён. Для нового запуска получите новый код.');
      if(input.approved!==true)throw Error('Подтвердите отправку фотографии в provod.ai.');
      const source=pngBytes(input.image,[2048,2048]);
      job.photo=(await editPortrait(source,()=>{job.photoStarted=true;},job.event.template)).toString('base64');
      return {image:job.photo};
    }
    if(action==='save'){
      if(job.saved)return job.saved;
      const images=Object.entries(sizes).map(([k,size])=>[k,pngBytes(input.images?.[k],size)]);
      const label=[job.event.name,job.event.date,job.event.time.replace(':','-')].join(' — ').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,110);
      const folder=join(driveFolder(),label+' — '+job.id.slice(0,8));
      const stage=join(driveFolder(),'.'+job.id+'.tmp');
      await mkdir(stage,{recursive:true});
      for(const [k,b] of images){
        const png=k==='qtickets'?await sharp(b).resize(...posterPixels.qtickets,{fit:'contain',background:'#ffffff'}).png().toBuffer():b;
        await writeFile(join(stage,k+'.png'),png);
      }
      await rename(stage,folder);
      job.saved={folder};delete job.photo;
      return job.saved;
    }
    throw Error('Неизвестная операция Figma.');
  }finally{job.busy=false;}
}


export async function editPortrait(source,onStart=()=>{},template,groupPhoto=false,photoProvider='provod'){
  const {name,fileField,timeout}=imageProvider(photoProvider);
  const style=(await readFile(new URL('./figma-plugin/portrait-prompt.txt',import.meta.url),'utf8')).trimEnd();
  const prompt=isSoloTemplate(template)
    ? style.split('\n').filter(line=>!line.startsWith('Wide-angle lens look:')&&!line.startsWith('Output a square 1:1 image.')).join('\n')+
      '\nSOLO PORTRAIT: The supplied square is the final composition. Match the top of the hair, eye line, chin and shoulders to their exact positions and scale in the source. Keep the same headroom and the same crop at the bottom. Apply film lighting and build the club background within this fixed frame. Do not zoom out, extend the body or change camera distance.'
    : groupPhoto ? style+'\nKeep all four selected comedians together in the same square photo. Preserve their left-to-right order, overlap and head positions from the supplied composition. Keep all four faces recognizable.' : style;
  const form=new FormData();
  // GPT Image returns base64 by default and does not support the legacy response_format field.
  for(const [k,v] of Object.entries({model:portraitModel,n:'1',quality:'medium',output_format:'png',size:'2048x2048',prompt}))form.set(k,v);
  form.append(fileField,new Blob([source],{type:'image/png'}),'frame.png');
  return providerJson(photoProvider,'/v1/images/edits',{
    method:'POST',body:form,signal:AbortSignal.timeout(timeout),onStart
  },result=>{
    const image=result?.data?.[0]?.b64_json;
    if(!image)throw new ProviderError('В ответе '+name+' нет изображения.');
    try{return pngBytes(image,[2048,2048]);}
    catch{throw new ProviderError(name+' вернул изображение в неожиданном формате. Ожидался PNG 2048×2048.');}
  });
}
