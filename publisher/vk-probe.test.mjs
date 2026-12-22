import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openAccess,newSeed,otp} from './access.mjs';
import {createVkProbe} from './vk-probe.mjs';
import {readerOrigin as origin} from './vk-reader.mjs';

const original='Томедия VK TEST';
const env={VK_ADS_CLIENT_ID:'test-client',VK_ADS_CLIENT_SECRET:'fixture-secret'};
async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'vk-probe-'));
  const store=openAccess(join(dir,'access.sqlite'));
  t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true});});
  let time=Date.now();
  t.mock.method(Date,'now',()=>time);
  const seed=newSeed(),code=()=>otp(seed,Math.floor(time/30000));
  await store.enroll(store.invite(null,'owner'),'test-pass-for-probe',seed,code());
  const key=store.session('owner',seed);
  const plan={id:99,name:original,updated:'before',status:'blocked',budget_limit:'200.00',
    budget_limit_day:'100.00',date_start:'2026-12-22',date_end:null};
  const calls=[],writes=[];
  const data={plan,user:{id:123,status:'active',permissions:{can_create_ads:true}},groups:{items:[],count:0},
    plans:{items:[{id:7,status:'active',name:'fixture-private-name'}],count:1,offset:0},
    created:()=>Response.json({id:99,ad_groups:[]}),
    changed:()=>{},afterRead:()=>{},calls,writes};
  const fetchImpl=async(url,init)=>{
    const u=new URL(url);
    calls.push({url:u,init});
    if(u.pathname==='/api/v2/oauth2/token.json')
      return Response.json({access_token:'fixture-access',expires_in:3600});
    if(init.method==='GET'){
      if(u.pathname==='/api/v3/user.json')return Response.json(data.user);
      if(u.pathname==='/api/v2/ad_plans.json')return Response.json(data.plans);
      if(u.pathname==='/api/v2/ad_groups.json')return Response.json(data.groups);
      if(u.pathname==='/api/v2/ad_plans/99.json'){
        const snapshot=Response.json(plan);
        data.afterRead();
        return snapshot;
      }
    }
    if(init.method==='POST'&&u.pathname==='/api/v2/ad_plans.json'){
      const body=JSON.parse(init.body);
      writes.push(body);
      data.plans.items.push({id:plan.id,status:body.status,name:body.name});
      data.plans.count++;
      return data.created();
    }
    if(init.method==='POST'&&u.pathname==='/api/v2/ad_plans/99.json'){
      const change=JSON.parse(init.body);
      writes.push(change);
      plan.name=change.name;
      plan.updated='version-'+writes.length;
      data.changed(writes.length);
      return new Response(null,{status:writes.length===1?204:200});
    }
    throw Error('unexpected request');
  };
  const make=()=>createVkProbe({origin,env,fetchImpl});
  let probe=make();
  const send=(form,session=key)=>probe({dir,key:session,store,fields:new URLSearchParams(form)});
  const preview=()=>send({action:'preview',id:'99'});
  const advance=()=>{time+=30000;return code();};
  const confirm=(p,second=advance())=>send({action:'confirm',nonce:p.data.nonce,code:second});
  return Object.assign(data,{store,send,preview,confirm,code,advance,logout:()=>store.logout(key),
    secondSession:()=>store.session('owner',seed),restart:()=>{probe=make();}});
}

