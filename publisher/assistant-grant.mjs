import {randomBytes} from 'node:crypto';

const duration=90*24*60*60_000;
const allowedScopes=['read','edit','publish','generate'];
const reject=(status,error)=>({status,data:{error}});
const stale=()=>reject(409,'Доступ уже изменился. Обновите страницу.');
function validKey(value){
  return typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value)&&
    Buffer.from(value,'base64url').toString('base64url')===value;
}
function validScopes(scopes){
  return scopes.includes('read')&&scopes.every(scope=>allowedScopes.includes(scope))&&new Set(scopes).size===scopes.length;
}

// Only an owner-approved public key lives here. Keep a revision even after
// revocation so an old confirmation page cannot bring that key back.
export function assistantAccess({db,atomic,run,get,all,log,readerAdmin,isBootstrapAdmin,confirmFactor}){
  db.exec(`
    CREATE TABLE IF NOT EXISTS assistant_grant(
      slot INTEGER PRIMARY KEY CHECK(slot=1),id TEXT NOT NULL,issuer TEXT NOT NULL,
      publicKey TEXT,scopes TEXT NOT NULL,issuedAt INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS assistant_nonces(nonce TEXT PRIMARY KEY,at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS assistant_nonces_at ON assistant_nonces(at);
  `);
  function state(){
    const row=get('SELECT * FROM assistant_grant WHERE slot=1');
    if(!row?.publicKey)return {revision:row?.id??'none',grant:null};
    const {id,issuer,publicKey,issuedAt}=row;
    const expiresAt=issuedAt+duration,now=Date.now();
    const scopes=row.scopes.split(',');
    if(!Number.isSafeInteger(issuedAt)||issuedAt>now||expiresAt<=now||
        !validKey(publicKey)||!validScopes(scopes)||!isBootstrapAdmin(issuer))
      return {revision:'inactive-'+id,grant:null};
    return {revision:id,grant:{id,issuer,publicKey,scopes,expiresAt}};
  }
  function assistantSummary(){
    const {revision,grant}=state();
    const assistantHistory=all(`SELECT at,action,target,result FROM audit
      WHERE (actor LIKE 'assistant:%' AND action!='login')
        OR action IN ('assistant:grant','assistant:revoke')
      ORDER BY id DESC LIMIT 15`);
    return {assistantRevision:revision,assistantHistory,assistant:grant&&{
      publicKey:grant.publicKey,scopes:grant.scopes,expiresAt:grant.expiresAt
    }};
  }
  function changeAssistant(key,fields){
    const admin=readerAdmin(key);
    if(!admin)return reject(403,'Доступ запрещён.');
    const action=fields.get('action'),revision=fields.get('revision');
    if(!['grant','revoke'].includes(action))return reject(400,'Неизвестное действие.');
    const grant=action==='grant',actor=admin.name,event='assistant:'+action;
    const allowed=grant?['action','revision','publicKey','scopes','code']:['action','revision'];
    if([...fields.keys()].some(k=>!allowed.includes(k)||fields.getAll(k).length!==1))
      return reject(400,'Проверьте поля формы.');
    const publicKey=fields.get('publicKey'),scopes=(fields.get('scopes')||'').split(',');
    if(grant&&(!validKey(publicKey)||!validScopes(scopes)))return reject(400,'Проверьте ссылку из чата и выбранные права.');
    if(state().revision!==revision)return stale();
    // A revoke cannot increase privileges. Allow it even if the TOTP app is unavailable.
    if(grant&&Date.now()>=admin.freshUntil){
      if(!fields.get('code'))return reject(428,'Введите свежий код из аутентификатора.');
      try{confirmFactor(key,actor,fields.get('code'),false);}
      catch{
        log(actor,event,revision,'denied');
        return reject(403,'Проверьте код. Для повторного подтверждения дождитесь нового кода.');
      }
    }
    return atomic(()=>{
      if(readerAdmin(key)?.name!==actor)return reject(403,'Доступ запрещён.');
      const current=state();
      if(current.revision!==revision||(!grant&&!current.grant))return stale();
      const id=randomBytes(24).toString('base64url');
      run('INSERT OR REPLACE INTO assistant_grant(slot,id,issuer,publicKey,scopes,issuedAt) VALUES(1,?,?,?,?,?)',
        id,actor,publicKey,scopes.join(','),Date.now());
      log(actor,event,grant?id+' '+scopes.join(','):revision);
      return {status:200,data:assistantSummary()};
    });
  }
  function reserveAssistant(id,nonce){
    if(typeof nonce!=='string'||!nonce.length||nonce.length>160)return false;
    return atomic(()=>{
      const {grant}=state();
      if(!grant||grant.id!==id)return false;
      const now=Date.now();
      // Outlive signed requests, including across restart, key rotation and re-grant.
      run('DELETE FROM assistant_nonces WHERE at<?',now-15*60_000);
      return !!run('INSERT OR IGNORE INTO assistant_nonces(nonce,at) VALUES(?,?)',nonce,now).changes;
    });
  }
  return {assistantGrant:()=>state().grant,assistantSummary,changeAssistant,reserveAssistant};
}
