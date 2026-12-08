import {mkdir,readdir,readFile,writeFile,link,unlink,rename,access} from 'node:fs/promises';
import {join} from 'node:path';
import {portraitDirectory} from '../card-data-paths.mjs';
import {randomUUID} from 'node:crypto';
import {PNG} from 'pngjs';

const folder=portraitDirectory();
function filename(name){
  if(typeof name!=='string'||!name.trim()||name.length>100||/[<>:"/\\|?*\x00-\x1f]/.test(name)||/[. ]$/.test(name)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name))throw Error('Переименуйте файл, указав имя комика.');
  return name.normalize('NFC')+'.png';
}
export async function listComedians(){
  await mkdir(folder,{recursive:true});
  const files=await readdir(folder,{withFileTypes:true});
  return files.filter(f=>f.isFile()&&f.name.endsWith('.png')).map(f=>f.name.slice(0,-4)).sort((a,b)=>a.localeCompare(b,'ru'));
}
export function readComedian(name){return readFile(join(folder,filename(name)));}
function portraitBytes(bytes){
  const data=Buffer.from(bytes,'base64');
  if(data.length<33||data.length>10*1024*1024||data.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||data.readUInt32BE(16)*data.readUInt32BE(20)>16_777_216)throw Error('Нужен PNG до 10 МБ и 16 мегапикселей.');
  try{PNG.sync.read(data);}catch{throw Error('Не удалось прочитать PNG.');}
  return data;
}
export async function replacePortrait({name,bytes}){
  const target=join(folder,filename(name));
  await access(target);
  const data=portraitBytes(bytes);
  const temp=join(folder,randomUUID()+'.tmp');
  try{
    await writeFile(temp,data,{flag:'wx'});
    await rename(temp,target);
  }finally{await unlink(temp).catch(()=>{});}
  return {name};
}
export async function addComedian({name,bytes}){
  const target=join(folder,filename(name));
  const data=portraitBytes(bytes);
  await mkdir(folder,{recursive:true});
  const temp=join(folder,randomUUID()+'.tmp');
  try{
    await writeFile(temp,data,{flag:'wx'});
    try{await link(temp,target);}catch(e){
      if(e.code!=='EEXIST')throw e;
      if(!data.equals(await readFile(target)))throw Error('Под этим именем уже сохранён другой портрет.');
    }

  }
  finally{await unlink(temp).catch(()=>{});}
  return {name};
}
