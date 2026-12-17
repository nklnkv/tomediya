import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {bindHtml,capture,launchRenderer,previewDocument} from './publisher/html-posters.mjs';

const logo=await readFile(new URL('./public/header-logo.svg',import.meta.url));
const brand=await sharp({create:{width:1200,height:630,channels:3,background:'#181819'}})
  .composite([{input:await sharp(logo,{density:576}).resize(864).png().toBuffer()}]).jpeg({quality:92}).toBuffer();
const hash=value=>createHash('sha256').update(value).digest('hex').slice(0,24);
const brandVersion=hash(brand);
const escape=text=>String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const dateFormat=new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Tomsk',day:'numeric',month:'long'});

export function socialHead(html,origin,event,preview){
  const title=event?event.title+' — Томедия':'Томедия — афиша стендапа';
  const date=event&&dateFormat.format(new Date(event.start));
  const when=event?[date,preview?.values.time||new Date(event.start).toLocaleTimeString('ru-RU',{timeZone:'Asia/Tomsk',hour:'2-digit',minute:'2-digit'})].join(' · '):'';
  const description=event?[when,event.venue||'Стендап-клуб «Томедия»',event.description||event.caption].filter(Boolean).join(' — ').replace(/\s+/g,' ').slice(0,220):
    'Расписание стендап-клуба «Томедия» в Томске и билеты на ближайшие концерты.';
  const image=origin+'/opengraph/'+(preview?event.id:'index')+'.jpg?v='+(preview?.version||brandVersion);
  const tags={
    'og:type':'website','og:site_name':'Томедия','og:locale':'ru_RU',
    'og:url':origin+(event?'/events/'+event.id:'/'),'og:title':title,'og:description':description,
    'og:image':image,'og:image:width':1200,'og:image:height':630,'og:image:type':'image/jpeg','og:image:alt':title,
    'twitter:card':'summary_large_image','twitter:image':image,'twitter:title':title,'twitter:description':description
  };
  const meta=Object.entries(tags).map(([name,value])=>
    '<meta '+(name.startsWith('og:')?'property':'name')+'="'+name+'" content="'+escape(value)+'">').join('\n');
  // Keep the session-specific search title, description and structured data.
  return html.replace('</head>',()=>meta+'\n</head>');
}

// Each capture uses a fresh offline browser context. Reuse Chrome for the batch.
async function renderPreview(browser,{layout,values,photo}){
  const source=photo?layout.html.replaceAll('{{PHOTO}}','data:image/webp;base64,'+photo.toString('base64')):layout.html;
  const html=previewDocument(bindHtml(source,values));
  const png=await capture(browser,html,[1200,630],1);
  return sharp(png).jpeg({quality:90,chromaSubsampling:'4:4:4'}).toBuffer();
}

export function createPreviewCache(launch=launchRenderer,render=renderPreview){
  const limit=48;
  const images=new Map(),pending=new Map();
  let queue=Promise.resolve(),generation=0;

  async function get(preview,browser){
    if(!preview)return brand;
    const {version}=preview;
    if(images.has(version))return images.get(version);
    if(pending.has(version))return pending.get(version);
    if(pending.size>=6)throw Error('Preview queue full');
    const task=queue.then(async()=>{
      const worker=browser||await launch();
      try{
        const bytes=await render(worker,preview);
        if(images.size>=limit)images.delete(images.keys().next().value);
        images.set(version,bytes);
        return bytes;
      }finally{if(!browser)await worker.close();}
    }).finally(()=>pending.delete(version));
    queue=task.catch(()=>{});
    pending.set(version,task);
    return task;
  }

  // Never enqueue a whole season in front of a real request. Superseded
  // schedules stop after the current frame. Failed images can be retried on GET.
  async function warm(previews){
    const current=++generation;
    let browser;
    try{
      const seen=new Set();
      for(const preview of previews){
        if(seen.size>=limit||current!==generation)break;
        const {version}=preview;
        if(seen.has(version))continue;
        seen.add(version);
        if(images.has(version)||pending.has(version))continue;
        await queue;
        if(current!==generation)break;
        browser??=await launch();
        try{await get(preview,browser);}
        catch(error){
          if(!browser.isConnected())throw error;
          console.warn('Не удалось подготовить превью',version.slice(0,12));
        }
      }
    }finally{await browser?.close();}
  }
  return {get,warm};
}
