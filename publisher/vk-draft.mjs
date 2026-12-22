// VK calls the top-level object ad_plan. The nested campaigns are its groups.
// The package and city come from the VK Ads catalogue for this account.
const objective='site_conversions';
const tomsk=5568;
const sitePackage=3232;
const record=x=>x!==null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype;
function requireValid(value){
  if(!value)throw new TypeError('invalid_draft');
}
function name(value){
  requireValid(typeof value==='string'&&value.length>0&&value.trim()===value&&
    value.length<=100&&!/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value));
  return value;
}

// Only the internal creative builder supplies bannerBody. It never comes from input.
// This function builds one request. Transport, reconciliation and retries are separate.
export function draftRequest(input,bannerBody){
  requireValid(record(input)&&['create','group'].includes(input.op));
  const creating=input.op==='create';
  const keys=['op','groupName',creating?'name':'plan','budget','schema'];
  requireValid(Object.keys(input).every(k=>keys.includes(k)));
  const schema=Object.hasOwn(input,'schema')?input.schema:'campaigns';
  requireValid(schema==='campaigns'||schema==='ad_groups');
  const group={
    name:name(input.groupName),status:'blocked',objective,package_id:sitePackage,
    age_restrictions:'18+',
    targetings:{
      geo:{regions:[tomsk]},
      // The VK age list is inclusive and explicit. Age 0 would include unknown ages.
      age:{age_list:Array.from({length:75-18+1},(_,i)=>18+i),expand:false}
    },
    banners:[]
  };
  if(Object.hasOwn(input,'budget')){
    requireValid(Number.isSafeInteger(input.budget)&&input.budget>0);
    group.budget_limit_day=input.budget;
    group.autobidding_mode='max_goals';
  }
  if(bannerBody!==undefined){
    const fields=['name','status','urls','content','textblocks'];
    requireValid(record(bannerBody)&&bannerBody.status==='blocked'&&
      Object.keys(bannerBody).length===fields.length&&fields.every(k=>Object.hasOwn(bannerBody,k))&&
      record(bannerBody.urls)&&record(bannerBody.content)&&record(bannerBody.textblocks));
    group.banners.push(structuredClone(bannerBody));
  }
  if(creating)return {path:'v2/ad_plans.json',
    body:{name:name(input.name),status:'blocked',objective,[schema]:[group]}};
  requireValid(Number.isSafeInteger(input.plan)&&input.plan>0&&input.plan<=0x7fffffff);
  return {path:'v2/'+schema+'.json',body:{...group,ad_plan_id:input.plan}};
}
