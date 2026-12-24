import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {openSync,closeSync,constants,fstatSync,readFileSync,realpathSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';

// The public TLS proxy can map its Host and Origin to an internal HTTPS
// address. Trust only operator configuration, never a forwarded request header.
export const publicReaderOrigin='https://panel.tomediya.ru';
export function readerBackend(env){
  if(env.TOMEDIYA_VK_PUBLIC_ORIGIN!==publicReaderOrigin)return publicReaderOrigin;
  const value=env.PUBLISHER_ORIGIN;
  if(!value||!URL.canParse(value))return null;
  const url=new URL(value);
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/'||
    /(^|\.)stage\.tomediya\.ru\.?$/i.test(url.hostname))return null;
  return value;
}
export const readerOrigin=readerBackend(process.env);
export const readerPath='/account/vk-reader';
const day=86400000;
const duration=90*day;
const grantFile=dir=>join(dir,'vk-ads-reader.json');
const digest=/^[a-f0-9]{64}$/;

// The account file is local, private and at most 1 KiB. Read again before
// returning a report, so replacing or revoking the grant also cancels in-flight reads.
function current(dir,store){
  if(realpathSync(dir)!==resolve(dir))throw Error('Invalid reader directory');
  let file;
  try{
    file=openSync(grantFile(dir),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  }catch(e){if(e.code==='ENOENT')return null;throw e;}
  try{
    const stat=fstatSync(file);
    if(!stat.isFile()||stat.nlink!==1||stat.size>1024||![0,process.geteuid()].includes(stat.uid)||
      ![0o600,0o400].includes(stat.mode&0o7777))return null;
    const grant=JSON.parse(readFileSync(file,'utf8'));
    const {id,hash,expiresAt,version,issuedAt,issuer}=grant;
    const now=Date.now();
    if(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(id)||
      typeof hash!=='string'||!digest.test(hash)||!Number.isSafeInteger(expiresAt)||expiresAt<=now)return null;
    if(version===undefined){
      // Original SSH grants keep their original expiry and previous upper bound.
      if(expiresAt>Math.min(now,stat.mtimeMs)+day)return null;
    }else if(version!==2||!Number.isSafeInteger(issuedAt)||issuedAt>now||
      issuedAt>stat.mtimeMs+1000||expiresAt-issuedAt!==duration||
      typeof issuer!=='string'||!store.isBootstrapAdmin(issuer))return null;
    return grant;
  }finally{closeSync(file);}
}

export function identifyReader(dir,token,store){
  if(!/^[A-Za-z0-9_-]{43}$/.test(token)||Buffer.from(token,'base64url').toString('base64url')!==token)return;
  try{
    const grant=current(dir,store);
    if(grant&&timingSafeEqual(createHash('sha256').update(token).digest(),Buffer.from(grant.hash,'hex')))
      return 'vk-reader:'+grant.id;
  }catch{/* An unreadable or malformed grant never authorizes a request. */}
}

function summary(grant){
  return grant&&{id:grant.id,expiresAt:grant.expiresAt,fingerprint:grant.hash.slice(0,12),renewable:grant.version===2};
}
export function readerSummary(dir,store){return summary(current(dir,store));}
// A stale first approval must not restore a key after revocation or expiry.
export function readerRevision(reader,store){
  if(reader)return reader.id;
  const last=store.lastReaderChange();
  return last?'empty-'+last:'none';
}

// No await between the revision check and atomic replacement in the single publisher.
// Only a hash provided by the owner is bound. No raw bearer or VK credential enters an account page.
export function changeReader({store,key,fields,dir}){
  const reject=(status,error)=>({status,data:{error}});
  const admin=store.readerAdmin(key);
  if(!admin)return reject(403,'Доступ запрещён.');
  const actor=admin.name;
  const action=fields.get('action');
  if(!['grant','renew','revoke'].includes(action))return reject(400,'Неизвестное действие.');
  const allowed=['action','revision'];
  if(action==='grant')allowed.push('hash');
  if(action!=='revoke')allowed.push('code');
  if([...fields.keys()].some(k=>!allowed.includes(k)||fields.getAll(k).length!==1))
    return reject(400,'Проверьте поля формы.');
  const before=current(dir,store);
  const old=readerRevision(before,store);
  const event='vk-reader:'+action;
  if(fields.get('revision')!==old||(!before&&action!=='grant')){
    store.log(actor,event,old,'stale');
    return reject(409,'Доступ уже изменился. Обновите страницу.');
  }
  if(action==='revoke'){
    store.log(actor,event,old,'started');
    unlinkSync(grantFile(dir));
    store.log(actor,event,old);
    return {status:200,data:{reader:null}};
  }
  if(action==='renew'&&before.version!==2)return reject(403,'Старый ключ действует только до истечения его срока.');
  const hash=action==='renew'?before.hash:fields.get('hash');
  if(typeof hash!=='string'||!digest.test(hash))return reject(400,'Откройте ссылку из рекламного чата.');
  if(action==='grant'&&before?.hash===hash)return reject(409,'Этот ключ уже подключён.');
  if(Date.now()>=admin.freshUntil){
    if(!fields.get('code'))return reject(428,'Введите свежий код из аутентификатора.');
    try{store.confirmReader(key,actor,fields.get('code'));}
    catch{
      store.log(actor,event,old,'denied');
      return reject(403,'Проверьте код. Для повторного подтверждения дождитесь нового кода.');
    }
  }
  const issuedAt=Date.now(),id='ads-codex-'+randomBytes(12).toString('hex');
  const next={version:2,id,hash,issuer:actor,issuedAt,expiresAt:issuedAt+duration};
  const path=grantFile(dir),temp=path+'.'+id;
  const transition=old+' -> '+id;
  store.log(actor,event,transition,'started');
  try{
    writeFileSync(temp,JSON.stringify(next),{flag:'wx',mode:0o600});
    renameSync(temp,path);
  }catch(e){
    try{unlinkSync(temp);}catch{}
    store.log(actor,event,transition,'failed');
    throw e;
  }
  store.log(actor,event,transition);
  return {status:200,data:{reader:summary(next)}};
}
