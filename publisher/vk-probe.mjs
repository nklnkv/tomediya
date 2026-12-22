// One reversible name check on an empty, explicitly designated, stopped test plan.
// This module is never called by the report reader or by a scheduled task.
import {createHash,randomBytes} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {createVkAuthorization,serverCredentials} from './vk-ads.mjs';
import {readerOrigin} from './vk-reader.mjs';

export const probePath='/account/vk-probe';
const original='Томедия VK TEST';
const base='https://ads.vk.ru/api/';
const validId=n=>Number.isSafeInteger(n)&&n>0&&n<=0xffffffff;
const digest=s=>createHash('sha256').update(s).digest('hex');
const reject=(status,error)=>({status,data:{error}});
const hold=()=>reject(503,'Результат не подтверждён. Не повторяйте проверку. Сверьте название и статус вручную.');
const ineligible=()=>reject(409,'Нужна отдельная остановленная кампания «Томедия VK TEST» без групп. Проверьте её ID и состояние в VK.');
const expired=()=>reject(409,'Предпросмотр недействителен. Сначала проверьте кампанию без изменений.');
const planFields=['id','name','status','updated','budget_limit','budget_limit_day','date_start','date_end'];
const validLimit=x=>typeof x==='number'&&Number.isFinite(x)||typeof x==='string'&&/^-?\d+(\.\d+)?$/.test(x);
const validDate=x=>x===null||typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x);

function testPlan(fetchImpl,token,id){
  const path=base+'v2/ad_plans/'+id+'.json';
  const headers={Accept:'application/json',Authorization:'Bearer '+token};
  const read=async url=>{
    const r=await fetchImpl(url,{method:'GET',headers,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6000)});
    if(r.status!==200)throw Error('read');
    const data=await r.json();
    if(!data||data.error)throw Error('read');
    return data;
  };
  async function snapshot(){
    const user=await read(base+'v3/user.json?fields=id,status,permissions');
    if(!validId(user.id)||user.status!=='active'||user.permissions?.can_create_ads!==true)throw Error('account');
    // A partial page or a missing parent link must never qualify as an empty plan.
    const groups=await read(base+'v2/ad_groups.json?limit=20&offset=0&fields=id,ad_plan_id,status&_status__in=active,blocked,deleted');
    if(!Array.isArray(groups.items)||groups.items.length>20||groups.count!==groups.items.length||
      (groups.offset!==undefined&&groups.offset!==0)||new Set(groups.items.map(g=>g.id)).size!==groups.count||
      groups.items.some(g=>!validId(g.id)||!validId(g.ad_plan_id)))throw Error('incomplete');
    if(groups.items.some(g=>g.ad_plan_id===id))return null;
    const plan=await read(path+'?fields='+planFields.join(','));
    if(plan.id!==id||plan.status!=='blocked'||typeof plan.updated!=='string'||!plan.updated||
      !validLimit(plan.budget_limit)||!validLimit(plan.budget_limit_day)||
      !validDate(plan.date_start)||!validDate(plan.date_end))return null;
    const {name,updated}=plan;
    const stable={account:user.id,id,status:plan.status,total:plan.budget_limit,daily:plan.budget_limit_day,
      start:plan.date_start,end:plan.date_end};
    return {name,updated,stable};
  }
  async function rename(name){
    // No redirect, retry, PATCH of a full VK object, or caller-provided name.
    const r=await fetchImpl(path,{method:'POST',headers:{...headers,'Content-Type':'application/json'},
      body:JSON.stringify({name}),redirect:'error',signal:AbortSignal.timeout(6000)});
    await r.body?.cancel();
    return r.status===200||r.status===204;
  }
  return {snapshot,rename};
}

