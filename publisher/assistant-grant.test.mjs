import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {Readable} from 'node:stream';
import {accountGate} from './account-http.mjs';
import {newSeed,openAccess,otp} from './access.mjs';

const origin='https://panel.tomediya.ru',path='/account/assistant';
const day=86_400_000;
const publicKey=()=>generateKeyPairSync('ed25519').publicKey.export({format:'jwk'}).x;
const grant=(revision='none')=>({action:'grant',revision,publicKey:publicKey(),scopes:'read,edit'});
const cookie=session=>'__Host-publisher='+session;
const data=res=>JSON.parse(res.body.match(/id="account-data">([^<]+)<\/script>/)[1]);

async function setup(t){
  const dir=await mkdtemp(join(tmpdir(),'assistant-test-'));
  const file=join(dir,'access.sqlite'),store=openAccess(file);
  t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true});});
  let time=Date.now();
  t.mock.method(Date,'now',()=>time);
  const advance=ms=>{time+=ms;};
  const code=seed=>otp(seed,Math.floor(time/30_000));
  async function enroll(name,issuer=null){
    const seed=newSeed();
    await store.enroll(store.invite(issuer,name),'fixture-passphrase',seed,code(seed));
    return {seed,key:store.session(name,seed)};
  }
  const {key,seed}=await enroll('owner');
  async function request(values,{session=key,url=path,host=origin,headers={},duplicate}={}){
    const fields=values?new URLSearchParams(values).toString():'';
    const req=Readable.from(fields?[Buffer.from(fields)]:[]);
    req.headers={...(session&&{cookie:cookie(session)}),
      ...(values&&{origin:host,'content-type':'application/x-www-form-urlencoded'}),...headers};
    req.headersDistinct=Object.fromEntries(Object.entries(req.headers).map(([k,v])=>[k,k===duplicate?[v,v]:[v]]));
    req.method=values?'POST':'GET';
    req.url=url;
    const res={
      headers:{},
      setHeader(k,v){this.headers[k.toLowerCase()]=v;},
      writeHead(status,extra={}){this.status=status;for(const [k,v] of Object.entries(extra))this.setHeader(k,v);},
      end(body=''){this.body=String(body);}
    };
    await accountGate(store,host,{stateDir:dir})(req,res,url.split('?')[0]);
    assert.match(res.headers['cache-control'],/no-store/);
    if(res.headers['content-type']?.includes('application/json'))res.json=JSON.parse(res.body);
    return res;
  }
  return {request,store,enroll,key,seed,code,advance,file};
}

test('Доступ из чата выдаёт только первый администратор с TOTP на основном домене',async t=>{
  const {request,store,enroll,file}=await setup(t);
  const other=await enroll('editor','owner'),input=grant();
  const anonymous=await request(null,{session:null});
  assert.equal(anonymous.status,303);
  assert.equal(anonymous.headers.location,'/account/login?next=assistant');
  assert.equal((await request(input,{session:null})).status,401);
  assert.equal((await request(input,{session:other.key})).status,403);
  assert.equal((await request(input,{host:'https://panel.stage.tomediya.ru'})).status,403);
  assert.equal(data(await request(null,{url:'/account'})).canManageAssistant,true);
  assert.equal(data(await request(null,{url:'/account',session:other.key})).canManageAssistant,false);
  const initial=await request();
  assert.equal(initial.headers['referrer-policy'],'no-referrer');
  assert.deepEqual(data(initial),{screen:'assistant',assistant:null,assistantRevision:'none',assistantHistory:[],freshUntil:Date.now()+300_000});
  const legacy=new DatabaseSync(file);
  try{legacy.exec('UPDATE sessions SET factor=NULL');}finally{legacy.close();}
  assert.equal((await request(input)).status,403);
  assert.equal(store.assistantGrant(),null);
});

test('Доступ из чата отклоняет неоднозначные формы, подмену источника и некорректные ключи или права',async t=>{
  const {request,store,key}=await setup(t);
  const input=grant();
  for(const options of [
    {url:path+'?arg=1'},{duplicate:'cookie'},{duplicate:'origin'},{headers:{origin:'https://example.org'}},
    {headers:{'sec-fetch-site':'cross-site'}},{headers:{authorization:'Bearer fixture'}},
    {headers:{cookie:cookie(key)+'; '+cookie(key)}}
  ])assert.equal((await request(input,options)).status,403);
  for(const fields of [
    {publicKey:input.publicKey+'='},{publicKey:input.publicKey.slice(0,-1)+'B'},{publicKey:''},
    {scopes:'edit'},{scopes:'read,admin'},{scopes:'read,edit,edit'},{action:'delete'},{issuer:'other'}
  ])assert.equal((await request({...input,...fields})).status,400);
  const duplicate=new URLSearchParams(input);
  duplicate.append('revision','none');
  assert.equal((await request(duplicate)).status,400);
  assert.equal(store.assistantGrant(),null);
});

