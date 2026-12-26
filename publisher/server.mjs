import {previewDocument} from './html-posters.mjs';
import {sendPanelAsset} from './panel-assets.mjs';
import {portraitPreview,withPhotoVersion,warmCatalog} from './portrait-previews.mjs';
import {upgradePodkatyArtwork} from './bundled/podkaty/upgrade.mjs';
import {installBundledTemplates} from './bundled/install.mjs';
import {stagingQticketsRead} from '../qtickets.mjs';
import {webDocument,webPolicy,siteArtwork,bundledBanner,bundledOpenGraph} from '../web-template.mjs';
import http from 'node:http';
import sharp from 'sharp';
import {openAccess} from './access.mjs';
import {accountGate} from './account-http.mjs';
import {assistantPath,authorizeAssistant} from './assistant-api.mjs';
import {checkProvodKey} from './provod.mjs';
import {checkAitunnelKey} from './image-providers.mjs';
import {customSet,listTemplates,listTemplatesWithPhotoFormats,manageTemplate,saveTemplate} from './template-library.mjs';
import {planAddition,appendShows,schedule} from './add-shows.mjs';
import {pricePreview} from './price-modifiers.mjs';
import {calendarStatus,setCalendarFeed} from './calendar-ical.mjs';
import {analyzeBatch,beginReview,commitReview} from './calendar-import.mjs';
import {callback,connect,connected,panelOrigin} from './drive.mjs';
import {posterFile,renderVariant} from './render-posters.mjs';
import {createVkAdsReport} from './vk-ads.mjs';
import {createVkAdsHandler} from './vk-ads-access.mjs';
import {createCommandHandler,commandPath} from './vk-command-http.mjs';
import {createManager} from './vk-manager.mjs';
import {readerOrigin} from './vk-reader.mjs';
import {commandVerifier,accountBinding} from './vk-command-binding.mjs';
import {openPosterQueue} from './poster-queue.mjs';
import {backupBeforeProfiles,backupSchedule} from './schedule-backup.mjs';
import {importantOrder,saveImportantOrder,displayParticipant,initializeSchedule,editSchedule,editorData,renameTemplate,isEventDraft,deleteEventDraft,deactivateSession,deleteUnpublishedSession} from './schedule-db.mjs';
import {posterThumbnail} from './poster-thumbnail.mjs';
import {photoVersion,previewFont,previewWebp} from './poster-preview.mjs';
import {livePoster,eventPosterInput,templatePortraits} from './live-posters.mjs';
import {weekAssets} from './week-assets.mjs';
import {portraitSlots} from '../sheet-values.mjs';
import {prepareSource} from './photo-source.mjs';
import {initializeComedians,listProfiles,saveProfile,listComedians,readComedian,addComedian,replacePortrait} from './comedians.mjs';

import {beginPoster,pluginRequest} from './figma-jobs.mjs';
import {mkdir,readFile} from 'node:fs/promises';
import {basename,extname,join} from 'node:path';
import {portraitDirectory,posterPhotoDirectory,publisherStateDirectory} from '../card-data-paths.mjs';
import {preview,unpublishedSessions,groupKey,normalizeName,digest} from './model.mjs';
import {savedCovers,attachCovers} from './session-covers.mjs';
import {importEventDescription,importQticketsShows,bindingCandidates,bindingPlan,saveBinding} from './schedule-db.mjs';
import {eventDifferences,publicDifference} from './event-differences.mjs';
import {publishOne,reconcile,syncIds} from './publish.mjs';
import {writeIds} from './sheet-ids.mjs';
import {loadSheet,current,readJSON,saveJSON,qticketsPosterData,posterData,imageData,qt,dataDir,saveSheetResult,findAttempts} from './sources.mjs';

const port=Number(process.env.PUBLISHER_PORT||3010);
// Finish the snapshot on persistent storage before opening accounts, migrating
// the schedule or accepting requests. A failure must stop the release.
if(!process.env.COMEDIANS_DIR && !panelOrigin.startsWith('https://'))await mkdir(portraitDirectory(),{recursive:true});
const snapshot=await backupBeforeProfiles();
if(snapshot)console.log('Сохранена копия расписания и портретов:',snapshot);
const access=panelOrigin.startsWith('https://')?openAccess():null;
const gate=access&&accountGate(access,panelOrigin);
const checkVkAds=panelOrigin===readerOrigin && access
  ?createVkAdsHandler({access,origin:panelOrigin,report:createVkAdsReport({stateDir:publisherStateDirectory,accountHash:accountBinding})}):null;
