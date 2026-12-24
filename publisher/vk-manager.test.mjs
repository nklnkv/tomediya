import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openAccess} from './access.mjs';
import {createManager} from './vk-manager.mjs';
import {draftRequest} from './vk-draft.mjs';

const create={op:'create',name:'Томедия · Стендап в Томске',groupName:'Томск · 18+'};
const rename={op:'rename',plan:99,name:'Томедия · Афиша клуба'};
const accountHash=createHash('sha256').update('tomediya/vk/v1/123').digest('hex');
const actor='vk-reader:fixture';
const env={VK_ADS_CLIENT_ID:'fixture-client',VK_ADS_CLIENT_SECRET:'fixture-secret'};
const city={id:5568,name:'Tomsk',parent_id:126,type:'city',flags:['rb_active','geo_tree_extended']};
const pkg={id:3232,status:'active',objective:['site_conversions'],package_request:'allowed',flags:[],
  url_types:{primary:[['external_new']]},priced_event_type:1,paid_event_type:-1};
const observed={updated:'2026-12-22 09:00:00',date_start:null,date_end:null,budget_limit:'0.00',
  budget_limit_day:'0.00',delivery:'not_delivering'};
const list=items=>Response.json({offset:0,count:items.length,items});

async function fixture(t){
  const stateDir=await mkdtemp(join(tmpdir(),'vk-manager-test-'));
  const access=openAccess(':memory:');
  t.after(async()=>{access.close();await rm(stateDir,{recursive:true,force:true});});
  const user={id:123,status:'active',permissions:{can_create_ads:true},currency:'RUB'};
  const plans=[{...observed,id:7,name:'Действующая кампания',status:'active',objective:'site_conversions'}];
  const groups=[],banners=[],writes=[],unexpected=[];
  const state={plans,groups,banners,writes,user,allowed:true,mode:'normal',pkg:structuredClone(pkg),city:{...city}};
  const purchasePackage={...pkg,id:3229,paid_event_type:0,priced_event_type:30,banner_format_id:0};
  const pixel={id:696768,counter_id:3813629,status:'active',system_status:'active',working:true};
  const goal={condition:'jse',substr:'Purchase',goal_type:'purchase',id:8851454};
  const catalog=[{counter_id:3813629,goal:'jse:Purchase'}];
  Object.assign(state,{purchasePackage,pixel,goal,catalog});
  const seed=(operation,objects,id='f'.repeat(32),proof='6'.repeat(64),result='verified',receipt={})=>{
    assert.equal(access.reserveVkCommand(actor,user.id,id,operation,proof),'reserved');
    access.finishVkCommand(actor,user.id,id,result,receipt,objects);
  };
  state.seed=seed;
  async function fetchImpl(value,init){
    const url=new URL(value);
    const path=url.pathname;
    const unknown=()=>{unexpected.push([init.method,path]);throw Error('unexpected request');};
    if(url.origin!=='https://ads.vk.ru')return unknown();
    if(path==='/api/v2/oauth2/token.json'&&init.method==='POST')
      return Response.json({access_token:'fixture-token',expires_in:3600,scope:'read_ads,create_ads'});
    if(init.method==='GET'){
      if(path==='/api/v3/user.json')return Response.json(user);
      if(path==='/api/v2/statistics/goals/users/day.json'&&url.searchParams.get('id')==='123')return list([]);
      if(path==='/api/v2/regions.json')return list([state.city]);
      if(path==='/api/v2/packages.json')return list([state.pkg,purchasePackage]);
      if(path==='/api/v2/remarketing/counters.json')return list([pixel]);
      if(path==='/api/v2/remarketing/counters/3813629/goals.json')return list([goal]);
      if(path==='/api/v2/goals.json')return Response.json({topmailru:catalog});
      const m=path.match(/^\/api\/v2\/(ad_plans|ad_groups|campaigns|banners)(?:\/(\d+))?\.json$/);
      if(!m)return unknown();
      const rows={ad_plans:plans,ad_groups:groups,campaigns:groups,banners}[m[1]];
      if(!m[2]){
        if(m[1]==='banners'&&state.throttle)return new Response(null,{status:429,headers:{'retry-after':'60'}});
        if(state.mode==='partial'&&m[1]==='ad_plans')return Response.json({offset:0,count:21,items:rows});
        return list(rows);
      }
      const row=rows.find(item=>item.id===Number(m[2]));
      return row?Response.json(row):new Response(null,{status:404});
    }
    const body=JSON.parse(init.body);
    writes.push({path,method:init.method,body});
    if(path==='/api/v2/campaigns.json'&&init.method==='POST'&&state.mode==='lost_group'){
      const {banners:children,...group}=body;
      groups.push({...group,id:102,package_priced_event_type:30,delivery:'not_delivering',enable_offline_goals:false});
      children.forEach((b,i)=>banners.push({...b,id:110+i,ad_group_id:102}));
      throw Error('lost');
    }
    if(path==='/api/v2/banners/101.json'&&init.method==='POST'){
      Object.assign(banners[0],body);
      state.throttle=true;
      return new Response(null,{status:204});
    }
    if(path==='/api/v2/ad_plans.json'&&init.method==='POST'){
      if(state.mode==='rejected')return Response.json({error:{code:'validation_failed',
        message:'fixture-private',fields:{campaigns:{code:'required'},'fixture-secret':{}}}},{status:400});
      const {campaigns,...plan}=body;
      plans.push({...observed,...plan,id:99});
      groups.push(structuredClone({...observed,...campaigns[0],id:100,ad_plan_id:99}));
      for(const row of campaigns[0].banners){
        banners.push({...row,id:101+banners.length,ad_group_id:100});
      }
      if(state.mode==='missing')banners.pop();
      if(state.mode==='running')banners[0].status='active';
      if(state.mode==='lost')throw Error('fixture-private');
      if(state.mode==='changed')groups.at(-1).status='active';
      if(state.mode==='age')groups.at(-1).targetings.age.age_list.push(17);
      if(state.mode==='geo')groups.at(-1).targetings.geo.regions.push(126);
      return Response.json({id:99,campaigns:[{id:100}]});
    }
    if(path==='/api/v2/ad_plans/99.json'&&init.method==='POST'){
      Object.assign(plans.find(p=>p.id===99),body,{updated:'2026-12-22 09:00:03'});
      return Response.json({id:99});
    }
    if(path==='/api/v2/ad_groups/100.json'&&init.method==='POST'){
      Object.assign(groups.find(g=>g.id===100),body);
      if(body.package_id===3229&&state.mode!=='clicks')groups[0].package_priced_event_type=30;
      if(state.mode==='mismatch')groups[0].priced_goal.name='jse:Checkout';
      return new Response(null,{status:204});
    }
    return unknown();
  }
  t.after(()=>assert.deepEqual(unexpected,[]));
  let execute;
  const restart=()=>{execute=createManager({access,stateDir,env,fetchImpl,accountHash});};
  restart();
  let sequence=0;
  const next=()=>(++sequence).toString(16).padStart(32,'0');
  async function send(input,requestId=next()){
    const result=await execute({actor,requestId,input,stillAuthorized:()=>state.allowed});
    assert.doesNotMatch(JSON.stringify([result,access.history()]),/fixture-secret|fixture-token|fixture-private/);
    return result;
  }
  async function preview(action=create){
    const r=await send({op:'preview',action});
    assert.equal(r.status,200,JSON.stringify(r.data));
    assert.ok(r.data.proof);
    return r.data.proof;
  }
  const apply=(proof,action=create,id)=>send({op:'apply',proof,action},id);
  return Object.assign(state,{next,send,preview,apply,restart});
}