export function createVkProbe({origin,env=process.env,fetchImpl=fetch,now=Date.now}={}){
  let pending,busy=false,authorization;
  return async function probe({store,key,fields,dir}){
    const admin=store.readerAdmin(key);
    if(origin!==readerOrigin||!admin)return reject(403,'Доступ запрещён.');
    const actor=admin.name;
    const action=fields.get('action');
    const preview=action==='preview';
    const allowed=preview?['action','id']:['action','nonce','code'];
    if((!preview&&action!=='confirm')||fields.size!==allowed.length||allowed.some(k=>fields.getAll(k).length!==1))
      return reject(400,'Проверьте поля формы.');
    if(busy)return reject(409,'Проверка уже выполняется.');
    try{store.limit('vk-probe:'+actor,8);}catch{return reject(429,'Слишком много запросов. Подождите пять минут.');}
    let id,approved;
    if(preview){
      pending=undefined;
      id=Number(fields.get('id'));
      if(!validId(id)||String(id)!==fields.get('id'))return reject(400,'Проверьте ID кампании.');
    }else{
      if(!pending||pending.session!==digest(key)||pending.nonce!==fields.get('nonce')||now()>=pending.until)return expired();
      approved=pending;
      pending=undefined;
      id=approved.id;
      try{store.confirmReader(key,actor,fields.get('code'));}
      catch{return reject(403,'Нужен новый код из аутентификатора. Проверьте кампанию заново.');}
    }
    busy=true;
    let reserved=false,target;
    try{
      const credentials=await serverCredentials(dir,env);
      if(!credentials.VK_ADS_CLIENT_ID?.trim()||!credentials.VK_ADS_CLIENT_SECRET?.trim())
        return reject(409,'Нет подключения к VK.');
      authorization??=createVkAuthorization({fetchImpl,now,stateDir:dir});
      const auth=await authorization.grant(credentials);
      if(auth.rights.createAdsDeclared===false||auth.until-now()<90000)
        return reject(409,'Не подтверждены права или достаточный срок авторизации VK.');
      const client=testPlan(fetchImpl,auth.token,id);
      const before=await client.snapshot();
      if(!before||before.name!==original)return ineligible();
      if(store.readerAdmin(key)?.name!==actor)return reject(403,'Сеанс завершён.');
      target=before.stable.account+'/'+id;
      if(preview){
        const temporary=original+' '+randomBytes(6).toString('hex');
        const nonce=randomBytes(24).toString('base64url');
        pending={nonce,session:digest(key),until:now()+120000,id,before,temporary};
        store.log(actor,'vk-probe:preview',target);
        return {status:200,data:{id,name:original,temporary,nonce}};
      }
      if(now()>=approved.until||!isDeepStrictEqual(approved.before,before))return expired();
      const {temporary}=approved;
      if(!store.reserveVkProbe(actor,target,original+' → '+temporary))
        return reject(409,'Проба для этой кампании уже начата или завершена. Проверьте состояние в VK.');
      reserved=true;
      // Even if the first response is lost, inspect the object once. Only an exact
      // match of our unique marker can authorize the distinct compensating change.
      const renamed=await client.rename(temporary).catch(()=>false);
      const after=await client.snapshot();
      if(after?.name!==temporary||!isDeepStrictEqual(before.stable,after.stable))throw Error('unconfirmed');
      if(!isDeepStrictEqual(after,await client.snapshot()))throw Error('conflict');
      // Compensation is part of the one owner-approved operation, even on logout.
      const reverted=await client.rename(original).catch(()=>false);
      const final=await client.snapshot();
      if(final?.name!==original||!isDeepStrictEqual(before.stable,final.stable))throw Error('unconfirmed');
      store.log(actor,'vk-probe:finish',target,renamed&&reverted?'verified':'restored_unconfirmed');
      if(!renamed||!reverted)return reject(409,'Исходное название восстановлено. VK не подтвердил оба ответа. Пробу не повторяйте.');
      return {status:200,data:{id,verified:true}};
    }catch(error){
      if(reserved){
        store.log(actor,'vk-probe:finish',target,'unknown');
        return hold();
      }
      if(error.message==='incomplete')return reject(409,'Не удалось получить полный список групп VK. Изменения заблокированы.');
      return reject(409,'Не удалось сверить данные VK. Команда изменения не отправлена.');
    }finally{busy=false;}
  };
}
