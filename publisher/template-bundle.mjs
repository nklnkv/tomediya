import {fromBufferPromise} from 'yauzl';
import {parseFragment} from 'parse5';
import {validateHtml} from './html-posters.mjs';

const sameSize=(a,b)=>a[0]===b[0]&&a[1]===b[1];
const validSize=s=>Array.isArray(s)&&s.length===2&&s.every(n=>Number.isInteger(n)&&n>0&&n<=2400);
const names={qtickets:'Qtickets',post:'Пост',story:'Сторис',site:'Блок сайта',important:'Важное мероприятие',banner:'Баннер мероприятия',opengraph:'Open Graph'};
const standard={qtickets:[640,379],post:[1080,1350],story:[1080,1920],site:[375,210],important:[140,174],banner:[344,115],opengraph:[1200,630]};
export async function readBundle(base64){
  if(typeof base64!=='string'||base64.length>24_000_000)throw Error('Выберите ZIP до 18 МБ.');
  const zip=await fromBufferPromise(Buffer.from(base64,'base64'),{lazyEntries:true});
  const files=new Map();let total=0;
  try{
    if(zip.entryCount>65)throw Error('Слишком много файлов в ZIP.');
    for await(const entry of zip.eachEntry()){
      const path=entry.fileName;
      if(!/^(?:manifest\.json|[^/\\:]+\.html)$/i.test(path)||files.has(path))throw Error('Неожиданный или повторяющийся файл: '+path);
      const limit=path==='manifest.json'?65000:2_000_000;
      if(entry.uncompressedSize>limit||(total+=entry.uncompressedSize)>24_000_000)throw Error('Превышен размер распакованного комплекта.');
      const chunks=[];let received=0;
      for await(const chunk of await zip.openReadStreamPromise(entry)){
        received+=chunk.length;if(received>entry.uncompressedSize)throw Error('Неверный размер файла.');
        chunks.push(chunk);
      }
      files.set(path,Buffer.concat(chunks).toString('utf8'));
    }
  }finally{zip.close();}
  if(!files.has('manifest.json'))throw Error('В ZIP нет manifest.json. Экспортируйте комплект плагином Томедии.');
  const m=JSON.parse(files.get('manifest.json'));files.delete('manifest.json');
  if(m.version!==1||!Array.isArray(m.variants)||!m.variants.length)throw Error('Неизвестный или пустой комплект.');
  const variants=m.variants.map(v=>{
    const html=files.get(v.file);files.delete(v.file);
    if(!html||!validSize(v.size)||!validSize(v.canvas)||typeof v.label!=='string'||!v.label.trim()||v.label.length>160)throw Error('Некорректное описание макета.');
    const main=parseFragment(html).childNodes.find(n=>n.tagName==='main');
    const style=main?.attrs.find(a=>a.name==='style')?.value||'';
    const measured=['width','height'].map(k=>Number(new RegExp('(?:^|;)\\s*'+k+':\\s*(\\d+)px(?:;|$)','i').exec(style)?.[1]));
    if(!sameSize(v.canvas,measured)||(!v.iconOnly&&!sameSize(v.canvas,v.size)))throw Error(v.label+': размеры HTML не совпадают с описью.');
    return {file:v.file,label:v.label.trim(),size:v.size,canvas:v.canvas,format:v.format,iconOnly:v.iconOnly===true,html};
  });
  if(files.size)throw Error('В ZIP есть файлы, отсутствующие в описи.');
  return variants;
}
export function planBundle(variants,extra,choices={},web={}){
  const formats=Object.entries(standard).map(([key,size])=>({key,label:names[key],size:web[key]?.size||size}));
  formats.push(...extra.map(({key,label,size})=>({key,label,size})));
  const assigned=new Set();
  return variants.map(v=>{
    const explicit=formats.find(f=>f.key===v.format);
    const candidates=explicit?[explicit]:formats.filter(f=>sameSize(f.size,v.size));
    const key=choices[v.file]??(explicit?.key||(candidates.length===1?candidates[0].key:candidates.length?'':'new'));
    if(key!=='new'&&key&&!candidates.some(f=>f.key===key))throw Error('Неверное назначение: '+v.label);
    if(key&&key!=='new'){
      if(assigned.has(key))throw Error('Два макета для одного формата: '+key);
      assigned.add(key);
      if(['post','story','qtickets','banner','opengraph'].includes(key)&&!sameSize(v.canvas,standard[key]))throw Error(v.label+': ожидается '+standard[key].join(' × '));
    }
    if(v.iconOnly&&key!=='important')throw Error('Слой icon предназначен для важного мероприятия.');
    validateHtml(v.html,{requireName:!!key&&!['important','banner'].includes(key)});
    return {file:v.file,label:v.label,size:v.size,key,candidates:candidates.map(({key,label})=>({key,label}))};
  });
}