const copy={op:'copy',banner:101,title:'Куда с друзьями?',text:'Стендап в Томске. 18+'};
function seedBanner(f){
  f.plans.push({id:99,name:'Клуб',status:'blocked'});
  f.groups.push({...draftRequest(create).body.campaigns[0],id:100,ad_plan_id:99});
  f.banners.push({id:101,ad_group_id:100,status:'blocked',moderation_status:'pending',textblocks:{}});
  f.seed('create',[['plan',99],['group',100],['banner',101]]);
}
test('VK: после 429 сверяем сохранённый текст без второго POST, ошибочные подтверждения не снимают блокировку',async t=>{
  const f=await fixture(t);
  seedBanner(f);
  const proof=await f.preview(copy),id=f.next();
  const response=await f.apply(proof,copy,id);
  assert.equal(response.data.reason,'read_banners_429');
  f.throttle=false;
  f.restart();
  const check={op:'reconcile',proof,action:copy,id};
  for(const wrong of [{proof:'c'.repeat(64)},{action:{...copy,title:'Другой заголовок'}},{id:f.next()}])
    assert.ok((await f.send({...check,...wrong})).status>=400);
  const banner=f.banners[0];
  banner.textblocks.text_90.text='Изменено вручную';
  assert.equal((await f.send(check)).data.error,'text_unconfirmed');
  assert.equal((await f.apply(await f.preview(rename),rename)).data.error,'hold');
  banner.textblocks.text_90.text=copy.text;
  const confirmed=await f.send(check);
  assert.equal(confirmed.data.state,'verified');
  assert.equal(confirmed.data.write,false);
  assert.equal((await f.send({op:'result',id})).data.receipt.confirmation,'readback');
  assert.equal((await f.send({op:'list'})).data.managed.banner[0].copy.title,copy.title);
  assert.ok((await f.send(check)).status>=400);
  assert.equal(f.writes.length,1);
});
test('VK: старый сбой контрольного чтения разрешается сверить только на единственном собственном объявлении',async t=>{
  const f=await fixture(t);
  seedBanner(f);
  const id=f.next(),proof='8'.repeat(64);
  f.seed('copy',[],id,proof,'unknown',{reason:'read_banners_429'});
  const input={op:'reconcile',proof,action:copy,id};
  assert.equal((await f.send(input)).data.error,'text_unconfirmed');
  f.banners[0].textblocks={title_40_vkads:{text:copy.title},text_90:{text:copy.text},cta_sites_full:{text:'visitSite'}};
  f.plans[1].status='active';
  assert.equal((await f.send(input)).data.error,'object_not_stopped');
  f.plans[1].status='blocked';
  assert.equal((await f.send(input)).data.state,'verified');
  assert.equal(f.writes.length,0);
});