const manageVkAds=checkVkAds&&createCommandHandler({access,stateDir:publisherStateDirectory,origin:panelOrigin,
  publicKey:commandVerifier,execute:createManager({access,stateDir:publisherStateDirectory,accountHash:accountBinding})});
const origins=new Set(['http://127.0.0.1:'+port,'http://localhost:'+port]);
let catalogWrites=Promise.resolve();
function catalogWrite(action){
  const next=catalogWrites.then(action);
  catalogWrites=next.catch(()=>{});
  return next;
}
const limit=15*1024*1024;
let busy=false;
const rendering=new Map(); // Only exports hold the panel write lock.
initializeSchedule();
await initializeComedians();
await installBundledTemplates();
if(panelOrigin==='https://panel.stage.tomediya.ru'){
  await installBundledTemplates({restoreFourComedians:true});
  const {importPodkaty}=await import('./staging/import-podkaty.mjs');
  await importPodkaty();
}
await upgradePodkatyArtwork();
const backup=()=>{try{backupSchedule();}catch(e){console.error('Резервная копия расписания:',e.message);}};
backup();setInterval(backup,3600000).unref();
const posterQueue=await openPosterQueue();
const recoverPosters=()=>posterQueue.recover().catch(e=>console.error('Восстановление афиш:',e.message));
async function jsonBody(req,maxBytes=limit){
  let size=0,parts=[];
  for await(const chunk of req){size+=chunk.length;if(size>maxBytes)throw Error('Слишком большой файл.');parts.push(chunk);}
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
const io={sheet:loadSheet,events:current,poster:async(link,group)=>group.records.some(r=>r.template?.trim())?qticketsPosterData(await livePoster(eventPosterInput(group),true)):posterData(link),history:()=>readJSON('journal.json',{}),save:h=>saveJSON('journal.json',h),create:data=>qt('events',{data,select:['id','url','shows.id','shows.start_date','shows.is_active']})};
const types={'.js':'text/javascript','.css':'text/css','.html':'text/html','.woff2':'font/woff2','.woff':'font/woff','.svg':'image/svg+xml'};
Object.assign(io,{planAddition,appendShows,schedule,writeIds});
io.findCreated=async externalId=>{
  const query={where:[{column:'external_id',value:externalId},{column:'deleted_at',operator:'null'}],select:['id','external_id'],perPage:2};
  const result=await qt('events?payload='+encodeURIComponent(JSON.stringify(query)));
  if(!Array.isArray(result.data)||result.paging?.total!==result.data.length||result.data.length>1||
    result.data.some(e=>!e.id||e.external_id!==externalId))throw Error('Qtickets не подтвердил идентификатор отправки.');
  return result.data[0];
};
const server=http.createServer(async(req,res)=>{
  const origin=req.headers.host===new URL(panelOrigin).host?panelOrigin:'http://'+req.headers.host;
  const endpoint=(req.url||'/').split('?')[0];
  function json(status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
  if(origin!==panelOrigin&&!origins.has(origin))return json(403,{error:'Недопустимый адрес.'});
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Robots-Tag','noindex');
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'");
  try{
    if((gate&&origin!==panelOrigin)||(!gate&&req.headers['x-forwarded-proto']==='https'))return json(403,{error:'Проверьте HTTPS-адрес панели.'});
    if(checkVkAds&&endpoint==='/api/vk-ads/check')return await checkVkAds(req,res);
    if(manageVkAds&&endpoint===commandPath)return await manageVkAds(req,res);
    // Machine requests have one signed entry point. No session cookie is issued
    // or accepted there. Reuse the same validators, locks and jobs as the UI.
    const assistant=endpoint===assistantPath?await authorizeAssistant(req,res,access,origin,json):null;
    if(endpoint===assistantPath&&!assistant)return;
    const path=assistant?.path??endpoint;
    const {method,url}=assistant??req;
    const member=assistant?{name:assistant.actor}:gate?await gate(req,res,path):null;
    if(gate&&!member)return;
    if(assistant&&path==='/api/assistant-status'){
      const {scopes,expiresAt}=assistant.grant;
      return json(200,{ok:true,scopes,expiresAt});
    }
    if(assistant&&path==='/api/schedule'){
      const {rows,at}=await loadSheet();
      const displayName=displayParticipant();
      return json(200,{at,rows:rows.map(r=>({
        id:r.row,key:groupKey(r),name:r.name,date:r.date,time:r.time,template:r.template,
        important:r.important,participants:r.participants.map(displayName),eventId:r.eventId,showId:r.showId
      }))});
    }
    if(method==='GET'&&path==='/figma-template-plugin.zip'){
      const bytes=await readFile(new URL('../tools/figma-html-export.zip',import.meta.url));
      res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="tomediya-figma-plugin.zip"'});
      return res.end(bytes);
    }
    function sendPreviewAsset(type,{bytes,version}){
      const current=new URL(url,origin).searchParams.get('v')===version;
      const cache=current?'private, max-age=86400, immutable':'private, no-store';
      res.writeHead(200,{'Content-Type':type,'Cache-Control':cache,Vary:'Cookie','Content-Length':bytes.length});
      res.end(bytes);
    }
    if(method==='GET'&&path==='/MartianGrotesk.ttf')return sendPreviewAsset('font/ttf',previewFont);
    if(method==='GET'&&(path==='/event-cards/'||/^\/event-cards\/[a-z0-9-]+\.(?:png|svg|css|js)$/.test(path))){
      const file='../public'+(path==='/event-cards/'?path+'index.html':path);
      const bytes=await readFile(new URL(file,import.meta.url));
      if(path==='/event-cards/')res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-ancestors 'self'; base-uri 'none'");
      res.writeHead(200,{'Content-Type':types[extname(file)]||'image/png'});
      return res.end(bytes);
    }
    if(method==='GET'&&path==='/api/schedule-record'){
      const data=editorData(Number(new URL(url,origin).searchParams.get('id')));
      data.record.participants=data.record.participants.map(displayParticipant());
      return json(200,data);
    }
    if(method==='GET'&&path==='/api/templates')return json(200,await listTemplatesWithPhotoFormats());
    if(method==='GET'&&path==='/api/poster-jobs')return json(200,posterQueue.statuses());
    if(method==='GET'&&path==='/api/web-template'){
      const params=new URL(url,origin).searchParams;
      const key=params.get('key'),format=params.get('format');
      let layout=['site','important','banner'].includes(format)&&(await customSet(key))?.web?.[format];
      if(!layout&&format==='banner'){
        layout=bundledBanner(key)??bundledBanner((await listTemplates()).find(t=>t.key===key)?.siteLayout);
      }
      if(!layout)return json(404,{error:'Макет отсутствует.'});
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':webPolicy,'Cache-Control':'no-store'});
      let photo='/event-cards/comedian.png';
      if(portraitSlots(layout.html)){
        const framed=await templatePortraits(key,layout.html);
        layout={...layout,html:framed.html};
        photo=framed.photo;
      }
      else if(format==='banner'&&layout.html.includes('{{PHOTO}}')){
        const source=await readFile(new URL('../public/event-cards/comedian.png',import.meta.url));
        const thumbnail=await sharp(source).resize({width:688}).webp().toBuffer();
        photo='data:image/webp;base64,'+thumbnail.toString('base64');
      }
      return res.end(webDocument(format==='site'?siteArtwork(layout):layout,null,photo,format));
    }
    if(method==='GET'&&path==='/api/template-preview'){
      const params=new URL(url,origin).searchParams;
      const template=(await listTemplatesWithPhotoFormats()).find(t=>t.key===params.get('key'));
      if(template?.hasOpenGraph && params.get('format')==='opengraph'){
        const layout=(await customSet(template.key))?.web?.opengraph??bundledOpenGraph(template.key)??bundledOpenGraph(template.siteLayout);
        let html=layout.html,photo='/event-cards/comedian.png';
        if(portraitSlots(html))({html,photo}=await templatePortraits(template.key,html));
        return sendPosterHtml(previewDocument(html.replaceAll('{{PHOTO}}',photo)));
      }
      const app=template?.applications.find(a=>a.key===params.get('format'));
      if(!app)throw Error('Вариант отсутствует.');
      let html=await renderVariant(template.key,app.key);
      if(html.includes('{{PHOTO}}')){
        let photo;
        if(portraitSlots(html))({html,photo}=await templatePortraits(template.key,html));
        else{
          const names=await listComedians();
          photo=names.length?'data:image/png;base64,'+(await readComedian(names[0])).toString('base64'):'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';
        }
        html=html.replaceAll('{{PHOTO}}',photo);
      }
      return sendPosterHtml(html);
    }
    function sendPosterHtml(html){
      const fonts=path==='/api/live-poster'?"'self' data:":"data:";
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"sandbox allow-same-origin; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src "+fonts+"; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"});
      res.end(html);
    }
    if(method==='GET'&&path==='/api/poster-thumbnail'){
      const input=Object.fromEntries(new URL(url,origin).searchParams);
      const {etag,bytes}=await posterThumbnail(input,req.headers['if-none-match']);
      res.writeHead(bytes?200:304,{'Content-Type':'image/webp','Cache-Control':'private, no-cache',ETag:etag});
      return res.end(bytes);
    }
    if(method==='GET'&&path==='/api/live-poster'){
      const input=Object.fromEntries(new URL(url,origin).searchParams);
      return sendPosterHtml(await livePoster(input));
    }
    if(method==='GET'&&/^\/preview-photo\/[a-f0-9]{64}\.webp$/.test(path)){
      const file=join(posterPhotoDirectory,basename(path,'.webp')+'.png');
      const version=await photoVersion(file);
      return sendPreviewAsset('image/webp',{version,bytes:await previewWebp(file,version)});
    }
    if(method==='GET'&&/^\/preview-photo\/[a-f0-9]{64}\.png$/.test(path)){
      const bytes=await readFile(join(posterPhotoDirectory,basename(path)));
      res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'private, no-cache'});return res.end(bytes);
    }
    const owner=member?.name??'local';
    if(method==='GET'&&path==='/api/calendar-status')return json(200,await calendarStatus(owner));
    if(method==='GET'&&path==='/api/drive-status')return json(200,{connected:await connected()});
    if(method==='GET'&&path==='/oauth/drive/callback'){
      await callback(new URL(url,panelOrigin).searchParams,req.headers.cookie||'');
      res.writeHead(303,{Location:'/', 'Cache-Control':'no-store'});return res.end();
    }
    const posterMatch=/^\/rendered\/([a-f0-9-]{36})\/((?:[a-z]+|extra-[a-f0-9-]{36})\.(?:png|svg|html))$/.exec(path);
    if(method==='GET'&&posterMatch){
      const file=await readFile(posterFile(posterMatch[1],posterMatch[2]));
      if(posterMatch[2].endsWith('.html'))res.setHeader('Content-Security-Policy',"sandbox; default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src 'self' data:; base-uri 'none'; form-action 'none'");
      res.writeHead(200,{'Content-Type':types[extname(posterMatch[2])]||'image/png'});return res.end(file);
    }
    if(method==='GET'&&path==='/api/comedian-profiles')return json(200,await Promise.all(listProfiles().map(withPhotoVersion)));
    if(method==='GET'&&path==='/api/comedians')return json(200,await listComedians());
    if(method==='GET'&&path.startsWith('/portraits/')){
      const preview=/^\/portraits\/([\da-f-]{36})\/([\da-f]{24})\/(320|800)\.webp$/.exec(path);
      if(preview){
        const result=await portraitPreview(preview[1],Number(preview[3]));
        if(!result)return json(404,{error:'Портрет не найден.'});
        const cache=result.key===preview[2]?'private, max-age=86400, immutable':'private, no-store';
        res.writeHead(200,{'Content-Type':'image/webp','Cache-Control':cache,Vary:'Cookie','Content-Length':result.bytes.length});
        return res.end(result.bytes);
      }
      const image=await readComedian(decodeURIComponent(path.slice(11)));
      res.writeHead(200,{'Content-Type':'image/png'});return res.end(image);
    }
    if(/^\/plugin\/(event|photo|save)$/.test(path)){
      res.setHeader('Access-Control-Allow-Origin','*');
      res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Private-Network','true');
      if(method==='OPTIONS'){res.writeHead(204);return res.end();}
      if(method!=='POST'||!/^Bearer [\w-]{24}$/.test(req.headers.authorization||''))return json(403,{error:'Введите код из панели.'});
      return json(200,await pluginRequest(path.slice(8),req.headers.authorization.slice(7),await jsonBody(req,90*1024*1024)));
    }
    if(method==='GET'&&path==='/api/important-order')return json(200,importantOrder());
    if(method==='GET'&&path==='/api/preview'){
      const [remote,history]=await Promise.all([current().then(events=>({events})).catch(e=>({events:[],error:e.message})),io.history()]);
      const events=remote.events;
      // Reading from chat must never import new sessions as a side effect.
      const skipped=!assistant&&events.length?importQticketsShows(events):[];
      const [sheet,covers]=await Promise.all([loadSheet(),savedCovers()]);
      const now=Date.now();
      const groups=preview(sheet.rows,events,now).map(g=>{
        const {fields,shows,...rest}=attachCovers(g,events,covers);
        const related=sheet.rows.filter(r=>groupKey(r)===g.key);
        const activeRows=g.records.map(record=>sheet.rows.find(row=>row.row===record.row));
        const event=events.find(e=>e.id===g.eventId);
        const differences=eventDifferences(activeRows,event).map(publicDifference);
        const pricing=pricePreview(g,event);
        // A different session may be missing a lineup. A valid row can still be published separately.
        if(!pricing&&g.issues.length&&!remote.error){
          for(const record of g.records){
            if(g.existing.some(show=>show.row===record.row))continue;
            const [single]=preview(related,events,now,record.row);
            record.pricing=pricePreview(single,event);
          }
        }
        const fieldRevisions=Object.fromEntries(Object.keys(activeRows[0]).map(field=>[field,digest(related.map(r=>[r.row,r[field]]))]));
        return {...rest,canDeleteDraft:isEventDraft(related)&&!g.eventId&&!history[g.key]?.eventId&&history[g.key]?.state!=='pending',fieldRevisions,local:activeRows[0],differences,editRevision:digest(related),count:shows.length,idsPending:Boolean(history[g.key]?.idsPending),pending:history[g.key]?.state==='pending',
          pricing,prices:g.donorPrices||shows[0]?.payload?.prices?.map(p=>p.default_price)||[],description:fields?.description,history:history[g.key]};
      });
      const displayName=displayParticipant();
      for(const group of groups){
        for(const record of [...group.records,group.local])record.participants=record.participants.map(displayName);
      }
      const conflicts=bindingCandidates(sheet.rows,events).filter(c=>skipped.some(s=>s.startsWith(c.name+' (Qtickets '+c.id+',')));
      return json(200,{source:sheet.source,at:sheet.at,groups,conflicts,skipped,qticketsError:remote.error,unpublished:remote.error?[]:unpublishedSessions(sheet.rows,events,now)});
    }
    if(method==='POST'&&path.startsWith('/api/')){
      if(!assistant&&(req.headers.origin!==origin||req.headers['content-type']!=='application/json'))return json(403,{error:'Откройте приложение на этом компьютере.'});
      const render=path==='/api/render-posters';
      const input=assistant?.input??await jsonBody(req,(render||path==='/api/template-manage')?32*1024*1024:limit);
      if(access&&!assistant){
        const key=(req.headers.cookie||'').match(/(?:^|;\s*)__Host-publisher=([^;]+)/)?.[1];
        if(!access.identity(key))return json(401,{error:'Сеанс завершён.'});
        const target=String(input.row??input.id??input.key??'').slice(0,100);
        access.log(member.name,path,target,'started');
        res.once('finish',()=>access.log(member.name,path,target,res.statusCode));
      }
      if(stagingQticketsRead && (['/api/publish','/api/publish-session','/api/publish-cover','/api/update-event-field'].includes(path) ||
          (path==='/api/delete-session' && input.showId!==undefined))){
        return json(403,{error:'На стенде доступно только чтение из Qtickets.'});
      }
      if(path==='/api/provod-check')return json(200,await checkProvodKey());
      if(path==='/api/aitunnel-check')return json(200,await checkAitunnelKey());
      if(path==='/api/calendar-feed')return json(200,await setCalendarFeed(owner,input.url));
      if(path==='/api/calendar-review')return json(200,await beginReview(owner,input));
      if(path==='/api/calendar-analyze')return json(200,await analyzeBatch(owner,input));
      if(path==='/api/week-assets'){
        const {bytes,filename}=await weekAssets(input.week,(await loadSheet()).rows);
        res.writeHead(200,{'Content-Type':'application/zip','Cache-Control':'no-store','Content-Disposition':'attachment; filename="'+filename+'"'});
        return res.end(bytes);
      }
      if(busy||(!render&&[...rendering.values()].includes(true)))return json(409,{error:'Дождитесь окончания текущей операции.'});
      const sessionKey=render?JSON.stringify([String(input.title).trim().replace(/\s+/g,' ').toLocaleLowerCase('ru'),input.date,input.time]):null;
      if(render){
        if(rendering.has(sessionKey))return json(409,{error:'Афиша этого сеанса уже готовится.'});
        rendering.set(sessionKey,input.photoOnly!==true||input.exportOnly===true);
      }else busy=true;
      try{
        if(path==='/api/calendar-save')return json(200,await commitReview(owner,input));
        if(path==='/api/important-order')return json(200,saveImportantOrder(input));
        if(path==='/api/binding-review'||path==='/api/binding-save'){
          const events=await current();
          const event=events.find(e=>e.id===input.id);
          const {rows}=await loadSheet();
          if(!event||!bindingCandidates(rows,[event]).some(c=>c.oldId===input.oldId))throw Error('Конфликт уже изменился. Обновите расписание.');
          const [old,shows]=await Promise.all([qt('events/'+input.oldId+'?payload='+encodeURIComponent(JSON.stringify({select:['id','is_active','deleted_at']}))),schedule(input.oldId)]);
          if(old.data?.id!==input.oldId)throw Error('Qtickets не подтвердил прежний ID.');
          return json(200,path==='/api/binding-review'?bindingPlan(rows,event,old.data,shows):saveBinding(input,event,old.data,shows));
        }
        if(path==='/api/update-event-field'||path==='/api/import-event-description'){
          const {rows}=await loadSheet();
          const events=await current();
          const group=preview(rows,events).find(g=>g.key===input.key&&g.eventId===input.eventId);
          if(!group)throw Error('Мероприятие изменилось. Обновите расписание.');
          const active=group.records.map(r=>rows.find(row=>row.row===r.row));
          const event=events.find(e=>e.id===group.eventId);
          const change=eventDifferences(active,event).find(d=>d.token===input.token);
          if(!change)throw Error('Данные изменились. Обновите сравнение.');
          if(path==='/api/import-event-description'){
            if(change.field!=='description')throw Error('Выберите расхождение в описании.');
            return json(200,importEventDescription(input,event));
          }
          const moving=change.field==='start_date';
          if(moving){
            const target=Date.parse(change.data.start_date);
            const shows=await schedule(event.id);
            if(shows.some(s=>'shows/'+s.id!==change.path&&Date.parse(s.start_date)===target))
              throw Error('В Qtickets уже есть другой сеанс на это время.');
          }
          const result=await qt(change.path,{data:change.data,select:moving?['id','start_date']:['id']},'PUT');
          if(String(result.data?.id)!==change.path.split('/')[1])throw Error('Qtickets не подтвердил изменение. Обновите сравнение.');
          if(moving&&Date.parse(result.data.start_date)!==Date.parse(change.data.start_date))
            throw Error('Qtickets не подтвердил новое время сеанса. Обновите сравнение.');
          return json(200,{ok:true});
        }
        if(path==='/api/schedule-save'){
          if(!input.matchEventId)return json(200,editSchedule(input));
          const events=await current();
          const matched=events.find(event=>event.id===input.matchEventId);
          if(!matched)throw Error('Привязка к Qtickets изменилась. Обновите расписание.');
          return json(200,editSchedule(input,matched));
        }
        if(path==='/api/delete-session'||path==='/api/delete-draft'){
          const journal=await io.history();
          if(journal[input.key]?.state==='pending'||journal[input.key]?.idsPending)throw Error('Сначала завершите сверку публикации с Qtickets.');
          if(path==='/api/delete-draft'){
            if(journal[input.key]?.eventId)throw Error('Мероприятие уже опубликовано.');
            return json(200,deleteEventDraft(input));
          }
          if(input.showId!==undefined)return json(200,await deactivateSession(input,qt));
          return json(200,deleteUnpublishedSession(input,await current()));
        }
        if(path==='/api/export-poster'){
          const bytes=await livePoster(input,true);
          res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'no-store'});return res.end(bytes);
        }
        if(path==='/api/publish-cover'){
          const [sheet,events,covers]=await Promise.all([loadSheet(),current(),savedCovers()]);
          const group=preview(sheet.rows,events).find(g=>g.key===input.key);
          if(!group)throw Error('Мероприятие отсутствует в расписании.');
          attachCovers(group,events,covers);
          const target=eventPosterInput(group);
          if(group.eventId!==input.eventId||target.row!==input.row||group.revision!==input.revision)
            throw Error('Расписание изменилось. Обновите панель.');
          const poster=await qticketsPosterData(await livePoster(target,true));
          const result=await qt('events/'+group.eventId,{data:{poster},select:['id','poster.url']},'PUT');
          if(String(result.data?.id)!==String(group.eventId)||!result.data?.poster?.url)throw Error('Qtickets не подтвердил обновление афиши.');
          return json(200,{ok:true});
        }
        if(path==='/api/template-manage')return json(200,await catalogWrite(()=>manageTemplate(input,renameTemplate)));
        if(path==='/api/templates')return json(201,await catalogWrite(()=>saveTemplate(input)));
        if(path==='/api/drive-connect'){
          if(origin!==panelOrigin)throw Error('Для подключения откройте '+panelOrigin);
          const flow=await connect();
          res.setHeader('Set-Cookie','drive_state='+flow.state+'; Path=/oauth/drive/callback; HttpOnly; SameSite=Lax; Max-Age=600'+(origin.startsWith('https:')?'; Secure':''));
          return json(200,{url:flow.url});
        }
        if(path==='/api/drive-upload')return json(200,await posterQueue.uploadOne(input.id));
        if(path==='/api/render-posters'){
          return json(200,await posterQueue.start({...input,separateKey:editorData(input.row).record.separateKey}));
        }
        if(path==='/api/photo-source')return json(200,await prepareSource(input));
        if(path==='/api/comedian-profiles')return json(200,await withPhotoVersion(await saveProfile(input)));
        if(path==='/api/comedians')return json(201,await addComedian(input));
        if(path==='/api/replace-portrait')return json(200,await replacePortrait(input));
        if(path==='/api/figma')return json(200,await beginPoster(input));
        if(path==='/api/reconcile')return json(200,await reconcile(input.key,{...io,find:findAttempts}));
        if(path==='/api/publish-session'){
          if(!Number.isSafeInteger(input.row))throw Error('Выберите сеанс для публикации.');
          return json(200,await publishOne(input,io));
        }
        if(path==='/api/publish')return json(200,await publishOne(input,io));
        if(path==='/api/sync-ids')return json(200,await syncIds(input.key,io));
        if(path==='/api/result'){
          const events=await current(), sheet=await loadSheet();
          const group=preview(sheet.rows,events).find(g=>g.key===input.key);
          if(!group||group.revision!==input.revision)throw Error('Данные изменились. Обновите предпросмотр.');
          await saveSheetResult(sheet,group);return json(200,{ok:true});
        }
        return json(404,{error:'Неизвестная операция.'});
      }finally{if(render)rendering.delete(sessionKey);else busy=false;}
    }
    if(method==='GET'&&(path==='/'||/^\/[\w.-]+$/.test(path))){
      const name=path==='/'?'index.html':basename(path);
      if(!types[extname(name)])return json(404,{error:'Файл не найден.'});
      if(!name.endsWith('.html'))return await sendPanelAsset(req,res,'./dist/'+name,types[extname(name)]);
      const file=await readFile(new URL('./dist/'+name,import.meta.url));
      if(access&&name==='index.html'){
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
        return res.end(file.toString().replace('<div id="root">','<script defer src="/account/session.js"></script><div id="root">'));
      }
      res.writeHead(200,{'Content-Type':types[extname(name)]});return res.end(file);
    }
    json(404,{error:'Адрес не найден.'});
  }catch(e){json(e.code==='ENOENT'?404:400,{error:e.message});}
}).listen(port,process.env.PUBLISHER_HOST||'127.0.0.1',()=>{
  console.log('Томедия · публикация: http://127.0.0.1:'+port);
  void warmCatalog().catch(e=>console.warn('Кеш портретов недоступен',e.code));
  void recoverPosters();
  setInterval(recoverPosters,60000).unref();
});

// Playwright handles SIGTERM while Chromium is warm, but leaves HTTP listening.
process.once('SIGTERM',()=>server.close());
