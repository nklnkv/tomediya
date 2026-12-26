import {join} from 'node:path';
import {publisherStateDirectory} from '../card-data-paths.mjs';
import {DatabaseSync} from 'node:sqlite';
import {createHash,createHmac,randomBytes,scrypt,createCipheriv,createDecipheriv} from 'node:crypto';
import {promisify} from 'node:util';
import {assistantAccess} from './assistant-grant.mjs';

const derive=promisify(scrypt);
let deriving=0;
const digest=value=>createHash('sha256').update(value).digest('hex');
const token=()=>randomBytes(32).toString('base64url');
const minute=60_000;
export const idle=15*minute;
export const lifetime=8*60*minute;
const inviteWindow=60*minute;
const sessionCipherKey=key=>createHmac('sha256',key).update('publisher/session-totp/v1').digest();
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newSeed(){
  return Array.from(randomBytes(32),v=>alphabet[v&31]).join('');
}
export function otp(seed,step){
  const bits=Array.from(seed,c=>alphabet.indexOf(c).toString(2).padStart(5,'0')).join('');
  const key=Buffer.from(bits.match(/.{8}/g).map(s=>parseInt(s,2)));
  const count=Buffer.alloc(8);count.writeBigUInt64BE(BigInt(step));
  const hash=createHmac('sha1',key).update(count).digest();
  return String((hash.readUInt32BE(hash.at(-1)&15)&0x7fffffff)%1000000).padStart(6,'0');
}
function counter(seed,code,last){
  const now=Math.floor(Date.now()/30000);
  for(const step of [now,now-1,now+1]){
    if(step>last&&otp(seed,step)===code)return step;
  }
  throw Error('Проверьте данные для входа. Для повторного подтверждения дождитесь нового кода.');
}
async function passwordKey(password,salt){
  if(typeof password!=='string'||!password.length||password.length>256)throw Error('Проверьте пароль.');
  if(deriving>=3)throw Error('Сервис входа занят. Повторите попытку через несколько секунд.');
  deriving++;
  try{return await derive(password,salt,32,{N:65536,r:8,p:1,maxmem:96*1024*1024});}
  finally{deriving--;}
}
// Successful authenticated decryption verifies the password and unlocks the TOTP secret.
function seal(key,seed){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  const bytes=Buffer.concat([cipher.update(seed,'ascii'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),bytes]);
}
function unlock(key,blob){
  const bytes=Buffer.from(blob),cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
  cipher.setAuthTag(bytes.subarray(12,28));
  return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('ascii');
}
export function openAccess(file=join(publisherStateDirectory,'access.sqlite')){
  const db=new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS members(name TEXT PRIMARY KEY, rights TEXT NOT NULL, active INTEGER DEFAULT 1,salt TEXT,secret BLOB,last_step INTEGER);
    CREATE TABLE IF NOT EXISTS invites(hash TEXT PRIMARY KEY,name TEXT UNIQUE,rights TEXT,issuer TEXT,expires INTEGER);
    CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,name TEXT,created INTEGER,seen INTEGER);
    CREATE TABLE IF NOT EXISTS attempts(bucket TEXT PRIMARY KEY,until INTEGER,count INTEGER);
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,at INTEGER,actor TEXT,action TEXT,target TEXT,result TEXT);
    CREATE TABLE IF NOT EXISTS vk_commands(
      id TEXT PRIMARY KEY,account TEXT NOT NULL,actor TEXT NOT NULL,at INTEGER NOT NULL,
      operation TEXT NOT NULL,proof TEXT NOT NULL UNIQUE,state TEXT NOT NULL,receipt TEXT);
    CREATE TABLE IF NOT EXISTS vk_managed(
      account TEXT NOT NULL,kind TEXT NOT NULL,object_id INTEGER NOT NULL,
      command TEXT NOT NULL,PRIMARY KEY(account,kind,object_id));`);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const all=(sql,...args)=>db.prepare(sql).all(...args);
  function atomic(fn){
    db.exec('BEGIN IMMEDIATE');
    try{const value=fn();db.exec('COMMIT');return value;}catch(e){db.exec('ROLLBACK');throw e;}
  }
  atomic(()=>{
    if(!all('PRAGMA table_info(sessions)').some(column=>column.name==='confirmed')){
      db.exec('ALTER TABLE sessions ADD COLUMN confirmed INTEGER; ALTER TABLE sessions ADD COLUMN factor BLOB');
    }
  });
  const log=(actor,action,target='',result='ok')=>run('INSERT INTO audit(at,actor,action,target,result) VALUES(?,?,?,?,?)',Date.now(),actor,action,String(target).slice(0,120),String(result));
  function limit(bucket,max){
    const now=Date.now();
    run('DELETE FROM attempts WHERE until<=?',now);
    run('INSERT INTO attempts VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET count=count+1',bucket,now+5*minute);
    if(get('SELECT count FROM attempts WHERE bucket=?',bucket).count>max)throw Error('Слишком много попыток. Попробуйте через пять минут.');
  }
  function invite(issuer,name){
    name=String(name).trim().toLowerCase();
    if(!/^[a-zа-яё0-9][a-zа-яё0-9@._+-]{1,79}$/u.test(name))throw Error('Логин должен содержать от 2 до 80 символов.');
    if(get('SELECT name FROM members WHERE name=?',name))throw Error('Этот логин уже занят.');
    const key=token();
    atomic(()=>{
      if(issuer===null&&get('SELECT name FROM members LIMIT 1'))throw Error('Первый администратор уже зарегистрирован.');
      if(issuer===null)run('DELETE FROM invites WHERE issuer IS NULL');
      run('INSERT OR REPLACE INTO invites VALUES(?,?,?,?,?)',digest(key),name,'[]',issuer,Date.now()+15*minute);
      log(issuer||'CLI','invite',name);
    });
    return key;
  }
  function lookup(key){
    const item=get('SELECT * FROM invites WHERE hash=? AND expires>?',digest(key),Date.now());
    if(!item)throw Error('Ссылка использована или срок её действия истёк.');
    return item;
  }
  async function enroll(key,password,seed,code){
    const {name}=lookup(key);
    limit('enroll:'+name,10);
    if(password.length<12||!/^[A-Z2-7]{32}$/.test(seed))throw Error('Нужны пароль от 12 символов и настройка второго фактора.');
    const salt=token(),encrypted=seal(await passwordKey(password,salt),seed);
    const step=counter(seed,code,-1);
    return atomic(()=>{
      const item=lookup(key);
      run('INSERT INTO members(name,rights,salt,secret,last_step) VALUES(?,?,?,?,?)',name,'[]',salt,encrypted,step);
      run('DELETE FROM invites WHERE hash=?',item.hash);log(name,'enroll');
      return name;
    });
  }
  async function verify(name,password,code){
    limit('login:'+name,10);limit('all',100);
    const user=get('SELECT * FROM members WHERE name=? AND active=1',name);
    const key=await passwordKey(password,user?.salt||'Tomediya-unregistered-account');
    let seed;
    try{seed=unlock(key,user?.secret||Buffer.alloc(60));}catch{throw Error('Проверьте данные для входа.');}
    consumeCode(name,seed,code,user.last_step);
    run('DELETE FROM attempts WHERE bucket=?','login:'+name);
    return seed;
  }
  function consumeCode(name,seed,code,last){
    const step=counter(seed,code,last);
    if(!run('UPDATE members SET last_step=? WHERE name=? AND active=1 AND last_step<?',step,name,step).changes)throw Error('Введите новый код.');
  }
  function session(name,seed){
    const key=token(),now=Date.now();
    run('DELETE FROM sessions WHERE seen<=? OR created<=?',now-idle,now-lifetime);
    run('INSERT INTO sessions(hash,name,created,seen,confirmed,factor) VALUES(?,?,?,?,?,?)',digest(key),name,now,now,now,seal(sessionCipherKey(key),seed));log(name,'session');
    return key;
  }
  function identity(key){
    if(!key)return;
    const user=get('SELECT m.name, COALESCE(s.confirmed,s.created)+? AS inviteUntil, s.factor IS NOT NULL AS canConfirm FROM sessions s JOIN members m ON m.name=s.name WHERE s.hash=? AND m.active=1 AND s.seen>? AND s.created>?',inviteWindow,digest(key),Date.now()-idle,Date.now()-lifetime);
    return user;
  }
  // Only the original CLI enrollment can delegate access to external clients.
  // An invitation, a chosen login or seniority among remaining users cannot confer it.
  function isBootstrapAdmin(name){
    if(!name)return false;
    const first=get("SELECT id,actor FROM audit WHERE action='enroll' AND result='ok' ORDER BY id LIMIT 1");
    return first?.actor===name && Boolean(get(
      "SELECT 1 FROM members m JOIN audit a ON a.target=m.name WHERE m.name=? AND m.active=1 AND a.actor='CLI' AND a.action='invite' AND a.result='ok' AND a.id<?",
      name,first.id));
  }
  function readerAdmin(key){
    const member=identity(key);
    if(!member?.canConfirm||!isBootstrapAdmin(member.name))return;
    const {created}=get('SELECT created FROM sessions WHERE hash=?',digest(key));
    return {name:member.name,freshUntil:created+5*minute};
  }
  function confirmFactor(key,name,code,invite){
    limit('confirm:'+name,10);
    atomic(()=>{
      const session=get('SELECT s.factor,m.last_step FROM sessions s JOIN members m ON m.name=s.name WHERE s.hash=? AND m.name=? AND m.active=1 AND s.seen>? AND s.created>?',digest(key),name,Date.now()-idle,Date.now()-lifetime);
      if(!session?.factor)throw Error('Войдите в панель ещё раз.');
      consumeCode(name,unlock(sessionCipherKey(key),session.factor),code,session.last_step);
      if(invite)run('UPDATE sessions SET confirmed=? WHERE hash=?',Date.now(),digest(key));
      run('DELETE FROM attempts WHERE bucket=?','confirm:'+name);
    });
  }
  function disable(actor,name){
    if(name===actor)throw Error('Свой доступ здесь изменить нельзя.');
    atomic(()=>{
      if(!run('UPDATE members SET active=0 WHERE name=? AND active=1',name).changes)throw Error('Активный сотрудник не найден.');
      run('DELETE FROM sessions WHERE name=?',name);run('DELETE FROM invites WHERE issuer=?',name);
      log(actor,'disable',name);
    });
  }
  return {invite,lookup,enroll,verify,session,identity,disable,limit,log,isBootstrapAdmin,readerAdmin,
    ...assistantAccess({db,atomic,run,get,all,log,readerAdmin,isBootstrapAdmin,confirmFactor}),
    vkOwned:(account,kind,id)=>Boolean(get('SELECT 1 FROM vk_managed WHERE account=? AND kind=? AND object_id=?',
      String(account),kind,id)),
    vkResult:(account,id)=>get('SELECT at,operation,state,receipt FROM vk_commands WHERE account=? AND id=?',
      String(account),id),
    verifyVkRequest:(actor,account,id,proof,receipt)=>atomic(()=>{
      if(!run("UPDATE vk_commands SET state='verified',receipt=? WHERE account=? AND actor=? AND id=? AND proof=? AND operation='request' AND state='unknown'",
        JSON.stringify(receipt),String(account),actor,id,proof).changes)throw Error('wrong command');
      log(actor,'vk-manage:reconcile',id,'verified');
    }),
    vkUnknownGroup:(actor,account,id,proof)=>Boolean(get(
      "SELECT 1 FROM vk_commands WHERE account=? AND actor=? AND id=? AND proof=? AND operation='group' AND state='unknown'",
      String(account),actor,id,proof)),
    verifyVkGroup:(actor,account,id,proof,receipt,objects)=>atomic(()=>{
      if(!run("UPDATE vk_commands SET state='verified',receipt=? WHERE account=? AND actor=? AND id=? AND proof=? AND operation='group' AND state='unknown'",
        JSON.stringify(receipt),String(account),actor,id,proof).changes)throw Error('wrong command');
      for(const [kind,objectId] of objects)
        run('INSERT INTO vk_managed VALUES(?,?,?,?)',String(account),kind,objectId,id);
      log(actor,'vk-manage:reconcile',id,'verified');
    }),
    vkUnknownCopy:(actor,account,id,proof)=>get(
      "SELECT receipt FROM vk_commands WHERE account=? AND actor=? AND id=? AND proof=? AND operation='copy' AND state='unknown'",
      String(account),actor,id,proof),
    verifyVkCopy:(actor,account,id,proof,receipt)=>atomic(()=>{
      if(!run("UPDATE vk_commands SET state='verified',receipt=? WHERE account=? AND actor=? AND id=? AND proof=? AND operation='copy' AND state='unknown'",
        JSON.stringify(receipt),String(account),actor,id,proof).changes)throw Error('wrong command');
      log(actor,'vk-manage:reconcile',id,'verified');
    }),
    reserveVkCommand:(actor,account,id,operation,proof)=>atomic(()=>{
      if(get("SELECT 1 FROM vk_commands WHERE account=? AND state IN ('pending','unknown')",String(account)))return 'hold';
      if(!run("INSERT OR IGNORE INTO vk_commands VALUES(?,?,?,?,?,?,'pending',NULL)",
        id,String(account),actor,Date.now(),operation,proof).changes)return 'duplicate';
      log(actor,'vk-manage:'+operation,id,'pending');
      return 'reserved';
    }),
    finishVkCommand:(actor,account,id,state,receipt,objects=[])=>atomic(()=>{
      if(!run("UPDATE vk_commands SET state=?,receipt=? WHERE id=? AND actor=? AND account=? AND state='pending'",
        state,JSON.stringify(receipt),id,actor,String(account)).changes)throw Error('reservation');
      if(state==='verified')for(const [kind,objectId] of objects)
        run('INSERT OR IGNORE INTO vk_managed VALUES(?,?,?,?)',String(account),kind,objectId,id);
      log(actor,'vk-manage:finish',id,state);
    }),
    lastReaderChange:()=>get("SELECT id FROM audit WHERE action IN ('vk-reader:grant','vk-reader:renew','vk-reader:revoke') AND result='ok' ORDER BY id DESC LIMIT 1")?.id,
    confirmInvite:(key,name,code)=>confirmFactor(key,name,code,true),
    confirmReader:(key,name,code)=>confirmFactor(key,name,code,false),
    touch:key=>run('UPDATE sessions SET seen=? WHERE hash=?',Date.now(),digest(key)),
    logout:key=>run('DELETE FROM sessions WHERE hash=?',digest(key)),
    members:()=>all('SELECT name,active FROM members ORDER BY name'),
    history:()=>all('SELECT at,actor,action,target,result FROM audit ORDER BY id DESC LIMIT 100'),
    close:()=>db.close()};
}