test('VK: предпросмотр не создаёт кампанию, подтверждение создаёт один остановленный план с группой',async t=>{
  const f=await fixture(t);
  assert.equal((await f.send({op:'list'})).status,200);
  const proof=await f.preview(),id=f.next();
  assert.equal(f.writes.length,0);
  const result=await f.apply(proof,create,id);
  assert.equal(result.data.state,'verified',JSON.stringify(result.data));
  assert.deepEqual(f.writes,[{method:'POST',path:'/api/v2/ad_plans.json',body:draftRequest(create).body}]);
  assert.equal(f.plans[0].status,'active');
  assert.equal(f.plans[1].status,'blocked');
  assert.equal(f.groups[0].status,'blocked');
  f.restart();
  assert.equal((await f.send({op:'result',id})).data.state,'verified');
  const {managed,counts}=(await f.send({op:'list'})).data;
  assert.equal(counts.plan,2);
  assert.deepEqual(managed.plan.map(row=>row.id),[99]);
  assert.equal(managed.group[0].settings.adult,true);
  assert.equal(managed.group[0].settings.city,true);
  await f.apply(proof,create,id);
  await f.apply(proof);
  assert.equal(f.writes.length,1);
});

test('VK: переименовать можно только собственный остановленный план без изменения статуса и бюджета',async t=>{
  const f=await fixture(t);
  assert.ok((await f.send({op:'preview',action:{...rename,plan:7}})).status>=400);
  assert.equal((await f.apply(await f.preview())).data.state,'verified');
  f.restart();
  const proof=await f.preview(rename);
  assert.equal((await f.apply(proof,rename)).data.state,'verified');
  assert.equal(f.writes.length,2);
  assert.equal(f.writes[1].path,'/api/v2/ad_plans/99.json');
  assert.deepEqual(f.writes[1].body,{name:rename.name});
  assert.equal(f.plans[1].name,rename.name);
  assert.equal(f.plans[1].status,'blocked');
  assert.equal(f.plans[0].name,'Действующая кампания');
});

test('VK: бюджет, ставка и аудитория меняются по одному полю в остановленной группе Томска 18+',async t=>{
  const f=await fixture(t);
  assert.equal((await f.apply(await f.preview())).data.state,'verified');
  for(const action of [{op:'budget',group:100,rub:500},{op:'bid',group:100,rub:22},
    {op:'audience',group:100,segments:[321]}]){
    const r=await f.apply(await f.preview(action),action);
    assert.equal(r.data.state,'verified',JSON.stringify(r.data));
  }
  const targeting=draftRequest(create).body.campaigns[0].targetings;
  assert.deepEqual(f.writes.slice(1).map(w=>w.body),[
    {budget_limit_day:500},{max_price:22},{targetings:{...targeting,segments:[321]}}
  ]);
  assert.equal(f.groups[0].status,'blocked');
});

