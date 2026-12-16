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

// Temporary, opt-in CDN checks. Only the matching test URLs share two status
// codes in memory. No IP, request headers, cookies or timestamps are stored.
export function createPreviewProbe(){
  const paths=new Map();
  for(const [suffix,id] of [
    ['/tg-0179d5933be7c3de','index'],
    ['/tg-6b4f12763296d07b','273306-1022087'],
    ['/tg-18727ed8900590ef','273306-1022087'] // synthetic control
  ]){
    const state={page:'none',image:'none'};
    const page=id==='index'?'':'/events/'+id;
    const image='/opengraph/'+id;
    paths.set(page+suffix,{path:page||'/',suffix,kind:'page',state});
    paths.set(image+suffix+'.jpg',{path:image+'.jpg',suffix,kind:'image',state});
  }
  const until=Date.parse('2026-12-18T12:00:00Z');
  return (path,req,res,now=Date.now())=>{
    const hit=paths.get(path);
    if(!hit||now>=until)return;
    const {state,kind}=hit;
    res.setHeader('X-OG-Probe','page='+state.page+', image='+state.image);
    if(/\bTelegramBot\b/i.test(req.headers['user-agent']||'')){
      res.once('close',()=>{
        // Never replace a completed GET with a later HEAD.
        if(req.method==='HEAD'&&state[kind].startsWith('GET'))return;
        state[kind]=req.method+'-'+(res.writableFinished?res.statusCode:'closed');
      });
    }
    return hit;
  };
}

export function socialHead(html,origin,event,preview,suffix=''){
  const title=event?event.title+' — Томедия':'Томедия — афиша стендапа';
  const date=event&&dateFormat.format(new Date(event.start));
  const when=event?[date,preview?.values.time||new Date(event.start).toLocaleTimeString('ru-RU',{timeZone:'Asia/Tomsk',hour:'2-digit',minute:'2-digit'})].join(' · '):'';
  const description=event?[when,event.venue||'Стендап-клуб «Томедия»',event.description||event.caption].filter(Boolean).join(' — ').replace(/\s+/g,' ').slice(0,220):
    'Расписание стендап-клуба «Томедия» в Томске и билеты на ближайшие концерты.';
  const image=origin+'/opengraph/'+(preview?event.id:'index')+suffix+'.jpg?v='+(preview?.version||brandVersion);
  const tags={
    'og:type':'website','og:site_name':'Томедия','og:locale':'ru_RU',
    'og:url':origin+(event?'/events/'+event.id+suffix:suffix||'/'),'og:title':title,'og:description':description,
    'og:image':image,'og:image:width':1200,'og:image:height':630,'og:image:type':'image/jpeg','og:image:alt':title,
    'twitter:card':'summary_large_image','twitter:image':image,'twitter:title':title,'twitter:description':description
  };
  if(event)tags.description=description;
  const meta=Object.entries(tags).map(([name,value])=>
    '<meta '+(name.startsWith('og:')?'property':'name')+'="'+name+'" content="'+escape(value)+'">').join('\n');
  return html.replace(/<title>.*?<\/title>/,()=>'<title>'+escape(title)+'</title>\n'+meta);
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
