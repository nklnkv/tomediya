import {join} from 'node:path';
import {posterPhotoDirectory} from '../card-data-paths.mjs';
import {frameSoloTicketPhoto} from './solo-ticket-crop.mjs';
import {posterDocument} from './render-posters.mjs';
import {existingPhoto,previewPhotoFile} from './poster-photo.mjs';
import {capture,launchRenderer} from './html-posters.mjs';
import {posterPixels} from './poster-pixels.mjs';
import {loadSheet} from './sources.mjs';
import {normalizeName,checkLineup} from './model.mjs';
import {usesGroupPhoto,usesFourPortraits,sessionPosterRow} from '../sheet-values.mjs';

export async function templateFourPhoto(template,html){
  const {rows}=await loadSheet();
  for(const row of rows){
    if(row.template!==template||row.participants.length!==4)continue;
    const photo=await existingPhoto(row.participants,{...row,groupPhoto:usesGroupPhoto(html)});
    if(photo)return 'data:image/png;base64,'+photo.toString('base64');
  }
  return 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';
}

export async function livePoster(input,exportPng=false){
  const {rows}=await loadSheet();
  const row=rows.find(r=>r.row===Number(input.row));
  if(!row)throw Error('Сеанс отсутствует в расписании.');
  return posterForRow(sessionPosterRow(row,rows),input,exportPng);
}
export async function posterForRow(row,input,exportPng,renderer){
  if(exportPng)checkLineup(row);
  const template=input.template||row.template;
  const {html,size,participants}=await posterDocument(row,template,input.format);
  let page=html;
  if(html.includes('{{PHOTO}}')){
    const session={...row,groupPhoto:usesGroupPhoto(html)};
    const photo=usesFourPortraits(html) && participants.length!==4 ? null : exportPng?await existingPhoto(participants,session):await previewPhotoFile(participants,session);
    if(photo){
      const src=exportPng?'data:image/png;base64,'+photo.toString('base64'):'/preview-photo/'+photo+'?v='+encodeURIComponent(input.v||'');
      page=await frameSoloTicketPhoto(html,exportPng?photo:join(posterPhotoDirectory,photo));
      page=page.replaceAll('{{PHOTO}}',src);
    }else{
      if(exportPng)throw Error('Для этой афиши требуется фото. Нажмите «Обновить фото» в карточке сеанса.');
      page=html.replaceAll('{{PHOTO}}','data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=')
        +'<aside style="position:fixed;bottom:2%;left:2%;background:#181819;color:white;padding:.5em;font:16px sans-serif">Фото ещё не подготовлено</aside>';
    }
  }
  if(!exportPng)return page;
  const browser=renderer??await launchRenderer();
  try{return await capture(browser,page,size,(posterPixels[input.format]||size)[0]/size[0]);}finally{if(!renderer)await browser.close();}
}
export function eventPosterInput(group){
  const first=group.records[0];
  const unique=normalizeName(group.title)==='лучший стендап';
  const nearest=group.records.find(r=>r.row===group.nearestRow);
  const record=unique&&group.eventId?nearest:nearest??first;
  if(!record)throw Error('Ближайший сеанс отсутствует в расписании.');
  return {row:record.row,format:'qtickets',template:group.records.find(r=>r.template?.trim())?.template};
}