test('VK: ручная активация в кабинете отменяет подтверждение правки, разрешена только пауза',async t=>{
  const f=await fixture(t);
  assert.equal((await f.apply(await f.preview())).data.state,'verified');
  const proof=await f.preview(rename);
  f.plans[1].status='active';
  assert.ok((await f.apply(proof,rename)).status>=400);
  assert.ok((await f.send({op:'preview',action:rename})).status>=400);
  assert.ok((await f.send({op:'preview',action:{op:'resume',kind:'plan',id:99}})).status>=400);
  const pause={op:'pause',kind:'plan',id:99};
  assert.equal((await f.apply(await f.preview(pause),pause)).data.state,'verified');
  assert.equal(f.writes.length,2);
  assert.deepEqual(f.writes[1].body,{status:'blocked'});
  assert.equal(f.plans[1].status,'blocked');
});

test('VK: смена параметров и подмена подтверждения не приводят к записи',async t=>{
  const f=await fixture(t);
  const proof=await f.preview();
  for(const action of [{...create,status:'active'},{...create,groupName:'Подмена'},{...create,budget:250}]){
    assert.ok((await f.apply(proof,action)).status>=400);
  }
  assert.ok((await f.apply('0'.repeat(64))).status>=400);
  assert.ok((await f.send({op:'preview',action:{...create,status:'active'}})).status>=400);
  assert.equal(f.writes.length,0);
});

for(const [reason,change] of [
  ['отзыве доступа',f=>{f.allowed=false;}],
  ['подмене кабинета',f=>{f.user.id=124;}],
  ['параллельной правке',f=>{f.plans[0].name='Новое название';}],
  ['отзыве права на создание рекламы',f=>{f.user.permissions.can_create_ads=false;}],
  ['подмене города областью',f=>{f.city.type='region';}],
  ['неполной выборке',f=>{f.mode='partial';}],
  ['запрете на создание в пакете',f=>{f.pkg.flags=['no_create_campaigns'];}]
]){
  test('VK: при '+reason+' после предпросмотра команда не отправляется',async t=>{
    const f=await fixture(t);
    const proof=await f.preview();
    change(f);
    assert.ok((await f.apply(proof)).status>=400);
    assert.equal(f.writes.length,0);
  });
}

for(const [mode,expected] of [['rejected','rejected'],['lost','unknown'],['changed','unknown'],
  ['age','unknown'],['geo','unknown']]){
  test('VK: статус операции '+mode+' сохраняется без повтора записи после перезапуска',async t=>{
    const f=await fixture(t);
    f.mode=mode;
    const proof=await f.preview(),id=f.next();
    const r=await f.apply(proof,create,id);
    assert.equal(r.data.state,expected,JSON.stringify(r.data));
    f.restart();
    assert.equal((await f.send({op:'result',id})).data.state,expected);
    await f.apply(proof,create,id);
    await f.apply(proof);
    assert.equal(f.writes.length,1);
  });
}

function batch(f){
  f.seed('image',[['image',200],['image',201],['image',202],['url',300],['url',301]]);
  const banners=[0,1].map(n=>({name:'Тест '+n,title:'Съёмка '+n,text:'18+',urlId:300+n,iconId:200,imageId:201+n}));
  return {...create,banners,segments:[12],budget:300};
}
test('VK: два объявления одной остановленной группы, аудитория, активы и сверка',async t=>{
  const f=await fixture(t),action=batch(f);
  const proof=await f.preview(action);
  assert.equal(f.writes.length,0);
  const result=await f.apply(proof,action);
  assert.equal(result.data.state,'verified');
  assert.deepEqual(result.data.banners,[101,102]);
  assert.deepEqual(result.data.settings.segments,[12]);
  assert.equal(f.writes.length,1);
  assert.deepEqual(f.banners.map(b=>b.status),['blocked','blocked']);
  const ads=await f.send({op:'creatives'});
  assert.deepEqual(ads.data.items.map(x=>[x.image,x.url,x.icon]),[[201,300,200],[202,301,200]]);
});
test('VK: пакет проверяет каждое объявление и уникальность имён до записи',async t=>{
  const f=await fixture(t),action=batch(f);
  const [a,b]=action.banners;
  for(const wrong of [{banners:[]},{banner:a},{banners:[a,a]},{segments:[-2]},
    {banners:[a,{...b,imageId:10}]},{banners:[a,{...b,status:'active'}]},{banners:[a,{...b,title:'x'.repeat(41)}]}]){
    assert.ok((await f.send({op:'preview',action:{...action,...wrong}})).status>=400);
  }
  assert.equal(f.writes.length,0);
});
for(const mode of ['missing','running'])test('VK: сверка каждой записи пакета, '+mode,async t=>{
  const f=await fixture(t),action=batch(f);
  f.mode=mode;
  const r=await f.apply(await f.preview(action),action);
  assert.equal(r.data.state,'unknown');
  assert.equal(f.writes.length,1);
});

