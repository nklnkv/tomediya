import {createPublicKey,verify} from 'node:crypto';
import {readerOrigin,publicReaderOrigin} from './vk-reader.mjs';

// Use the panel's configured public and internal HTTPS origins, never a forwarded
// host. This signature and the owner's grant are independent of VK credentials.
export const assistantPath='/api/assistant';
const prefix=Buffer.from('tomediya-panel-assistant-v1\nhttps://panel.tomediya.ru\n');
const single=['host','origin','content-type','content-length','x-tomediya-assistant'];
const forbidden=['authorization','cookie','x-tomediya-reader','x-tomediya-signature',
  'referer','sec-fetch-site','content-encoding','transfer-encoding','trailer'];
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const reads=new Set(['assistant-status','schedule','schedule-record','preview','important-order',
  'templates','comedian-profiles','comedians','poster-jobs','poster-thumbnail','drive-status']);
const publications=new Set(['publish','publish-session','publish-cover','update-event-field']);

// Fail closed for new panel routes and for operations with mixed side effects.
// In particular no account, credentials, deletion, calendar or VK operations.
function scopeFor(method,name,input){
  if(method==='GET')return reads.has(name)?'read':null;
  if(publications.has(name))return 'publish';
  switch(name){
    case 'export-poster': return 'read'; // Download an existing design, no paid call.
    case 'important-order':
    case 'import-event-description':
    case 'comedians':
    case 'schedule-save': return 'edit';
    case 'comedian-profiles': return input.archived?null:'edit';
    case 'template-manage':
      return ['create','bundle','rename'].includes(input.action)?'edit':null;
    case 'render-posters':
      if(input.confirmUncertain!==undefined)return null;
      if(input.photoOnly===true&&input.refreshPhoto===true&&!input.exportOnly)return 'generate';
      if(input.exportOnly===true&&!input.photoOnly&&!input.refreshPhoto)return 'publish';
      return null;
    default:return null;
  }
}

function decode(bytes,now){
  try{
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    if(!object(data)||data.v!==1||!Number.isSafeInteger(data.issuedAt)||Math.abs(data.issuedAt-now)>90_000||
      typeof data.nonce!=='string'||!uuid.test(data.nonce)||typeof data.path!=='string'||data.path.length>4096||
      !/^\/api\/[a-z-]{1,48}(?:\?[^#?\s]+)?$/.test(data.path))return;
    const [path,query]=data.path.split('?');
    if(data.method==='GET'){
      if(Object.hasOwn(data,'input')||Object.keys(data).length!==5)return;
      if(query!==undefined){
        const params=new URLSearchParams(query);
        const names=path==='/api/schedule-record'?['id']:path==='/api/poster-thumbnail'?['row','format','template']:[];
        for(const key of params.keys())if(!names.includes(key)||params.getAll(key).length!==1)return;
      }
    }else if(data.method!=='POST'||!object(data.input)||Object.keys(data).length!==6||query!==undefined)return;
    return {path,url:data.path,method:data.method,input:data.input,nonce:data.nonce};
  }catch{/* No JSON fragments, signatures or payloads in errors or audit logs. */}
}

export async function authorizeAssistant(req,res,access,origin,send){
  const headers=req.headers;
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  const reject=(status,error)=>{send(status,{error});return null;};
  const deny=()=>reject(403,'Нет доступа из чата. Проверьте подключение в разделе «Команда».');
  if(!access||!readerOrigin||origin!==readerOrigin||req.method!=='POST'||req.url!==assistantPath||
    ![origin,publicReaderOrigin].includes(headers.origin)||headers['content-type']!=='application/json'||
    single.some(key=>req.headersDistinct?.[key]?.length>1)||forbidden.some(key=>headers[key]!==undefined))return deny();
  const encoded=headers['x-tomediya-assistant'];
  if(!/^[A-Za-z0-9_-]{86}$/.test(encoded||'')||!/^[1-9]\d*$/.test(headers['content-length']||''))return deny();
  const signature=Buffer.from(encoded,'base64url');
  if(signature.toString('base64url')!==encoded)return deny();
  const length=Number(headers['content-length']);
  if(length>32*1024*1024)return reject(413,'Запрос превышает 32 МиБ.');
  const grant=access.assistantGrant();
  if(!grant)return deny();
  const chunks=[];
  let total=0;
  for await(const part of req){
    total+=part.length;
    if(total>length)return deny();
    chunks.push(part);
  }
  if(total!==length)return deny();
  const bytes=Buffer.concat(chunks,total);
  const key=createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:grant.publicKey}});
  if(!verify(null,Buffer.concat([prefix,bytes]),key,signature))return deny();
  const request=decode(bytes,Date.now());
  if(!request)return reject(400,'Проверьте время, адрес и формат запроса.');
  const {path,method,input,nonce}=request;
  const scope=scopeFor(method,path.slice(5),input);
  const actor='assistant:'+grant.id;
  const action=method+' '+path;
  try{access.limit(actor,300);}catch{return reject(429,'Слишком много запросов. Повторите позже.');}
  if(!access.reserveAssistant(grant.id,nonce))return reject(409,'Запрос уже принят или права изменились. Сначала проверьте результат.');
  if(!scope||!grant.scopes.includes(scope)){
    access.log(actor,scope?action:'assistant:denied','','denied');
    return reject(403,'Эта операция недоступна с текущими правами чата.');
  }
  const target=input?.row??input?.id??input?.eventId??new URL(request.url,origin).searchParams.get('id');
  const label=Number.isSafeInteger(target)||typeof target==='string'&&(uuid.test(target)||/^\d{1,20}$/.test(target))?String(target):'';
  if(method==='POST')access.log(actor,action,label,'started');
  res.once('finish',()=>access.log(actor,action,label,res.statusCode));
  return {...request,actor,grant};
}
