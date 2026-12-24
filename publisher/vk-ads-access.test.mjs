import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {chmod,link,mkdtemp,rm,symlink,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openAccess,newSeed,otp} from './access.mjs';
import {accountGate} from './account-http.mjs';
import {createVkAdsReport} from './vk-ads.mjs';
import {createVkAdsHandler} from './vk-ads-access.mjs';

const origin='https://panel.tomediya.ru';
const endpoint='/api/vk-ads/check';
async function setup(t){
  const stateDir=await mkdtemp(join(tmpdir(),'vk-ads-check-'));
  const access=openAccess(':memory:');
  t.after(async()=>{access.close();await rm(stateDir,{recursive:true,force:true});});
  const filename=join(stateDir,'vk-ads-reader.json');
  const token=randomBytes(32).toString('base64url');
  const grant={id:'ads-codex',hash:createHash('sha256').update(token).digest('hex'),expiresAt:Date.now()+60000};
  const save=(value=grant)=>writeFile(filename,JSON.stringify(value),{mode:0o600});
  const auth={authorization:'Bearer '+token};
  const report=t.mock.fn(async()=>({status:'ok',count:3}));
  const env={};
  const check=createVkAdsHandler({origin,stateDir,access,report,env});
  async function get(headers={},request={},handler=check){
    const req={method:'GET',url:endpoint,headers,...request};
    const res={
      headers:{},
      setHeader(k,v){this.headers[k.toLowerCase()]=v;},
      writeHead(status){this.status=status;},
      end(body){this.data=JSON.parse(body);}
    };
    await handler(req,res,req.url);
    assert.match(res.headers['cache-control'],/no-store/);
    assert.ok(!JSON.stringify([res,access.history()]).includes(token));
    return res;
  }
  return {stateDir,filename,grant,save,auth,access,report,env,get};
}

test('VK: нужна действующая сессия с TOTP и явный допуск сотрудника',async t=>{
  const {access,auth,get,env,report}=await setup(t);
  const seed=newSeed();
  await access.enroll(access.invite(null,'owner'),'test-account-password',seed,otp(seed,Math.floor(Date.now()/30000)));
  const key=access.session('owner',seed);
  const cookie='__Host-publisher='+key;
  assert.equal((await get()).status,401);
  assert.equal((await get({cookie})).status,403);
  env.VK_ADS_READERS='staff, OWNER';
  assert.equal((await get({cookie,origin:'https://tomediya.ru'})).status,403);
  assert.equal((await get({cookie:cookie+'; '+cookie})).status,403);
  assert.equal((await get({cookie,...auth})).status,403);
  assert.equal((await get({cookie,origin})).status,200);
  assert.ok(access.history().some(e=>e.actor==='owner'&&e.action===endpoint&&e.result==='ok'));
  const legacy=t.mock.method(access,'identity',()=>({name:'owner',canConfirm:0}));
  assert.equal((await get({cookie})).status,403);
  legacy.mock.restore();
  access.logout(key);
  assert.equal((await get({cookie})).status,403);
  assert.equal(report.mock.callCount(),1);
  assert.ok(!JSON.stringify(access.history()).includes(key));
});

test('VK: выданный ключ читает только проверку. Отзыв во время запроса отменяет выдачу данных',async t=>{
  const {get,save,auth,filename,access,report}=await setup(t);
  assert.equal((await get(auth)).status,403);
  await save();
  assert.deepEqual((await get(auth)).data,{status:'ok',count:3});
  assert.ok(access.history().some(e=>e.actor==='vk-reader:ads-codex'&&e.action===endpoint&&e.result==='ok'));
  assert.equal((await get(auth,{url:'/api/preview'},accountGate(access,origin))).status,401);
  report.mock.mockImplementation(async()=>{await unlink(filename);return {status:'ok',count:3};});
  const revoked=await get(auth);
  assert.equal(revoked.status,403);
  assert.equal(revoked.data.count,undefined);
  assert.equal((await get(auth)).status,403);
  assert.equal(report.mock.callCount(),2);
});

test('VK: недопустимые срок, формат или права файла исключают чтение',async t=>{
  const {get,save,auth,filename,grant,report}=await setup(t);
  for(const entry of [{expiresAt:Date.now()-1},{expiresAt:Date.now()+25*3600000},{id:'invalid\nname'},{hash:'ab'.repeat(32)}]){
    await save({...grant,...entry});
    assert.equal((await get(auth)).status,403);
  }
  await writeFile(filename,'{');
  assert.equal((await get(auth)).status,403);
  await save();
  await chmod(filename,0o640);
  assert.equal((await get(auth)).status,403);
  await chmod(filename,0o600);
  await link(filename,filename+'.link');
  assert.equal((await get(auth)).status,403);
  await unlink(filename);
  await symlink(filename+'.link',filename);
  assert.equal((await get(auth)).status,403);
  assert.equal(report.mock.callCount(),0);
});

