import {posterDocument} from './render-posters.mjs';
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {posterPhotoDirectory} from '../card-data-paths.mjs';
import {previewHtml,previewWebp,photoVersion} from './poster-preview.mjs';
import {frameQuizPortraits} from '../web-template.mjs';
import {existingPhoto,previewPhotoFile} from './poster-photo.mjs';
import {capture,launchRenderer} from './html-posters.mjs';
import {posterPixels} from './poster-pixels.mjs';
import {loadSheet} from './sources.mjs';
import {normalizeName,checkLineup} from './model.mjs';
import {usesGroupPhoto,portraitSlots,sessionPosterRow} from '../sheet-values.mjs';

export async function templatePortraits(template,html){
  const slots=portraitSlots(html);
  const {rows}=await loadSheet();
  for(const row of rows){
    if(row.template!==template||row.participants.length!==slots)continue;
    const file=await previewPhotoFile(row.participants,{...row,groupPhoto:usesGroupPhoto(html)});
    if(file){
      const path=join(posterPhotoDirectory,file);
      if(slots===4)return {html,photo:'data:image/png;base64,'+(await readFile(path)).toString('base64')};
      const photo=await previewWebp(path,await photoVersion(path));
      return {html:frameQuizPortraits(html,template),photo:'data:image/webp;base64,'+photo.toString('base64')};
    }
  }
  // A sample from the design is for the catalog only. Never cache or publish
  // it as an actual session's photo.
  if(slots===6&&normalizeName(template)==='большая жирная викторина'){
    const sample=await readFile(new URL('./bundled/bzhv-preview.webp',import.meta.url));
    return {html,photo:'data:image/webp;base64,'+sample.toString('base64')};
  }
  return {html,photo:'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='};
}

async function currentRow(input){
  const {rows}=await loadSheet();
  const row=rows.find(r=>r.row===Number(input.row));
  if(!row)throw Error('Сеанс отсутствует в расписании.');
  return sessionPosterRow(row,rows);
}
async function posterMarkup(row,input,exportPng){
  if(exportPng)checkLineup(row);
  const template=input.template||row.template;
  const {html,size,participants}=await posterDocument(row,template,input.format);
  if(!html.includes('{{PHOTO}}'))return {html,size};
  const session={...row,groupPhoto:usesGroupPhoto(html)};
  const resolvePhoto=exportPng?existingPhoto:previewPhotoFile;
  const slots=portraitSlots(html);
  const photo=slots&&participants.length!==slots?null:await resolvePhoto(participants,session);
  if(photo)return {html:frameQuizPortraits(html,template),size,photo};
  if(exportPng)throw Error('Для этой афиши требуется фото. Нажмите «Обновить фото» в карточке сеанса.');
  const placeholder=html.replaceAll('{{PHOTO}}','data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=')
    +'<aside style="position:fixed;bottom:2%;left:2%;background:#181819;color:white;padding:.5em;font:16px sans-serif">Фото ещё не подготовлено</aside>';
  return {html:placeholder,size};
}
export async function previewMarkup(input){
  return posterMarkup(await currentRow(input),input,false);
}
export async function livePoster(input,exportPng=false){
  return posterForRow(await currentRow(input),input,exportPng);
}
export async function posterForRow(row,input,exportPng,renderer){
  const {html,size,photo}=await posterMarkup(row,input,exportPng);
  if(!exportPng)return previewHtml(html,photo&&join(posterPhotoDirectory,photo));
  const browser=renderer??await launchRenderer();
  try{return await capture(browser,html,size,(posterPixels[input.format]||size)[0]/size[0],{photo});}finally{if(!renderer)await browser.close();}
}
export function eventPosterInput(group){
  const first=group.records[0];
  const unique=normalizeName(group.title)==='лучший стендап';
  const nearest=group.records.find(r=>r.row===group.nearestRow);
  const record=unique&&group.eventId?nearest:nearest??first;
  if(!record)throw Error('Ближайший сеанс отсутствует в расписании.');
  return {row:record.row,format:'qtickets',template:group.records.find(r=>r.template?.trim())?.template};
}
