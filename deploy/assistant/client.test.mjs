import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPublicKey,generateKeyPairSync,verify} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {chmodSync,existsSync,linkSync,mkdtempSync,readFileSync,rmSync,statSync,symlinkSync,unlinkSync} from 'node:fs';
import https from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {run,signedRequest} from './client.mjs';

const origin='https://panel.tomediya.ru';
const context=Buffer.from('tomediya-panel-assistant-v1\nhttps://panel.tomediya.ru\n');
const stream=value=>Readable.from([Buffer.from(value)]);
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'panel-client-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const dir=join(root,'local');
  return {root,dir,file:join(dir,'panel.pem'),cli:(args,input='')=>run(args,stream(input),dir)};
}
function mockPanel(t,statusCode,type,body){
  const sent=[];
  t.mock.method(https,'request',(url,options,resolve)=>{
    const request=new EventEmitter();
    request.end=bytes=>{
      sent.push({url,options,body:JSON.parse(bytes)});
      resolve(Object.assign(stream(body),{statusCode,headers:{'content-type':type,location:'https://example.invalid/'}}));
    };
    return request;
  });
  return sent;
}

test('Подключение создаёт один локальный ключ, выводит только ссылку и контрольный код',async t=>{
  const {cli,dir,file}=fixture(t);
  const sent=mockPanel(t,500,'text/plain','');
  await assert.rejects(cli(['status']),/pair/);
  assert.ok(!existsSync(dir));
  const result=await cli(['pair']);
  const pem=readFileSync(file);
  assert.equal(statSync(dir).mode&0o777,0o700);
  assert.equal(statSync(file).mode&0o777,0o600);
  assert.ok(pem.toString().startsWith('-----BEGIN PRIVATE KEY-----'));
  const {x}=createPublicKey(pem).export({format:'jwk'});
  assert.equal(x.length,43);
  assert.equal(result,origin+'/account/assistant#'+x+'\n'+x.slice(0,8)+'…'+x.slice(-8));
  assert.equal(await cli(['pair']),result);
  assert.ok(pem.equals(readFileSync(file)));
  assert.equal(sent.length,0);
});

test('Клиент отклоняет ссылки и лишние права без замены ключа',async t=>{
  const {cli,dir,file,root}=fixture(t);
  await cli(['pair']);
  const link=join(root,'link');
  symlinkSync(dir,link);
  await assert.rejects(run(['pair'],stream(''),link),/ссылок/);
  chmodSync(dir,0o755);
  await assert.rejects(cli(['pair']),/права/);
  chmodSync(dir,0o700);
  chmodSync(file,0o640);
  await assert.rejects(cli(['pair']),/права/);
  chmodSync(file,0o600);
  const copy=join(root,'copy');
  linkSync(file,copy);
  await assert.rejects(cli(['pair']),/ссылкой/);
  unlinkSync(file);
  symlinkSync(copy,file);
  await assert.rejects(cli(['pair']),/ссылкой/);
});

test('Подпись связывает ключ, домен, путь, время, уникальный идентификатор и точный JSON',()=>{
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const input={changes:{name:'Томедия'}};
  const {headers,body}=signedRequest(privateKey,'POST','/api/schedule-save',input);
  assert.equal(headers.Origin,origin);
  assert.equal(headers['Content-Type'],'application/json');
  assert.equal(headers['Content-Length'],String(body.length));
  const sig=Buffer.from(headers['X-Tomediya-Assistant'],'base64url');
  const {issuedAt,nonce,...rest}=JSON.parse(body);
  assert.equal(typeof issuedAt,'number');
  assert.match(nonce,/^[a-f0-9-]{36}$/);
  assert.deepEqual(rest,{v:1,method:'POST',path:'/api/schedule-save',input});
  assert.ok(verify(null,Buffer.concat([context,body]),publicKey,sig));
  assert.ok(!verify(null,body,publicKey,sig));
  assert.ok(!verify(null,Buffer.concat([context,body,Buffer.from(' ')]),publicKey,sig));
  assert.notEqual(nonce,JSON.parse(signedRequest(privateKey,'POST','/api/schedule-save',input).body).nonce);
});

test('Запросы к панели идут только по фиксированному HTTPS адресу с подписью',async t=>{
  const {cli}=fixture(t);
  const sent=mockPanel(t,200,'application/json; charset=utf-8','{"ok":true}');
  await cli(['pair']);
  assert.equal(await cli(['status']),'{"ok":true}');
  await cli(['get','/api/schedule-record?id=3']);
  await cli(['post','/api/schedule-save','--apply'],'{"id":3}');
  assert.deepEqual(sent.map(r=>r.body.path),['/api/assistant-status','/api/schedule-record?id=3','/api/schedule-save']);
  assert.ok(!('input' in sent[0].body));
  assert.deepEqual(sent[2].body.input,{id:3});
  for(const {url,options} of sent){
    assert.equal(url,origin+'/api/assistant');
    assert.equal(options.method,'POST');
    assert.equal(options.rejectUnauthorized,true);
    assert.deepEqual(Object.keys(options.headers).sort(),['Content-Length','Content-Type','Origin','X-Tomediya-Assistant']);
  }
});

test('Без --apply, корректного пути и объекта JSON команда не отправляется',async t=>{
  const {cli}=fixture(t);
  const sent=mockPanel(t,200,'application/json','{}');
  await cli(['pair']);
  const post=['post','/api/schedule-save'];
  await assert.rejects(cli(post,'{}'));
  for(const input of ['','not json','null','"str"','[]','{}{}','false']){
    await assert.rejects(cli([...post,'--apply'],input));
  }
  for(const path of ['https://example.invalid/','/account','/api/../account','/api/schedule#fragment']){
    await assert.rejects(cli(['get',path]));
  }
  assert.equal(sent.length,0);
});

test('Ошибка и перенаправление не раскрывают ответ и не повторяют запись',async t=>{
  const {cli}=fixture(t);
  const sent=mockPanel(t,307,'text/plain','sensitive');
  await cli(['pair']);
  await assert.rejects(cli(['post','/api/schedule-save','--apply'],'{}'),err=>
    /HTTP 307/.test(err.message)&&!err.message.includes('sensitive'));
  assert.equal(sent.length,1);
});

test('Бинарный результат сохраняется в закрытом файле без перезаписи',async t=>{
  const {cli,root}=fixture(t);
  const bytes=Buffer.from([137,80,78,71,0,254]);
  const sent=mockPanel(t,200,'image/png',bytes);
  await cli(['pair']);
  const file=join(root,'poster.png');
  const args=['post','/api/export-poster','--apply','--out',file];
  assert.deepEqual(JSON.parse(await cli(args,'{}')),{saved:true,bytes:bytes.length});
  assert.ok(bytes.equals(readFileSync(file)));
  assert.equal(statSync(file).mode&0o777,0o600);
  await assert.rejects(cli(args,'{}'),/уже существует/);
  assert.equal(sent.length,1);
});
