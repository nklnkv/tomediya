// The signed client chooses VK Ads resources and parameters. Credentials,
// transport, account binding, audit and replay protection stay server-side.
import {isDeepStrictEqual} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';

const root='https://ads.vk.ru/api/';
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const privateField=/token|cookie|secret|signature|authorization|password|private[_-]?key|^headers$|^client_id$|^__proto__$|^constructor$|^prototype$/i;
function requireValid(value){if(!value)throw new TypeError('invalid_request');}
function shape(x,allowed){requireValid(record(x)&&Object.keys(x).every(k=>allowed.includes(k)));}
function route({path,query={}}){
  requireValid(typeof path==='string'&&path.length<=512&&/^v[1-9]\d?\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.json$/.test(path));
  requireValid(!/(?:^|\/)(?:oauth\d*|auth|tokens?|credentials|secrets?|access_tokens?|api_keys?|sessions?)(?:\/|\.)/i.test(path));
  requireValid(record(query));
  const params=new URLSearchParams();
  for(const [key,value] of Object.entries(query)){
    requireValid(/^[A-Za-z0-9_.\[\]-]{1,128}$/.test(key)&&!privateField.test(key)&&!/^_?method$/i.test(key));
    for(const v of Array.isArray(value)?value:[value]){
      requireValid(typeof v==='string'||typeof v==='boolean'||Number.isFinite(v));
      params.append(key,String(v));
    }
  }
  const url=root+path+(params.size?'?'+params:'');
  requireValid(url.length<=16000);
  return url;
}
function subset(data,expected){
  if(!record(expected))return isDeepStrictEqual(data,expected);
  return record(data)&&Object.entries(expected).every(([k,v])=>Object.hasOwn(data,k)&&subset(data[k],v));
}
function safeJson(text,credentials){
  return JSON.parse(text,(key,value)=>{
    if(privateField.test(key))return undefined;
    if(typeof value==='string'&&credentials.some(c=>c&&value.includes(c)))return undefined;
    return value;
  });
}
async function responseJson(response,credentials){
  if(response.status===204)return null;
  const bytes=[];
  let total=0;
  for await(const part of response.body??[]){
    total+=part.length;
    requireValid(total<960*1024);
    bytes.push(part);
  }
  if(!total)return null;
  return safeJson(Buffer.concat(bytes).toString('utf8'),credentials);
}
function payload(action){
  if(action.form!==undefined){
    requireValid(action.body===undefined&&record(action.form));
    const data=new FormData();
    for(const [name,v] of Object.entries(action.form)){
      requireValid(/^[A-Za-z0-9_.\[\]-]{1,100}$/.test(name)&&!privateField.test(name));
      if(typeof v==='string')data.append(name,v);
      else{
        shape(v,['filename','type','base64']);
        requireValid(typeof v.filename==='string'&&/^[\w.-]{1,160}$/.test(v.filename)&&
          typeof v.type==='string'&&/^[\w.+-]+\/[\w.+-]+$/.test(v.type)&&
          typeof v.base64==='string'&&v.base64.length>0&&Buffer.from(v.base64,'base64').toString('base64')===v.base64);
        data.append(name,new Blob([Buffer.from(v.base64,'base64')],{type:v.type}),v.filename);
      }
    }
    return data;
  }
  if(action.body===undefined)return undefined;
  requireValid(record(action.body)||Array.isArray(action.body));
  return JSON.stringify(action.body);
}
export function vkRequest(input,readOnly,{token,fetchImpl,credentials=[]}){
  shape(input,readOnly?['op','method','path','query']:['op','method','path','query','body','form','check','intent']);
  requireValid(input.op==='request'&&(readOnly?input.method==='GET':['POST','PUT','PATCH','DELETE'].includes(input.method)));
  if(input.intent!==undefined)requireValid(typeof input.intent==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(input.intent));
  const url=route(input),body=payload(input);
  const guard=input.check;
  let guardUrl;
  if(guard!==undefined){
    shape(guard,['path','query','before','after']);
    requireValid(record(guard.before)&&record(guard.after)&&Object.keys(guard.before).length&&Object.keys(guard.after).length&&
      !isDeepStrictEqual(guard.before,guard.after));
    guardUrl=route(guard);
  }
  async function send(target,method='GET',data){
    const headers={Accept:'application/json',Authorization:'Bearer '+token};
    if(typeof data==='string')headers['Content-Type']='application/json';
    const fetchOnce=()=>fetchImpl(target,{method,headers,body:data,redirect:'error',cache:'no-store',
      signal:AbortSignal.timeout(method==='GET'?12000:38000)});
    let r=await fetchOnce();
    if(method==='GET'&&r.status===429){
      const seconds=Number(r.headers?.get('retry-after')??3);
      if(Number.isFinite(seconds)&&seconds>=0&&seconds<=8){
        await r.body?.cancel();
        await delay(Math.max(1000,seconds*1000));
        r=await fetchOnce();
      }
    }
    const response=await responseJson(r,[token,...credentials]);
    return {http:r.status,response,ok:r.ok&&!response?.error&&!response?.errors};
  }
  async function matches(side){
    if(!guard)return true;
    const r=await send(guardUrl);
    return r.ok&&subset(r.response,guard[side]);
  }
  return {send:()=>send(url,input.method,body),matches,checked:Boolean(guard)};
}
