// Fixed VK site-ad roles for 3232. No network, client-provided path, status or moderation command.
import sharp from 'sharp';

const sizes={icon:[256,256],photo:[600,600],landscape:[1080,607],portrait:[607,1080]};
const maxBytes=2*1024*1024;

function check(valid){
  if(!valid)throw new TypeError('invalid_creative');
}
function record(value){
  check(value!==null&&typeof value==='object'&&Object.getPrototypeOf(value)===Object.prototype);
}
function exact(input,keys){
  record(input);
  check(Reflect.ownKeys(input).length===keys.length&&keys.every(k=>Object.hasOwn(input,k)));
}
function id(value){
  check(Number.isSafeInteger(value)&&value>0);
  return value;
}
function line(value,limit){
  check(typeof value==='string'&&value.length>0&&value.trim()===value&&value.isWellFormed()&&
    [...value].length<=limit&&!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value));
  return value;
}
function textblocks({title,text}){
  return {
    title_40_vkads:{text:line(title,40)},
    text_90:{text:line(text,90)},
    cta_sites_full:{text:'visitSite'}
  };
}

// VK creates banners as children of a new group. The standalone collection only supports GET.
export function bannerBody(input){
  record(input);
  const square=Object.hasOwn(input,'imageId');
  exact(input,['name','title','text','urlId','iconId',...(square?['imageId']:['landscapeId','portraitId'])]);
  const content={icon_256x256:{id:id(input.iconId)}};
  if(square)content.image_600x600={id:id(input.imageId)};
  else{
    content.image_1080x607={id:id(input.landscapeId)};
    content.image_607x1080={id:id(input.portraitId)};
  }
  check(new Set(Object.values(content).map(asset=>asset.id)).size===Object.keys(content).length);
  return {name:line(input.name,100),status:'blocked',urls:{primary:{id:id(input.urlId)}},
    content,textblocks:textblocks(input)};
}

function destination(value){
  line(value,2048);
  check(/^https:\/\/tomediya\.ru(?:\/|[?#]|$)/.test(value)&&!/[\\\s]/.test(value)&&URL.canParse(value));
  const url=new URL(value);
  check(url.origin==='https://tomediya.ru'&&!url.username&&!url.password&&
    /^\/(?:events\/[1-9]\d{0,11}-[1-9]\d{0,11})?$/.test(url.pathname)&&
    ['','#dates','#events','#important-section'].includes(url.hash));
  // Preserve the exact UTM values and VK macros, reject redirect parameters or duplicated tags.
  for(const [key,val] of url.searchParams){
    check(/^utm_(source|medium|campaign|content|term|id)$/.test(key)&&url.searchParams.getAll(key).length===1&&
      /^[\p{L}\p{N}_.{}+ -]{1,256}$/u.test(val));
  }
  return url.href;
}

async function upload(role,image){
  check(typeof role==='string'&&Object.hasOwn(sizes,role)&&typeof image==='string'&&
    image.length>0&&image.length<=4*Math.ceil(maxBytes/3));
  const bytes=Buffer.from(image,'base64');
  check(bytes.length<=maxBytes&&bytes.toString('base64')===image);
  const png=bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'));
  check(png||bytes.subarray(0,3).equals(Buffer.from('ffd8ff','hex')));
  const [width,height]=sizes[role];
  try{
    // Verify actual pixels. Do not send EXIF, embedded thumbnails or trailing data to VK.
    const decoded=sharp(bytes,{limitInputPixels:width*height,failOn:'warning'});
    const meta=await decoded.metadata();
    check(meta.format===(png?'png':'jpeg')&&meta.width===width&&meta.height===height&&
      (meta.pages??1)===1&&(meta.orientation??1)===1);
    const file=await (png?decoded.png():decoded.jpeg({quality:95})).toBuffer();
    check(file.length<=maxBytes);
    const form=new FormData();
    form.append('file',new Blob([file],{type:png?'image/png':'image/jpeg'}),role+(png?'.png':'.jpg'));
    return form;
  }catch{throw new TypeError('invalid_creative');}
}

export async function creativeRequest(input){
  record(input);
  const method='POST';
  switch(input.op){
    case 'url':
      exact(input,['op','url']);
      return {method,path:'v2/urls.json',body:{url:destination(input.url)}};
    case 'image':
      exact(input,['op','role','image']);
      return {method,path:'v2/content/static.json',body:await upload(input.role,input.image)};
    case 'copy':
      exact(input,['op','banner','title','text']);
      // Only for the chat's own paused banners. VK replaces textblocks as a whole.
      return {method,path:'v2/banners/'+id(input.banner)+'.json',body:{status:'blocked',textblocks:textblocks(input)}};
    default:throw new TypeError('invalid_creative');
  }
}

// A 204 for an edit has no returned ID. The caller must GET the original ID to verify the change.
export function creativeId(op,data){
  record(data);
  check(['image','url','banner','copy'].includes(op)&&!data.error&&!data.errors&&Object.hasOwn(data,'id'));
  const value=data.id;
  return id(typeof value==='string'&&/^[1-9]\d{0,15}$/.test(value)?Number(value):value);
}