const selectPaid={op:'purchase',group:100};
function clickGroup(f){
  seedBanner(f);
  Object.assign(f.groups[0],{package_priced_event_type:1,budget_limit_day:100,autobidding_mode:'max_goals',
    enable_offline_goals:false,delivery:'not_delivering'});
}
test('VK: меняются только тип оптимизации и Purchase на выключенной управляемой группе',async t=>{
  const f=await fixture(t);clickGroup(f);
  const proof=await f.preview(selectPaid);
  assert.equal(f.writes.length,0);
  const r=await f.apply(proof,selectPaid);
  assert.equal(r.data.state,'verified',JSON.stringify(r.data));
  assert.equal(r.data.optimization.priced,30);
  assert.deepEqual(f.writes,[{method:'POST',path:'/api/v2/ad_groups/100.json',
    body:{package_id:3229,priced_goal:{source_id:3813629,name:'jse:Purchase'}}}]);
  assert.equal(f.groups[0].status,'blocked');
  assert.equal(f.groups[0].budget_limit_day,100);
  await f.apply(proof,selectPaid);
  assert.equal(f.writes.length,1);
});
test('VK: нельзя выбрать другой пиксель или событие через тело запроса',async t=>{
  const f=await fixture(t);clickGroup(f);
  for(const extra of [{goal:'jse:Checkout'},{status:'active'},{source_id:123},{package_id:3232}]){
    assert.equal((await f.send({op:'preview',action:{...selectPaid,...extra}})).status,409);
  }
  assert.equal(f.writes.length,0);
});
for(const [what,mutate] of [
  ['цель стала корзиной',f=>{f.goal.goal_type='basket';}],
  ['другое событие',f=>{f.goal.substr='Checkout';}],
  ['недоступный пакет',f=>{f.purchasePackage.flags=['no_create_campaigns'];}],
  ['неактивный пиксель',f=>{f.pixel.working=false;}],
  ['цель исчезла из каталога',f=>{f.catalog.length=0;}],
  ['дубли в каталоге',f=>{f.catalog.push(f.catalog[0]);}],
  ['неизвестный бюджет',f=>{f.groups[0].budget_limit_day=null;}],
  ['изменение аудитории',f=>{f.groups[0].targetings.segments=[88];}],
  ['ручной запуск',f=>{f.groups[0].status='active';}],
  ['включили объявление',f=>{f.banners[0].status='active';}]
])test('VK: покупка, запрет записи — '+what,async t=>{
  const f=await fixture(t);clickGroup(f);
  const proof=await f.preview(selectPaid);
  mutate(f);
  assert.equal((await f.apply(proof,selectPaid)).status,409);
  assert.equal(f.writes.length,0);
});
for(const mode of ['mismatch','clicks'])test('VK: без повтора при расхождении после записи Purchase — '+mode,async t=>{
  const f=await fixture(t);clickGroup(f);f.mode=mode;
  const r=await f.apply(await f.preview(selectPaid),selectPaid);
  assert.equal(r.data.state,'unknown');
  assert.equal(f.writes.length,1);
});
test('VK: подтверждаем потерянный ответ группы Purchase без повторного POST, только при полном совпадении',async t=>{
  const f=await fixture(t);
  await f.apply(await f.preview(create));
  const {name,...template}=batch(f);
  const action={...template,op:'group',plan:99,groupName:'Покупки',optimizePurchases:true};
  const proof=await f.preview(action),id=f.next();
  f.mode='lost_group';
  const attempt=await f.apply(proof,action,id);
  assert.equal(attempt.data.state,'unknown');
  assert.equal(f.writes.length,2);
  f.restart();
  const confirm={op:'reconcile',id,proof,action};
  for(const delta of [{action:{...action,budget:200}},{id:f.next()},{proof:'e'.repeat(64)}]){
    assert.equal((await f.send({...confirm,...delta})).status,409);
  }
  f.banners[0].urls.primary.id++;
  assert.equal((await f.send(confirm)).data.error,'creative_mismatch');
  f.banners[0].urls.primary.id--;
  f.groups[1].status='active';
  assert.equal((await f.send(confirm)).data.error,'group_not_unique');
  f.groups[1].status='blocked';
  f.groups[1].priced_goal.name='jse:Checkout';
  assert.equal((await f.send(confirm)).data.error,'purchase_unconfirmed');
  f.groups[1].priced_goal.name='jse:Purchase';
  f.groups[1].targetings.segments=[23];
  assert.equal((await f.send(confirm)).data.error,'group_settings_changed');
  f.groups[1].targetings.segments=action.segments;
  const r=await f.send(confirm);
  assert.equal(r.data.state,'verified',JSON.stringify(r.data));
  assert.equal(r.data.write,false);
  assert.deepEqual(r.data.banners,[110,111]);
  assert.equal((await f.send({op:'result',id})).data.state,'verified');
  assert.equal((await f.send(confirm)).status,409);
  assert.equal((await f.send({op:'list'})).data.managed.banner.length,2);
  assert.equal(f.writes.length,2);
});

