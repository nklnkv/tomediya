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
  if(event)tags.description=description;
  const meta=Object.entries(tags).map(([name,value])=>
    '<meta '+(name.startsWith('og:')?'property':'name')+'="'+name+'" content="'+escape(value)+'">').join('\n');
  return html.replace(/<title>.*?<\/title>/,()=>'<title>'+escape(title)+'</title>\n'+meta);
}

// Only render a requested preview once. Limit concurrent Chromium work on the VPS.
const images=new Map(),pending=new Map();
let queue=Promise.resolve();
export async function socialImage(preview){
  if(!preview)return brand;
  const {version,layout,values,photo}=preview;
  if(images.has(version))return images.get(version);
  if(pending.has(version))return pending.get(version);
  if(pending.size>=6)throw Error('Preview queue full');
  const render=queue.then(async()=>{
    const source=photo?layout.html.replaceAll('{{PHOTO}}','data:image/webp;base64,'+photo.toString('base64')):layout.html;
    const html=previewDocument(bindHtml(source,values));
    const browser=await launchRenderer();
    try{
      const png=await capture(browser,html,[1200,630],1);
      const bytes=await sharp(png).jpeg({quality:90,chromaSubsampling:'4:4:4'}).toBuffer();
      if(images.size>=48)images.delete(images.keys().next().value);
      images.set(version,bytes);
      return bytes;
    }finally{await browser.close();}
  }).finally(()=>pending.delete(version));
  queue=render.catch(()=>{});
  pending.set(version,render);
  return render;
}
