import {createHash} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import {basename} from 'node:path';
import sharp from 'sharp';

const hash=value=>createHash('sha256').update(value).digest('hex').slice(0,24);
const font=await readFile(new URL('../assets/poster-templates/MartianGrotesk.ttf',import.meta.url));
export const previewFont={bytes:font,version:hash(font)};
const embeddedFont='data:font/ttf;base64,'+font.toString('base64');
const fontUrl='/MartianGrotesk.ttf?v='+previewFont.version;

export async function photoVersion(file){
  const {ino,mtimeNs,size}=await stat(file,{bigint:true});
  return hash([ino,mtimeNs,size].join(':'));
}

// Keep offline rendering self-contained. Only browser previews can share these assets.
export async function previewHtml(html,file){
  html=html.replace("font-src data:","font-src 'self' data:")
    .replace(/data:font\/ttf;base64,[\w+/=]+/g,src=>src===embeddedFont?fontUrl:src);
  if(!file)return html;
  const url='/preview-photo/'+basename(file,'.png')+'.webp?v='+await photoVersion(file);
  return html.replaceAll('{{PHOTO}}',url);
}

const cache=new Map(),pending=new Map();
let queue=Promise.resolve();
async function convert(file,version){
  const bytes=await sharp(file).resize(1280,1280,{fit:'inside',withoutEnlargement:true})
    .webp({quality:86,effort:2}).toBuffer();
  // A refresh replaces the PNG atomically. Never cache new bytes under the old version.
  if(await photoVersion(file)!==version)throw Error('Фото изменилось. Обновите афишу.');
  return bytes;
}

export function previewWebp(file,version){
  const key=file+':'+version;
  if(cache.has(key)){
    const bytes=cache.get(key);
    cache.delete(key);
    cache.set(key,bytes);
    return Promise.resolve(bytes);
  }
  if(!pending.has(key)){
    const task=queue.then(()=>convert(file,version)).then(bytes=>{
      cache.set(key,bytes);
      if(cache.size>32)cache.delete(cache.keys().next().value);
      return bytes;
    }).finally(()=>pending.delete(key));
    pending.set(key,task);
    queue=task.catch(()=>{});
  }
  return pending.get(key);
}
