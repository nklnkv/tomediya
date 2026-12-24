import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {serverCredentials,createVkAuthorization} from './vk-ads.mjs';
import {draftRequest} from './vk-draft.mjs';
import {creativeRequest,bannerBody,creativeId} from './vk-creatives.mjs';
import {optimization,confirmedPurchase,purchasePackage,purchaseGoal,purchaseState} from './vk-goals.mjs';
import {vkRequest} from './vk-request.mjs';
import {pixelReport} from './vk-pixel.mjs';
import {audienceCatalog,readCreatives} from './vk-inventory.mjs';

const base='https://ads.vk.ru/api/';
const hash=s=>createHash('sha256').update(s).digest('hex');
const goodId=id=>Number.isSafeInteger(id)&&id>0;
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const result=(status,data)=>({status,data});
const fail=(error,status=409)=>result(status,{error});
class Blocked extends Error{}
function check(ok,msg='invalid_action'){if(!ok)throw new Blocked(msg);}
function exact(x,keys){check(record(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k)));}
const normal=s=>s.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
const allowedCodes=new Set(['validation_failed','permission_required','access_denied','invalid_token','required',
  'max_value','min_value','bad_value','bad_items','read_only_field','duplicate_value','required_value',
  'required_one_of_value','unallowed_value','unallowed_field','invalid_package','empty','not_found',
  'can_not_set','not_allowed','bad_request','invalid_request','unsupported','invalid_format','forbidden',
  'not_allowed_for_package','inconsistent_priced_goal','invalid_goal','goal_not_found','wrong_package',
  'one_url_object_id','ad_group_one_url','url_not_checked','url_not_valid','bad_length','bad_size','bad_width','bad_height']);
const fields=new Set(('name objective ad_groups campaigns banners status ad_plan_id ad_group_id campaign_id age_restrictions '+
  'package_id price max_price budget_limit budget_limit_day autobidding_mode targetings geo regions age age_list expand '+
  'priced_goal source_id segments urls url primary content textblocks icon_256x256 image_600x600 image_1080x607 image_607x1080 '+
  'title_40_vkads text_90 cta_sites_full date_start date_end delivery file flags').split(' '));
