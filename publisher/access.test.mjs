import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {openAccess,newSeed,otp,idle} from './access.mjs';
import {accountGate} from './account-http.mjs';

test('TOTP соответствует шестизначному окончанию контрольного примера RFC 6238',()=>{
  assert.equal(otp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',1),'287082');
});
test('Приглашения, обязательный TOTP, права, отзыв, журнал и бездействие',async t=>{
  const store=openAccess(':memory:');
  t.after(()=>store.close());
  const now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const step=Math.floor(now/30000);
  const seed=newSeed(),password='A test only password';
  const adminInvite=store.invite(null,'owner');
  await assert.rejects(store.enroll(adminInvite,password,seed,'')); 
  await store.enroll(adminInvite,password,seed,otp(seed,step-1));
  assert.throws(()=>store.lookup(adminInvite));
  assert.throws(()=>store.invite(null,'other'));
  await assert.rejects(store.verify('owner',password,''));
  await assert.rejects(store.verify('owner','wrong',otp(seed,step)));
  await store.verify('owner',password,otp(seed,step));
  await assert.rejects(store.verify('owner',password,otp(seed,step)));
  const adminSession=store.session('owner',seed);
  const origin='https://panel.test',gate=accountGate(store,origin);
  const server=http.createServer(async(req,res)=>{
    if(await gate(req,res,req.url)){res.writeHead(200);res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const root='http://127.0.0.1:'+server.address().port;
  function request(path,key,body,from=origin){
    return fetch(root+path,{method:body?'POST':'GET',body:body&&new URLSearchParams(body),
      headers:{Origin:from,Cookie:'__Host-publisher='+key},redirect:'manual'});
  }
  assert.equal((await request('/api/preview','')).status,401);
  for(const path of ['/api/provod-check','/api/aitunnel-check']){
    assert.equal((await request(path,'',{})).status,401);
    assert.equal((await request(path,adminSession,{},'https://other.test')).status,403);
    assert.equal((await request(path,adminSession,{})).status,200);
  }
  for(const path of ['/api/comedian-profiles','/portraits/123/abc/320.webp']){
    assert.equal((await request(path,'')).status,401);
    assert.equal((await request(path,adminSession)).status,200);
  }
  assert.equal((await request('/api/web-template','')).status,401);
  assert.equal((await request('/api/web-template',adminSession)).status,200);
  assert.equal((await request('/figma-template-plugin.zip',adminSession)).status,200);
  const invited=await request('/account/invite',adminSession,{name:'editor'});
  assert.equal(invited.status,201);
  const key=new URL((await invited.json()).link).hash.slice(1);
  await store.enroll(key,password,seed,otp(seed,step));
  const first=store.session('editor',seed),second=store.session('editor',seed);
  assert.equal((await request('/api/schedule-save',first,{})).status,200);
  for(const path of ['/api/publish-session','/api/publish-cover','/api/update-event-field','/api/import-event-description','/api/calendar-feed','/api/calendar-review','/api/calendar-analyze','/api/calendar-save','/api/render-posters','/api/drive-connect']){
    assert.equal((await request(path,first,{})).status,200);
  }
  assert.equal((await request('/api/new-unknown',first,{})).status,403);
  assert.equal((await request('/account/invite',first,{name:'another',password,code:otp(seed,step+1)})).status,201);
  const hour=3600000;
  for(let elapsed=600000;elapsed<hour;elapsed+=600000){
    Date.now.mock.mockImplementation(()=>now+elapsed);
    for(const device of [first,second,adminSession])assert.equal((await request('/account/activity',device,{})).status,204);
  }
  Date.now.mock.mockImplementation(()=>now+hour-1);
  assert.equal((await request('/account/invite',first,{name:'before'})).status,201);
  Date.now.mock.mockImplementation(()=>now+hour);
  assert.equal((await request('/account/invite',first,{name:'after'})).status,428);
  assert.equal((await request('/account/invite',first,{name:'after',code:'wrong'})).status,400);
  const freshCode=otp(seed,Math.floor(Date.now()/30000));
  assert.equal((await request('/account/invite',first,{name:'after',code:freshCode})).status,201);
  assert.equal((await request('/account/invite',first,{name:'next'})).status,201);
  assert.equal((await request('/account/invite',second,{name:'other-device'})).status,428);
  assert.equal((await request('/account/invite',second,{name:'other-device',code:freshCode})).status,400);
  assert.equal((await request('/account/disable',adminSession,{target:'editor'},'https://other.test')).status,403);
  assert.equal((await request('/account/disable',adminSession,{target:'editor'})).status,200);
  for(const session of [first,second])assert.equal((await request('/api/preview',session)).status,401);
  assert.ok(store.history().some(e=>e.actor==='owner'&&e.action==='disable'));
  const pending=store.invite('owner','later');
  Date.now.mock.mockImplementation(()=>now+hour+idle+1);
  assert.equal((await request('/account/activity',adminSession,{})).status,401);
  assert.throws(()=>store.lookup(pending));
});
