// Only aggregated, ad-attributed conversions. VK does not identify a Qtickets order here.
import {purchaseGoal} from './vk-goals.mjs';

const day=86400000;
const date=ms=>new Date(ms).toISOString().slice(0,10);
const known=new Set(['Purchase','Add','Checkout','jse:Purchase','jse:Add','jse:Checkout']);
function requireData(ok){if(!ok)throw Error('invalid_report');}
function safeError(e){return e?.message?.match(/_(\d{3})$/)?.[1]??'unavailable';}

function coverage(from,to,seen){
  const missingDates=[];
  for(let ms=Date.parse(from);ms<=Date.parse(to);ms+=day){
    if(!seen.has(date(ms)))missingDates.push(date(ms));
  }
  return {missingDates,currentDayIncomplete:true};
}
function counts(rows){
  requireData(Array.isArray(rows));
  const result={};
  for(const item of rows){
    if(item?.source!=='topmail'||Number(item.counter_id)!==purchaseGoal.source_id)continue;
    if(item.conversion_type!=='total'||!known.has(item.goal))continue;
    requireData(!Object.hasOwn(result,item.goal)&&Number.isSafeInteger(item.count)&&item.count>=0);
    result[item.goal]=item.count;
  }
  return result;
}

async function attributed(client,id,from,to){
  const payload=await client.get('v2/statistics/goals/users/day.json?id='+id+
    '&date_from='+from+'&date_to='+to+'&attribution=conversion&conversion_type=total');
  requireData(Array.isArray(payload.items)&&payload.items.length<=1&&
    (payload.count===undefined||payload.count===payload.items.length)&&!payload.offset);
  if(!payload.items.length)return {status:'no_rows',...coverage(from,to,new Set())};
  const user=payload.items[0];
  requireData(user.id===id&&Array.isArray(user.rows)&&user.rows.length<=30);
  const seen=new Set(), totals={};
  const rows=user.rows.map(row=>{
    requireData(typeof row.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(row.date)&&
      row.date>=from&&row.date<=to&&date(Date.parse(row.date))===row.date&&!seen.has(row.date));
    seen.add(row.date);
    const goals=counts(row.goals);
    for(const [key,n] of Object.entries(goals))totals[key]=(totals[key]??0)+n;
    return {date:row.date,goals};
  });
  const controls=[user.total?.goals,payload.total?.goals].filter(x=>x!=null);
  for(const control of controls){
    const summary=counts(control);
    for(const key of known)requireData((summary[key]??0)===(totals[key]??0));
  }
  return {status:rows.length?'reported':'no_rows',rows,totals,totalsChecked:controls.length>0,
    ...coverage(from,to,seen)};
}

// Separate activity metadata from the writable value of a goal. Never expose raw payloads.
function activity(goal){
  const out={};
  for(const key of ['last_hit','last_hit_at','last_reach','last_event_at','last_reached_at','last_conversion_at']){
    const value=goal[key];
    if(typeof value==='string'&&/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)?$/.test(value))out[key]=value;
  }
  for(const key of ['hits','hits_count','reach_count','reaches','event_count','events_count']){
    if(Number.isSafeInteger(goal[key])&&goal[key]>=0)out[key]=goal[key];
  }
  return out;
}
export async function pixelReport(client,id,now=Date.now()){
  requireData(Number.isSafeInteger(id)&&id>0);
  const end=now+3*3600000;
  const from=date(end-29*day),to=date(end);
  const result={counter:purchaseGoal.source_id,scope:'account_ad_attribution',from,to};
  try{
    const page=await client.get('v2/remarketing/counters/'+purchaseGoal.source_id+'/goals.json');
    requireData(Array.isArray(page.items)&&(!Object.hasOwn(page,'count')||page.count===page.items.length)&&!page.offset);
    const match=page.items.filter(v=>v.id===8851454&&v.condition+':'+v.substr===purchaseGoal.name&&v.goal_type==='purchase');
    requireData(match.length===1);
    result.purchaseActivity=activity(match[0]);
  }catch(e){result.metadataError=safeError(e);}
  try{result.attributed=await attributed(client,id,from,to);}
  catch(e){result.reportError=safeError(e);}
  return result;
}
