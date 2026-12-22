import test from 'node:test';
import assert from 'node:assert/strict';
import {draftRequest} from './vk-draft.mjs';

const create={op:'create',name:'Томедия · Стендап в Томске',groupName:'Томск · 18+'};
const extra={op:'group',plan:2026,groupName:'Съёмка · 18+'};
const banner={
  name:'Новый стендап',status:'blocked',urls:{primary:{id:99}},
  content:{icon_256x256:{id:100},image_600x600:{id:101}},
  textblocks:{title_40_vkads:{text:'Стендап в Томске'},text_90:{text:'Сходи с друзьями.'},cta_sites_full:{text:'visitSite'}}
};

test('VK: план и первая группа остановлены, Томск 18+ без расширения и без обязательного бюджета',()=>{
  const {path,body}=draftRequest(create);
  assert.equal(path,'v2/ad_plans.json');
  assert.deepEqual(Object.keys(body).sort(),['campaigns','name','objective','status']);
  assert.equal(body.status,'blocked');
  assert.equal(body.name,create.name);
  assert.equal(body.objective,'site_conversions');
  assert.equal(body.campaigns.length,1);
  const ages=[];
  for(let age=18;age<=75;age++)ages.push(age);
  assert.deepEqual(body.campaigns[0],{
    name:create.groupName,status:'blocked',objective:body.objective,package_id:3232,age_restrictions:'18+',
    targetings:{age:{age_list:ages,expand:false},geo:{regions:[5568]}},banners:[]
  });
});

test('VK: новая группа связана с планом, дневной лимит в рублях добавляется только по запросу',()=>{
  const {path,body}=draftRequest({...extra,budget:250});
  assert.equal(path,'v2/campaigns.json');
  assert.equal(body.ad_plan_id,extra.plan);
  assert.equal(body.status,'blocked');
  assert.equal(body.budget_limit_day,250);
  assert.equal(body.autobidding_mode,'max_goals');
  assert.equal(body.budget_limit,undefined);
  assert.deepEqual(body.targetings,draftRequest(create).body.campaigns[0].targetings);
  const nested=draftRequest({...create,budget:200}).body;
  assert.equal(nested.budget_limit_day,undefined);
  assert.equal(nested.campaigns[0].budget_limit_day,200);
});

test('VK: вариант ad_groups выбирается явно и не меняет статус, географию и вложенное объявление',()=>{
  const input=structuredClone(banner);
  const {path,body}=draftRequest({...create,schema:'ad_groups'},input);
  assert.equal(path,'v2/ad_plans.json');
  assert.equal(body.status,'blocked');
  assert.equal(body.campaigns,undefined);
  assert.deepEqual(body.ad_groups,draftRequest(create,banner).body.campaigns);
  input.status='active';
  input.urls.primary.id=111;
  assert.deepEqual(body.ad_groups[0].banners,[banner]);
  const additional=draftRequest({...extra,schema:'ad_groups'},banner);
  assert.equal(additional.path,'v2/ad_groups.json');
  assert.equal(additional.body.ad_plan_id,extra.plan);
  assert.deepEqual(additional.body.banners,[banner]);
});

test('VK: отклоняются произвольные параметры, подмена статуса, аудитории, родителя и рекламного объекта',()=>{
  for(const arg of [null,[],{},'create',{...create,op:'launch'},{...create,plan:1},{...extra,name:'other'},
    {...create,name:'\n'}, {...create,name:' x'}, {...create,groupName:null},{...extra,groupName:'a\u0000'},
    {...create,schema:'../../other'}, {...create,schema:null}, {...extra,package_id:1},
    {...create,status:'active'},{...extra,targetings:{}},{...create,objective:'other'},
    {...create,campaigns:[]},{...extra,banners:[banner]},JSON.parse('{"op":"group","plan":1,"groupName":"g","__proto__":{}}')]){
    assert.throws(()=>draftRequest(arg),/invalid_draft/);
  }
  for(const value of [0,-1,'1',false,null,NaN,1.3,Infinity,Number.MAX_SAFE_INTEGER+1]){
    assert.throws(()=>draftRequest({...extra,plan:value}),/invalid_draft/);
    assert.throws(()=>draftRequest({...create,budget:value}),/invalid_draft/);
  }
  for(const data of [null,{},[],{...banner,status:'active'},{...banner,campaign_id:1},{...banner,moderate:true}]){
    assert.throws(()=>draftRequest(create,data),/invalid_draft/);
  }
});