function rejection(http,data){
  const issues=[];
  function walk(x,path,depth){
    if(depth>8||!record(x)&&!Array.isArray(x)||issues.length>=16)return;
    const code=allowedCodes.has(x.code)?x.code:undefined;
    if(path||code)issues.push({field:path||'request',code});
    for(const [key,v] of Object.entries(x)){
      if(['fields','errors','items'].includes(key)||/^\d{1,2}$/.test(key))walk(v,path,depth+1);
      else if(fields.has(key))walk(v,path?path+'.'+key:key,depth+1);
    }
  }
  walk(data?.error??data?.errors,'',0);
  return {http,issues};
}
const resources={plan:'ad_plans',group:'ad_groups',banner:'banners'};
const projection={plan:'id,name,status',group:'id,ad_plan_id,name,status',banner:'id,ad_group_id,status'};
const allowedOps=['create','group','url','image','copy','rename','pause','budget','audience','bid','purchase'];
function api(fetchImpl,token){
  const headers={Accept:'application/json',Authorization:'Bearer '+token};
  async function get(path){
    const read=()=>fetchImpl(base+path,{method:'GET',headers,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(9000)});
    let r=await read();
    // At most one delayed retry for reads. Never replay a VK write.
    if(r.status===429){
      const wait=Number(r.headers.get('retry-after')??3);
      if(Number.isFinite(wait)&&wait>=0&&wait<=8){
        await r.body?.cancel();
        await delay(Math.max(1000,wait*1000));
        r=await read();
      }
    }
    check(r.status===200,'read_'+path.split('?')[0].split('/')[1].split('.')[0]+'_'+r.status);
    const data=await r.json();
    check(record(data)&&!data.error,'invalid_read');
    return data;
  }
  async function inventory(kind){
    const out=[];
    const fields=projection[kind];
    for(let page=0;page<10;page++){
      const data=await get('v2/'+resources[kind]+'.json?limit=20&offset='+out.length+'&fields='+fields+'&_status__in=active,blocked,deleted');
      check(Array.isArray(data.items)&&data.items.length<=20&&Number.isSafeInteger(data.count)&&data.count>=0&&
        (data.offset===undefined||data.offset===out.length),'incomplete_'+kind);
      for(const row of data.items){
        check(goodId(row?.id)&&['blocked','active','deleted'].includes(row.status)&&
          (kind==='banner'?goodId(row.ad_group_id):typeof row.name==='string'&&row.name.trim())&&
          (kind!=='group'||goodId(row.ad_plan_id)),'invalid_'+kind);
        out.push(Object.fromEntries(fields.split(',').map(k=>[k,row[k]])));
      }
      if(out.length===data.count&&new Set(out.map(row=>row.id)).size===out.length)return out.sort((a,b)=>a.id-b.id);
      check(out.length<data.count&&data.items.length===20,'incomplete_'+kind);
    }
    throw new Blocked('incomplete_'+kind);
  }
  async function list(){
    const [plan,group,banner]=await Promise.all(['plan','group','banner'].map(inventory));
    return {plan,group,banner};
  }
  async function write({path,body}){
    const form=body instanceof FormData;
    // Exactly one request. A missing response is never interpreted as permission to try again.
    const response=await fetchImpl(base+path,{method:'POST',redirect:'error',signal:AbortSignal.timeout(form?22000:40000),
      headers:form?headers:{...headers,'Content-Type':'application/json'},body:form?body:JSON.stringify(body)});
    const data=await response.json().catch(()=>null);
    if([400,401,403,405,422].includes(response.status)&&!data?.id)
      return {rejected:rejection(response.status,data)};
    check([200,201,204].includes(response.status)&&!data?.error&&!data?.errors,'unknown_response');
    return {data};
  }
  return {get,list,write};
}