test('VK: два POST только с name, сверка и восстановление, без повторного запуска после перезапуска',async t=>{
  const f=await fixture(t);
  const preview=await f.preview();
  assert.equal(preview.status,200);
  assert.equal(f.writes.length,0);
  assert.match(preview.data.temporary,/^Томедия VK TEST [a-f0-9]{12}$/);
  const result=await f.confirm(preview);
  assert.deepEqual(result,{status:200,data:{id:99,verified:true}});
  assert.equal(f.plan.status,'blocked');
  assert.equal(f.plan.name,original);
  assert.deepEqual(f.writes,[{name:preview.data.temporary},{name:original}]);
  assert.equal(f.calls.filter(c=>c.init.method==='GET'&&c.url.pathname.endsWith('/99.json')).length,5);
  for(const {url,init} of f.calls){
    assert.equal(url.origin,'https://ads.vk.ru');
    assert.ok(['error','manual'].includes(init.redirect));
    if(init.method==='POST'&&!url.pathname.includes('oauth2')){
      assert.equal(url.href,'https://ads.vk.ru/api/v2/ad_plans/99.json');
      assert.equal(init.headers['Content-Type'],'application/json');
    }
  }
  assert.doesNotMatch(JSON.stringify([preview,result,f.store.history()]),/fixture-secret|fixture-access/);
  assert.equal(f.store.history().find(e=>e.action==='vk-probe:finish').result,'verified');
  assert.equal((await f.confirm(preview)).status,409);
  f.restart();
  assert.equal((await f.confirm(await f.preview())).status,409);
  assert.equal(f.writes.length,2);
});
test('VK: активная, удалённая, чужая, неполные данные, группы или запрет записи — без изменений',async t=>{
  const f=await fixture(t);
  for(const status of ['active','deleted','draft']){
    f.plan.status=status;
    assert.equal((await f.preview()).status,409);
  }
  f.plan.status='blocked';f.plan.name='Основная реклама';
  assert.equal((await f.preview()).status,409);
  f.plan.name=original;
  f.groups={count:1,items:[]};
  assert.equal((await f.preview()).status,409);
  f.groups.items=[{id:2,ad_plan_id:99,status:'deleted'}];
  assert.equal((await f.preview()).status,409);
  f.groups.items=[{id:3,status:'blocked'}];
  assert.equal((await f.preview()).status,409);
  f.groups={count:0,items:[]};f.user.permissions.can_create_ads=false;
  assert.equal((await f.preview()).status,409);
  assert.equal(f.writes.length,0);
});
test('VK: поля, чужая сессия, старый код и просроченный просмотр не разрешают тест',async t=>{
  const f=await fixture(t);
  for(const form of ['action=preview&id=99&id=99','action=preview&id=99&status=blocked','action=preview&id=99.0']){
    assert.equal((await f.send(form)).status,400);
  }
  assert.equal(f.calls.length,0);
  const p=await f.preview();
  assert.equal((await f.send({action:'confirm',nonce:p.data.nonce,code:f.code()},f.secondSession())).status,409);
  assert.equal((await f.confirm(p,f.code())).status,403);
  assert.equal((await f.confirm(p)).status,409);
  const stale=await f.preview();
  for(let i=0;i<5;i++)f.advance();
  assert.equal((await f.confirm(stale)).status,409);
  assert.equal(f.writes.length,0);
});
test('VK: смена аккаунта, версии или статуса после просмотра прерывает тест',async t=>{
  const f=await fixture(t);
  for(const change of [()=>f.user.id++,()=>f.plan.updated='parallel',()=>f.plan.status='active']){
    const p=await f.preview();
    change();
    assert.equal((await f.confirm(p)).status,409);
  }
  assert.equal(f.writes.length,0);
});
test('VK: отзыв перед записью блокирует, даже если доступ был при предпросмотре',async t=>{
  const f=await fixture(t);
  const p=await f.preview();
  f.afterRead=f.logout;
  assert.equal((await f.confirm(p)).status,403);
  assert.equal(f.writes.length,0);
});
test('VK: чужая правка между чтениями исключает откат поверх неё',async t=>{
  const f=await fixture(t);
  f.afterRead=()=>{if(f.writes.length===1)f.plan.name='Внешняя правка';};
  assert.equal((await f.confirm(await f.preview())).status,503);
  assert.equal(f.writes.length,1);
  assert.equal(f.plan.name,'Внешняя правка');
  assert.equal(f.store.history().find(e=>e.action==='vk-probe:finish').result,'unknown');
});
test('VK: потерян ответ первой записи, возврат только после сверки метки, повтор запрещён',async t=>{
  const f=await fixture(t);
  f.changed=n=>{if(n===1)throw Error('fixture-secret');};
  const p=await f.preview();
  const result=await f.confirm(p);
  assert.equal(result.status,409);
  assert.doesNotMatch(JSON.stringify(result),/fixture-secret/);
  assert.equal(f.plan.name,original);
  assert.equal(f.writes.length,2);
  assert.equal(f.store.history().find(e=>e.action==='vk-probe:finish').result,'restored_unconfirmed');
  assert.equal((await f.confirm(p)).status,409);
  assert.equal(f.writes.length,2);
});
test('VK: при неподтверждённом возврате нет третьего POST, блокировка переживает перезапуск',async t=>{
  const f=await fixture(t);
  const p=await f.preview();
  f.changed=n=>{if(n===2){f.plan.name=p.data.temporary;throw Error('timeout');}};
  assert.equal((await f.confirm(p)).status,503);
  assert.equal(f.store.history().find(e=>e.action==='vk-probe:finish').result,'unknown');
  f.restart();
  f.plan.name=original;
  assert.equal((await f.confirm(await f.preview())).status,409);
  assert.equal(f.writes.length,2);
});

