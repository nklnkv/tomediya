import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,chmod,symlink,unlink,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createVkAdsReport} from './vk-ads.mjs';

const env={VK_ADS_CLIENT_ID:'public-id',VK_ADS_CLIENT_SECRET:'never-echo'};
const records={
  '/api/v2/oauth2/token.json':{access_token:'access-value',refresh_token:'refresh-value',expires_in:'86400',
    scope:'read_ads,read_payments,create_ads',token_type:'Bearer'},
  '/api/v3/user.json':{id:12,status:'active',types:['advert'],email:'never-echo',
    currency:'RUB',account:{balance:'0.00',private:'never-echo'},permissions:{can_create_ads:false}},
  '/api/v2/ad_plans.json':{items:[{id:42,status:'active',name:'never-echo'}],count:31},
  '/api/v2/ad_groups.json':{items:[{id:15,status:'blocked',ad_plan_id:42}],count:1},
  '/api/v2/banners.json':{items:[{id:33,ad_group_id:15,status:'active',moderation_status:'pending'}],count:1},
  '/api/v2/statistics/users/day.json':{items:[{id:12,rows:[{date:'2026-12-20',
    base:{shows:124,clicks:7,spent:'123.35',goals:1,private:'never-echo'}}]}]}
};
function mock(changes={},options={}){
  const calls=[];
  let time=Date.parse('2026-12-22T01:00Z');
  const fetchImpl=async(url,init)=>{
    const u=new URL(url);
    calls.push({url:u,init});
    const fn=changes[u.pathname];
    if(fn)return fn(u);
    return Response.json(records[u.pathname]);
  };
  const report=createVkAdsReport({env,fetchImpl,now:()=>time,...options});
  return {calls,report,advance:ms=>{time+=ms;}};
}

test('VK: OAuth и только шесть фиксированных чтений, без идентифицирующих полей и токенов',async()=>{
  const {report,calls,advance}=mock();
  const [a,b]=await Promise.all([report(),report()]);
  assert.deepEqual(a,b);
  assert.equal(a.status,'ok');
  assert.equal(calls.length,7);
  assert.equal(a.permissions.createAdsDeclared,true);
  assert.equal(a.permissions.canCreateAds,false);
  assert.equal(a.permissions.writeTested,false);
  assert.equal(a.balance.amount,'0.00');
  assert.equal(a.campaigns.hasMore,true);
  assert.deepEqual(a.campaigns.items,[{id:42,status:'active'}]);
  assert.equal(a.groups.items[0].ad_plan_id,42);
  assert.equal(a.ads.items[0].moderationStatus,'pending');
  assert.equal(a.statistics.rows[0].clicks,7);
  assert.deepEqual([a.statistics.from,a.statistics.to],['2026-12-15','2026-12-21']);
  assert.doesNotMatch(JSON.stringify(a),/never-echo|access-value|refresh-value/);
  for(const [i,{url,init}] of calls.entries()){
    assert.equal(url.origin,'https://ads.vk.ru');
    assert.ok(Object.hasOwn(records,url.pathname));
    assert.equal(init.redirect,'manual');
    assert.ok(init.signal instanceof AbortSignal);
    if(!i){
      assert.equal(url.pathname,'/api/v2/oauth2/token.json');
      assert.equal(init.method,'POST');
      assert.deepEqual(Object.fromEntries(init.body),{grant_type:'client_credentials',
        client_id:env.VK_ADS_CLIENT_ID,client_secret:env.VK_ADS_CLIENT_SECRET});
    }else{
      assert.equal(init.method,'GET');
      assert.equal(init.body,undefined);
      assert.equal(init.headers.Authorization,'Bearer access-value');
    }
  }
  assert.equal(calls.at(-1).url.searchParams.get('id'),'12');
  await report();
  assert.equal(calls.length,13);
  advance(86400000);
  await report();
  assert.equal(calls.length,20);
  assert.equal(calls[13].init.body.get('grant_type'),'refresh_token');
});

