// A single empty, stopped test plan and one separate reversible name check.
// This module is never called by the report reader or by a scheduled task.
import {createHash,randomBytes} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {createVkAuthorization,serverCredentials,testPlanName as original,sameTestPlan as sameTest} from './vk-ads.mjs';
import {readerOrigin} from './vk-reader.mjs';

export const probePath='/account/vk-probe';
const base='https://ads.vk.ru/api/';
const validId=n=>Number.isSafeInteger(n)&&n>0&&n<=0xffffffff;
const digest=s=>createHash('sha256').update(s).digest('hex');
const reject=(status,error)=>({status,data:{error}});
const hold=()=>reject(503,'Результат не подтверждён. Не повторяйте проверку. Сверьте название и статус вручную.');
const ineligible=()=>reject(409,'Нужна отдельная остановленная кампания «Томедия VK TEST» без групп. Проверьте её ID и состояние в VK.');
const expired=()=>reject(409,'Предпросмотр недействителен. Сначала проверьте кампанию без изменений.');
const reserved=error=>({status:409,data:{error,creationReserved:true}});
const alreadyTried=()=>reserved('Попытка создания уже зарегистрирована. Проверьте кабинет VK, не повторяйте запрос.');
const knownCodes=new Set(['validation_failed','permission_required','access_denied','invalid_token','required',
  'max_value','min_value','bad_value','bad_items','read_only_field','duplicate_value','required_value',
  'required_one_of_value','unallowed_value','unallowed_field','pricelist_not_found']);
function rejectionDetail(status,error){
  // Never reflect or persist arbitrary messages, field names, values, identifiers or headers.
  const detail=['HTTP '+status];
  if(knownCodes.has(error?.code))detail.push(error.code);
  for(const key of ['objective','ad_groups','campaigns','banners','package_id','name','status','budget_limit','budget_limit_day','autobidding_mode',
    'date_start','date_end','max_price','priced_goal','pricelist_id','enable_offline_goals','enable_utm']){
    if(!Object.hasOwn(error?.fields||{},key))continue;
    const code=error.fields[key]?.code;
    detail.push(knownCodes.has(code)?key+' ('+code+')':key);
  }
  return detail.join(', ');
}
const planFields=['id','name','status','updated','budget_limit','budget_limit_day','date_start','date_end'];
const validLimit=x=>typeof x==='number'&&Number.isFinite(x)||typeof x==='string'&&/^-?\d+(\.\d+)?$/.test(x);
const validDate=x=>x===null||typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x);

function testPlan(fetchImpl,token){
  const listPath=base+'v2/ad_plans.json';
  const planPath=id=>base+'v2/ad_plans/'+id+'.json';
  const headers={Accept:'application/json',Authorization:'Bearer '+token};
  const read=async url=>{
    const r=await fetchImpl(url,{method:'GET',headers,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6000)});
    if(r.status!==200)throw Error('read');
    const data=await r.json();
    if(!data||data.error)throw Error('read');
    return data;
  };
  async function account(){
    const user=await read(base+'v3/user.json?fields=id,status,permissions');
    if(!validId(user.id)||user.status!=='active'||user.permissions?.can_create_ads!==true)throw Error('account');
    return user.id;
  }
  async function inventory(resource,fields){
    // A partial page or a missing parent link must never qualify as an empty plan.
    const page=await read(base+'v2/'+resource+'.json?limit=20&offset=0&fields='+fields+'&_status__in=active,blocked,deleted');
    if(!Array.isArray(page.items)||page.items.length>20||page.count!==page.items.length||
      (page.offset!==undefined&&page.offset!==0)||new Set(page.items.map(row=>row.id)).size!==page.count||
      page.items.some(row=>!validId(row.id)))throw Error('incomplete');
    return page.items;
  }
  async function campaigns(){
    const rows=await inventory('ad_plans','id,name,status');
    if(rows.some(row=>typeof row.name!=='string'||!row.name.trim()||
      !['active','blocked','deleted'].includes(row.status)))throw Error('incomplete');
    return rows;
  }
  async function groupParents(){
    const groups=await inventory('ad_groups','id,ad_plan_id,status');
    if(groups.some(g=>!validId(g.ad_plan_id)))throw Error('incomplete');
    return new Set(groups.map(g=>g.ad_plan_id));
  }
  async function snapshot(id){
    const owner=await account();
    if((await groupParents()).has(id))return null;
    const plan=await read(planPath(id)+'?fields='+planFields.join(','));
    if(plan.id!==id||plan.status!=='blocked'||typeof plan.updated!=='string'||!plan.updated||
      !validLimit(plan.budget_limit)||!validLimit(plan.budget_limit_day)||
      !validDate(plan.date_start)||!validDate(plan.date_end))return null;
    const {name,updated}=plan;
    const stable={account:owner,id,status:plan.status,total:plan.budget_limit,daily:plan.budget_limit_day,
      start:plan.date_start,end:plan.date_end};
    return {name,updated,stable};
  }
  async function create(){
    const r=await fetchImpl(listPath,{method:'POST',headers:{...headers,'Content-Type':'application/json'},
      body:JSON.stringify({name:original,status:'blocked',ad_groups:[]}),redirect:'error',signal:AbortSignal.timeout(8000)});
    if([400,401,403,422].includes(r.status)){
      const error=(await r.json().catch(()=>null))?.error;
      return {rejected:true,detail:rejectionDetail(r.status,error)};
    }
    if(r.status!==200)return {};
    const data=await r.json();
    if(data.error||!validId(data.id)||(data.ad_groups!==undefined&&
      (!Array.isArray(data.ad_groups)||data.ad_groups.length)))return {};
    return {id:data.id};
  }
  async function verifyCreated(id,owner){
    if(await account()!==owner||(await groupParents()).has(id))return false;
    const plan=await read(planPath(id)+'?fields=id,name,status');
    return plan.id===id&&plan.name===original&&plan.status==='blocked';
  }
  async function rename(id,name){
    // No redirect, retry, PATCH of a full VK object, or caller-provided name.
    const r=await fetchImpl(planPath(id),{method:'POST',headers:{...headers,'Content-Type':'application/json'},
      body:JSON.stringify({name}),redirect:'error',signal:AbortSignal.timeout(6000)});
    await r.body?.cancel();
    return r.status===200||r.status===204;
  }
  return {snapshot,rename,account,campaigns,groupParents,create,verifyCreated};
}

