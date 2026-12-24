import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {mkdtemp,rm,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {createCommandHandler} from './vk-command-http.mjs';
import {readerOrigin as origin} from './vk-reader.mjs';

const endpoint='/api/vk-ads/manage';
const context='tomediya-vk-manage-production-v1\n';
async function setup(t){
  const stateDir=await mkdtemp(join(tmpdir(),'vk-command-test-'));
  t.after(()=>rm(stateDir,{recursive:true,force:true}));
  const file=join(stateDir,'vk-ads-reader.json');
  const at=Date.now();
  const token=randomBytes(32).toString('base64url');
  const hash=createHash('sha256').update(token).digest('hex');
  const grant={version:2,id:'test',issuer:'owner',hash,issuedAt:at,expiresAt:at+90*86400000};
  await writeFile(file,JSON.stringify(grant),{mode:0o600});
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const access={isBootstrapAdmin:name=>name==='owner',limit:t.mock.fn()};
  const execute=t.mock.fn(async()=>({status:200,data:{ok:true}}));
  const command={at,requestId:'a'.repeat(32),input:{op:'preview',name:'Тест 18+'}};
  async function send({method='POST',url=endpoint,data=command,bytes=Buffer.from(JSON.stringify(data)),
    signed=bytes,key=privateKey,prefix=context,productionHeader=false,headers={},duplicate,options={},parts}={}){
    const signature=sign(null,Buffer.concat([Buffer.from(prefix),signed]),key).toString('base64url');
    const req=Readable.from(parts||[bytes.subarray(0,3),bytes.subarray(3)]);
    Object.assign(req,{method,url,headers:{
      origin,'content-type':'application/json; charset=utf-8','content-length':String(bytes.length),
      [productionHeader?'x-tomediya-reader':'authorization']:'Bearer '+token,'x-tomediya-signature':signature,...headers
    }});
    req.headersDistinct=Object.fromEntries(Object.entries(req.headers).map(([k,v])=>[k,k===duplicate?[v,v]:[v]]));
    const res={
      headers:{},setHeader(k,v){this.headers[k]=v;},
      writeHead(status){this.status=status;},end(body){this.data=JSON.parse(body);}
    };
    await createCommandHandler({access,stateDir,origin,execute,publicKey,now:()=>at,...options})(req,res);
    assert.match(res.headers['Cache-Control'],/no-store/);
    const text=JSON.stringify(res);
    for(const value of [signature,token,hash,'never-echo'])assert.ok(!text.includes(value));
    return res;
  }
  return {send,command,access,execute,revoke:()=>unlink(file)};
}

test('VK: подписанный запрос передаёт строго одну команду и проверку отзыва',async t=>{
  const {send,command,access,execute}=await setup(t);
  const r=await send();
  assert.equal(r.status,200);
  assert.deepEqual(r.data,{ok:true});
  assert.equal(execute.mock.callCount(),1);
  const [{actor,requestId,input,stillAuthorized}]=execute.mock.calls[0].arguments;
  assert.equal(actor,'vk-reader:test');
  assert.equal(requestId,command.requestId);
  assert.deepEqual(input,command.input);
  assert.equal(stillAuthorized(),true);
  assert.equal(access.limit.mock.callCount(),1);
});

test('VK: ключа читателя без верной подписи или подписи без ключа недостаточно',async t=>{
  const {send,execute,revoke}=await setup(t);
  const wrong=generateKeyPairSync('ed25519');
  for(const options of [
    {key:wrong.privateKey},{prefix:''},{signed:Buffer.from('{}')},{options:{publicKey:undefined}},
    {options:{publicKey:wrong.privateKey}},{headers:{authorization:undefined}},
    {headers:{authorization:'Bearer '+randomBytes(32).toString('base64url')}},
    {headers:{'x-tomediya-signature':undefined}},{headers:{'x-tomediya-signature':'_'.repeat(86)}}
  ])assert.equal((await send(options)).status,403);
  await revoke();
  assert.equal((await send()).status,403);
  assert.equal(execute.mock.callCount(),0);
});

test('VK: отклонение запросов с другого источника, на стейдже и неоднозначных заголовков',async t=>{
  const {send,execute}=await setup(t);
  for(const item of [{headers:{origin:undefined}},{method:'GET'},{method:'PUT'},{url:endpoint+'?action=create'},
    {options:{origin:'https://panel.stage.tomediya.ru'}},{options:{access:null}}])
    assert.equal((await send(item)).status,403);
  for(const k of ['cookie','origin','referer','sec-fetch-site','content-encoding','transfer-encoding','trailer'])
    assert.equal((await send({headers:{[k]:'test'}})).status,403);
  for(const duplicate of ['origin','authorization','x-tomediya-signature','content-type','content-length'])
    assert.equal((await send({duplicate})).status,403);
  assert.equal(execute.mock.callCount(),0);
});

test('VK: проверяются длина, UTF-8, окно времени и состав подписанной команды',async t=>{
  const {command,send,execute}=await setup(t);
  const size=Buffer.byteLength(JSON.stringify(command));
  for(const length of [undefined,'0','-1','1e2',String(size-1),String(size+1)])
    assert.equal((await send({headers:{'content-length':length}})).status,400);
  assert.equal((await send({headers:{'content-length':String(6*1024*1024+1)}})).status,413);
  assert.equal((await send({headers:{'content-type':'text/plain'}})).status,400);
  assert.equal((await send({bytes:Buffer.from('{never-echo')})).status,400);
  const bytes=Buffer.from(JSON.stringify(command));bytes[bytes.indexOf('Тест')]=255;
  assert.equal((await send({bytes})).status,400);
  for(const patch of [{requestId:'bad'},{extra:true},{at:command.at+90001},{at:command.at-90001},
    {at:String(command.at)},{input:null},{input:[]},{input:42}]){
    assert.equal((await send({data:{...command,...patch}})).status,400);
  }
  assert.equal(execute.mock.callCount(),0);
});

test('VK: лимит до исполнения, безопасная ошибка и отзыв во время запроса',async t=>{
  const {access,execute,send,revoke}=await setup(t);
  access.limit.mock.mockImplementationOnce(()=>{throw Error('never-echo');});
  assert.equal((await send()).status,429);
  assert.equal(execute.mock.callCount(),0);
  execute.mock.mockImplementationOnce(async()=>{throw Error('never-echo');});
  assert.equal((await send()).status,503);
  let observed;
  execute.mock.mockImplementationOnce(async({stillAuthorized})=>{
    await revoke();
    observed=stillAuthorized();
    return {status:200,data:{result:'never-echo'}};
  });
  assert.equal((await send()).status,403);
  assert.equal(observed,false);
});

test('VK: боевой клиент, разделение подписей, запрет второго заголовка',async t=>{
  const {send,execute}=await setup(t);
  const productionHeader=true;
  assert.equal((await send({productionHeader,prefix:'tomediya-vk-manage-v1\n'})).status,403);
  assert.equal((await send({productionHeader,headers:{authorization:'Bearer invalid'}})).status,403);
  assert.equal((await send({productionHeader,duplicate:'x-tomediya-reader'})).status,403);
  assert.equal((await send({productionHeader})).status,200);
  assert.equal(execute.mock.callCount(),1);
});
