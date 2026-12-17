import {access,mkdir,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {preparePosterJob,finishPosterJob} from './render-posters.mjs';
import {photoFor,existingPhoto,rememberPhoto} from './poster-photo.mjs';
import {connected,uploadPosters} from './drive.mjs';
import {imageProvider,ProviderError} from './image-providers.mjs';
import {normalizeName} from './model.mjs';
import {isSoloTemplate} from '../sheet-values.mjs';

async function atomic(file,bytes){
  const tmp=file+'.'+randomUUID()+'.tmp';
  await writeFile(tmp,bytes);
  await rename(tmp,file);
}
import {publisherStateDirectory,posterOutputDirectory} from '../card-data-paths.mjs';

const terminal=new Set(['done','uncertain','failed','replaced']);
const matches=(job,input)=>(job.separateKey||normalizeName(job.name))===(input.separateKey||normalizeName(input.title))&&
  (isSoloTemplate(job.template)&&isSoloTemplate(input.template)?job.date===input.date:
    (job.scope==='qtickets'&&input.scope==='qtickets')||(job.date===input.date&&job.time===input.time));

export async function openPosterQueue({directory=join(publisherStateDirectory,'poster-jobs'),output=posterOutputDirectory,
  prepare=preparePosterJob,finish=finishPosterJob,photo=photoFor,driveConnected=connected,upload=uploadPosters}={}){
  await mkdir(directory,{recursive:true});
  const jobs=new Map(),active=new Set();
  let uploads=Promise.resolve(),admissions=Promise.resolve();
  for(const file of await readdir(directory)){
    if(file.endsWith('.json')){
      const job=JSON.parse(await readFile(join(directory,file),'utf8'));
      jobs.set(job.id,job);
    }
  }
  async function save(job,changes){
    Object.assign(job,changes);
    await atomic(join(directory,job.id+'.json'),JSON.stringify(job));
  }
  function uploadOne(id){
    const next=uploads.then(()=>upload(id,jobs.get(id)));
    uploads=next.catch(()=>{});
    return next;
  }
  async function run(job,initial=false){
    if(active.has(job.id))return;
    active.add(job.id);
    const file=join(output,'.job-'+job.id,'photo.png');
    try{
      if(job.phase==='photo'||job.phase==='submitted'){
        const exists=await access(file).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;});
        if(!exists&&!initial){
          const uncertain=job.phase==='submitted';
          await save(job,{phase:uncertain?'uncertain':'failed',error:uncertain?'Панель перезапустилась до сохранения фото. Проверьте списание в '+imageProvider(job.photoProvider).name+'.':'Подготовка фото прервалась до отправки.'});
          return;
        }
        if(!exists&&job.streamExport&&job.photoOnly)await mkdir(join(output,'.job-'+job.id),{recursive:true});
        if(!exists&&job.exportOnly){
          const bytes=await existingPhoto(job.participants,job);
          if(!bytes)throw Error('Сначала подготовьте фото сеанса кнопкой «Обновить фото».');
          await atomic(file,bytes);
        }else if(!exists)await photo(job.participants,job,job.refreshPhoto,{
          submitting:()=>save(job,{phase:'submitted'}),save:bytes=>atomic(file,bytes)
        });
        await save(job,{phase:'render',error:''});
      }
      if(job.phase==='render'){
        if(job.photoOnly){
          await rememberPhoto(job.participants,job,await readFile(file));
          await save(job,{phase:'done',error:''});
          await rm(join(output,'.job-'+job.id),{recursive:true,force:true});
          return;
        }
        await finish(job,completed=>save(job,{completed,error:''}));
        await save(job,{phase:job.toDrive?'upload':'done',error:''});
      }
      if(job.phase==='upload'){
        const result=await uploadOne(job.id);
        if(result.driveError)throw Error(result.driveError);
        await save(job,{phase:'done',result,error:''});
      }
    }catch(error){
      let phase=job.phase;
      if(phase==='photo'||phase==='submitted'){
        if(await access(file).then(()=>true,()=>false))phase='render';
        else phase=phase==='submitted'?'uncertain':'failed';
      }
      const message=phase==='uncertain'
        ? (error instanceof ProviderError?error.message:'Не удалось получить или сохранить фото.')+' Перед повтором проверьте списания в '+imageProvider(job.photoProvider).name+'.'
        : String(error.message||error);
      await save(job,{phase,error:message});
      if(initial)throw Error(terminal.has(phase)?message:'Сборка сохранена. Панель продолжит автоматически.');
    }finally{active.delete(job.id);}
  }
  async function register(input){
    const related=[...jobs.values()].filter(j=>matches(j,input));
    if(related.some(j=>!terminal.has(j.phase)))throw Error('Для этого сеанса уже выполняется задача. Ход работы виден в карточке.');
    const uncertain=related.filter(j=>j.phase==='uncertain');
    if(uncertain.some(j=>!input.confirmUncertain?.includes(j.id)))throw Error('Возможное списание за предыдущий запрос. Подтвердите новый запуск в карточке сеанса.');
    const id=randomUUID(),toDrive=!input.photoOnly&&await driveConnected();
    if(input.exportOnly&&!toDrive)throw Error('Подключите Google Диск.');
    const job=await prepare(input,id);
    if(job.streamExport&&input.exportOnly&&job.needsPhoto&&!await existingPhoto(job.participants,job))
      throw Error('Сначала подготовьте фото сеанса.');
    const phase=job.streamExport&&input.exportOnly?'upload':job.needsPhoto?'photo':'render';
    await save(job,{toDrive,created:Date.now(),completed:0,phase});
    for(const old of uncertain)await save(old,{phase:'replaced'});
    jobs.set(id,job);
    return job;
  }
  return {
    async start(input){
      // Serialize conflict checks and registration, then run independent jobs concurrently.
      const admission=admissions.then(()=>register(input));
      admissions=admission.catch(()=>{});
      const job=await admission;
      if(input.background===true&&job.photoOnly){
        void run(job,true).catch(error=>console.error('Обработка портретов:',error.message));
      }else await run(job,true);
      return {id:job.id,formats:job.formats,labels:job.labels,layoutFormat:'html',...job.result};
    },
    async recover(){
      await Promise.all([...jobs.values()].filter(j=>!terminal.has(j.phase)).map(j=>run(j)));
    },
    statuses(){
      return [...jobs.values()].filter(j=>j.phase!=='replaced').map(({id,name,separateKey,date,time,scope,created,phase,completed,formats,error,needsPhoto,photoProvider,result})=>
        ({id,name,separateKey,date,time,scope,created,phase,completed,total:formats.length,error,needsPhoto,photoProvider,driveUrl:result?.driveUrl}));
    },
    uploadOne
  };
}