test('Доступ из чата сохраняет отзыв и защиту от повторов при смене ключа и повторном открытии базы',async t=>{
  const {request,store,file,seed,key}=await setup(t);
  const first=grant();
  const response=await request(first);
  assert.equal(response.status,200);
  const id=response.json.assistantRevision;
  assert.deepEqual(response.json.assistant,{publicKey:first.publicKey,scopes:['read','edit'],expiresAt:Date.now()+90*day});
  assert.deepEqual(store.assistantGrant(),{...response.json.assistant,id,issuer:'owner'});
  assert.deepEqual(data(await request()).assistant,response.json.assistant);
  assert.equal(store.reserveAssistant(id,'once'),true);
  const other=openAccess(file);
  t.after(()=>other.close());
  assert.equal(other.reserveAssistant(id,'once'),false);
  assert.equal(other.reserveAssistant(id,'second'),true);
  const next=await request({...grant(id),scopes:'read,publish,generate'});
  assert.equal(next.status,200);
  assert.notEqual(next.json.assistantRevision,id);
  assert.equal(other.reserveAssistant(id,'third'),false);
  assert.equal((await request({action:'revoke',revision:id})).status,409);
  const revoked=await request({action:'revoke',revision:next.json.assistantRevision});
  assert.equal(revoked.status,200);
  assert.equal(revoked.json.assistant,null);
  assert.equal(other.assistantGrant(),null);
  assert.equal(other.reserveAssistant(next.json.assistantRevision,'fourth'),false);
  assert.equal((await request(first)).status,409);
  const renewed=await request({...first,revision:revoked.json.assistantRevision});
  assert.equal(renewed.status,200);
  assert.equal(store.reserveAssistant(renewed.json.assistantRevision,'once'),false);
  const history=store.history();
  for(const action of ['grant','revoke'])assert.ok(history.some(e=>e.action==='assistant:'+action&&e.actor==='owner'&&e.result==='ok'));
  for(const item of [first.publicKey,key,seed])assert.ok(!JSON.stringify(history).includes(item));
});

test('После пяти минут выдача прав из чата требует свежий код, отзыв доступен сразу',async t=>{
  const {request,advance,code,seed}=await setup(t);
  advance(300_000);
  const input=grant();
  assert.equal((await request(input)).status,428);
  assert.equal((await request({...input,code:'invalid'})).status,403);
  const approved=await request({...input,code:code(seed)});
  assert.equal(approved.status,200);
  const revision=approved.json.assistantRevision;
  assert.equal((await request({...grant(revision),code:code(seed)})).status,403);
  assert.equal((await request({action:'revoke',revision})).status,200);
});

test('Отключение владельца прекращает действие выданного доступа',async t=>{
  const {request,store,enroll}=await setup(t);
  await enroll('other','owner');
  const response=await request(grant());
  assert.equal(response.status,200);
  store.disable('other','owner');
  assert.equal(store.assistantGrant(),null);
  assert.equal(store.reserveAssistant(response.json.assistantRevision,'nonce'),false);
});

test('Срок 90 суток не продлевается при каждом запросе и не зависит от времени жизни сеанса',async t=>{
  const {request,store,advance,key}=await setup(t);
  const response=await request(grant());
  assert.equal(response.status,200);
  const id=response.json.assistantRevision;
  store.logout(key);
  advance(90*day-1);
  assert.equal(store.reserveAssistant(id,'last'),true);
  advance(1);
  assert.equal(store.assistantGrant(),null);
  assert.equal(store.reserveAssistant(id,'expired'),false);
  assert.notEqual(store.assistantSummary().assistantRevision,id);
});

test('История владельца показывает последние 15 действий чата, включая выдачу прав и отзыв',async t=>{
  const {request,store}=await setup(t);
  const {json}=await request(grant());
  assert.equal(json.assistantHistory[0].action,'assistant:grant');
  const actor='assistant:'+json.assistantRevision;
  for(let i=1;i<=16;i++)store.log(actor,'POST /api/schedule-save',i,200);
  store.log('owner','/api/preview');
  store.log('assistant:attempt','login','','denied');
  const history=data(await request()).assistantHistory;
  assert.equal(history.length,15);
  assert.deepEqual(history[0],{at:Date.now(),action:'POST /api/schedule-save',target:'16',result:'200'});
  assert.equal(history.at(-1).target,'2');
  const revoke=await request({action:'revoke',revision:json.assistantRevision});
  assert.equal(revoke.json.assistantHistory[0].action,'assistant:revoke');
  assert.equal(revoke.json.assistantHistory[1].target,'16');
});