const create=f=>f.send({action:'create',code:f.advance()});
const planList='/api/v2/ad_plans.json';
const adWrites=f=>f.calls.filter(c=>c.init.method!=='GET'&&c.url.pathname!=='/api/v2/oauth2/token.json');
const checkPrivate=(f,result)=>assert.doesNotMatch(JSON.stringify([result,f.store.history()]),
  /fixture-private-name|fixture-secret|fixture-access/);

test('VK: один POST создаёт только пустую остановленную кампанию, затем идёт независимая сверка',async t=>{
  const f=await fixture(t);
  const result=await create(f);
  assert.deepEqual(result,{status:200,data:{id:99,verified:true,name:original,created:true}});
  assert.deepEqual(f.writes,[{name:original,status:'blocked',ad_groups:[]}]);
  const writes=adWrites(f);
  assert.equal(writes.length,1);
  const [{url,init}]=writes;
  assert.equal(url.href,'https://ads.vk.ru/api/v2/ad_plans.json');
  assert.equal(init.method,'POST');
  assert.equal(init.headers['Content-Type'],'application/json');
  assert.equal(init.redirect,'error');
  const index=f.calls.indexOf(writes[0]);
  const reads=calls=>calls.filter(c=>c.init.method==='GET').map(c=>c.url.pathname);
  const before=reads(f.calls.slice(0,index)),after=reads(f.calls.slice(index+1));
  for(const path of ['/api/v3/user.json',planList]){
    assert.ok(before.includes(path));
    assert.ok(after.includes(path));
  }
  assert.ok(after.includes('/api/v2/ad_groups.json'));
  assert.ok(after.includes('/api/v2/ad_plans/99.json'));
  for(const c of f.calls.filter(c=>c.init.method==='GET'&&c.url.pathname===planList)){
    assert.deepEqual(c.url.searchParams.get('fields').split(',').sort(),['id','name','status']);
  }
  checkPrivate(f,result);
  f.restart();
  f.plans.items.pop();
  f.plans.count--;
  assert.equal((await create(f)).status,409);
  assert.equal(adWrites(f).length,1);
});

test('VK: нельзя передать параметры новой кампании, дубли полей или уже использованный код',async t=>{
  const f=await fixture(t);
  for(const extra of [{name:original},{id:'99'},{status:'active'},{ad_groups:'[]'},{budget_limit:'1'}]){
    assert.equal((await f.send({action:'create',code:f.advance(),...extra})).status,400);
  }
  assert.equal((await f.send('action=create&code=123456&code=123456')).status,400);
  assert.equal((await f.send({action:'create',code:'wrong'})).status,403);
  assert.equal(adWrites(f).length,0);
  const code=f.advance();
  f.plans.count++;
  assert.equal((await f.send({action:'create',code})).status,409);
  f.plans.count--;
  assert.equal((await f.send({action:'create',code})).status,403);
  assert.equal(adWrites(f).length,0);
});

test('VK: совпадение имени в кабинете запрещает создание независимо от статуса',async t=>{
  const f=await fixture(t);
  f.plans.items.push({id:8,name:original,status:'blocked'});
  f.plans.count++;
  for(const status of ['blocked','active','deleted']){
    f.plans.items[1].status=status;
    const result=await create(f);
    assert.equal(result.status,409);
    checkPrivate(f,result);
  }
  assert.equal(adWrites(f).length,0);
});