test('VK. Подписанный отчёт по пикселю не принимает произвольные параметры и не меняет объявления',async t=>{
  const f=await fixture(t);
  const result=await f.send({op:'pixel'});
  assert.equal(result.status,200);
  assert.equal(result.data.counter,3813629);
  assert.equal(result.data.attributed.status,'no_rows');
  assert.notEqual((await f.send({op:'pixel',id:321})).status,200);
  assert.equal(f.writes.length,0);
});

test('VK: произвольный ресурс за подписью, проверка состояния и защита от повторной активации',async t=>{
  const f=await fixture(t);seedBanner(f);
  const path='v2/ad_plans/99.json', query={fields:'id,status'};
  const read={op:'request',method:'GET',path,query};
  const action={op:'request',method:'POST',path,body:{status:'active'},
    check:{path,query,before:{id:99,status:'blocked'},after:{id:99,status:'active'}}};
  assert.equal((await f.send(read)).data.response.status,'blocked');
  assert.ok((await f.send(action)).status>=400);
  const proof=await f.preview(action);
  assert.equal(f.writes.length,0);
  assert.equal((await f.apply(proof,{...action,body:{status:'deleted'}})).data.error,'stale_preview');
  f.plans.at(-1).status='active';
  assert.equal((await f.apply(proof,action)).data.error,'precondition_failed');
  f.plans.at(-1).status='blocked';
  f.user.permissions.can_create_ads=false;
  assert.equal((await f.apply(proof,action)).data.error,'write_unavailable');
  f.user.permissions.can_create_ads=true;
  const id=f.next();
  assert.equal((await f.apply(proof,action,id)).data.state,'verified');
  assert.equal((await f.send(read)).data.response.status,'active');
  assert.deepEqual((await f.send({op:'result',id})).data.receipt,{method:'POST',http:200});
  f.plans.at(-1).status='blocked';
  assert.equal((await f.apply(proof,action)).data.error,'duplicate');
  assert.deepEqual(f.writes,[{method:'POST',path:'/api/'+path,body:{status:'active'}}]);
});
test('VK: сверка запроса при расхождении состояния не повторяет запись',async t=>{
  const f=await fixture(t);seedBanner(f);
  const path='v2/ad_plans/99.json';
  const action={op:'request',method:'POST',path,body:{status:'active'},
    check:{path,before:{id:99,status:'blocked'},after:{id:99,status:'active',name:'Новое'}}};
  const proof=await f.preview(action),id=f.next();
  const r=await f.apply(proof,action,id);
  assert.equal(r.data.state,'unknown');
  const confirm={op:'reconcile',id,proof,action};
  assert.equal((await f.send(confirm)).data.error,'unconfirmed');
  f.plans.at(-1).name='Новое';
  assert.equal((await f.send({...confirm,proof:'a'.repeat(64)})).data.error,'invalid_confirmation');
  assert.equal((await f.send(confirm)).data.state,'verified');
  assert.equal((await f.send({op:'result',id})).data.receipt.confirmation,'readback');
  assert.equal(f.writes.length,1);
});
