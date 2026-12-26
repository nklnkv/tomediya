import {createHash,randomUUID} from 'node:crypto';
import {access,mkdir,readFile,writeFile,rename,rm} from 'node:fs/promises';
import {join,basename} from 'node:path';
import {contactSheet,renderSource} from './photo-source.mjs';
import {editPortrait} from './figma-jobs.mjs';
import {posterPhotoKeys} from '../sheet-values.mjs';
import {posterPhotoDirectory as folder} from '../card-data-paths.mjs';

const pending=new Map();

async function optionalFile(path){
  try{return await readFile(path);}catch(e){if(e.code!=='ENOENT')throw e;}
}
const cacheFile=key=>join(folder,createHash('sha256').update(key).digest('hex')+'.png');
export async function editPortraitSheet(names,source,edit){
  // Catch a missing sixth portrait before paying for the first five.
  const ready=new Map();
  if(names.length===6)for(const name of names)ready.set(name,await source(name));
  return contactSheet(names,async name=>{
    const input=ready.get(name)??await source(name);
    ready.delete(name);
    return edit(input);
  },1024);
}
async function loadOrCreate(names,key,keys,refresh,hooks,session){
  const file=cacheFile(key);
  if(!refresh||session.photoSource){
    for(const candidate of keys){
      const saved=await optionalFile(cacheFile(candidate));
      if(saved){await hooks.save(saved);return saved;}
    }
  }
  const photo=(names.length===4||names.length===6)&&!session.groupPhoto
    ? await editPortraitSheet(names,name=>renderSource([name]),input=>editPortrait(input,hooks.submitting,'сольный концерт',false,session.photoProvider))
    : await editPortrait(await renderSource(names,session.groupPhoto),hooks.submitting,session.template,session.groupPhoto,session.photoProvider);
  await hooks.save(photo);
  await mkdir(folder,{recursive:true});
  const temp=file+'.'+randomUUID()+'.tmp';
  try{await writeFile(temp,photo);await rename(temp,file);}finally{await rm(temp,{force:true});}
  return photo;
}
function keysFor(participants,session){
  const names=participants.map(n=>n.trim()).filter(Boolean);
  const lineupKey=names.map(n=>n.normalize('NFC').replace(/\s+/g,' ').toLocaleLowerCase('ru').replaceAll('ё','е')).join('|');
  const keys=posterPhotoKeys(session,lineupKey);
  return {names,key:keys[0],keys};
}
export async function previewPhotoFile(participants,session){
  for(const candidate of keysFor(participants,session).keys.map(cacheFile)){
    try{await access(candidate);return basename(candidate);}catch(e){if(e.code!=='ENOENT')throw e;}
  }
}
export async function existingPhoto(participants,session){
  const file=await previewPhotoFile(participants,session);
  if(file)return readFile(join(folder,file));
}
export async function rememberPhoto(participants,session,bytes){
  const file=cacheFile(keysFor(participants,session).key);
  await mkdir(folder,{recursive:true});
  const temp=file+'.'+randomUUID()+'.tmp';
  try{await writeFile(temp,bytes);await rename(temp,file);}finally{await rm(temp,{force:true});}
}
export async function photoFor(participants,session,refresh,hooks){
  const {key,keys,names}=keysFor(participants,session);
  if(pending.has(key))throw Error('Фото этого сеанса уже готовится.');
  pending.set(key,loadOrCreate(names,key,keys,refresh,hooks,session).finally(()=>pending.delete(key)));
  return pending.get(key);
}