test('VK: CLI и панель разделяют приватный токен, при истечении только refresh, чужой кэш блокируется',async t=>{
  const stateDir=await mkdtemp(join(tmpdir(),'vk-shared-'));
  t.after(()=>rm(stateDir,{recursive:true,force:true}));
  const first=mock({},{stateDir}),second=mock({},{stateDir});
  assert.equal((await first.report()).status,'ok');
  const filename=join(stateDir,'vk-ads-token.json');
  assert.equal((await stat(filename)).mode&0o777,0o600);
  assert.equal((await second.report()).status,'ok');
  assert.equal(second.calls.length,6);
  second.advance(86400000);
  assert.equal((await second.report()).status,'ok');
  assert.equal(second.calls[6].init.body.get('grant_type'),'refresh_token');
  assert.equal(second.calls[6].init.body.get('refresh_token'),'refresh-value');
  const other=mock({},{stateDir,env:{...env,VK_ADS_CLIENT_ID:'other'}});
  assert.equal((await other.report()).oauth.reason,'credential_mismatch');
  assert.equal(other.calls.length,0);
  await chmod(filename,0o644);
  assert.equal((await first.report()).oauth.reason,'token_store');
  assert.equal(first.calls.length,7);
});

test('VK: нет ключа, переадресация, лимит или отказ OAuth не считаются успехом',async()=>{
  let {report,calls}=mock({},{env:{}});
  assert.equal((await report()).status,'unconfigured');
  assert.equal(calls.length,0);
  for(const status of [302,401,403,429,500]){
    const t=mock({'/api/v2/oauth2/token.json':()=>new Response('never-echo',
      {status,headers:{Location:'https://example.org/'}})});
    const data=await t.report();
    assert.equal(data.authenticated,false);
    assert.equal(data.oauth.http,status);
    assert.equal((await t.report()).oauth.reason,'cooldown');
    assert.equal(t.calls.length,1);
    assert.doesNotMatch(JSON.stringify(data),/never-echo|example.org/);
  }
});

test('VK: раздельная диагностика чтений, пустая статистика и отсутствующие разрешения',async()=>{
  const {report}=mock({
    '/api/v2/oauth2/token.json':()=>Response.json({access_token:'abc',expires_in:100}),
    '/api/v3/user.json':u=>u.searchParams.get('fields').includes('account')
      ?new Response('never-echo',{status:403}):Response.json(records[u.pathname]),
    '/api/v2/ad_groups.json':()=>Response.json({items:[],count:0}),
    '/api/v2/statistics/users/day.json':()=>Response.json({items:[]})
  });
  const data=await report();
  assert.equal(data.status,'partial');
  assert.equal(data.permissions.createAdsDeclared,null);
  assert.equal(data.balance.http,403);
  assert.equal(data.groups.count,0);
  assert.deepEqual(data.statistics.rows,[]);
  assert.equal(data.ads.ok,true);
});

test('VK: при сетевой ошибке или 429 нет повторов и утечки сообщения провайдера',async()=>{
  for(const fn of [()=>{throw Error('never-echo');},()=>new Response(null,{status:429})]){
    const {report,calls}=mock({'/api/v2/ad_plans.json':fn});
    const data=await report();
    assert.equal(data.status,'partial');
    assert.equal(data.statistics.reason,'skipped');
    assert.equal(calls.length,4);
    assert.doesNotMatch(JSON.stringify(data),/never-echo/);
  }
});

const plansPath='/api/v2/ad_plans.json';
const testPlan={id:70881234,name:'Томедия VK TEST',status:'blocked'};
const otherPlan={id:42,name:'never-echo',status:'active'};

async function checkPresence(page,{result='rejected',account=12,http=200,extra=true,changes={}}={}){
  const lookups=[];
  const {report,calls}=mock({
    [plansPath]:u=>u.searchParams.has('_status__in')
      ?Response.json(page,{status:http}):Response.json(records[plansPath]),
    ...changes
  },{creationForAccount:id=>{
    lookups.push(id);
    if(id===account)return {result};
  }});
  const data=await report();
  assert.deepEqual(lookups,data.status==='ok'?[12]:[]);
  assert.equal(data.permissions.writeTested,false);
  assert.doesNotMatch(JSON.stringify(data),/never-echo|access-value|refresh-value|Томедия|VK TEST|70881234/i);
  assert.deepEqual(calls.filter(({init})=>init.method!=='GET').map(({url})=>url.pathname),
    ['/api/v2/oauth2/token.json']);
  for(const {url,init} of calls.slice(1)){
    assert.equal(url.origin,'https://ads.vk.ru');
    assert.equal(init.method,'GET');
    assert.equal(init.body,undefined);
    assert.equal(init.redirect,'manual');
  }
  const reads=calls.filter(({url})=>url.pathname===plansPath);
  assert.equal(reads.length,extra?2:1);
  assert.equal(reads[0].url.searchParams.get('fields'),'id,status');
  assert.equal(reads[0].url.searchParams.has('_status__in'),false);
  if(extra){
    assert.equal(data.status,'ok');
    assert.deepEqual(Object.fromEntries(reads[1].url.searchParams),
      {limit:'20',offset:'0',fields:'id,name,status',_status__in:'active,blocked,deleted'});
  }else assert.equal(data.testPlanPresence,undefined);
  return data.testPlanPresence;
}

