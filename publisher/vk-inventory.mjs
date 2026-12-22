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
    matched:id(r.matched_ids_count)??(r.matched_ids_count===0?0:null),condition:id(r.pass_condition),
    count:r.relations_count??null,relations:Array.isArray(r.relations)?r.relations.map(relation):null,
    source:id(r.source_id)??id(r.users_list_id),domain:label(r.domain)};
}
export async function audienceCatalog(client){
  const reports={};
  for(const [key,path,fields] of [
    ['segments','segments','id,name,pass_condition,relations,relations_count'],
    ['lists','users_lists','id,name,type,status,matched_ids_count'],
    ['similar','lookalike_audiences',''],
    ['counters','counters','id,domain,status']
  ]){
    const base='v2/remarketing/'+path+'.json?limit=100&offset=0';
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
  return {items};
}
