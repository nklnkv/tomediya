import sharp from 'sharp';
import {soloPhotoSource} from './solo-photo-source.mjs';
import {capture,launchRenderer} from './html-posters.mjs';
import {createHash} from 'node:crypto';
import catalogHashes from './figma-portrait-hashes.json' with {type:'json'};
import {listProfiles,readComedian} from './comedians.mjs';
import {loadSheet} from './sources.mjs';
import {customSet} from './template-library.mjs';
import {usesGroupPhoto,portraitSlots,posterParticipants,sessionPosterRow} from '../sheet-values.mjs';

// Group frame 4536:3396, in back-to-front order.
const layouts={
  // Keep the trio's eye line inside the wide site crop, with both faces centred as a pair.
  2:[[-290,668,2084,2030],[254,668,2084,2030]],
  3:[[-412,668,2084,2030],[-18,668,2084,2030],[376,668,2084,2030]],
  // Figma 4699:3013, pool at y=668, children in paint order.
  4:[[-609,668,2084,2030],[-215,668,2084,2030],[179,668,2084,2030],[573,668,2084,2030]]
};
const normalize=name=>name.normalize('NFC').trim().replace(/\s+/g,' ').toLocaleLowerCase('ru').replaceAll('ё','е');
// The component exports include the catalog's #1e1e1e canvas. Remove only
// matching background connected to the outside of a known original export.
async function clearCatalogCanvas(bytes){
  const {data,info}=await sharp(bytes).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const {width,height}=info, count=width*height, queue=new Uint32Array(count);
  let head=0,tail=0;
  function visit(i){
    const k=i*4;
    if(data[k+3]&&data[k]===30&&data[k+1]===30&&data[k+2]===30){
      data[k+3]=0;queue[tail++]=i;
    }
  }
  for(let x=0;x<width;x++){visit(x);visit(count-width+x);}
  for(let y=0;y<height;y++){visit(y*width);visit(y*width+width-1);}
  while(head<tail){
    const i=queue[head++],x=i%width;
    if(x)visit(i-1);if(x+1<width)visit(i+1);
    if(i>=width)visit(i-width);if(i+width<count)visit(i+width);
  }
  return sharp(data,{raw:{width,height,channels:4}}).png().toBuffer();
}
export async function contactSheet(names,source,cellSize){
  // Match the Figma plugin's slot offsets: two rows, numbered left to right.
  const columns=names.length===6?3:2;
  const cells=[];
  for(const [i,name] of names.entries()){
    const input=await sharp(await source(name)).resize(cellSize,cellSize,{fit:'cover'}).png().toBuffer();
    cells.push({input,left:(i%columns)*cellSize,top:Math.floor(i/columns)*cellSize});
  }
  return sharp({create:{width:cellSize*columns,height:cellSize*2,channels:3,background:'#181819'}}).composite(cells).png().toBuffer();
}
export async function renderSource(participants,groupPhoto=false){
  const people=participants.filter(Boolean);
  if((people.length===4||people.length===6)&&!groupPhoto)return contactSheet(people,name=>renderSource([name]),1024);
  const slots=layouts[people.length];
  if(people.length!==1&&!slots)throw Error('Для исходного фото укажите одного, двух или трёх участников.');
  const library=listProfiles().map(p=>p.portrait);
  const layers=[];
  for(const [index,person] of people.entries()){
    const matches=library.filter(n=>normalize(n)===normalize(person));
    const name=library.includes(person)?person:matches.length===1?matches[0]:null;
    if(!name)throw Error('Проверьте имя и портрет в разделе «Комики»: '+person);
    let bytes=await readComedian(name);
    const digest=createHash('sha256').update(bytes).digest('hex');
    const catalogName=Object.keys(catalogHashes).find(key=>catalogHashes[key]===digest);
    const original=Boolean(catalogName);
    const rawHash=people.length===1?createHash('sha1').update(bytes).digest('hex'):null;
    if(original)bytes=await clearCatalogCanvas(bytes);
    const meta=await sharp(bytes).metadata();
    if(people.length===1){
      layers.push(soloPhotoSource({name:catalogName||name,width:meta.width,height:meta.height,hash:rawHash,src:'data:image/png;base64,'+bytes.toString('base64')}));
      continue;
    }
    const [x,y,w,h]=slots[index],width=h*meta.width/meta.height;
    // The asymmetric Medvedev component has a fixed -40 px center constraint.
    const offset=catalogName==='Вася Медведев'?40*(h/1200-1):0;
    layers.push('<div style="position:absolute;overflow:hidden;left:'+x+'px;top:'+y+'px;width:'+w+'px;height:'+h+'px"><img style="position:absolute;left:'+((w-width)/2+offset)+'px;width:'+width+'px;height:'+h+'px" src="data:image/png;base64,'+bytes.toString('base64')+'"></div>');
  }
  const html='<!doctype html><body style="margin:0;background:#181819;overflow:hidden">'+layers.join('')+'</body>';
  const browser=await launchRenderer();
  try{return await capture(browser,html,[2048,2048],1);}finally{await browser.close();}
}
export async function prepareSource(input){
  const {rows}=await loadSheet();
  const row=rows.find(r=>r.row===input.row&&r.name===input.title&&r.date===input.date&&r.time===input.time);
  if(!row)throw Error('Сеанс изменился. Обновите панель.');
  const set=row.template && await customSet(row.template);
  const slots=portraitSlots(set?.web?.site?.html);
  const participants=posterParticipants(sessionPosterRow(row,rows).participants,row.template,slots);
  if(slots && participants.length!==slots)throw Error(slots===6?'Выберите шесть комиков для предпросмотра.':'Выберите четырёх комиков для предпросмотра.');
  const bytes=await renderSource(participants,usesGroupPhoto(set?.web?.site?.html));
  return {url:'data:image/png;base64,'+bytes.toString('base64'),participants};
}