async function catalog(client){
  const [packages,cities]=await Promise.all([
    client.get('v2/packages.json?fields=id,status,objective,package_request,banner_format_id,paid_event_type,priced_event_type,url_types,flags'),
    client.get('v2/regions.json?_q=Tomsk&fields=id,parent_id,name,type,flags')]);
  const matches=packages.items?.filter(p=>p.id===3232)??[];
  const p=matches[0];
  check(matches.length===1&&p.status==='active'&&p.package_request==='allowed'&&
    [p.objective].flat().includes('site_conversions')&&Array.isArray(p.flags)&&!p.flags.includes('no_create_campaigns'),'package_unconfirmed');
  const citiesFound=cities.items?.filter(r=>r.id===5568&&r.parent_id===126&&r.type==='city'&&/^(Tomsk|Томск)$/iu.test(r.name))??[];
  check(citiesFound.length===1,'city_unconfirmed');
}
function find(list,kind,id){
  const obj=list[kind].find(r=>r.id===id);
  check(obj,'not_found');
  return obj;
}
function ownedPath(list,kind,id,owned,allowActive=false){
  check(Object.hasOwn(resources,kind)&&goodId(id));
  const obj=find(list,kind,id);
  check(owned(kind,id),'not_managed');
  check(obj.status==='blocked'||allowActive&&obj.status==='active','object_not_stopped');
  if(kind==='banner')ownedPath(list,'group',obj.ad_group_id,owned,allowActive);
  if(kind==='group')ownedPath(list,'plan',obj.ad_plan_id,owned,allowActive);
  return obj;
}
function at(kind,id){return 'v2/'+resources[kind]+'/'+id+'.json';}
async function groupInfo(client,id){
  const group=await client.get(at('group',id)+'?fields=id,status,ad_plan_id,package_id,age_restrictions,targetings,budget_limit_day,max_price');
  check(group.id===id&&group.status==='blocked','group_changed');
  const t=group.targetings;
  const age=t?.age?.age_list;
  const regions=t?.geo?.regions??t?.regions;
  return {city:regions?.length===1&&regions[0]===5568,adult:group.age_restrictions==='18+'&&
    Array.isArray(age)&&age.length>0&&age.every(n=>Number.isInteger(n)&&n>=18&&n<=75)&&t.age.expand!==true,
    plan:group.ad_plan_id,package:group.package_id,daily:group.budget_limit_day??null,
    ceiling:group.max_price??null,segments:Array.isArray(t?.segments)?t.segments.filter(goodId):[]};
}
function stopped(before,kind,id,owned){return ownedPath(before,kind,id,owned);}
function actionShape(action){
  check(record(action)&&allowedOps.includes(action.op));
  if(action.op==='create'||action.op==='group'){
    const {banner,banners,segments,optimizePurchases,...rest}=action;
    check(rest.budget===undefined||rest.budget<=100000,'invalid_budget');
    if(banners!==undefined){
      check(banner===undefined&&Array.isArray(banners)&&banners.length>0&&banners.length<=30);
      check(new Set(banners.map(b=>normal(b.name))).size===banners.length,'duplicate_name');
    }
    const items=banners??(banner===undefined?[]:[banner]);
    const bodies=items.map(bannerBody);
    const request=draftRequest(rest,bodies[0]);
    const group=action.op==='create'?request.body[rest.schema??'campaigns'][0]:request.body;
    group.banners.push(...bodies.slice(1));
    if(optimizePurchases!==undefined){
      check(optimizePurchases===true&&items.length>0&&rest.budget>0);
      group.package_id=purchasePackage;
      group.priced_goal=purchaseGoal;
    }
    if(segments!==undefined){
      check(Array.isArray(segments)&&segments.length>0&&segments.length<=20&&
        segments.every(goodId)&&new Set(segments).size===segments.length);
      group.targetings.segments=[...segments];
    }
    return request;
  }
  if(action.op==='purchase'){
    exact(action,['op','group']);
    check(goodId(action.group));
    return {path:at('group',action.group),body:{package_id:purchasePackage,priced_goal:purchaseGoal}};
  }
  if(action.op==='pause'){
    exact(action,['op','kind','id']);
    check(Object.hasOwn(resources,action.kind)&&goodId(action.id));
    return {path:at(action.kind,action.id),body:{status:'blocked'}};
  }
  if(action.op==='rename'){
    const kind=Object.hasOwn(action,'plan')?'plan':'group';
    exact(action,['op',kind,'name']);
    check(goodId(action[kind])&&typeof action.name==='string'&&action.name.trim()===action.name&&
      action.name.length>0&&action.name.length<=100&&!/[\p{Cc}\p{Cf}]/u.test(action.name));
    return {path:at(kind,action[kind]),body:{name:action.name}};
  }
  if(action.op==='budget'||action.op==='bid'){
    exact(action,['op','group','rub']);
    check(goodId(action.group)&&Number.isInteger(action.rub)&&action.rub>0&&action.rub<=100000);
    return {path:at('group',action.group),body:{[action.op==='budget'?'budget_limit_day':'max_price']:action.rub}};
  }
  if(action.op==='audience'){
    exact(action,['op','group','segments']);
    check(goodId(action.group)&&Array.isArray(action.segments)&&action.segments.length>0&&
      action.segments.length<=20&&action.segments.every(goodId)&&new Set(action.segments).size===action.segments.length);
    return {path:at('group',action.group),body:{targetings:{segments:action.segments}}};
  }
  return creativeRequest(action);
}
const sortIds=a=>[...a].sort((a,b)=>a-b);
function normalized(x){
  if(Array.isArray(x))return x.map(normalized);
  if(record(x))return Object.fromEntries(Object.keys(x).sort().map(k=>[k,normalized(x[k])]));
  return x;
}
function identity(input){return hash(JSON.stringify(normalized(input)));}
function noDuplicate(rows,name,id){
  check(!rows.some(r=>r.id!==id&&normal(r.name)===normal(name)),'duplicate_name');
}
async function prepare(client,a,req,owned){
  // Uploading standalone assets cannot change the campaign tree. This also keeps
  // their duplicate protection valid across unrelated inventory changes.
  if(a.op==='image'||a.op==='url')return {before:null,current:null};
  const before=await client.list();
  let current=null;
  if(['create','group'].includes(a.op)){
    if(a.op==='create')noDuplicate(before.plan,a.name);
    else stopped(before,'plan',a.plan,owned);
    noDuplicate(before.group.filter(g=>g.ad_plan_id===a.plan),a.groupName);
    for(const banner of a.banners??(a.banner?[a.banner]:[]))for(const [field,id] of Object.entries(banner)){
      if(field.endsWith('Id'))check(owned(field==='urlId'?'url':'image',id),'unverified_asset');
    }
    await catalog(client);
    if(a.optimizePurchases)check(await confirmedPurchase(client),'purchase_unconfirmed');
  }else if(a.op==='purchase'){
    const group=stopped(before,'group',a.group,owned);
    const ads=before.banner.filter(b=>b.ad_group_id===a.group&&b.status!=='deleted');
    check(ads.length>0&&ads.every(b=>b.status==='blocked'&&owned('banner',b.id)),'banner_changed');
    check(await confirmedPurchase(client),'purchase_unconfirmed');
    current=await purchaseState(client,a.group);
    check(current?.package===3232&&current.priced===1&&!current.goal?.name&&!current.goal?.source_id&&
      current.settings.plan===group.ad_plan_id,'unexpected_optimization');
  }else if(a.op==='rename'){
    const kind=a.plan?'plan':'group';
    const obj=stopped(before,kind,a[kind],owned);
    noDuplicate(before[kind],a.name,obj.id);
    check(obj.name!==a.name,'unchanged');
  }else if(a.op==='copy'){
    stopped(before,'banner',a.banner,owned);
    const ad=await client.get(at('banner',a.banner)+'?fields=id,status,textblocks');
    check(ad.id===a.banner&&ad.status==='blocked'&&record(ad.textblocks),'banner_changed');
    current=ad.textblocks;
  }else if(a.op==='pause'){
    check(ownedPath(before,a.kind,a.id,owned,true).status==='active','already_stopped');
  }else if(['budget','bid','audience'].includes(a.op)){
    stopped(before,'group',a.group,owned);
    current=await groupInfo(client,a.group);
    check(current.adult&&current.city&&[3232,purchasePackage].includes(current.package),'check_targeting');
    if(a.op==='audience'){
      // Reassert mandatory geography and age even if VK replaces the full targeting structure.
      const fixed=draftRequest({op:'group',groupName:'Томск',plan:current.plan}).body.targetings;
      req.body.targetings={...fixed,segments:a.segments};
    }
  }
  return {before,current};
}
async function readCopy(client,id){
  const ad=await client.get(at('banner',id)+'?fields=id,status,textblocks,moderation_status,ad_group_id');
  check(ad.id===id&&ad.status==='blocked'&&record(ad.textblocks),'banner_changed');
  return ad;
}
function checkCopy(ad,req){
  check(Object.entries(req.body.textblocks).every(([k,v])=>ad.textblocks?.[k]?.text===v.text),'text_unconfirmed');
}
async function reconcileCopy({input,req,client,access,actor,account,owned,stillAuthorized}){
  const {action:a,id,proof}=input;
  check(a?.op==='copy'&&typeof id==='string'&&/^[a-f0-9]{32}$/.test(id)&&
    typeof proof==='string'&&/^[a-f0-9]{64}$/.test(proof));
  const row=access.vkUnknownCopy(actor,account,id,proof);
  check(row,'unknown_copy_not_found');
  const receipt=JSON.parse(row.receipt);
  const inventory=await client.list();
  const banner=stopped(inventory,'banner',a.banner,owned);
  if(receipt.intent){
    check(receipt.intent===identity(a)&&receipt.inventory===identity(inventory),'reconciliation_mismatch');
  }else{
    // The first deployed client only recorded the proof and the failing GET.
    // Its subject must be unambiguous. Never adopt another banner or unlock a create.
    check(receipt.reason==='read_banners_429'&&inventory.banner.filter(b=>owned('banner',b.id)).length===1,
      'reconciliation_mismatch');
  }
  const info=await groupInfo(client,banner.ad_group_id);
  check(info.city&&info.adult&&info.package===3232&&info.plan===find(inventory,'group',banner.ad_group_id).ad_plan_id,
    'unexpected_targeting');
  const ad=await readCopy(client,a.banner);
  check(ad.ad_group_id===banner.ad_group_id,'group_changed');
  checkCopy(ad,req);
  check(stillAuthorized(),'revoked');
  const confirmed={kind:'banner',id:a.banner,status:'blocked',confirmation:'readback',previous:receipt.reason,
    intent:identity(a)};
  access.verifyVkCopy(actor,account,id,proof,confirmed);
  return result(200,{state:'verified',...confirmed,write:false});
}
function verifyTree(before,after,action,reply){
  const creating=action.op==='create';
  const id=reply?.id;
  check(goodId(id),'missing_id');
  const plan=creating?id:action.plan;
  const parent=find(after,'plan',plan);
  check(parent.status==='blocked'&&(!creating||parent.name===action.name),'plan_mismatch');
  const groups=after.group.filter(g=>g.ad_plan_id===plan&&g.name===action.groupName);
  check(groups.length===1&&groups[0].status==='blocked','group_mismatch');
  const group=groups[0].id;
  const linked=creating?(reply.campaigns??reply.ad_groups):[reply];
  if(linked!==undefined)check(Array.isArray(linked)&&linked.length===1&&linked[0]?.id===group,'group_id');
  const ads=after.banner.filter(ad=>ad.ad_group_id===group);
  check(ads.length===(action.banners?.length??(action.banner?1:0))&&ads.every(ad=>ad.status==='blocked'),'banner_mismatch');
  const objects=[...(creating?[['plan',plan]]:[]),['group',group],...ads.map(ad=>['banner',ad.id])];
  for(const kind of Object.keys(resources)){
    const expected=objects.filter(([k])=>kind===k).map(([,id])=>id);
    check(expected.every(id=>!before[kind].some(r=>r.id===id))&&
      isDeepStrictEqual(before[kind],after[kind].filter(r=>!expected.includes(r.id))),'inventory_changed');
  }
  return {objects,receipt:{plan,group,banners:ads.map(ad=>ad.id),status:'blocked'}};
}
async function verifyPurchase(client,id,plan,prior){
  const state=await purchaseState(client,id);
  check(state?.package===purchasePackage&&state.priced===30&&state.settings.plan===plan&&
    isDeepStrictEqual(state.goal,purchaseGoal),'purchase_unconfirmed');
  if(prior)check(isDeepStrictEqual(state.settings,prior.settings),'group_settings_changed');
  return state;
}
async function verify(client,action,req,before,reply,prior){
  const op=action.op;
  if(op==='image'||op==='url'){
    const id=creativeId(op,reply);
    return {objects:[[op,id]],receipt:{id}};
  }
  const after=await client.list();
  if(op==='create'||op==='group'){
    const tree=verifyTree(before,after,action,reply);
    const info=await groupInfo(client,tree.receipt.group);
    check(info.plan===tree.receipt.plan&&info.city&&info.adult&&
      info.package===(action.optimizePurchases?purchasePackage:3232),'unexpected_targeting');
    if(action.optimizePurchases)tree.receipt.optimization=await verifyPurchase(client,tree.receipt.group,info.plan);
    if(action.budget!==undefined)check(Number(info.daily)===action.budget,'value_unconfirmed');
    if(action.segments!==undefined)check(isDeepStrictEqual(sortIds(info.segments),sortIds(action.segments)),'segments_changed');
    tree.receipt.settings=info;
    return tree;
  }
  const kind=op==='pause'?action.kind:action.plan?'plan':action.banner?'banner':'group';
  const id=op==='pause'?action.id:action[kind];
  const obj=find(after,kind,id);
  check(obj.status==='blocked','not_stopped');
  const expected=structuredClone(before);
  Object.assign(find(expected,kind,id),op==='rename'?{name:action.name}:{status:'blocked'});
  check(isDeepStrictEqual(after,expected),'inventory_changed');
  if(op==='purchase'){
    const optimization=await verifyPurchase(client,id,obj.ad_plan_id,prior);
    return {objects:[],receipt:{kind,id,status:obj.status,optimization}};
  }
  if(op==='budget'||op==='bid'||op==='audience'){
    const info=await groupInfo(client,id);
    check(info.adult&&info.city&&info.package===prior.package,'unexpected_targeting');
    if(info.package===purchasePackage)await verifyPurchase(client,id,info.plan);
    if(op==='audience')check(isDeepStrictEqual(sortIds(info.segments),sortIds(action.segments)),'segments_changed');
    else check(Number(op==='budget'?info.daily:info.ceiling)===action.rub,'value_unconfirmed');
  }else if(op==='copy'){
    checkCopy(await readCopy(client,id),req);
  }
  return {objects:[],receipt:{kind,id,status:obj.status}};
}

