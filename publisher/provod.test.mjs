import test from 'node:test';
import assert from 'node:assert/strict';
import {checkProvodKey,provodFetch,ProvodError} from './provod.mjs';
import {editPortrait} from './figma-jobs.mjs';

function mockApi(t,respond){
  const previous=process.env.PROVOD_API_KEY;
  process.env.PROVOD_API_KEY='fixture-secret';
  t.after(()=>{
    if(previous===undefined)delete process.env.PROVOD_API_KEY;
    else process.env.PROVOD_API_KEY=previous;
  });
  return t.mock.method(globalThis,'fetch',respond);
}

test('проверка ключа запрашивает только /v1/key и не отдаёт данные кабинета',async t=>{
  const call=mockApi(t,async()=>Response.json({data:{is_management_key:false,limit_remaining:null,label:'private',spend_limits:[]}}));
  assert.deepEqual(await checkProvodKey(),{ok:true});
  assert.equal(call.mock.callCount(),1);
  const [url,options]=call.mock.calls[0].arguments;
  assert.equal(url.href,'https://api.provod.ai/v1/key');
  assert.equal(options.method??'GET','GET');
  assert.equal(options.headers.Authorization,'Bearer fixture-secret');
  assert.equal(options.redirect,'error');
  await assert.rejects(provodFetch('//example.org/'),/Недопустимый/);
  delete process.env.PROVOD_API_KEY;
  await assert.rejects(checkProvodKey(),/PROVOD_API_KEY/);
  assert.equal(call.mock.callCount(),1);
});

test('проверка отличает лимит расходов, управляющий ключ и неверный ответ',async t=>{
  const cases=[
    [{is_management_key:false,spend_limits:[{remaining_amount:'0.00000000'}]},/лимит/],
    [{is_management_key:false,limit_remaining:0},/лимит/],
    [{is_management_key:true},/обычный ключ/],
    [{},/подтвердить ключ/]
  ];
  let current;
  mockApi(t,async()=>Response.json({data:current}));
  for(const [data,reason] of cases){
    current=data;
    await assert.rejects(checkProvodKey(),reason);
  }
});

test('обработка портрета сохраняет HTTP, публичный код и ID без утечки ответа и автоматических повторов',async t=>{
  const headers={'x-request-id':'req-9976'};
  const cases=[
    [()=>new Response('<html>private</html>',{status:504,headers}),/HTTP 504.*req-9976/],
    [()=>Response.json({error:{code:'IMAGE_UPSTREAM_INVALID_REQUEST',message:'private'}},{status:502,headers}),/HTTP 502.*IMAGE_UPSTREAM_INVALID_REQUEST.*req-9976/],
    [()=>Response.json({error:{code:'IMAGE_UPSTREAM_RATE_LIMITED',message:'private'}},{status:429,headers}),/HTTP 429.*IMAGE_UPSTREAM_RATE_LIMITED.*req-9976/],
    [()=>Response.json({error:{code:'private'}},{status:401,headers:{'x-request-id':'fixture-secret'}}),/HTTP 401/],
    [()=>new Response('private',{headers}),/JSON.*req-9976/],
    [()=>Response.json({data:[]},{headers}),/нет изображения.*req-9976/],
    [()=>Response.json({data:[{b64_json:'private'}]},{headers}),/PNG 2048.*req-9976/],
    [()=>{throw new DOMException('private','TimeoutError');},/время ожидания/],
    [()=>{throw new TypeError('private',{cause:{code:'ECONNRESET'}});},/ECONNRESET/],
    [()=>{throw new TypeError('private',{cause:{code:'EAI_AGAIN'}});},/DNS/]
  ];
  let respond;
  const call=mockApi(t,async()=>respond());
  for(const [fn,reason] of cases){
    respond=fn;
    await assert.rejects(editPortrait(Buffer.from('fixture')),error=>{
      assert.ok(error instanceof ProvodError);
      assert.match(error.message,reason);
      assert.doesNotMatch(error.message,/private|fixture-secret/);
      return true;
    });
  }
  assert.equal(call.mock.callCount(),cases.length);
});
