import {usesGroupPhoto,usesFourPortraits} from '../sheet-values.mjs';
import {siteArtwork,bundledBanner,bundledOpenGraph} from '../web-template.mjs';
import {readBundle,planBundle} from './template-bundle.mjs';
import {validateHtml} from './html-posters.mjs';
import {readFile,mkdir,writeFile,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {templateDirectory as root} from '../card-data-paths.mjs';
import {randomUUID} from 'node:crypto';
import {DOMParser,XMLSerializer} from '@xmldom/xmldom';
import sharp from 'sharp';
import catalog from '../assets/poster-templates/catalog.json' with {type:'json'};

export const sizes={qtickets:[640,379],post:[1080,1350],story:[1080,1920]};
const norm=s=>s.trim().replace(/\s+/g,' ').toLocaleLowerCase('ru');
const allowed=new Set('svg g defs title desc path rect circle ellipse line polyline polygon text tspan use image clipPath mask pattern linearGradient radialGradient stop symbol'.split(' '));
const fields=new Set(['name','description','time','date']);
function inspect(svg,format,values){
  if(typeof svg!=='string'||Buffer.byteLength(svg)>2_000_000||/<!DOCTYPE|<!ENTITY|<\?(?!xml\s)/i.test(svg))throw Error(format+': нужен SVG до 2 МБ.');
  const doc=new DOMParser({onError(){throw Error(format+': ошибка XML.');}}).parseFromString(svg,'image/svg+xml');
  const top=doc.documentElement;
  const [w,h]=sizes[format];
  if(top.tagName!=='svg'||top.namespaceURI!=='http://www.w3.org/2000/svg'||top.getAttribute('viewBox')?.trim().split(/[ ,]+/).map(Number).join(' ')!=='0 0 '+w+' '+h)throw Error(format+': нужен viewBox="0 0 '+w+' '+h+'".');
  top.setAttribute('width',String(w));top.setAttribute('height',String(h));
  let hasName=false;
  for(const node of Array.from(doc.getElementsByTagName('*'))){
    if(!allowed.has(node.tagName)||node.namespaceURI!==top.namespaceURI)throw Error(format+': неподдерживаемый элемент '+node.tagName);
    for(const a of Array.from(node.attributes)){
      const v=a.value;
      if(/^on/i.test(a.localName)||a.name==='xml:base'||/[\\@]/.test(v)||/url\s*\(\s*(?!#[\w.-]+\))/i.test(v))throw Error(format+': используйте локальную векторную графику.');
      if(a.localName==='href'&&!/^#[\w.-]+$/.test(v)&&!(node.tagName==='image'&&(v==='{{PHOTO}}'||/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=\s]+$/.test(v))))throw Error(format+': внешние изображения и ссылки не поддерживаются.');
    }
    if(node.tagName==='tspan'||node.tagName==='text'){
      for(const child of Array.from(node.childNodes)){
        if(child.nodeType!==3)continue;
        child.data=child.data.replace(/\{\{(\w+)\}\}/g,(token,key)=>{
          if(!fields.has(key))throw Error(format+': неизвестное поле '+token);
          if(key==='name')hasName=true;
          return values?String(values[key]??''):token;
        });
      }
    }
  }
  if(!hasName)throw Error(format+': поместите {{name}} в текстовый слой.');
  return new XMLSerializer().serializeToString(doc);
}
async function overrides(){
  try{return JSON.parse(await readFile(join(root(),'index.json'),'utf8'));}
  catch(e){if(e.code==='ENOENT')return [];throw e;}
}
export async function listTemplates(){
  const entries=Object.keys(catalog).map(type=>({type,variant:'Основной',key:type,siteLayout:type}));
  for(const entry of await overrides()){
    const i=entries.findIndex(e=>norm(e.key)===norm(entry.key));
    if(i===-1)entries.push(entry);else entries[i]={...entries[i],...entry};
  }
  return entries.filter(e=>!e.deleted).map(e=>({...e,builtin:Object.hasOwn(catalog,e.key)}));
}
export async function listTemplatesWithPhotoFormats(){
  const entries=await listTemplates();
  return Promise.all(entries.map(async entry=>{
    const custom=entry.id?JSON.parse(await readFile(join(root(),entry.id+'.json'),'utf8')):null;
    const photoFormats=[];
    const formats=Object.keys(sizes).filter(f=>!custom||custom[f]);
    const applications=formats.map(key=>({key,label:{qtickets:'Qtickets',post:'Пост',story:'Сторис'}[key],size:sizes[key]}));
    for(const app of custom?.extra||[])applications.push({key:app.key,label:app.label,size:app.size});
    for(const {key:format} of applications){
      const source=custom?(custom[format]??custom.extra?.find(a=>a.key===format)?.html):await builtinHtml(entry,format);
      if(source.includes('{{PHOTO}}'))photoFormats.push(format);
    }
    const hasBanner=!!(custom?.web?.banner||bundledBanner(entry.key)||bundledBanner(entry.siteLayout));
    const hasOpenGraph=!!(custom?.web?.opengraph||bundledOpenGraph(entry.key)||bundledOpenGraph(entry.siteLayout));
    return {...entry,applications,photoFormats,hasBanner,hasOpenGraph,groupPhoto:usesGroupPhoto(custom?.web?.site?.html),portraitSlots:usesFourPortraits(custom?.web?.site?.html)?4:undefined};
  }));
}
export async function saveTemplate({type,variant,mode,files,textLayout,engine}){
  if(textLayout&&!Object.hasOwn(catalog,textLayout))throw Error('Выберите встроенный образец текста.');
  if(!['new','add','replace'].includes(mode))throw Error('Выберите действие.');
  for(const s of [type,variant])if(typeof s!=='string'||!s.trim()||s.length>80||/[·\x00-\x1f]/.test(s))throw Error('Введите название без разделителя «·», до 80 символов.');
  const entries=await listTemplates();
  const current=entries.find(e=>norm(e.type)===norm(type));
  if((mode==='new')===Boolean(current))throw Error(current?'Такой тип уже существует.':'Тип отсутствует в каталоге.');
  type=current?.type||type.trim();
  variant=mode==='new'?'Основной':variant.trim();
  const key=norm(variant)==='основной'?type:type+' · '+variant;
  const old=entries.find(e=>norm(e.key)===norm(key));
  if((mode==='replace')!==Boolean(old))throw Error(old?'Вариант уже существует. Выберите замену.':'Вариант для замены отсутствует.');
  const set={textLayout:textLayout||null,engine:engine==='html'?'html':'svg'};
  for(const f of Object.keys(sizes)){
    if(set.engine==='html'){
      validateHtml(files?.[f]);set[f]=files[f];continue;
    }
    set[f]=inspect(files?.[f],f);
    await sharp(Buffer.from(set[f].replaceAll('{{PHOTO}}',''))).png().toBuffer();
  }
  const dir=root(),id=randomUUID(),entry={type,variant,key:old?.key||key,id,siteLayout:old?.siteLayout||null};
  await mkdir(dir,{recursive:true});
  const index=(await overrides()).filter(e=>norm(e.key)!==norm(key));
  const temp=join(dir,id+'.tmp');
  try{
    await writeFile(join(dir,id+'.json'),JSON.stringify(set));
    await writeFile(temp,JSON.stringify([...index,entry]));
    await rename(temp,join(dir,'index.json'));
  }finally{await rm(temp,{force:true});}
  return entry;
}
export async function customSet(key){
  const item=(await listTemplates()).find(e=>norm(e.key)===norm(key));
  if(!item)throw Error('Выберите шаблон в панели или укажите его название в таблице.');
  return item.id?JSON.parse(await readFile(join(root(),item.id+'.json'),'utf8')):null;
}
export const fillCustom=(set,format,values)=>inspect(set[format],format,values);

async function builtinHtml(entry,format){
  return readFile(new URL('../assets/poster-templates/'+catalog[entry.key].dir+'/'+format+'.html',import.meta.url),'utf8');
}
export async function manageTemplate(input,syncName){
  const entries=await listTemplates();
  const entry=entries.find(e=>e.key===input.key);
  const {action}=input;
  if(!['create','rename','delete','application','bundle'].includes(action))throw Error('Неизвестная операция.');
  const creating=action==='create'||(action==='bundle'&&!input.key);
  if(!creating&&!entry)throw Error('Шаблон изменился. Обновите список.');
  const key=creating||action==='rename'?String(input.name||'').trim():entry.key;
  if(!key||key.length>100||/[\x00-\x1f]/.test(key))throw Error('Введите название до 100 символов.');
  if(entries.some(e=>e!==entry&&norm(e.key)===norm(key))||(action==='create'&&entries.some(e=>norm(e.key)===norm(key))))throw Error('Такое название уже используется.');
  const dir=root(),id=randomUUID(),index=await overrides();
  await mkdir(dir,{recursive:true});
  const next=index.filter(e=>norm(e.key)!==norm(key)&&(!entry||norm(e.key)!==norm(entry.key)));
  const original=entry&&Object.keys(catalog).find(n=>norm(n)===norm(entry.key));
  if(original&&(action==='delete'||norm(key)!==norm(entry.key)))next.push({key:original,deleted:true});
  if(action!=='delete'){
    let set={engine:'html'};
    if(entry?.id)set=JSON.parse(await readFile(join(dir,entry.id+'.json'),'utf8'));
    else if(entry)for(const f of Object.keys(sizes))set[f]=await builtinHtml(entry,f);
    if(action==='application'||action==='create'){
      validateHtml(input.html);
      if(input.format==='extra'){
        const label=String(input.label||'').trim(),size=input.size;
        if(!label||label.length>60||!Array.isArray(size)||size.length!==2||!size.every(v=>Number.isInteger(v)&&v>=1&&v<=2400))throw Error('Введите название и размеры от 1 до 2400 пикселей.');
        if(['пост','сторис','qtickets',...(set.extra||[]).map(a=>a.label)].some(n=>norm(n)===norm(label)))throw Error('Такой вариант уже есть.');
        set.extra=[...(set.extra||[]),{key:'extra-'+randomUUID(),label,size,html:input.html}];
      }else if(set.extra?.some(app=>app.key===input.format)){
        set.extra=set.extra.map(app=>app.key===input.format?{...app,html:input.html}:app);
      }else{
        if(!Object.hasOwn(sizes,input.format))throw Error('Выберите формат.');
        set[input.format]=input.html;
        set.htmlFormats=[...new Set([...(set.htmlFormats||[]),input.format])];
      }
    }
    if(action==='bundle'){
      const variants=await readBundle(input.archive);
      const plan=planBundle(variants,set.extra||[],input.choices,set.web);
      const revision=entry?.id|| (entry?'builtin':'new');
      function replaces(format){
        if(format==='site')return !!(entry?.siteLayout||set.web?.site);
        if(format==='important')return !!entry;
        if(format==='opengraph')return !!(entry&&(set.web?.opengraph||bundledOpenGraph(key)||bundledOpenGraph(entry.siteLayout)));
        if(format==='banner')return !!(entry&&(set.web?.banner||bundledBanner(key)||bundledBanner(entry.siteLayout)));
        return !!(set[format]||set.extra?.some(a=>a.key===format));
      }
      const report=plan.map(p=>({...p,replace:replaces(p.key)}));
      if(!input.apply)return {key,revision,plan:report};
      if(input.revision!==revision)throw Error('Шаблон изменился. Откройте ZIP ещё раз.');
      for(const [i,p] of plan.entries()){
        const v=variants[i];
        if(!p.key)throw Error('Выберите назначение для '+p.label);
        if(['site','important','banner','opengraph'].includes(p.key)){
          const layout={html:v.html,canvas:v.canvas,size:v.size,iconOnly:v.iconOnly};
          set.web={...set.web,[p.key]:p.key==='site'?siteArtwork(layout):layout};
        }else if(p.key==='new'||set.extra?.some(a=>a.key===p.key)){
          const existing=set.extra?.find(a=>a.key===p.key);
          const label=existing?.label||p.label;
          if(!existing&&set.extra?.some(a=>norm(a.label)===norm(label)))throw Error('Повторяется название формата: '+label);
          const app={key:existing?.key||'extra-'+randomUUID(),label,size:v.canvas,html:v.html};
          set.extra=[...(set.extra||[]).filter(a=>a.key!==app.key),app];
        }else{
          set[p.key]=v.html;
          set.bundleFormats=[...new Set([...(set.bundleFormats||[]),p.key])];
          set.htmlFormats=[...new Set([...(set.htmlFormats||[]),p.key])];
        }
      }
    }
    if(action==='rename'&&!set.web?.opengraph&&bundledOpenGraph(entry.key)){
      set.web={...set.web,opengraph:bundledOpenGraph(entry.key)};
    }
    if(action==='rename'&&!set.web?.banner&&bundledBanner(entry.key)){
      set.web={...set.web,banner:bundledBanner(entry.key)};
    }
    await writeFile(join(dir,id+'.json'),JSON.stringify(set));
    next.push({key,type:key,variant:'Основной',id,webFormats:Object.keys(set.web||{}),siteLayout:entry?.siteLayout||null});
  }
  const temp=join(dir,id+'.tmp');
  try{
    await writeFile(temp,JSON.stringify(next));
    if(action==='rename'&&entry.key!==key)await syncName(entry.key,key);
    await rename(temp,join(dir,'index.json'));
  }finally{await rm(temp,{force:true});}
  return {key};
}