export function createManager({access,stateDir,env=process.env,fetchImpl=fetch,accountHash}){
  const authorization=createVkAuthorization({fetchImpl,stateDir});
  let busy=false;
  return async function execute({actor,requestId,input,stillAuthorized}){
    if(busy)return fail('busy');
    busy=true;
    let reserved=false,account,copyEvidence;
    try{
      check(stillAuthorized(),'revoked');
      const mode=input.op;
      check(['list','audiences','creatives','optimization','pixel','preview','apply','result','reconcile','request'].includes(mode));
      if(mode!=='request')exact(input,['list','audiences','creatives','optimization','pixel'].includes(mode)?['op']:mode==='result'?['op','id']:mode==='preview'?['op','action']:
        mode==='reconcile'?['op','proof','action','id']:['op','proof','action']);
      const a=input.action;
      const resource=mode==='request'||a?.op==='request';
      if(resource)check(['request','preview','apply','reconcile'].includes(mode));
      const req=!resource&&a!==undefined?await actionShape(a):undefined;
      const creds=await serverCredentials(stateDir,env);
      check(creds.VK_ADS_CLIENT_ID&&creds.VK_ADS_CLIENT_SECRET,'configuration');
      const grant=await authorization.grant(creds);
      const client=api(fetchImpl,grant.token);
      const user=await client.get('v3/user.json?fields=id,status,permissions');
      check(goodId(user.id)&&hash('tomediya/vk/v1/'+user.id)===accountHash&&user.status==='active','account_mismatch');
      account=user.id;
      const owned=(kind,id)=>access.vkOwned(account,kind,id);
      const transport=resource?vkRequest(mode==='request'?input:a,mode==='request',{
        token:grant.token,fetchImpl,credentials:[creds.VK_ADS_CLIENT_ID,creds.VK_ADS_CLIENT_SECRET]}):null;
      if(mode==='request'){
        const {http,response}=await transport.send();
        check(stillAuthorized(),'revoked');
        return result(200,{http,response});
      }
      if(mode==='reconcile'&&transport){
        check(transport.checked&&typeof input.id==='string'&&/^[a-f0-9]{32}$/.test(input.id)&&
          input.proof===identity({account,a}),'invalid_confirmation');
        const prior=access.vkResult(account,input.id);
        check(prior?.operation==='request'&&prior.state==='unknown','unknown_request_not_found');
        check(await transport.matches('after'),'unconfirmed');
        check(stillAuthorized(),'revoked');
        const receipt={confirmation:'readback',method:a.method};
        access.verifyVkRequest(actor,account,input.id,input.proof,receipt);
        return result(200,{state:'verified',...receipt,write:false});
      }
      if(mode==='pixel')return result(200,await pixelReport(client,account));
      if(mode==='optimization')return result(200,await optimization(client,owned));
      if(mode==='audiences')return result(200,await audienceCatalog(client));
      if(mode==='creatives')return result(200,await readCreatives(client,owned));
      if(mode==='reconcile'){
        const reconcile=a.op==='group'?reconcilePurchaseGroup:reconcileCopy;
        return await reconcile({input,req,client,access,actor,account,owned,stillAuthorized});
      }
      if(mode==='result'){
        check(typeof input.id==='string'&&/^[a-f0-9]{32}$/.test(input.id));
        const row=access.vkResult(account,input.id);
        return row?result(200,{...row,receipt:JSON.parse(row.receipt??'null')}):fail('not_found',404);
      }
      if(mode==='list'){
        const all=await client.list();
        const managed={};
        for(const [kind,rows] of Object.entries(all))
          managed[kind]=rows.filter(r=>owned(kind,r.id)).map(r=>({...r}));
        for(const row of managed.group){
          if(row.status==='blocked')try{row.settings=await groupInfo(client,row.id);}catch{row.settings=null;}
        }
        if(managed.banner.length<=10)for(const row of managed.banner){
          if(row.status==='blocked')try{
            const ad=await readCopy(client,row.id);
            check(ad.ad_group_id===row.ad_group_id,'group_changed');
            const t=ad.textblocks;
            row.copy={title:t.title_40_vkads?.text,text:t.text_90?.text,cta:t.cta_sites_full?.text,
              moderation:ad.moderation_status};
          }catch{row.copy=null;}
        }
        return result(200,{managed,counts:Object.fromEntries(Object.entries(all).map(([k,rs])=>[k,rs.length]))});
      }
      check(grant.rights.createAdsDeclared!==false&&user.permissions?.can_create_ads===true&&
        grant.until-Date.now()>90000,'write_unavailable');
      if(transport){
        // No endpoint-specific dispatch. The proof covers all parameters,
        // including both preconditions and the expected readback.
        const proof=identity({account,a});
        check(mode==='preview'||input.proof===proof,'stale_preview');
        check(await transport.matches('before'),'precondition_failed');
        check(stillAuthorized(),'revoked');
        if(mode==='preview')return result(200,{proof,operation:a.op,write:false,
          proposed:{method:a.method,path:a.path,check:transport.checked}});
        const slot=access.reserveVkCommand(actor,account,requestId,a.op,proof);
        if(slot!=='reserved')return fail(slot);
        reserved=true;
        const {http,response,ok}=await transport.send();
        const receipt={http,method:a.method};
        if(!ok&&[400,401,403,404,405,409,413,415,422].includes(http)&&!response?.id){
          access.finishVkCommand(actor,account,requestId,'rejected',receipt);
          return result(409,{state:'rejected',http,response});
        }
        check(ok,'unknown_response');
        if(transport.checked){
          let matched=false;
          for(let attempt=0;attempt<3&&!matched;attempt++){
            if(attempt)await delay(attempt*1000);
            matched=await transport.matches('after');
          }
          check(matched,'unconfirmed');
        }
        const state=transport.checked?'verified':'accepted';
        access.finishVkCommand(actor,account,requestId,state,receipt);
        return result(200,{state,http,response});
      }
      const {before,current}=await prepare(client,a,req,owned);
      const proof=identity({account,a,before,current});
      if(mode==='preview')return result(200,{proof,operation:a.op,write:false,
        proposed:a.op==='image'?{role:a.role}:req.body});
      check(input.proof===proof,'stale_preview');
      if(a.op==='copy')copyEvidence={intent:identity(a),inventory:identity(before)};
      check(stillAuthorized(),'revoked');
      const slot=access.reserveVkCommand(actor,account,requestId,a.op,proof);
      if(slot!=='reserved')return fail(slot);
      reserved=true;
      const reply=await client.write(req);
      if(reply.rejected){
        access.finishVkCommand(actor,account,requestId,'rejected',reply.rejected);
        return result(409,{state:'rejected',...reply.rejected});
      }
      const {objects,receipt}=await verify(client,a,req,before,reply.data,current);
      access.finishVkCommand(actor,account,requestId,'verified',receipt,objects);
      return result(200,{state:'verified',...receipt});
    }catch(error){
      if(reserved){
        const receipt={reason:error instanceof Blocked?error.message:'unconfirmed',...copyEvidence};
        try{access.finishVkCommand(actor,account,requestId,'unknown',receipt);}catch{/* pending also prevents replay */}
        return result(503,{state:'unknown',...receipt});
      }
      return fail(error instanceof Blocked?error.message:error instanceof TypeError?'invalid_or_unavailable':'read_failed',409);
    }finally{busy=false;}
  };
}

