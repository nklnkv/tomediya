import {posterPixels} from './poster-pixels.mjs';
import {authorization} from './image-providers.mjs';

import {customSet,fillCustom,sizes} from './template-library.mjs';
import {posterParticipants,usesGroupPhoto,portraitSlots,sessionPosterRow,formatPosterTimes} from '../sheet-values.mjs';
import {readFile,mkdir,access,writeFile,rename,rm} from 'node:fs/promises';
import {join,basename} from 'node:path';

import {bindHtml,withoutSchedule,documentHtml,launchRenderer,capture,headline} from './html-posters.mjs';
import catalog from '../assets/poster-templates/catalog.json' with {type:'json'};
import {normalizeName,checkLineup} from './model.mjs';
import {participantKey} from './schedule-db.mjs';
import {loadSheet} from './sources.mjs';

const assets=new URL('../assets/poster-templates/',import.meta.url);
import {posterOutputDirectory as output} from '../card-data-paths.mjs';
export function posterFormats(scope){
  if(scope==='qtickets'||scope==='session-qtickets')return ['qtickets'];
  if(scope==='session')return ['post','story'];
  throw Error('Обновите панель и выберите формат афиши.');
}

const normalized=s=>s.trim().replace(/\s+/g,' ').toLocaleLowerCase('ru');

export async function renderVariant(template,format,event,custom=undefined){
  if(custom===undefined)custom=await customSet(template);
  const extra=custom?.extra?.find(app=>app.key===format);
  const size=extra?.size||sizes[format];
  const layout=custom?custom.textLayout:normalized(template);
  const spec=!extra&&Object.hasOwn(catalog,layout)?catalog[layout]:null;
  if((!spec&&!custom)||!size)throw Error('Шаблон или формат отсутствует в каталоге.');
  const source=spec?await readFile(new URL(spec.dir+'/'+format+'.html',assets),'utf8'):null;
  // The catalog shows the original sample copy from each exported Figma frame.
  if(!event&&!custom)return documentHtml(format==='qtickets'?withoutSchedule(source):source,...size);
  event??={name:template,date:'12.12.2026',time:'19:00',caption:'Стендап в Томедии'};
  const dateParts=/^(\d\d)\.(\d\d)\.(\d{4})$/.exec(event.date);
  const date=dateParts?new Intl.DateTimeFormat('ru',{day:'numeric',month:'long',timeZone:'UTC'}).format(new Date(Date.UTC(+dateParts[3],+dateParts[2]-1,+dateParts[1]))):event.date;
  const multipleTimes=event.posterTimes?.length>1;
  const fields={name:event.name,description:event.caption||'',date,time:formatPosterTimes(event.posterTimes)||event.time};
  if(format==='qtickets'){fields.date='';fields.time='';}
  let body;
  if(!custom)body=bindHtml(source,fields);
  else{
    const inherited=!custom.bundleFormats?.includes(format)&&custom.textLayout&&source?headline(source):null;
    if(extra||custom.engine==='html'||custom.htmlFormats?.includes(format))body=bindHtml(extra?.html||custom[format],fields,inherited);
    else{
      const artwork=fillCustom(custom,format,inherited?{...fields,name:'',description:''}:fields);
      body='<main class="poster" style="width:'+sizes[format][0]+'px;height:'+sizes[format][1]+'px">'+artwork+(inherited?bindHtml(inherited,fields):'')+'</main>';
    }
  }
  if(format==='qtickets')body=withoutSchedule(body);
  else if(multipleTimes)body+='<style>.schedule>[data-field="time"]{min-width:0;max-width:100%;line-height:1.15!important}</style>';
  return documentHtml(body,...size);
}