for(const [reason,change] of [
  ['ответ потерян',()=>{throw Error('fixture-secret');}],
  ['нет ID в ответе',()=>new Response(null,{status:204})],
  ['кампания активна',f=>{f.plan.status='active';}],
  ['присутствует группа',f=>{f.groups={count:1,items:[{id:1,ad_plan_id:99,status:'blocked'}]};}],
  ['изменился кабинет',f=>{f.user.id++;}],
  ['новый объект отсутствует в списке',f=>{f.plans.items.pop();f.plans.count--;}],
  ['в списке появилось другое имя',f=>{f.plans.items[1].name='fixture-private-name';}]
]){
  test('VK: создание не подтверждено и не повторяется после перезапуска, если '+reason,async t=>{
    const f=await fixture(t);
    f.created=()=>change(f)??Response.json({id:99,ad_groups:[]});
    const result=await create(f);
    assert.equal(result.status,503);
    checkPrivate(f,result);
    assert.equal(adWrites(f).length,1);
    // Hide the result from subsequent lists to exercise the durable reservation.
    f.plans.items.length=1;
    f.plans.count=1;
    f.user.id=123;
    f.restart();
    assert.equal((await create(f)).status,409);
    assert.equal(adWrites(f).length,1);
  });
}

test('VK: явный отказ не приводит к смене режима, передаче текста VK или повтору команды',async t=>{
  const f=await fixture(t);
  f.created=()=>{
    f.plans.items.pop();f.plans.count--;
    return Response.json({error:{code:'validation_failed',message:'fixture-secret',
      fields:{objective:{code:'required'},status:{code:'fixture-secret'},'fixture-private-name':{}}}},{status:400});
  };
  const result=await create(f);
  assert.equal(result.status,409);
  assert.equal(result.data.creationReserved,true);
  const reason='HTTP 400, validation_failed, objective (required), status';
  assert.ok(result.data.error.includes(reason));
  assert.equal(f.store.history().find(row=>row.action==='vk-create:reason').result,reason);
  assert.equal(f.store.lastVkTestCreation(123).result,'rejected');
  checkPrivate(f,result);
  f.restart();
  assert.equal((await create(f)).status,409);
  assert.equal(adWrites(f).length,1);
});

for(const status of [401,403,422]){
  test('VK: сохраняется только безопасный код отказа '+status,async t=>{
    const f=await fixture(t);
    f.created=()=>status===422?new Response('fixture-secret',{status}):
      Response.json({error:{code:'fixture-secret',message:'fixture-private-name'}},{status});
    const result=await create(f);
    assert.equal(result.data.creationReserved,true);
    assert.ok(result.data.error.includes('HTTP '+status));
    assert.equal(f.store.history().find(row=>row.action==='vk-create:reason').result,'HTTP '+status);
    assert.equal(f.store.lastVkTestCreation(123).result,'rejected');
    assert.equal(f.store.hasVkTestCreation(),true);
    checkPrivate(f,result);
    f.restart();
    assert.equal((await create(f)).data.creationReserved,true);
    assert.equal(adWrites(f).length,1);
  });
}

test('VK: проверка прав, групп и дублей с учётом регистра до резервирования',async t=>{
  const f=await fixture(t);
  f.user.permissions.can_create_ads=false;
  assert.equal((await create(f)).status,409);
  f.user.permissions.can_create_ads=true;
  f.groups.count=1;
  assert.equal((await create(f)).status,409);
  f.groups.count=0;
  f.plans.items[0].name=' томедия  vk test ';
  assert.equal((await create(f)).status,409);
  assert.equal(adWrites(f).length,0);
  assert.equal(f.store.lastVkTestCreation(123),undefined);
});

test('VK: создание, отдельный предпросмотр и возврат имени с новым кодом',async t=>{
  const f=await fixture(t);
  const started=await create(f);
  assert.equal(started.status,200);
  assert.equal(f.store.lastVkTestCreation(123).result,'verified');
  assert.equal((await f.confirm(await f.preview(),f.code())).status,403);
  const approved=await f.preview();
  assert.equal((await f.confirm(approved)).status,200);
  assert.equal(f.writes.length,3);
  assert.equal(f.plan.status,'blocked');
  assert.equal(f.plan.name,original);
  assert.equal(f.store.lastVkProbe(123).result,'verified');
});
