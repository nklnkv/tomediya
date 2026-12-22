import {createHash,timingSafeEqual} from 'node:crypto';
import {constants} from 'node:fs';
import {open,realpath} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {publisherStateDirectory} from '../card-data-paths.mjs';

const endpoint='/api/vk-ads/check';
const staging='https://panel.stage.tomediya.ru';
const sessionCookie='__Host-publisher=';
const maxLifetime=24*60*60*1000;

// Separate from VK credentials and from panel accounts. Removing the file revokes
// the single scoped reader, including a report still waiting on an upstream call.
async function reader(stateDir,token){
  if(!/^[A-Za-z0-9_-]{43}$/.test(token) || Buffer.from(token,'base64url').toString('base64url')!==token)return;
  let file;
  try{
    if(await realpath(stateDir)!==resolve(stateDir))return;
    file=await open(join(stateDir,'vk-ads-reader.json'),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    const stat=await file.stat();
    if(!stat.isFile() || stat.nlink!==1 || stat.size>1024 ||
      ![0,process.geteuid()].includes(stat.uid) || ![0o600,0o400].includes(stat.mode&0o7777))return;
    const {id,hash,expiresAt}=JSON.parse(await file.readFile('utf8'));
    const now=Date.now();
    if(typeof id!=='string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id) ||
      typeof hash!=='string' || !/^[a-f0-9]{64}$/.test(hash) ||
      !Number.isSafeInteger(expiresAt) || expiresAt<=now ||
      expiresAt>Math.min(now,stat.mtimeMs)+maxLifetime)return;
    if(timingSafeEqual(createHash('sha256').update(token).digest(),Buffer.from(hash,'hex')))return 'vk-reader:'+id;
  }catch{
    // Missing, unreadable and malformed grants all fail closed.
  }finally{await file?.close();}
}

function sameOrigin(req,origin){
  const headers=req.headers;
  for(const key of ['authorization','cookie','origin','referer','sec-fetch-site']){
    if(req.headersDistinct?.[key]?.length>1)return false;
  }
  if(headers.origin!==undefined && headers.origin!==origin)return false;
  if(headers['sec-fetch-site']!==undefined && !['same-origin','none'].includes(headers['sec-fetch-site']))return false;
  if(headers.referer!==undefined){
    if(!URL.canParse(headers.referer) || new URL(headers.referer).origin!==origin)return false;
  }
  return true;
}

export function createVkAdsHandler({access,origin,report,env=process.env,stateDir=publisherStateDirectory}){
  return async function check(req,res){
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    const send=(code,data)=>{
      const body=JSON.stringify(data);
      res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});
      res.end(body);
    };
    const unavailable=()=>send(503,{error:'Проверка VK Рекламы временно недоступна.'});
    const forbidden=()=>send(403,{error:'Доступ запрещён.'});
    const limited=()=>send(429,{error:'Повторите проверку позже.'});
    if(!access || origin!==staging)return forbidden();
    let actor='vk-ads:anonymous';
    const log=result=>access.log(actor,endpoint,'',result);
    const deny=(code=403)=>{
      // Bound anonymous audit volume independently of the authenticated quota.
      try{access.limit('vk-ads:denied',60);}catch{return limited();}
      log('denied');
      return code===401?send(401,{error:'Требуется авторизация.'}):forbidden();
    };
    try{
      if(req.method!=='GET' || req.url!==endpoint || !sameOrigin(req,origin) ||
        req.headers['transfer-encoding']!==undefined || (req.headers['content-length']??'0')!=='0')return deny();
      const {authorization,cookie}=req.headers;
      let authenticate;
      if(authorization!==undefined){
        if(cookie!==undefined || !authorization.startsWith('Bearer '))return deny();
        authenticate=()=>reader(stateDir,authorization.slice(7));
      }else{
        const keys=(cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(sessionCookie));
        if(!keys.length)return deny(401);
        if(keys.length!==1)return deny();
        const key=keys[0].slice(sessionCookie.length);
        authenticate=()=>{
          const member=access.identity(key);
          if(!member?.canConfirm)return;
          if((env.VK_ADS_READERS||'').split(',').some(name=>name.trim().toLowerCase()===member.name))return member.name;
        };
      }
      const authorized=await authenticate();
      if(!authorized)return deny();
      actor=authorized;
      try{access.limit('vk-ads:read:'+actor,6);}catch{log('limited');return limited();}
      log('started');
      const data=await report();
      if(await authenticate()!==actor)return deny();
      if(!['ok','partial','unconfigured','failed'].includes(data?.status))throw Error();
      log(data.status);
      send(['ok','partial'].includes(data.status)?200:503,data);
    }catch{
      try{log('failed');}catch{/* Do not disclose storage errors. */}
      return unavailable();
    }
  };
}