// A lost response must never result in a second POST. Recognise only the exact
// stopped subtree whose removal reproduces the original signed preview proof.
async function reconcilePurchaseGroup({input,req,client,access,actor,account,owned,stillAuthorized}){
  const {id,proof,action:a}=input;
  check(a.optimizePurchases===true&&typeof id==='string'&&/^[a-f0-9]{32}$/.test(id)&&
    typeof proof==='string'&&/^[a-f0-9]{64}$/.test(proof));
  check(access.vkUnknownGroup(actor,account,id,proof),'unknown_group_not_found');
  const all=await client.list();
  stopped(all,'plan',a.plan,owned);
  const candidates=all.group.filter(g=>g.ad_plan_id===a.plan&&g.name===a.groupName);
  check(candidates.length===1&&candidates[0].status==='blocked','group_not_unique');
  const group=candidates[0].id;
  const before={plan:all.plan,group:all.group.filter(x=>x.id!==group),banner:all.banner.filter(x=>x.ad_group_id!==group)};
  check(identity({account,a,before,current:null})===proof,'reconciliation_mismatch');
  const {objects,receipt}=verifyTree(before,all,a,{id:group});
  check(objects.every(([kind,n])=>!owned(kind,n)),'already_managed');
  const bodies=req.body.banners;
  const rows=await readCreatives(client,(kind,n)=>kind==='banner'&&receipt.banners.includes(n));
  const remain=rows.items.slice();
  for(const b of bodies){
    const matches=remain.filter(x=>x.group===group&&x.status==='blocked'&&x.title===b.textblocks.title_40_vkads.text&&
      x.text===b.textblocks.text_90.text&&x.cta===b.textblocks.cta_sites_full.text&&x.url===b.urls.primary.id&&
      x.icon===b.content.icon_256x256.id&&x.image===(b.content.image_600x600?.id??null)&&
      x.landscape===(b.content.image_1080x607?.id??null)&&x.portrait===(b.content.image_607x1080?.id??null));
    check(matches.length===1,'creative_mismatch');
    remain.splice(remain.indexOf(matches[0]),1);
  }
  check(!remain.length,'creative_mismatch');
  const state=await verifyPurchase(client,group,a.plan);
  const s=state.settings;
  check(s.daily===a.budget&&isDeepStrictEqual(sortIds(s.segments??[]),sortIds(a.segments??[]))&&
    isDeepStrictEqual(s.ages,req.body.targetings.age.age_list),'group_settings_changed');
  check(isDeepStrictEqual(await client.list(),all),'inventory_changed');
  check(stillAuthorized(),'revoked');
  const verified={...receipt,optimization:state,confirmation:'readback',
    settings:{plan:a.plan,city:true,adult:true,package:state.package,daily:s.daily,segments:s.segments??[],ceiling:s.ceiling}};
  access.verifyVkGroup(actor,account,id,proof,verified,objects);
  return result(200,{state:'verified',...verified,write:false});
}
