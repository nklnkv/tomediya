import {verify} from 'node:crypto';
import {identifyReader,readerOrigin,publicReaderOrigin} from './vk-reader.mjs';

export const commandPath='/api/vk-ads/manage';
const prefix=Buffer.from('tomediya-vk-manage-production-v1\n');
const maxBytes=6*1024*1024;
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const single=['host','origin','authorization','x-tomediya-reader','content-length','content-type','x-tomediya-signature'];
const forbidden=['cookie','referer','sec-fetch-site','transfer-encoding','content-encoding','trailer'];

async function receive(req,expected){
  const chunks=[];
  let length=0;
  for await(const part of req){
    length+=part.length;
    if(length>expected)return;
    chunks.push(part);
  }
  if(length===expected)return Buffer.concat(chunks,length);
}

function envelope(bytes,now){
  try{
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    if(object(data)&&Object.keys(data).length===3&&
      Number.isSafeInteger(data.at)&&Math.abs(now()-data.at)<=90000&&
      typeof data.requestId==='string'&&/^[a-f0-9]{32}$/.test(data.requestId)&&object(data.input))return data;
  }catch{/* No JSON fragments or decoder diagnostics in the response. */}
}

// The bearer remains revocable through the panel. It cannot authorize a command
// without an independent signature covering the exact bytes, time and request ID.
export function createCommandHandler({access,stateDir,origin,execute,publicKey,now=Date.now}){
  return async function command(req,res){
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    const send=(status,data)=>{
      const body=JSON.stringify(data);
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
      res.end(body);
    };
    const deny=()=>send(403,{error:'Доступ запрещён.'});
    const invalid=()=>send(400,{error:'Проверьте формат команды, время и идентификатор запроса.'});
    const limited=()=>send(429,{error:'Превышено число команд.'});
    try{
      if(!readerOrigin||origin!==readerOrigin||!access||!stateDir||publicKey?.type!=='public'||
        publicKey.asymmetricKeyType!=='ed25519'||req.method!=='POST'||req.url!==commandPath)return deny();
      const headers=req.headers;
      if(headers.origin!==publicReaderOrigin&&headers.origin!==origin)return deny();
      if(single.some(k=>req.headersDistinct?.[k]?.length>1)||
        forbidden.some(k=>headers[k]!==undefined))return deny();
      if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(headers['content-type']||''))return invalid();
      const size=headers['content-length'];
      if(!/^[1-9]\d*$/.test(size||''))return invalid();
      if(Number(size)>maxBytes)return send(413,{error:'Команда больше 6 МиБ.'});
      if(headers.authorization!==undefined&&headers['x-tomediya-reader']!==undefined)return deny();
      const auth=headers['x-tomediya-reader']??headers.authorization;
      const signature=headers['x-tomediya-signature'];
      if(!/^Bearer [A-Za-z0-9_-]{43}$/.test(auth||'')||!/^[A-Za-z0-9_-]{86}$/.test(signature||''))return deny();
      const authenticate=()=>identifyReader(stateDir,auth.slice(7),access);
      const actor=authenticate();
      if(!actor)return deny();
      const stillAuthorized=()=>authenticate()===actor;
      const sig=Buffer.from(signature,'base64url');
      if(sig.toString('base64url')!==signature)return deny();
      const bytes=await receive(req,Number(size));
      if(!bytes)return invalid();
      if(!verify(null,Buffer.concat([prefix,bytes]),publicKey,sig)||!stillAuthorized())return deny();
      const command=envelope(bytes,now);
      if(!command)return invalid();
      try{access.limit('vk-ads:manage:'+actor,60);}catch{return limited();}
      // The executor atomically reserves the request ID before any external write.
      const {requestId,input}=command;
      const {status,data}=await execute({actor,requestId,input,stillAuthorized});
      if(!stillAuthorized())return deny();
      if(!Number.isInteger(status)||status<200||status>599||!object(data))throw Error();
      return send(status,data);
    }catch{
      return send(503,{error:'Результат команды не подтверждён. Не повторяйте её. Проверьте состояние в VK.'});
    }
  };
}
