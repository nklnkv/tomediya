import {createHash} from 'node:crypto';
import {photoVersion,previewWebp} from './poster-preview.mjs';
import {join} from 'node:path';
import sharp from 'sharp';
import {posterPhotoDirectory} from '../card-data-paths.mjs';
import {capture,launchRenderer} from './html-posters.mjs';
import {previewMarkup} from './live-posters.mjs';

const edge=320,limit=256;
const cache=new Map(),pending=new Map();
let renderer,idle,queue=Promise.resolve();

async function render(html,size,file,version){
  clearTimeout(idle);
  try{
    if(file){
      const photo=await previewWebp(file,version);
      html=html.replaceAll('{{PHOTO}}','data:image/webp;base64,'+photo.toString('base64'));
    }
    if(!renderer?.isConnected())renderer=await launchRenderer();
    const png=await capture(renderer,html,size,Math.min(1,edge/Math.max(...size)));
    return await sharp(png).webp({quality:82}).toBuffer();
  }finally{
    idle=setTimeout(()=>{
      const browser=renderer;
      renderer=undefined;
      browser?.close().catch(()=>{});
    },15000).unref();
  }
}

export async function posterThumbnail(input,ifNoneMatch){
  const {html,size,photo}=await previewMarkup(input);
  const file=photo&&join(posterPhotoDirectory,photo);
  const version=file&&await photoVersion(file);
  const hash=createHash('sha256').update(html).update([size,edge,photo,version].join(':')).digest('hex');
  const etag='W/"'+hash+'"';
  if(ifNoneMatch===etag)return {etag};
  if(cache.has(hash)){
    const bytes=cache.get(hash);
    cache.delete(hash);
    cache.set(hash,bytes);
    return {etag,bytes};
  }
  // Serialize cache misses on the small VPS. Duplicate requests share one render.
  if(!pending.has(hash)){
    const task=queue.then(()=>render(html,size,file,version)).then(bytes=>{
      cache.set(hash,bytes);
      if(cache.size>limit)cache.delete(cache.keys().next().value);
      return bytes;
    }).finally(()=>pending.delete(hash));
    pending.set(hash,task);
    queue=task.catch(()=>{});
  }
  return {etag,bytes:await pending.get(hash)};
}
