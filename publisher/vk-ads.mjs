import {open,rename,unlink,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {parseEnv} from 'node:util';

// Stage 1. The caller cannot select a destination, method, fields, user or date range.
// The only POST grants or refreshes OAuth for the owner's own advertiser account.
const base='https://ads.vk.ru/api/';
const tokenPath='v2/oauth2/token.json';
const pageSize=20;
const resources={
  campaigns:['ad_plans','id,status'],
  groups:['ad_groups','id,ad_plan_id,status'],
  ads:['banners','id,ad_group_id,status,moderation_status']
};
const object=x=>x!==null && typeof x==='object' && !Array.isArray(x);
const id=x=>Number.isSafeInteger(x)&&x>0;
const decimal=x=>typeof x==='number' && Number.isFinite(x) ||
  typeof x==='string' && /^-?\d{1,20}(?:\.\d{1,12})?$/.test(x);
const label=x=>typeof x==='string' && /^[a-z][a-z_]{0,40}$/.test(x);
const knownScopes=['read_ads','read_payments','create_ads','read_clients','create_clients',
  'create_agency_payments','read_manager_clients','edit_manager_clients'];
const tokenValue=value=>typeof value==='string'&&/^[!-~]{1,4096}$/.test(value);
// Optional dedicated file in the publisher's private accounts mount.
// Read on every check so removal/rotation takes effect without a restart.
export async function serverCredentials(stateDir,env=process.env){
  let file;
  try{
    file=await open(join(stateDir,'vk-ads.env'),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    const stat=await file.stat();
    if(!stat.isFile()||stat.nlink!==1||stat.size>4096||![0,process.geteuid()].includes(stat.uid)||
      ![0o600,0o400].includes(stat.mode&0o7777))return {};
    const values=parseEnv(await file.readFile('utf8'));
    return {VK_ADS_CLIENT_ID:values.VK_ADS_CLIENT_ID,VK_ADS_CLIENT_SECRET:values.VK_ADS_CLIENT_SECRET};
  }catch(e){return e.code==='ENOENT'?env:{};}
  finally{await file?.close();}
}
function permissions(raw){
  const values=Array.isArray(raw)?raw:typeof raw==='string'?raw.split(/[\s,]+/):[];
  const scopes=knownScopes.filter(name=>values.includes(name));
  return {scopes,createAdsDeclared:scopes.length?scopes.includes('create_ads'):null,writeTested:false};
}

// The CLI and the server share a limited OAuth token quota. Only one process can
// rotate a refresh token at a time. Never issue another grant on cache failure.
async function sharedGrant(dir,credentials,now,issue){
  const path=join(dir,'vk-ads-token.json');
  const binding=createHash('sha256').update(JSON.stringify([
    credentials.VK_ADS_CLIENT_ID,credentials.VK_ADS_CLIENT_SECRET
  ])).digest('hex');
  const lock=await open(path+'.lock','wx',0o600).catch(()=>{throw new CheckError('token_store_busy');});
  try{
    const f=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
      .catch(e=>{if(e.code!=='ENOENT')throw new CheckError('token_store');});
    let cached;
    if(f){
      try{
        const stat=await f.stat();
        if(!stat.isFile()||stat.nlink!==1||stat.size>16384||![0,process.geteuid()].includes(stat.uid)||
          ![0o600,0o400].includes(stat.mode&0o7777))throw new CheckError('token_store');
        cached=JSON.parse(await f.readFile('utf8'));
        if(cached?.binding!==binding)throw new CheckError('credential_mismatch');
        if(!tokenValue(cached.token)||!Number.isSafeInteger(cached.until))throw new CheckError('token_store');
        if(cached.until>now())return {...cached,rights:permissions(cached.rights?.scopes)};
        if(!tokenValue(cached.refresh))throw new CheckError('refresh_unavailable');
      }finally{await f.close();}
    }
    const fresh=await issue(cached?.refresh);
    const temp=path+'.'+randomUUID();
    try{
      await writeFile(temp,JSON.stringify({...fresh,binding}),{mode:0o600,flag:'wx'});
      await rename(temp,path);
    }catch{
      await unlink(temp).catch(()=>{});
      throw new CheckError('token_store');
    }
    return fresh;
  }finally{await lock.close();await unlink(path+'.lock');}
}

// Neither the provider's raw error/headers nor its arbitrary response fields leave this module.
class CheckError extends Error {
  constructor(reason,http){super(reason);this.http=http;}
}
function failure(error){
  return {ok:false,reason:error instanceof CheckError?error.message:'transport',
    ...(error?.http && error instanceof CheckError?{http:error.http}:{})};
}
function expect(ok){
  if(!ok)throw new CheckError('unexpected_shape');
}
async function json(response){
  if(!response.ok){
    await response.body?.cancel();
    throw new CheckError(response.status===429?'rate_limit':'http',response.status);
  }
  const chunks=[];
  let length=0;
  for await(const chunk of response.body){
    length+=chunk.byteLength;
    if(length>1024*1024)throw new CheckError('response_too_large');
    chunks.push(chunk);
  }
  try{
    const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(object(data)&&!data.error)return data;
  }catch{}
  throw new CheckError('unexpected_response',response.status);
}
async function request(fetchImpl,path,{token,body}={}){
  const headers={Accept:'application/json'};
  if(token)headers.Authorization='Bearer '+token;
  if(body)headers['Content-Type']='application/x-www-form-urlencoded';
  const response=await fetchImpl(base+path,{
    method:body?'POST':'GET',headers,body,redirect:'manual',signal:AbortSignal.timeout(6000)
  });
  return json(response);
}

function list(data,fields){
  expect(Array.isArray(data.items)&&data.items.length<=pageSize);
  const items=data.items.map(row=>{
    expect(id(row?.id)&&label(row.status));
    const value={id:row.id,status:row.status};
    for(const field of ['ad_plan_id','ad_group_id']){
      if(fields.includes(field)&&id(row[field]))value[field]=row[field];
    }
    if(fields.includes('moderation_status')&&label(row.moderation_status))value.moderationStatus=row.moderation_status;
    return value;
  });
  const count=Number.isSafeInteger(data.count)&&data.count>=items.length?data.count:null;
  return {ok:true,count,items,hasMore:count===null?null:count>items.length};
}
function day(time){
  return new Date(time).toISOString().slice(0,10);
}
function statistics(data,accountId,from,to){
  expect(Array.isArray(data.items)&&data.items.length<=1);
  const rows=[];
  for(const entry of data.items){
    expect(entry?.id===accountId&&Array.isArray(entry.rows)&&entry.rows.length<=7);
    for(const {date,base:values} of entry.rows){
      expect(typeof date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && date>=from && date<=to);
      expect(object(values)&&['shows','clicks','spent'].every(k=>decimal(values[k])));
      const summary={date};
      for(const key of ['shows','clicks','spent','goals','ctr','cpc','cpm']){
        if(decimal(values[key]))summary[key]=values[key];
      }
      rows.push(summary);
    }
  }
  return {ok:true,from,to,rows};
}

// Server-side only. Each caller has its own cooldown and shares the same on-disk grant.
export function createVkAuthorization({fetchImpl=fetch,now=Date.now,stateDir}={}){
  let session,nextAttempt=0;
  let previous;
  async function grant(credentials){
    if(previous?.VK_ADS_CLIENT_ID!==credentials.VK_ADS_CLIENT_ID||previous?.VK_ADS_CLIENT_SECRET!==credentials.VK_ADS_CLIENT_SECRET){
      previous={VK_ADS_CLIENT_ID:credentials.VK_ADS_CLIENT_ID,VK_ADS_CLIENT_SECRET:credentials.VK_ADS_CLIENT_SECRET};
      session=undefined;
      nextAttempt=0;
    }
    if(stateDir)return sharedGrant(stateDir,credentials,now,refresh=>issue(credentials,refresh));
    if(session&&session.until>now())return session;
    session=await issue(credentials,session?.refresh);
    return session;
  }
  async function issue(credentials,refresh){
    if(now()<nextAttempt)throw new CheckError('cooldown');
    nextAttempt=now()+60000;
    const body=new URLSearchParams({grant_type:refresh?'refresh_token':'client_credentials',
      client_id:credentials.VK_ADS_CLIENT_ID,client_secret:credentials.VK_ADS_CLIENT_SECRET});
    if(refresh)body.set('refresh_token',refresh);
    const data=await request(fetchImpl,tokenPath,{body});
    expect(tokenValue(data.access_token)
      && String(data.token_type||'bearer').toLowerCase()==='bearer');
    const ttl=Number(data.expires_in);
    expect(Number.isSafeInteger(ttl)&&ttl>0&&ttl<=31536000);
    return {token:data.access_token,refresh:tokenValue(data.refresh_token)?data.refresh_token:refresh,
      until:now()+Math.max(0,ttl-60)*1000,rights:permissions(data.scope)};
  }
  return {grant,reset(){session=undefined;}};
}

export function createVkAdsReport({env=process.env,fetchImpl=fetch,now=Date.now,stateDir,accountHash}={}){
  let pending;
  const authorization=createVkAuthorization({fetchImpl,now,stateDir});
  async function check(){
    const started=now();
    const result={version:1,checkedAt:new Date(started).toISOString(),status:'unconfigured',authenticated:false};
    const credentials=stateDir?await serverCredentials(stateDir,env):env;
    const {VK_ADS_CLIENT_ID,VK_ADS_CLIENT_SECRET}=credentials;
    if(!VK_ADS_CLIENT_ID?.trim()||!VK_ADS_CLIENT_SECRET?.trim())return result;
    let auth;
    try{auth=await authorization.grant(credentials);}
    catch(error){return {...result,status:'failed',oauth:failure(error)};}
    result.authenticated=true;
    result.permissions={...auth.rights,canCreateAds:null};
    let stop=false;
    async function read(key,path,project){
      // The client waits 48 s. Leave room for the final 6 s fetch and delivery.
      if(now()-started>39000)stop=true;
      if(stop){result[key]={ok:false,reason:'skipped'};return;}
      try{
        const data=await request(fetchImpl,path,{token:auth.token});
        result[key]=project(data);
      }catch(error){
        result[key]=failure(error);
        if(error.http===401)authorization.reset();
        if(error.http===401||error.http===429||!(error instanceof CheckError))stop=true;
      }
    }
    await read('account','v3/user.json?fields=id,status,currency,types,permissions',user=>{
      expect(id(user.id)&&label(user.status));
      if(accountHash)expect(user.status==='active'&&createHash('sha256').update('tomediya/vk/v1/'+user.id).digest('hex')===accountHash);
      if(typeof user.permissions?.can_create_ads==='boolean')result.permissions.canCreateAds=user.permissions.can_create_ads;
      return {ok:true,id:user.id,status:user.status,
        currency:typeof user.currency==='string'&&/^[A-Z]{3}$/.test(user.currency)?user.currency:null,
        types:Array.isArray(user.types)?user.types.filter(label).slice(0,8):[]};
    });
    if(accountHash&&!result.account.ok)return {...result,status:'failed',authenticated:false};
    await read('balance','v3/user.json?fields=id,account',user=>{
      expect(id(user.id)&&(!result.account.ok||user.id===result.account.id)&&decimal(user.account?.balance));
      return {ok:true,amount:user.account.balance};
    });
    for(const [key,[path,fields]] of Object.entries(resources)){
      await read(key,'v2/'+path+'.json?limit='+pageSize+'&offset=0&fields='+fields,data=>list(data,fields));
    }
    if(result.account.ok){
      const from=day(now()-7*86400000),to=day(now()-86400000);
      const path='v2/statistics/users/day.json?id='+result.account.id+'&date_from='+from+'&date_to='+to+'&metrics=base';
      await read('statistics',path,data=>statistics(data,result.account.id,from,to));
    }else result.statistics={ok:false,reason:'missing_account_id'};
    const checks=['account','balance','campaigns','groups','ads','statistics'].map(k=>result[k].ok);
    result.status=checks.every(Boolean)?'ok':checks.some(Boolean)?'partial':'failed';
    return result;
  }
  // Concurrent checks share a single grant and the same bounded series of GETs.
  return ()=>pending??=check().finally(()=>{pending=undefined;});
}