test('VK: отказ на стейдже, без защиты, для чужого источника, записи, параметров и неоднозначных запросов',async t=>{
  const {get,save,auth,access,stateDir,report}=await setup(t);
  await save();
  for(const other of [{origin:'https://panel.stage.tomediya.ru'},{origin:'http://localhost:3010'},{access:null}]){
    assert.equal((await get(auth,{},createVkAdsHandler({access,origin,stateDir,report,...other}))).status,403);
  }
  for(const req of [{method:'POST'},{method:'HEAD'},{method:'OPTIONS'},{url:'/api/preview'},
    {url:endpoint+'?page=1'},{headersDistinct:{authorization:[auth.authorization,auth.authorization]}}]){
    assert.equal((await get(auth,req)).status,403);
  }
  for(const headers of [{origin:'null'},{referer:'https://panel.tomediya.ru.example.org'},
    {'sec-fetch-site':'cross-site'},{'sec-fetch-site':'same-site'},{'content-length':'8'},
    {'transfer-encoding':'chunked'},{authorization:'Bearer invalid'},{cookie:'other=1'}]){
    assert.equal((await get({...auth,...headers})).status,403);
  }
  assert.equal(report.mock.callCount(),0);
});

test('VK: статусы отчёта, ограничение частоты и безопасная обработка ошибок',async t=>{
  const {get,save,auth,report,access}=await setup(t);
  await save();
  for(const [status,code] of [['partial',200],['unconfigured',503],['failed',503],['ok',200]]){
    report.mock.mockImplementation(async()=>({status}));
    const res=await get(auth);
    assert.equal(res.status,code);
    assert.deepEqual(res.data,{status});
  }
  report.mock.mockImplementation(async()=>{throw Error('sensitive upstream message');});
  for(let i=0;i<2;i++){
    const res=await get(auth);
    assert.equal(res.status,503);
    assert.doesNotMatch(JSON.stringify([res,access.history()]),/sensitive upstream message/);
  }
  assert.equal((await get(auth)).status,429);
  assert.equal(report.mock.callCount(),6);
});

test('VK: старые записи о пробной кампании не добавляют запросов и полей к шести проверкам',async t=>{
  const {get,save,auth,access,report}=await setup(t);
  await save();
  access.log('owner','vk-create:start',123,'pending');
  access.log('owner','vk-create:finish',123,'rejected');
  access.log('owner','vk-probe:start','123/8','private-name');
  access.log('owner','vk-probe:finish','123/8','verified');
  const calls=[];
  const fetchImpl=async(url,{method})=>{
    const {pathname}=new URL(url);
    calls.push(method+' '+pathname);
    if(pathname==='/api/v2/oauth2/token.json')return Response.json({access_token:'fixture',expires_in:3600});
    if(pathname==='/api/v3/user.json')return Response.json({id:123,status:'active',account:{balance:0}});
    return Response.json({items:[],count:0});
  };
  report.mock.mockImplementation(createVkAdsReport({fetchImpl,
    env:{VK_ADS_CLIENT_ID:'fixture',VK_ADS_CLIENT_SECRET:'fixture'}}));
  const {status,data}=await get(auth);
  assert.equal(status,200);
  assert.equal(data.status,'ok');
  assert.equal(data.permissions.writeTested,false);
  assert.deepEqual(Object.keys(data).sort(),['account','ads','authenticated','balance','campaigns',
    'checkedAt','groups','permissions','statistics','status','version']);
  assert.deepEqual(calls,['POST /api/v2/oauth2/token.json','GET /api/v3/user.json','GET /api/v3/user.json',
    'GET /api/v2/ad_plans.json','GET /api/v2/ad_groups.json','GET /api/v2/banners.json',
    'GET /api/v2/statistics/users/day.json']);
  assert.ok(access.history().some(e=>e.action==='vk-create:finish'&&e.result==='rejected'));
});

test('VK: проход через HTTPS-прокси с отдельным заголовком клиента',async t=>{
  const {get,save,auth,report}=await setup(t);
  await save();
  const header={'x-tomediya-reader':auth.authorization};
  assert.equal((await get(header)).status,200);
  assert.equal((await get({...header,...auth})).status,403);
  assert.equal((await get(header,{headersDistinct:{'x-tomediya-reader':['one','two']}})).status,403);
  assert.equal(report.mock.callCount(),1);
});
