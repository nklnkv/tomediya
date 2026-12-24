// Fixed VK Ads metadata endpoints only. No user lists or individual conversion data.
const valid=n=>Number.isSafeInteger(n)&&n>0;
const field=v=>typeof v==='string'&&v.length<=150&&!/[\p{Cc}\p{Cf}@?&#]/u.test(v)?v:null;
const goal=g=>g?{name:field(g.name),source_id:g.source_id}:null;
const errorCode=e=>e.message?.match(/_(\d{3})$/)?.[1]??'unavailable';
function rows(page){
  if(!Array.isArray(page?.items)||page.count!==undefined&&page.count!==page.items.length)
    throw Error('partial');
  return page.items;
}
async function counterGoals(client,c){
  if(!valid(c.counter_id))throw Error('missing_counter');
  const path='v2/remarketing/counters/'+c.counter_id;
  const data=await client.get(path+'/goals.json?fields=id,name,condition,substr,goal_type,value').catch(e=>{
    if(errorCode(e)!=='400')throw e;
    return client.get(path+'/goals.json');
  });
  return rows(data).map(g=>({id:g.id,name:field(g.name),condition:field(g.condition),
    substr:field(g.substr),type:field(g.goal_type),value:Number.isFinite(g.value)?g.value:null}));
}
export async function counters(client){
  const all=rows(await client.get('v2/remarketing/counters.json'));
  if(all.length>10)throw Error('counter_limit');
  const result=[];
  for(const c of all){
    const row={id:c.id,counter_id:c.counter_id,name:field(c.name),status:c.status,
      system_status:c.system_status,working:c.working};
    try{row.goals=await counterGoals(client,c);}catch(e){row.error=errorCode(e);}
    result.push(row);
  }
  return result;
}
export async function packages(client){
  const base='v2/packages.json?fields=id,name,status,objective,package_request,banner_format_id,paid_event_type,priced_event_type,url_types,flags';
  const page=await client.get(base+',related_package_ids').catch(e=>{
    if(errorCode(e)!=='400')throw e;
    return client.get(base);
  });
  if(!Array.isArray(page.items))throw Error('invalid_packages');
  return page.items.filter(p=>[p.objective].flat().includes('site_conversions')&&p.status==='active')
    .map(p=>({id:p.id,name:field(p.name),allowed:p.package_request==='allowed',
      format:p.banner_format_id,paid:p.paid_event_type,priced:p.priced_event_type,
      related:p.related_package_ids,flags:p.flags,primary:p.url_types?.primary}));
}
async function settings(client,all,kind,owned){
  const ids=all[kind].filter(r=>r.status!=='deleted'&&owned(kind,r.id)).map(g=>g.id);
  if(ids.length===0)return [];
  if(ids.length>20)throw Error('limit');
  const group=kind==='group';
  const path='v2/'+(group?'ad_groups':'ad_plans')+'.json?limit=20&_id__in='+ids.join(',')+
    '&fields=id,status,objective,autobidding_mode,priced_goal,budget_limit_day'+(group?',package_id,ad_plan_id,delivery':'');
  const extra=',enable_offline_goals'+(group?',package_priced_event_type,issues':'');
  const raw=rows(await client.get(path+extra).catch(e=>{
    if(errorCode(e)!=='400')throw e;
    return client.get(path);
  }));
  return ids.map(id=>{
    const g=raw.find(g=>g.id===id);
    if(!g||all[kind].find(r=>r.id===id).status!==g.status)throw Error('changed');
    return {id,status:g.status,plan:g.ad_plan_id,objective:g.objective,strategy:g.autobidding_mode,
      goal:goal(g.priced_goal),hasGoalField:Object.hasOwn(g,'priced_goal'),package:g.package_id,
      priced:g.package_priced_event_type,delivery:g.delivery,daily:g.budget_limit_day,offline:g.enable_offline_goals,
      issues:Array.isArray(g.issues)?g.issues.map(i=>field(i.code??i)).filter(Boolean):undefined};
  });
}
export async function catalogGoals(client){
  const {topmailru}=await client.get('v2/goals.json');
  if(!Array.isArray(topmailru))throw Error('missing_catalog');
  return topmailru.map(g=>({counter:g.counter_id,goal:field(g.goal),description:field(g.description)}));
}
export async function optimization(client,owned){
  const reports={};
  const all=await client.list();
  for(const [key,read] of Object.entries({catalog:()=>catalogGoals(client),counters:()=>counters(client),packages:()=>packages(client),
    groups:()=>settings(client,all,'group',owned),plans:()=>settings(client,all,'plan',owned)})){
    try{reports[key]=await read();}catch(e){reports[key]={error:errorCode(e)};}
  }
  return reports;
}

// A single, fixed provider goal. Do not accept client-supplied pixel IDs,
// event names or package numbers, or count adding to the cart as a sale.
export const purchasePackage=3229;
export const purchaseGoal=Object.freeze({source_id:3813629,name:'jse:Purchase'});
export async function confirmedPurchase(client){
  const confirmed=await counters(client);
  const hits=confirmed.filter(c=>c.id===696768&&c.counter_id===purchaseGoal.source_id&&
    c.working===true&&c.status==='active'&&c.system_status==='active');
  if(hits.length!==1||!Array.isArray(hits[0].goals))return false;
  const matches=hits[0].goals.filter(g=>g.condition+':'+g.substr===purchaseGoal.name);
  if(matches.length!==1||matches[0].type!=='purchase'||matches[0].id!==8851454)return false;
  const goals=await catalogGoals(client);
  if(goals.filter(g=>g.counter===purchaseGoal.source_id&&g.goal===purchaseGoal.name).length!==1)return false;
  const active=(await packages(client)).filter(p=>p.id===purchasePackage);
  const pkg=active[0];
  return active.length===1&&pkg.allowed&&pkg.priced===30&&pkg.paid===0&&pkg.format===0&&
    Array.isArray(pkg.flags)&&!pkg.flags.includes('no_create_campaigns')&&
    pkg.primary?.some(r=>r.length===1&&r[0]==='external_new')===true;
}

export async function purchaseState(client,id){
  const g=await client.get('v2/ad_groups/'+id+'.json?fields=id,status,ad_plan_id,package_id,package_priced_event_type,'+
    'objective,autobidding_mode,delivery,priced_goal,budget_limit_day,max_price,age_restrictions,targetings,enable_offline_goals');
  if(g.id!==id||g.status!=='blocked'||g.delivery!=='not_delivering'||g.objective!=='site_conversions'||
    g.autobidding_mode!=='max_goals'||g.enable_offline_goals!==false||Number(g.budget_limit_day)<=0||
    !Number.isFinite(Number(g.budget_limit_day)))return null;
  const t=g.targetings;
  const regions=t?.geo?.regions??t?.regions;
  const ages=t?.age?.age_list;
  if(regions?.length!==1||regions[0]!==5568||g.age_restrictions!=='18+'||
    !Array.isArray(ages)||!ages.length||ages.some(a=>!Number.isInteger(a)||a<18||a>75)||t.age.expand===true)return null;
  return {package:g.package_id,priced:g.package_priced_event_type,goal:goal(g.priced_goal),
    settings:{plan:g.ad_plan_id,daily:Number(g.budget_limit_day),ceiling:Number(g.max_price??0),
      segments:t.segments,ages:[...ages].sort((a,b)=>a-b)}};
}