test('VK: после отказа только полная выборка подтверждает отсутствие тестовой кампании',async()=>{
  assert.deepEqual(await checkPresence({count:1,offset:0,items:[otherPlan]}),{ok:true,status:'absent'});
  assert.deepEqual(await checkPresence({count:0,items:[]}),{ok:true,status:'absent'});
});

test('VK: проверка создания возвращает только статус единственного точного совпадения',async()=>{
  for(const status of ['active','blocked','deleted']){
    const items=[otherPlan,{...testPlan,status}];
    assert.deepEqual(await checkPresence({count:2,items}),{ok:true,status});
  }
  for(const result of ['pending','unknown']){
    assert.deepEqual(await checkPresence({count:1,items:[testPlan]},{result}),{ok:true,status:'blocked'});
  }
});

test('VK: неполный или некорректный список не доказывает наличие или отсутствие теста',async()=>{
  for(const page of [
    {items:[otherPlan]},{count:2,items:[otherPlan]},{count:2,items:[testPlan]},
    {count:1,offset:1,items:[otherPlan]},{count:2,items:[otherPlan,otherPlan]},
    {count:21,items:Array.from({length:21},(_,i)=>({...otherPlan,id:i+1}))},
    {count:0,items:null},{count:1,items:[null]},{count:1,items:[{...otherPlan,id:0}]},
    {count:1,items:[{...otherPlan,name:' '}]},{count:1,items:[{...otherPlan,status:'draft'}]}
  ])assert.deepEqual(await checkPresence(page),{ok:false,reason:'incomplete'});
});

test('VK: похожее имя или два совпадения требуют ручной сверки',async()=>{
  for(const items of [
    [{...testPlan,name:' томедия  vk test '}],[{...testPlan,name:'Томедия VK TEST 123'}],
    [testPlan,{...testPlan,id:88}],[testPlan,{...testPlan,id:88,name:'Томедия VK TEST 2'}]
  ])assert.deepEqual(await checkPresence({count:items.length,items}),{ok:false,reason:'ambiguous'});
});

test('VK: отказ 403 на дополнительном чтении не меняет шесть основных проверок',async()=>{
  assert.deepEqual(await checkPresence({error:{message:'never-echo'}},{http:403}),
    {ok:false,reason:'http',http:403});
});

test('VK: нет дополнительного чтения для другого кабинета, после успеха или при неполном отчёте',async()=>{
  await checkPresence({},{extra:false,account:77});
  await checkPresence({},{extra:false,result:'verified'});
  await checkPresence({},{extra:false,changes:{'/api/v2/ad_groups.json':()=>new Response(null,{status:403})}});
});

test('VK: только приватный файл сервера, отзыв без перезапуска, ссылка запрещена',async t=>{
  const stateDir=await mkdtemp(join(tmpdir(),'vk-test-'));
  t.after(()=>rm(stateDir,{recursive:true,force:true}));
  const path=join(stateDir,'vk-ads.env');
  const {report,calls}=mock({},{stateDir,env:{}});
  await writeFile(path,'VK_ADS_CLIENT_ID=id\nVK_ADS_CLIENT_SECRET=never-echo\n',{mode:0o600});
  assert.equal((await report()).status,'ok');
  await chmod(path,0o644);
  assert.equal((await report()).status,'unconfigured');
  await unlink(path);
  await symlink(import.meta.filename,path);
  assert.equal((await report()).status,'unconfigured');
  assert.equal(calls.length,7);
});
