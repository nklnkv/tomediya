// Fixed, signed read operations. Never request customer records, files, or export URLs.
const id=n=>Number.isSafeInteger(n)&&n>0?n:null;
const label=s=>typeof s==='string'?s.slice(0,120).replace(/[\w.+-]+@[\w.-]+|\+?\d[\d ()-]{8,}\d/g,'…'):null;
const allowedType=s=>typeof s==='string'&&/^[\w-]{1,60}$/.test(s)?s:null;
function relation(r){
  const p=r.params??{};
  return {kind:allowedType(r.object_type),object:id(r.object_id),source:id(p.source_id),
    type:allowedType(p.type),goal:allowedType(p.goal_id)??id(p.goal_id),reach:id(p.reach)};
}
function metadata(r){
  return {id:id(r.id),name:label(r.name),status:allowedType(r.status),type:allowedType(r.type),
    matched:id(r.matched_ids_count)??(r.matched_ids_count===0?0:null),condition:id(r.pass_condition)??(r.pass_condition===0?0:null),
    working:typeof r.working==='boolean'?r.working:null,
    count:r.relations_count??null,relations:Array.isArray(r.relations)?r.relations.map(relation):null,
    source:id(r.source_id)??id(r.users_list_id),domain:label(r.domain)};
}
export async function audienceCatalog(client){
  const reports={};
  for(const [key,path,fields] of [
    ['lists','v3/remarketing/users_lists','id,name,type,status,matched_ids_count'],
    ['segments','v2/remarketing/segments','id,name,pass_condition,relations,relations_count'],
    ['counters','v2/remarketing/counters','']
  ]){
    const base=path+'.json'+(fields?'?limit=100&offset=0':'');
    try{
      const data=await client.get(base+(fields?'&fields='+fields:'')).catch(e=>{
        if(!fields||!e.message?.endsWith('_400'))throw e;
        return client.get(base);
      });
      if(!Array.isArray(data.items)||data.items.length>100)throw Error('invalid');
      reports[key]={complete:data.count===data.items.length,count:data.count,items:data.items.map(metadata)};
    }catch(error){
      reports[key]={complete:false,error:error.message?.match(/_(\d{3})$/)?.[1]??'unavailable'};
    }
  }
  // The segments list can omit the parameters that connect a relation to a user list.
  for(const s of (reports.segments.items??[]).slice(0,8)){
    if(!s.id||!s.relations?.some(r=>r.kind!=='segment'&&!r.source))continue;
    try{
      const page=await client.get('v2/remarketing/segments/'+s.id+'/relations.json?fields=id,object_id,object_type,params');
      if(Array.isArray(page.items)&&page.items.length===s.count)s.relations=page.items.map(relation);
    }catch{s.incomplete=true;}
  }
  return reports;
}

export async function readCreatives(client,owned){
  const list=await client.list();
  const ids=list.banner.filter(r=>r.status==='blocked'&&owned('banner',r.id)).map(r=>r.id);
  const items=[];
  for(let offset=0;offset<ids.length;offset+=20){
    const page=ids.slice(offset,offset+20);
    const data=await client.get('v2/banners.json?limit=20&_id__in='+page.join(',')+
      '&fields=id,ad_group_id,status,moderation_status,urls,content,textblocks');
    if(data.count!==page.length||data.items?.length!==page.length)throw Error('partial');
    for(const n of page){
      const ad=data.items.find(row=>row.id===n);
      if(!ad||ad.status!=='blocked'||ad.ad_group_id!==list.banner.find(x=>x.id===n).ad_group_id)throw Error('changed');
      const blocks=ad.textblocks;
      items.push({id:n,group:ad.ad_group_id,status:ad.status,moderation:allowedType(ad.moderation_status),
        url:id(ad.urls?.primary?.id),icon:id(ad.content?.icon_256x256?.id),image:id(ad.content?.image_600x600?.id),
        landscape:id(ad.content?.image_1080x607?.id),portrait:id(ad.content?.image_607x1080?.id),
        title:blocks?.title_40_vkads?.text,text:blocks?.text_90?.text,cta:blocks?.cta_sites_full?.text});
    }
  }
  // Delivery and goal diagnostics must not hide a successful creative read.
  const groups=(list.group??[]).filter(r=>r.status==='blocked'&&owned('group',r.id)).map(g=>g.id);
  if(!groups.length||groups.length>20)return {items};
  try{
    const data=await client.get('v2/ad_groups.json?limit=20&_id__in='+groups.join(',')+
      '&fields=id,status,delivery,objective,priced_goal,autobidding_mode,issues');
    if(data.items?.length!==groups.length)throw Error('partial');
    const delivery=groups.map(id=>{
      const g=data.items.find(row=>row.id===id);
      if(!g||g.status!=='blocked')throw Error('changed');
      return {id,delivery:allowedType(g.delivery),objective:allowedType(g.objective),
        strategy:allowedType(g.autobidding_mode),goal:g.priced_goal?.name?label(g.priced_goal.name):null,
        issues:Array.isArray(g.issues)?g.issues.map(i=>allowedType(i.code??i)).filter(Boolean):[]};
    });
    return {items,delivery};
  }catch{return {items,delivery:null};}
}
