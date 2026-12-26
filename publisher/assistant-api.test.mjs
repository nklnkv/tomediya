import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {Readable} from 'node:stream';
import {EventEmitter} from 'node:events';
import {signedRequest} from '../deploy/assistant/client.mjs';
import {assistantPath,authorizeAssistant} from './assistant-api.mjs';

const origin='https://panel.tomediya.ru';
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const sign=(path,input)=>signedRequest(privateKey,input?'POST':'GET','/api/'+path,input);
function fixture(scopes=['read']){
  const nonces=new Set(),logs=[];
  const store={
    assistantGrant:()=>({id:'local',publicKey:publicKey.export({format:'jwk'}).x,scopes}),
    reserveAssistant:(id,nonce)=>id==='local'&&!nonces.has(nonce)&&!!nonces.add(nonce),
    log:(...entry)=>logs.push(entry),limit:()=>{}
  };
  async function send({headers,body},{url=assistantPath,host=origin,extra={},method='POST',duplicate}={}){
    const req=Readable.from([body]);
    req.method=method;req.url=url;
    req.headers=Object.fromEntries(Object.entries({...headers,...extra}).map(([k,v])=>[k.toLowerCase(),v]));
    req.headersDistinct=Object.fromEntries(Object.entries(req.headers).map(([k,v])=>[k,k===duplicate?[v,v]:[v]]));
    const res=new EventEmitter();
    res.setHeader=()=>{};res.statusCode=200;
    const command=await authorizeAssistant(req,res,store,host,status=>{res.statusCode=status;});
    assert.equal(Boolean(command),res.statusCode===200);
    res.emit('finish');
    return res.statusCode;
  }
  return {send,store,logs};
}

test('чат принимает только свежую подпись панели, без cookie и смешивания с VK',async t=>{
  const {send,logs}=fixture();
  const valid=sign('schedule-record?id=2');
  for(const options of [
    {url:assistantPath+'?extra=1'},{host:'https://panel.stage.tomediya.ru'},{method:'GET'},
    {extra:{Origin:'https://example.org'}},{extra:{Cookie:'fixture'}},
    {extra:{Authorization:'Bearer fixture'}},{extra:{'X-Tomediya-Reader':'fixture'}},
    {duplicate:'origin'},{duplicate:'x-tomediya-assistant'}
  ])assert.equal(await send(valid,options),403);
  assert.equal(await send(signedRequest(generateKeyPairSync('ed25519').privateKey,'GET','/api/schedule')),403);
  assert.equal(await send({...valid,body:Buffer.from(valid.body.toString().replace('id=2','id=3'))}),403);
  assert.equal(await send(valid),200);
  assert.equal(await send(valid),409);
  assert.deepEqual(logs,[['assistant:local','GET /api/schedule-record','2',200]]);
  const clock=Date.now();
  t.mock.method(Date,'now',()=>clock+120_000);
  assert.equal(await send(valid),400);
});

test('чат разделяет чтение, правки, публикацию и платную генерацию',async()=>{
  const operations=[
    ['read','schedule'],['read','export-poster',{row:2,format:'post'}],
    ['edit','schedule-save',{}],['edit','template-manage',{action:'bundle'}],
    ['edit','comedian-profiles',{}],['edit','important-order',{}],
    ['publish','publish-session',{}],['publish','publish-cover',{}],
    ['publish','render-posters',{exportOnly:true}],
    ['generate','render-posters',{photoOnly:true,refreshPhoto:true}]
  ];
  for(const permission of ['read','edit','publish','generate']){
    const {send}=fixture(['read',permission]);
    for(const [scope,path,input] of operations)
      assert.equal(await send(sign(path,input)),scope==='read'||scope===permission?200:403,permission+' '+path);
  }
});

test('даже со всеми правами чата недоступны удаление, смена доступа и неоднозначные задания',async()=>{
  const {send}=fixture(['read','edit','publish','generate']);
  for(const [path,input] of [
    ['delete-session',{}],['delete-draft',{}],['drive-connect',{}],['calendar-feed',{}],
    ['assistant',{}],
    ['template-manage',{action:'delete'}],['comedian-profiles',{archived:true}],
    ['render-posters',{exportOnly:true,refreshPhoto:true}],
    ['render-posters',{photoOnly:true,exportOnly:true,refreshPhoto:true}],
    ['render-posters',{photoOnly:true,refreshPhoto:true,confirmUncertain:['retry']}],
    ['render-posters',{photoOnly:'true'}],['new-admin-route',{}]
  ])assert.equal(await send(sign(path,input)),403,path);
  assert.equal(await send(sign('schedule-record?id=2&id=3')),400);
  assert.equal(await send(sign('schedule-save?id=2',{})),400);
});
