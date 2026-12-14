import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,readdir,rename,rm,stat,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import sharp from 'sharp';
import {portraitDirectory} from '../card-data-paths.mjs';
import {listProfiles,portraitPath} from './comedians.mjs';
import {withScheduleDatabase} from './schedule-db.mjs';

const root=join(portraitDirectory(),'.previews');
const pending=new Map();
let queue=Promise.resolve();

// Portraits are atomically replaced. Profile text and archive edits leave this key alone.
async function version(file){
  const info=await stat(file,{bigint:true});
  return createHash('sha256').update([info.ino,info.mtimeNs,info.size].join(':')).digest('hex').slice(0,24);
}
export async function withPhotoVersion(profile){
  try{return {...profile,photoVersion:await version(portraitPath(profile.portrait))};}
  catch{return {...profile,photoVersion:null};} // A missing file must not hide the rest of the catalog.
}
async function render(file,dir,target,edge,key){
  const bytes=await sharp(file,{limitInputPixels:16777216})
    .resize(edge,edge,{fit:edge===320?'contain':'inside',background:'#00000000',withoutEnlargement:true})
    .webp({quality:edge===320?82:86}).toBuffer();
  if(await version(file)!==key)throw Error('Фото изменилось. Обновите каталог.');
  const temp=target+'.'+randomUUID()+'.tmp';
  try{
    await mkdir(dir,{recursive:true});
    await writeFile(temp,bytes);
    await rename(temp,target);
    for(const entry of await readdir(dir)){
      if(entry.endsWith('.webp')&&!entry.startsWith(key+'-'))await rm(join(dir,entry),{force:true});
    }
  }catch(e){
    await rm(temp,{force:true}).catch(()=>{});
    console.warn('Не удалось записать кеш портрета',e.code);
  }
  return bytes;
}
export async function portraitPreview(id,edge){
  if(![320,800].includes(edge))throw Error('Неверный размер превью.');
  const record=withScheduleDatabase(false,db=>db.prepare('SELECT portrait FROM comedian_profiles WHERE id=?').get(id));
  if(!record)return null;
  return previewFile(id,record.portrait,edge);
}
async function previewFile(id,portrait,edge){
  const file=portraitPath(portrait),key=await version(file);
  const dir=join(root,id),target=join(dir,key+'-'+edge+'.webp');
  try{return {key,bytes:await readFile(target)};}catch(e){if(e.code!=='ENOENT')throw e;}
  // Keep the VPS memory bound even if several people open an uncached catalog.
  if(!pending.has(target)){
    const task=queue.then(()=>render(file,dir,target,edge,key)).finally(()=>pending.delete(target));
    pending.set(target,task);
    queue=task.catch(()=>{});
  }
  return {key,bytes:await pending.get(target)};
}

// Warm one thumbnail at a time after the HTTP listener is ready. Interactive requests
// can join the current job or go ahead of the next background thumbnail.
export async function warmCatalog(){
  for(const entry of listProfiles()){
    if(entry.archived)continue;
    try{await previewFile(entry.id,entry.portrait,320);}
    catch(e){console.warn('Пропущено превью комика',entry.id,e.code);}
  }
}
