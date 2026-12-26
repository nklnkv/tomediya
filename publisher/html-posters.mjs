import {readFile,access} from 'node:fs/promises';
import {parseFragment,serialize} from 'parse5';
import {isVectorArt} from './vector-art.mjs';
import {chromium} from 'playwright-core';

const assets=new URL('../assets/poster-templates/',import.meta.url);
const css=await readFile(new URL('layout.css',assets),'utf8');
const font=(await readFile(new URL('MartianGrotesk.ttf',assets))).toString('base64');
const fields=new Set(['name','description','date','time']);
const elements=new Set(('main section header footer div p h1 h2 h3 span strong b em i small br img style svg g defs title desc path rect circle ellipse line polyline polygon text tspan use image clipPath mask pattern linearGradient radialGradient stop symbol filter feMorphology feComposite feGaussianBlur feFlood feColorMatrix feOffset feBlend feMerge feMergeNode').split(' '));
const attribute=(node,name)=>node.attrs?.find(a=>a.name===name)?.value;
function walk(node,fn){
  fn(node);
  for(const child of node.childNodes||[])walk(child,fn);
}
// Embedded vector artwork is accepted only in image context and only as local geometry.
function embeddedVector(value){
  const prefix='data:image/svg+xml;base64,';
  return value.startsWith(prefix) && /^[A-Za-z0-9+/=]+$/.test(value.slice(prefix.length))
    && isVectorArt(Buffer.from(value.slice(prefix.length),'base64').toString('utf8'));
}
export function validateHtml(source,{requireName=true}={}){
  if(typeof source!=='string'||Buffer.byteLength(source)>2_000_000)throw Error('Нужен HTML до 2 МБ на формат.');
  const tree=parseFragment(source);
  const slots=[],photos=[];
  let groupPhoto=false;
  let title=false;
  walk(tree,node=>{
    if(!node.tagName)return;
    if(node.tagName==='meta'&&node.attrs.length===1&&attribute(node,'charset')?.toLowerCase()==='utf-8')return;
    if(!elements.has(node.tagName))throw Error('Неподдерживаемый элемент: '+node.tagName);
    const slot=attribute(node,'data-portrait-slot');
    if(slot!==undefined)slots.push(slot);
    if(attribute(node,'data-photo-composition')==='group-four')groupPhoto=true;
    for(const attr of node.attrs){
      if((attr.name==='src'||attr.name==='href')&&attr.value==='{{PHOTO}}'){
        let parent=node;
        while(parent&&attribute(parent,'data-portrait-slot')===undefined)parent=parent.parentNode;
        photos.push(parent&&attribute(parent,'data-portrait-slot'));
      }
      if(/^on/i.test(attr.name)||['srcset','base','is'].includes(attr.name))throw Error('Нужен статический HTML без обработчиков.');
      if(['href','src'].includes(attr.name)&&!(node.tagName==='img'&&attr.name==='src'&&embeddedVector(attr.value))&&!/^#[\w.-]+$|^\{\{PHOTO\}\}$|^data:image\/(png|jpeg|webp);base64,[\w+/=\s]+$/.test(attr.value))throw Error('Изображения встраиваются в HTML; фото участников обозначается {{PHOTO}}.');
    }
    const field=attribute(node,'data-field');
    if(field&&!fields.has(field))throw Error('Неизвестное поле: '+field);
    if(field==='name')title=true;
    const styles=node.tagName==='style'?node.childNodes.map(n=>n.value).join(''):attribute(node,'style')||'';
    const withoutEmbeddedFonts=styles.replace(/url\(data:font\/(?:ttf|woff2?);base64,[A-Za-z0-9+/=]+\)/gi,'');
    const withoutVectorTiles=withoutEmbeddedFonts.replace(/url\(\s*["']?(data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+)["']?\s*\)/gi,
      (match,url)=>embeddedVector(url)?'':match);
    const localStyles=withoutVectorTiles.replace(/url\(\s*["']?data:image\/png;base64,[A-Za-z0-9+/=]+["']?\s*\)/gi,'');
    if(/@import|url\(\s*['"]?(?!#)[a-z]+:/i.test(localStyles))throw Error('Используйте локальные стили и встроенную графику.');
  });
  if(slots.some(slot=>!/^[1-4]$/.test(slot))&&
      (slots.sort().join(',')!=='1,2,3,4,5,6'||groupPhoto||photos.sort().join(',')!=='1,2,3,4,5,6'))
    throw Error('Для шести портретов нужны слоты с 1 по 6 без повторов и по одному {{PHOTO}} на слот.');
  if(requireName&&!title)throw Error('Добавьте в заголовок data-field="name".');
}
// Drop wrappers that served only as the background or stroke of a schedule label.
export function withoutSchedule(source){
  const tree=parseFragment(source);
  function isSchedule(node){
    const field=attribute(node,'data-field');
    if(field==='date'||field==='time')return true;
    if(!node.childNodes?.length)return false;
    const children=node.childNodes.filter(child=>!isSchedule(child));
    if(children.length===node.childNodes.length)return false;
    node.childNodes=children;
    return ['div','span','section','g'].includes(node.tagName)&&children.every(child=>
      (child.nodeName==='#text'&&!child.value.trim())||attribute(child,'data-flow-role')==='stroke');
  }
  isSchedule(tree);
  return serialize(tree);
}
export function headline(source){
  const tree=parseFragment(source);let result;
  walk(tree,n=>{if(attribute(n,'class')?.split(/\s+/).includes('headline'))result=serialize({nodeName:'#document-fragment',childNodes:[n]});});
  // Keep the vector filter for templates with hollow title lettering.
  walk(tree,n=>{if(attribute(n,'id')==='title-outline')result+='<svg width="0" height="0"><defs>'+serialize({nodeName:'#document-fragment',childNodes:[n]})+'</defs></svg>';});
  return result;
}
export {bindHtml} from '../web-template.mjs';
export function documentHtml(body,width,height){
  return '<!doctype html><html lang="ru"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: \'self\'; style-src \'unsafe-inline\'; font-src data:"><style>@font-face{font-family:Martian;src:url(data:font/ttf;base64,'+font+') format("truetype");font-weight:100 1000;font-stretch:75% 200%}'+css+'body{width:'+width+'px;height:'+height+'px;overflow:hidden}</style><body>'+body+'</body></html>';
}
export function previewDocument(html){
  // Figma ZIPs embed their own font. The bundled fragments use our local copy.
  return documentHtml(html.replaceAll('&quot;Martian Grotesk&quot;', 'Martian'),1200,630);
}
export async function launchRenderer(){
  const candidates=[process.env.POSTER_CHROMIUM_PATH,chromium.executablePath(),
    'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome'].filter(Boolean);
  for(const path of candidates){
    if(await access(path).then(()=>true,()=>false))return chromium.launch({executablePath:path,headless:true});
  }
  throw Error('Для рендера установите Chromium (npx playwright-core install chromium) или задайте POSTER_CHROMIUM_PATH.');
}
export async function capture(browser,html,[width,height],scale,{photo,photoType='image/png'}={}){
  const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:scale,javaScriptEnabled:false,offline:true});
  try{
    const page=await context.newPage();
    // A six-slot template can exceed Chromium's 100 MiB message limit if the
    // same full-resolution PNG is embedded six times. Both URLs exist only
    // in this offline page. Old queued documents already refer to photo.png.
    const origin='https://poster.invalid/';
    await page.route('**/*',route=>{
      const request=route.request();
      if(photo&&request.url()===origin&&request.isNavigationRequest())
        return route.fulfill({contentType:'text/html; charset=utf-8',body:html.replaceAll('{{PHOTO}}','photo.png')});
      if(photo&&request.url()===origin+'photo.png'&&request.resourceType()==='image')
        return route.fulfill({contentType:photoType,body:photo});
      return route.abort();
    });
    if(photo)await page.goto(origin,{waitUntil:'load'});
    else await page.setContent(html,{waitUntil:'load'});
    await page.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(img=>img.decode()));});
    return await page.screenshot({type:'png',timeout:45000});
  }catch(error){
    if(!browser.isConnected()||error.message.includes('Browser logs:'))
      throw Error('Браузер прервал сборку афиши. Повторите выгрузку, если фото уже готово.',{cause:error});
    throw error;
  }finally{
    if(browser.isConnected())await context.close();
  }
}