async function createStopped({client,store,actor,key}){
  if(store.hasVkTestCreation())return alreadyTried();
  const owner=await client.account();
  const before=await client.campaigns();
  if(before.length>=20)throw Error('incomplete');
  if(before.some(sameTest))return reject(409,'Тестовая кампания уже есть. Проверьте её ID в VK.');
  // Check that the entire group inventory is readable before attempting creation.
  await client.groupParents();
  if(store.readerAdmin(key)?.name!==actor)return reject(403,'Сеанс завершён.');
  if(!store.reserveVkTestCreation(actor,owner))return alreadyTried();
  const finish=status=>store.log(actor,'vk-create:finish',owner,status);
  try{
    const reply=await client.create().catch(()=>({}));
    if(reply.rejected){
      finish('rejected');
      try{store.log(actor,'vk-create:reason',owner,reply.detail);}catch{/* Preserve the recorded rejection. */}
      return reserved('VK отклонил создание пустой остановленной кампании. '+reply.detail+'. Повторной отправки не будет.');
    }
    const after=await client.campaigns();
    const matches=after.filter(sameTest);
    const plan=matches[0];
    if(matches.length!==1||plan.name!==original||plan.status!=='blocked'||after.length!==before.length+1||
      before.some(prev=>!after.some(row=>row.id===prev.id&&row.status===prev.status&&row.name===prev.name))||
      before.some(prev=>prev.id===plan.id)||!await client.verifyCreated(plan.id,owner)||plan.id!==reply.id)
      throw Error('unconfirmed');
    store.log(actor,'vk-create:plan',owner,String(plan.id));
    finish('verified');
    return {status:200,data:{id:plan.id,verified:true,name:original,created:true}};
  }catch{
    try{finish('unknown');}catch{/* The durable reservation still prevents a second POST. */}
    return hold();
  }
}

export function createVkProbe({origin,env=process.env,fetchImpl=fetch,now=Date.now}={}){
  let pending,busy=false,authorization;
  return async function probe({store,key,fields,dir}){
    const admin=store.readerAdmin(key);
    if(origin!==readerOrigin||!admin)return reject(403,'Доступ запрещён.');
    const actor=admin.name;
    const action=fields.get('action');
    const preview=action==='preview';
    const creating=action==='create';
    const allowed=creating?['action','code']:preview?['action','id']:['action','nonce','code'];
    if((!preview&&!creating&&action!=='confirm')||fields.size!==allowed.length||allowed.some(k=>fields.getAll(k).length!==1))
      return reject(400,'Проверьте поля формы.');
    if(busy)return reject(409,'Проверка уже выполняется.');
    try{store.limit('vk-probe:'+actor,8);}catch{return reject(429,'Слишком много запросов. Подождите пять минут.');}
    let id,approved;
    if(preview){
      pending=undefined;
      id=Number(fields.get('id'));
      if(!validId(id)||String(id)!==fields.get('id'))return reject(400,'Проверьте ID кампании.');
    }else{
      if(!creating){
        if(!pending||pending.session!==digest(key)||pending.nonce!==fields.get('nonce')||now()>=pending.until)return expired();
        approved=pending;
        id=approved.id;
      }
      pending=undefined;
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
      const client=testPlan(fetchImpl,auth.token);
      if(creating)return await createStopped({client,store,actor,key});
      const before=await client.snapshot(id);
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
      const renamed=await client.rename(id,temporary).catch(()=>false);
      const after=await client.snapshot(id);
      if(after?.name!==temporary||!isDeepStrictEqual(before.stable,after.stable))throw Error('unconfirmed');
      if(!isDeepStrictEqual(after,await client.snapshot(id)))throw Error('conflict');
      // Compensation is part of the one owner-approved operation, even on logout.
      const reverted=await client.rename(id,original).catch(()=>false);
      const final=await client.snapshot(id);
      if(final?.name!==original||!isDeepStrictEqual(before.stable,final.stable))throw Error('unconfirmed');
      store.log(actor,'vk-probe:finish',target,renamed&&reverted?'verified':'restored_unconfirmed');
      if(!renamed||!reverted)return reject(409,'Исходное название восстановлено. VK не подтвердил оба ответа. Пробу не повторяйте.');
      return {status:200,data:{id,verified:true}};
    }catch(error){
      if(reserved){
        store.log(actor,'vk-probe:finish',target,'unknown');
        return hold();
      }
      if(error.message==='incomplete')return reject(409,'Не удалось получить полные данные VK. Изменения заблокированы.');
      return reject(409,'Не удалось сверить данные VK. Команда изменения не отправлена.');
    }finally{busy=false;}
  };
}