export async function posterDocument(row,template,format){
  const custom=await customSet(template);
  const extra=custom?.extra?.find(app=>app.key===format);
  if(!extra&&(!Object.hasOwn(sizes,format)||(custom&&!custom[format])))throw Error('Формат отсутствует в шаблоне.');
  const html=await renderVariant(template,format,row,custom);
  return {html,size:extra?.size||sizes[format],participants:posterParticipants(row.participants,custom?.textLayout||template,portraitSlots(html))};
}
export async function preparePosterJob(input,id){
  const {photoProvider='provod'}=input;
  // Validate before replacing a previous uncertain job. Never store the key with the job.
  if(input.photoOnly)authorization(photoProvider);
  let formats=posterFormats(input.scope);
  const {rows}=await loadSheet();
  const session=rows.find(r=>r.row===input.row&&normalizeName(r.name)===normalizeName(input.title)&&r.date===input.date&&r.time===input.time);
  if(!session)throw Error('Сеанс изменился. Обновите панель.');
  const row=sessionPosterRow(session,rows);
  checkLineup(row);
  const template=input.template||row.template;
  const custom=await customSet(template);
  if(input.refreshPhoto===true&&input.scope==='session'&&normalizeName(row.name)==='лучший стендап')formats.unshift('qtickets');
  if(custom){
    formats=formats.filter(f=>custom[f]);
    if(input.scope==='session')formats.push(...(custom.extra||[]).map(a=>a.key));
  }
  if(!formats.length)throw Error('У шаблона нет вариантов для этой сборки.');
  const labels=Object.fromEntries((custom?.extra||[]).map(a=>[a.key,a.label]));
  const variants=await Promise.all(formats.map(f=>renderVariant(template,f,row,custom)));
  const needsPhoto=variants.some(s=>s.includes('{{PHOTO}}'));
  const refreshPhoto=input.refreshPhoto===true;
  if(refreshPhoto&&!needsPhoto)throw Error('В выбранном шаблоне нет сменной фотографии.');
  if(!input.photoOnly&&!input.exportOnly)throw Error('Выберите обновление фото или выгрузку на Диск.');
  if(input.photoOnly&&!refreshPhoto)throw Error('Подтвердите обновление фото.');
  const counts=new Set(variants.map(portraitSlots).filter(Boolean));
  if(counts.size>1||counts.has(6)&&variants.some(html=>html.includes('{{PHOTO}}')&&!portraitSlots(html)))
    throw Error('У форматов афиши разное число портретов. Проверьте комплект шаблонов.');
  const [slots]=counts;
  const participants=posterParticipants(row.participants,custom?.textLayout||template,slots);
  if(slots && (participants.length!==slots || new Set(participants.map(slots===6?participantKey:normalizeName)).size!==slots))
    throw Error(slots===6?'Выберите шесть разных комиков для шести слотов афиши.':'Выберите четырёх разных комиков для четырёх слотов афиши.');
  return {id,groupPhoto:variants.some(usesGroupPhoto),streamExport:true,separateKey:row.separateKey,row,template,sessionId:row.row,name:row.name,date:row.date,time:row.time,photoTimes:row.photoTimes,photoSource:row.photoSource,
    scope:input.scope,formats,labels,photoProvider:input.photoOnly?photoProvider:undefined,photoOnly:input.photoOnly===true,exportOnly:input.exportOnly===true,needsPhoto,refreshPhoto,participants};
}

export async function finishPosterJob(job,progress,{root=output,launch=launchRenderer,render=capture}={}){
  const final=join(root,job.id),stage=join(root,'.job-'+job.id);
  if(await access(final).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;}))return;
  const photo=job.needsPhoto?await readFile(join(stage,'photo.png')):null;
  let browser;
  try{
    for(const [i,format] of job.formats.entries()){
      const file=join(stage,format+'.png');
      if(!await access(file).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;})){
        const html=await readFile(join(stage,format+'.html'),'utf8');
        const full=photo?html.replaceAll('photo.png','data:image/png;base64,'+photo.toString('base64')):html;
        browser??=await launch();
        const layout=job.dimensions[format];
        const target=posterPixels[format]||layout;
        const png=await render(browser,full,layout,target[0]/layout[0]);
        await writeFile(file+'.tmp',png);
        await rename(file+'.tmp',file);
      }
      await progress(i+1);
    }
    await rename(stage,final);
  }finally{await browser?.close();}
}
export function posterFile(id,file){
  if(!/^[a-f0-9-]{36}$/.test(id)||basename(file)!==file||!(/^(site|qtickets|post|story|extra-[a-f0-9-]{36})\.(svg|html|png)$|^photo\.png$/).test(file))throw Error('Файл не найден.');
  return join(output,id,file);
}
