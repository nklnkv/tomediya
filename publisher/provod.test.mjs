import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {checkProvodKey,provodFetch} from './provod.mjs';
import {checkAitunnelKey,providerFetch,ProviderError} from './image-providers.mjs';
import {editPortrait} from './figma-jobs.mjs';

function mockApi(t,respond){
  for(const [name,value] of Object.entries({PROVOD_API_KEY:'fixture-secret',AITUNNEL_API_KEY:'tunnel-secret'})){
    const previous=process.env[name];
    process.env[name]=value;
    t.after(()=>{
      if(previous===undefined)delete process.env[name];
      else process.env[name]=previous;
    });
  }
  return t.mock.method(globalThis,'fetch',respond);
}

function publicError(reason){
  return error=>{
    assert.ok(error instanceof ProviderError);
    assert.match(error.message,reason);
    assert.doesNotMatch(error.message,/private|fixture-secret|tunnel-secret/);
    return true;
  };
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

test('AITUNNEL проверяет доступ к Sunburst и бюджет только через GET ключа',async t=>{
  const model='gpt-image-2.5-sunburst';
  const cases=[
    [{allowed_models:null,budget:null,label:'private'}],
    [{allowed_models:['other',model],budget:{remaining:'0.01'}}],
    [{allowed_models:[]},/gpt-image-2\.5-sunburst/],
    [{allowed_models:['other']},/gpt-image-2\.5-sunburst/],
    [{allowed_models:null,budget:{remaining:'0.00'}},/бюджет/],
    [{allowed_models:[model],budget:{remaining:-1}},/бюджет/],
    [{allowed_models:model},/подтвердить ключ/],
    [{},/подтвердить ключ/]
  ];
  let current;
  const timeout=t.mock.method(AbortSignal,'timeout');
  const call=mockApi(t,async()=>Response.json(current));
  for(const [key,reason] of cases){
    current=key;
    if(reason)await assert.rejects(checkAitunnelKey(),publicError(reason));
    else assert.deepEqual(await checkAitunnelKey(),{ok:true});
  }
  assert.equal(call.mock.callCount(),cases.length);
  for(const [i,{arguments:[url,options]}] of call.mock.calls.entries()){
    assert.equal(url.href,'https://api.aitunnel.ru/v1/aitunnel/key');
    assert.equal(options.method??'GET','GET');
    assert.equal(options.body,undefined);
    assert.equal(options.headers.Authorization,'Bearer tunnel-secret');
    assert.equal(options.redirect,'error');
    assert.equal(timeout.mock.calls[i].arguments[0],15000);
    assert.equal(options.signal,timeout.mock.calls[i].result);
  }
});

test('AITUNNEL не раскрывает ответ, токены или приватные данные при отказе и таймауте',async t=>{
  const cases=[
    [()=>Response.json({error:{type:'private',request_id:'fixture-secret'}},{status:401}),/AITUNNEL.*401.*Ключ/],
    [()=>Response.json({error:{type:'permission_denied',message:'private',request_id:'req-test'}},{status:403}),/403.*permission_denied.*req-test/],
    [()=>Response.json({error:{type:'permission_denied',request_id:'tunnel-secret'}},{status:403}),/403.*permission_denied/],
    [()=>{throw new DOMException('private','TimeoutError');},/время ожидания.*AITUNNEL/]
  ];
  let respond;
  const call=mockApi(t,async()=>respond());
  for(const [fn,reason] of cases){
    respond=fn;
    await assert.rejects(checkAitunnelKey(),publicError(reason));
  }
  assert.equal(call.mock.callCount(),cases.length);
});

test('каждый сервис получает только свой ключ и одно поле PNG с собственным таймаутом',async t=>{
  const png=await sharp({create:{width:2048,height:2048,channels:3,background:'#181819'}}).png().toBuffer();
  const timeout=t.mock.method(AbortSignal,'timeout');
  const call=mockApi(t,async()=>Response.json({data:[{b64_json:png.toString('base64')}]}));
  const cases=[
    [undefined,'api.provod.ai','fixture-secret','image[]',420000],
    ['aitunnel','api.aitunnel.ru','tunnel-secret','image',570000]
  ];
  for(const [i,[provider,host,key,field,ms]] of cases.entries()){
    assert.deepEqual(await editPortrait(png,undefined,'сольный концерт',false,provider),png);
    assert.equal(call.mock.callCount(),i+1);
    const [url,{method,headers,redirect,signal,body}]=call.mock.calls[i].arguments;
    assert.equal(url.href,'https://'+host+'/v1/images/edits');
    assert.equal(method,'POST');
    assert.deepEqual(headers,{Authorization:'Bearer '+key});
    assert.equal(redirect,'error');
    assert.equal(timeout.mock.calls[i].arguments[0],ms);
    assert.equal(signal,timeout.mock.calls[i].result);
    assert.ok(body instanceof FormData);
    assert.deepEqual([...body.keys()].sort(),[field,'model','n','output_format','prompt','quality','size'].sort());
    assert.equal(body.get('model'),'gpt-image-2.5-sunburst');
    assert.equal(body.get('size'),'2048x2048');
    assert.equal(body.get('quality'),'medium');
    assert.equal(body.get('output_format'),'png');
    assert.equal(body.get('n'),'1');
    assert.match(body.get('prompt'),/SOLO PORTRAIT/);
    const file=body.get(field);
    assert.equal(file.type,'image/png');
    assert.equal(file.name,'frame.png');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()),png);
  }
});

test('подмена сервиса или адреса и пустой ключ останавливают запрос до отправки',async t=>{
  const call=mockApi(t,async()=>assert.fail('Запрос не должен отправляться'));
  const started=t.mock.fn();
  const edit=id=>editPortrait(Buffer.from('fixture'),started,'',false,id);
  await assert.rejects(providerFetch('aitunnel','https://api.provod.ai/v1/images/edits'),/Недопустимый/);
  await assert.rejects(edit('https://example.org'),/Неизвестный сервис/);
  process.env.AITUNNEL_API_KEY='   ';
  await assert.rejects(checkAitunnelKey(),/AITUNNEL_API_KEY/);
  await assert.rejects(edit('aitunnel'),/AITUNNEL_API_KEY/);
  assert.equal(started.mock.callCount(),0);
  assert.equal(call.mock.callCount(),0);
});

test('обработка портрета сохраняет HTTP, публичный код и ID без утечки ответа, повторов или смены сервиса',async t=>{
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
    [()=>{throw new TypeError('private',{cause:{code:'EAI_AGAIN'}});},/DNS/],
    [()=>Response.json({error:{type:'provider_error',message:'private',request_id:'req-123'}},{status:502}),/AITUNNEL.*502.*provider_error.*req-123/,'aitunnel'],
    [()=>{throw new DOMException('private','TimeoutError');},/время ожидания.*AITUNNEL/,'aitunnel']
  ];
  let respond;
  const call=mockApi(t,async()=>respond());
  for(const [fn,reason,provider] of cases){
    respond=fn;
    await assert.rejects(editPortrait(Buffer.from('fixture'),undefined,'',false,provider),publicError(reason));
    assert.equal(call.mock.calls.at(-1).arguments[0].host,provider==='aitunnel'?'api.aitunnel.ru':'api.provod.ai');
  }
  assert.equal(call.mock.callCount(),cases.length);
});
