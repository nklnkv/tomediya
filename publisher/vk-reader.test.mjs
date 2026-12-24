import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {createHash,randomBytes} from 'node:crypto';
import {mkdtemp,readFile,rm,stat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {newSeed,openAccess,otp} from './access.mjs';
import {accountGate} from './account-http.mjs';
import {createVkAdsHandler} from './vk-ads-access.mjs';

const origin='https://panel.tomediya.ru';
const route='/account/vk-reader',endpoint='/api/vk-ads/check';
const minute=60000,day=24*60*minute;
const randomKey=()=>randomBytes(32).toString('base64url');
const digest=key=>createHash('sha256').update(key).digest('hex');
const cookie=key=>'__Host-publisher='+key;
const grant=(token,revision='none')=>({action:'grant',hash:digest(token),revision});
const bearer=token=>({authorization:'Bearer '+token});

// Use the real gate, session store and reader against in-memory streams. No socket,
// deployment credentials, default storage directory or external services are used.
async function setup(t,{age=0,legacy=false}={}){
  const stateDir=await mkdtemp(join(tmpdir(),'vk-pair-'));
  const dbFile=legacy?join(stateDir,'access.sqlite'):':memory:';
  const store=openAccess(dbFile);
  t.after(async()=>{store.close();await rm(stateDir,{recursive:true,force:true});});
  const file=join(stateDir,'vk-ads-reader.json');
  let time=Date.now()-age;
  t.mock.method(Date,'now',()=>time);
  const setTime=value=>{time=value;};
  const issued=[];
  const code=seed=>otp(seed,Math.floor(time/30000));
  async function enroll(name,issuer=null){
    const seed=newSeed();
    await store.enroll(store.invite(issuer,name),'fixture-passphrase',seed,code(seed));
    const key=store.session(name,seed);
    issued.push(seed,key);
    return {key,seed};
  }
  const {key,seed}=await enroll('founder');
  if(legacy){
    const db=new DatabaseSync(dbFile);
    try{db.exec('UPDATE sessions SET factor=NULL');}finally{db.close();}
  }
  const token=randomKey(),replacement=randomKey();
  issued.push(token,replacement,digest(token),digest(replacement));
  const report=t.mock.fn(async()=>({status:'ok',authenticated:true}));
  const check=createVkAdsHandler({origin,stateDir,access:store,report,env:{}});
  const gate=accountGate(store,origin,{stateDir});
  async function request(url,headers={},data,handler=gate){
    const body=data===undefined?'':new URLSearchParams(data).toString();
    const req=Readable.from(body?[Buffer.from(body)]:[]);
    Object.assign(req,{url,headers,method:data===undefined?'GET':'POST',
      headersDistinct:Object.fromEntries(Object.entries(headers).map(([k,v])=>[k,[v]]))});
    const res={
      headers:{},
      setHeader(k,v){this.headers[k.toLowerCase()]=v;},
      writeHead(status,fields={}){this.status=status;for(const [k,v] of Object.entries(fields))this.setHeader(k,v);},
      end(value=''){this.body=String(value);}
    };
    await handler(req,res,url.split('?')[0]);
    const outputs=JSON.stringify([res,store.history()]);
    for(const secret of issued)assert.ok(!outputs.includes(secret),'private value leaked into the response or audit');
    assert.match(res.headers['cache-control'],/no-store/);
    if(res.headers['content-type']?.includes('application/json'))res.json=JSON.parse(res.body);
    return res;
  }
  const post=(data,session=key,headers={},url=route,handler=gate)=>request(url,{
    origin,'content-type':'application/x-www-form-urlencoded',...(session?{cookie:cookie(session)}:{}),...headers
  },data,handler);
  const read=(value=token)=>request(endpoint,bearer(value),undefined,check);
  return {stateDir,file,store,key,seed,token,replacement,enroll,setTime,code,request,post,read,report};
}

test('VK: доступ подтверждает только первый администратор с TOTP и только на проде',async t=>{
  const {store,stateDir,key,token,enroll,post,request,read,report}=await setup(t);
  const invited=await enroll('admin','founder');
  const owner={cookie:cookie(key)};
  const anonymous=await request(route);
  assert.equal(anonymous.status,303);
  assert.equal(anonymous.headers.location,'/account/login?next=vk-reader');
  assert.equal((await request(route,owner)).status,200);
  assert.equal((await request(route,{cookie:cookie(invited.key)})).status,403);
  const data=grant(token);
  assert.equal((await post(data,invited.key)).status,403);
  assert.equal((await post(data,null)).status,401);
  const staging='https://panel.stage.tomediya.ru';
  const otherGate=accountGate(store,staging,{stateDir});
  assert.ok([403,404].includes((await request(route,owner,undefined,otherGate)).status));
  assert.ok([403,404].includes((await post(data,key,{origin:staging},route,otherGate)).status));
  assert.equal((await read()).status,403);
  assert.equal(report.mock.callCount(),0);
  store.logout(key);
  assert.equal((await post(data)).status,401);
});

test('VK: унаследованная сессия администратора без TOTP не управляет доступом',async t=>{
  const {key,token,request,post}=await setup(t,{legacy:true});
  assert.equal((await request(route,{cookie:cookie(key)})).status,403);
  assert.equal((await post(grant(token))).status,403);
});

test('VK: отключение владельца закрывает чтение и не передаёт полномочия приглашённому',async t=>{
  const {token,store,post,read,enroll}=await setup(t);
  const invited=await enroll('admin','founder');
  const result=await post(grant(token));
  assert.equal(result.status,200);
  assert.equal((await read()).status,200);
  store.disable('admin','founder');
  assert.equal((await read()).status,403);
  assert.equal((await post({action:'renew',revision:result.json.reader.id},invited.key)).status,403);
});

test('VK: выдача не допускает чужой Origin, параметры запроса, подмену сессии и неоднозначную форму',async t=>{
  const {token,key,post,read,report}=await setup(t);
  const data=grant(token);
  for(const headers of [{origin:undefined},{origin:'https://stage.tomediya.ru'},
    {'sec-fetch-site':'cross-site'},bearer(token),{cookie:cookie(key)+'; '+cookie(key)}]){
    assert.equal((await post(data,key,headers)).status,403);
  }
  assert.equal((await post(data,key,{},route+'?confirm=1')).status,403);
  for(const hash of ['','f'.repeat(63),'F'.repeat(64),token]){
    assert.equal((await post({...data,hash})).status,400);
  }
  const duplicate=new URLSearchParams(data);
  duplicate.append('hash','a'.repeat(64));
  assert.equal((await post(duplicate)).status,400);
  assert.equal((await read()).status,403);
  assert.equal(report.mock.callCount(),0);
});

test('VK: 90 дней только для отчёта, повтор выдачи, замена, продление и отзыв',async t=>{
  const {file,key,token,replacement,post,request,read,store}=await setup(t);
  const data=grant(token);
  const result=await post(data);
  assert.equal(result.status,200);
  const first=result.json.reader;
  assert.ok(first.id);
  assert.equal(first.fingerprint,data.hash.slice(0,12));
  assert.equal(first.expiresAt,Date.now()+90*day);
  assert.equal((await stat(file)).mode&0o777,0o600);
  const saved=await readFile(file,'utf8');
  assert.ok(!saved.includes(token));
  assert.equal(JSON.parse(saved).hash,data.hash);
  assert.equal((await request(route,{cookie:cookie(key)})).status,200);
  assert.equal((await post(data)).status,409);
  assert.equal((await post(grant(token,first.id))).status,409);
  assert.equal((await read()).status,200);
  assert.equal((await request('/api/preview',bearer(token))).status,401);
  const next=await post(grant(replacement,first.id));
  assert.equal(next.status,200);
  const second=next.json.reader;
  assert.notEqual(first.id,second.id);
  assert.equal(second.fingerprint,digest(replacement).slice(0,12));
  assert.equal((await read()).status,403);
  assert.equal((await read(replacement)).status,200);
  assert.equal((await post({action:'revoke',revision:first.id})).status,409);
  const renew={action:'renew',revision:second.id};
  const renewed=await post(renew);
  assert.equal(renewed.status,200);
  assert.equal(renewed.json.reader.fingerprint,second.fingerprint);
  assert.equal((await post(renew)).status,409);
  assert.equal((await read(replacement)).status,200);
  const revoke={action:'revoke',revision:renewed.json.reader.id};
  const revoked=await post(revoke);
  assert.equal(revoked.status,200);
  assert.deepEqual(revoked.json,{reader:null});
  assert.equal((await read(replacement)).status,403);
  assert.equal((await post(data)).status,409);
  assert.equal((await read()).status,403);
  const afterRevoke=await request(route,{cookie:cookie(key)});
  const revision=JSON.parse(afterRevoke.body.match(/id="account-data">([^<]+)/)[1]).readerRevision;
  assert.ok(revision.startsWith('empty-'));
  assert.equal((await post(grant(token,revision))).status,200);
  for(const action of ['grant','renew','revoke']){
    assert.ok(store.history().some(e=>e.actor==='founder'&&e.action==='vk-reader:'+action&&e.result==='ok'));
  }
});

test('VK: через пять минут требуется свежий одноразовый код, приглашения не продлеваются',async t=>{
  const {key,seed,code,token,post,setTime,store,read}=await setup(t,{age:10*minute});
  const inviteUntil=store.identity(key).inviteUntil;
  const data=grant(token);
  setTime(Date.now()+5*minute);
  assert.equal((await post(data)).status,428);
  assert.equal((await post({...data,code:'bad'})).status,403);
  assert.equal((await read()).status,403);
  const used=code(seed);
  const created=await post({...data,code:used});
  assert.equal(created.status,200);
  const renew={action:'renew',revision:created.json.reader.id};
  assert.equal((await post({...renew,code:used})).status,403);
  setTime(Date.now()+5*minute);
  assert.equal((await post(renew)).status,428);
  const fresh=await post({...renew,code:code(seed)});
  assert.equal(fresh.status,200);
  assert.equal(fresh.json.reader.expiresAt,Date.now()+90*day);
  assert.equal(store.identity(key).inviteUntil,inviteUntil);
  assert.equal((await read()).status,200);
});

test('VK: 90 дней отсчитываются от выдачи, чтение не отодвигает истечение',async t=>{
  const {token,post,read,setTime}=await setup(t);
  const result=await post(grant(token));
  assert.equal(result.status,200);
  const {expiresAt}=result.json.reader;
  setTime(expiresAt-1);
  assert.equal((await read()).status,200);
  setTime(expiresAt);
  assert.equal((await read()).status,403);
});

test('VK: старый ключ сохраняет свой исходный час и не получает 90 дней',async t=>{
  const {token,file,read,post,setTime}=await setup(t);
  const legacy={id:'ads-codex-legacy',hash:digest(token),expiresAt:Date.now()+60*minute};
  await writeFile(file,JSON.stringify(legacy),{mode:0o600});
  assert.equal((await read()).status,200);
  assert.equal((await post({action:'renew',revision:legacy.id})).status,403);
  setTime(legacy.expiresAt);
  assert.equal((await read()).status,403);
});

const accountData=res=>JSON.parse(res.body.match(/id="account-data">([^<]+)<\/script>/)[1]);

test('VK: раздел команды показывает состояние подключения только владельцу на проде',async t=>{
  const {store,stateDir,file,key,token,enroll,post,request}=await setup(t);
  const invited=await enroll('admin','founder');
  const team=async(session,handler)=>accountData(await request('/account',{cookie:cookie(session)},undefined,handler));
  const initial=await team(key);
  assert.equal(initial.canManageReader,true);
  assert.equal(initial.reader,null);
  assert.equal(initial.freshUntil,store.readerAdmin(key).freshUntil);
  const {id,expiresAt,renewable,fingerprint}=(await post(grant(token))).json.reader;
  const owner=await team(key);
  assert.deepEqual(owner.reader,{id,expiresAt,renewable});
  assert.ok(!JSON.stringify(owner).includes(fingerprint));
  const staging=accountGate(store,'https://panel.stage.tomediya.ru',{stateDir});
  for(const other of [await team(invited.key),await team(key,staging)]){
    assert.equal(other.canManageReader,false);
    assert.ok(!Object.hasOwn(other,'reader'));
    assert.ok(!Object.hasOwn(other,'freshUntil'));
  }
  await writeFile(file,'invalid-json');
  const unavailable=await team(key);
  assert.equal(unavailable.canManageReader,true);
  assert.ok(!Object.hasOwn(unavailable,'reader'));
});

test('VK: старый маршрут проверки записи закрыт, подключение, код и история сохранены',async t=>{
  const {store,file,key,seed,code,token,post,request,setTime}=await setup(t,{age:10*minute});
  const result=await post(grant(token));
  assert.equal(result.status,200);
  store.log('founder','vk-create:start',123,'pending');
  store.log('founder','vk-create:finish',123,'rejected');
  const history=store.history(),saved=await readFile(file,'utf8');
  const owner={cookie:cookie(key)};
  const page=await request(route,owner);
  assert.match(page.body,/<title>VK Реклама · Томедия<\/title>/);
  assert.deepEqual(Object.keys(accountData(page)).sort(),['freshUntil','reader','readerRevision','screen']);
  setTime(Date.now()+5*minute);
  const fresh=code(seed);
  const path='/account/vk-probe';
  assert.equal((await request(path,owner)).status,404);
  for(const data of [{action:'preview',id:'99'},{action:'confirm',nonce:'old',code:fresh},
    {action:'create',code:fresh}]){
    assert.equal((await post(data,key,{},path)).status,404);
  }
  assert.deepEqual(store.history(),history);
  assert.equal(await readFile(file,'utf8'),saved);
  assert.equal((await post({action:'renew',revision:result.json.reader.id,code:fresh})).status,200);
});

test('VK: адрес за прокси задаётся окружением приложения, а не HTTP-заголовком',async()=>{
  const {readerBackend,publicReaderOrigin}=await import('./vk-reader.mjs');
  const config={TOMEDIYA_VK_PUBLIC_ORIGIN:publicReaderOrigin,PUBLISHER_ORIGIN:'https://publisher.internal:9443'};
  assert.equal(readerBackend(config),config.PUBLISHER_ORIGIN);
  assert.equal(readerBackend({PUBLISHER_ORIGIN:config.PUBLISHER_ORIGIN}),publicReaderOrigin);
  for(const name of ['http://localhost:9000','https://panel.stage.tomediya.ru','https://stage.tomediya.ru',
                     'https://user:pass@example.com','https://example.com/other','broken','']){
    assert.equal(readerBackend({...config,PUBLISHER_ORIGIN:name}),null);
  }
});
