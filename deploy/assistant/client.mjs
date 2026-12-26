import {createPrivateKey,createPublicKey,generateKeyPairSync,randomUUID,sign} from 'node:crypto';
import {closeSync,constants as fs,fstatSync,lstatSync,mkdirSync,openSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import https from 'node:https';
import {join,resolve} from 'node:path';

const origin='https://panel.tomediya.ru';
const context=Buffer.from('tomediya-panel-assistant-v1\n'+origin+'\n');
const home='/workspace/.tomediya-assistant';
const maxBytes=32*1024*1024;
const usage='Используйте pair, status, get /api/… или post /api/… --apply с JSON на stdin. Для файла добавьте --out ПУТЬ.';
class ClientError extends Error {}
const fail=message=>{throw new ClientError(message);};
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);

function checkOwner(stat,mode){
  if(stat.uid!==process.geteuid()||(stat.mode&0o7777)!==mode)
    fail('Проверьте владельца и права доступа к ключу. Нужны 0700 для каталога и 0600 для файла.');
}

// Only pair can create a key. Other commands must never silently change identity.
function privateKey(dir,create){
  if(create)try{mkdirSync(dir,{mode:0o700});}catch(error){if(error.code!=='EEXIST')throw error;}
  const folder=lstatSync(dir,{throwIfNoEntry:false});
  if(!folder)fail('Сначала выполните pair в этой рабочей среде.');
  if(!folder.isDirectory()||realpathSync(dir)!==resolve(dir))fail('Нужен собственный каталог без ссылок.');
  checkOwner(folder,0o700);
  const file=join(dir,'panel.pem');
  if(!lstatSync(file,{throwIfNoEntry:false})){
    if(!create)fail('Сначала выполните pair в этой рабочей среде.');
    const {privateKey:key}=generateKeyPairSync('ed25519');
    writeFileSync(file,key.export({type:'pkcs8',format:'pem'}),{mode:0o600,flag:'wx'});
  }
  const info=lstatSync(file);
  if(!info.isFile()||info.nlink!==1)fail('Файл ключа не должен быть ссылкой.');
  const fd=openSync(file,fs.O_RDONLY|fs.O_NOFOLLOW|fs.O_NONBLOCK);
  try{
    const stat=fstatSync(fd);
    checkOwner(stat,0o600);
    if(!stat.isFile()||stat.nlink!==1||stat.ino!==info.ino||stat.dev!==info.dev||stat.size>4096)
      fail('Проверьте файл ключа.');
    const key=createPrivateKey(readFileSync(fd));
    if(key.asymmetricKeyType!=='ed25519')fail('Нужен ключ Ed25519.');
    return key;
  }finally{closeSync(fd);}
}

export function signedRequest(key,method,path,input){
  if(key?.type!=='private'||key.asymmetricKeyType!=='ed25519')fail('Нужен ключ Ed25519.');
  if(typeof path!=='string'||!/^\/api\/[a-z0-9-]+(?:\?[^#\\\s\x00-\x1f\x7f]*)?$/.test(path)||
     !(method==='GET'&&input===undefined||method==='POST'&&object(input)))fail(usage);
  const body=Buffer.from(JSON.stringify({v:1,issuedAt:Date.now(),nonce:randomUUID(),method,path,input}));
  if(body.length>maxBytes)fail('Слишком большой запрос.');
  const signature=sign(null,Buffer.concat([context,body]),key).toString('base64url');
  return {headers:{Origin:origin,'Content-Type':'application/json','Content-Length':String(body.length),
    'X-Tomediya-Assistant':signature},body};
}

async function readObject(stream){
  if(stream.isTTY)fail(usage);
  const chunks=[];
  let bytes=0;
  for await(const chunk of stream){
    bytes+=chunk.length;
    if(bytes>maxBytes)fail('Слишком большой запрос.');
    chunks.push(chunk);
  }
  let value;
  try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
  catch{fail('Ожидается JSON в кодировке UTF-8.');}
  if(!object(value))fail('Ожидается объект JSON.');
  return value;
}

// No redirect following, cookies or automatic retries, including on an uncertain write.
async function send({headers,body}){
  const agent=new https.Agent({proxyEnv:process.env,rejectUnauthorized:true});
  try{
    const response=await new Promise((resolve,reject)=>{
      const req=https.request(origin+'/api/assistant',{method:'POST',agent,headers,
        rejectUnauthorized:true,signal:AbortSignal.timeout(600000)},resolve);
      req.once('error',reject);
      req.end(body);
    });
    const status=response.statusCode;
    if(status<200||status>=300){
      response.destroy();
      fail('Ответ панели HTTP '+status+'.');
    }
    const chunks=[];
    let bytes=0;
    for await(const chunk of response){
      bytes+=chunk.length;
      if(bytes>64*1024*1024)fail('Слишком большой ответ панели.');
      chunks.push(chunk);
    }
    return {type:response.headers['content-type']?.split(';')[0],data:Buffer.concat(chunks)};
  }finally{agent.destroy();}
}

export async function run(argv,stdin=process.stdin,dir=home){
  const [command,path,...args]=argv;
  if(command==='pair'&&argv.length===1){
    const {x}=createPublicKey(privateKey(dir,true)).export({format:'jwk'});
    return origin+'/account/assistant#'+x+'\n'+x.slice(0,8)+'…'+x.slice(-8);
  }
  const status=command==='status',write=command==='post';
  if(!(status&&argv.length===1||command==='get'&&path||write&&path&&args.shift()==='--apply'))fail(usage);
  if(args.length&&!(args.length===2&&args[0]==='--out'&&args[1]))fail(usage);
  const file=args[1];
  if(file&&lstatSync(file,{throwIfNoEntry:false}))fail('Файл уже существует.');
  const key=privateKey(dir,false);
  const request=signedRequest(key,write?'POST':'GET',status?'/api/assistant-status':path,
    write?await readObject(stdin):undefined);
  try{
    const {type,data}=await send(request);
    if(file){
      writeFileSync(file,data,{mode:0o600,flag:'wx'});
      return JSON.stringify({saved:true,bytes:data.length});
    }
    if(type!=='application/json')fail('Для получения файла нужен параметр --out.');
    return JSON.stringify(JSON.parse(data.toString('utf8')));
  }catch(error){
    const reason=error instanceof ClientError?error.message:'Не удалось получить или сохранить ответ панели.';
    fail(reason+(write?' Перед повтором проверьте результат операции.':''));
  }
}

if(import.meta.main){
  try{console.log(await run(process.argv.slice(2)));}
  catch(error){
    console.error(error instanceof ClientError?error.message:'Проверьте локальный ключ и доступ к файлам.');
    process.exitCode=1;
  }
}
