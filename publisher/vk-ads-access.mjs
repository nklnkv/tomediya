import {identifyReader,readerOrigin as staging} from './vk-reader.mjs';
import {publisherStateDirectory} from '../card-data-paths.mjs';

const endpoint='/api/vk-ads/check';
const sessionCookie='__Host-publisher=';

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
        authenticate=()=>identifyReader(stateDir,authorization.slice(7),access);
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
      const data={...await report()};
      if(await authenticate()!==actor)return deny();
      if(!['ok','partial','unconfigured','failed'].includes(data?.status))throw Error();
      // Owner-authorized evidence is distinct from the bearer’s read-only rights.
      const probe=data.account?.ok&&Number.isSafeInteger(data.account.id)&&access.lastVkProbe(data.account.id);
      if(probe&&['pending','unknown','restored_unconfirmed','verified'].includes(probe.result)){
        data.ownerRenameProbe={at:probe.at,status:probe.result};
      }
      const creation=data.account?.ok&&Number.isSafeInteger(data.account.id)&&access.lastVkTestCreation(data.account.id);
      if(creation&&['pending','unknown','rejected','verified'].includes(creation.result)){
        data.ownerCreationProbe={at:creation.at,status:creation.result};
      }
      log(data.status);
      send(['ok','partial'].includes(data.status)?200:503,data);
    }catch{
      try{log('failed');}catch{/* Do not disclose storage errors. */}
      return unavailable();
    }
  };
}
