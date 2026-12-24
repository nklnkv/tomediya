import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {
  chmodSync,existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,rmSync,
  statSync,symlinkSync,unlinkSync,writeFileSync
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openAccess} from './access.mjs';
import {migrate} from './vk-local-migrate.mjs';
import {identifyReader} from './vk-reader.mjs';

const config='vk-ads.env',token='vk-ads-token.json',reader='vk-ads-reader.json',lock=token+'.lock';
const sha=s=>createHash('sha256').update(s).digest('hex');
const account='812345',id='a'.repeat(32),proof=sha('operation'),binding=sha('tomediya/vk/v1/'+account);
const write=(dir,key,value)=>writeFileSync(join(dir,key),typeof value==='string'?value:JSON.stringify(value),{mode:0o600});
const read=(dir,key)=>readFileSync(join(dir,key),'utf8');
const has=(dir,key)=>existsSync(join(dir,key));
function query(dir,fn){
  const db=new DatabaseSync(join(dir,'access.sqlite'));
  try{return fn(db);}finally{db.close();}
}
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'vk-offline-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const source=join(root,'source'),target=join(root,'target');
  for(const dir of [source,target]){
    mkdirSync(dir,{mode:0o700});
    openAccess(join(dir,'access.sqlite')).close();
    query(dir,db=>db.exec(`
      INSERT INTO members(name,rights) VALUES ('owner','admin');
      INSERT INTO audit(actor,action,target,result) VALUES ('CLI','invite','owner','ok'),('owner','enroll','','ok');
    `));
  }
  query(source,db=>{
    db.exec("INSERT INTO members(name,rights) VALUES ('stage-only','staff')");
    const insert=db.prepare("INSERT INTO vk_commands VALUES(?,?,'vk-reader:fixture',1,'request',?,?,'{}')");
    insert.run(id,account,proof,'verified');
    insert.run('b'.repeat(32),account,sha('rejected'),'rejected');
    insert.run('c'.repeat(32),account,sha('accepted'),'accepted');
    db.prepare("INSERT INTO vk_managed VALUES(?,'group',101,?)").run(account,id);
  });
  const secret=randomBytes(24).toString('hex'),bearer=randomBytes(32).toString('base64url');
  const issuedAt=Date.now()-60000;
  const grant={id:'fixture',version:2,hash:sha(bearer),issuer:'owner',issuedAt,expiresAt:issuedAt+90*86400000};
  write(source,reader,grant);
  write(source,config,"VK_ADS_CLIENT_ID='demo'\nVK_ADS_CLIENT_SECRET='"+secret+"'\n");
  write(source,token,{binding:sha(JSON.stringify(['demo',secret])),token:'fixture',until:Date.now()+3600000});
  const run=options=>{
    const result=migrate({source,target,binding,sameOwner:true,...options});
    for(const text of [secret,bearer,grant.hash,proof])assert.ok(!JSON.stringify(result).includes(text));
    return result;
  };
  return {source,target,grant,bearer,run};
}
function untouched({source,target}){
  for(const name of [config,token,reader])assert.ok(has(source,name));
  for(const name of [config,token,lock])assert.ok(!has(target,name));
  assert.ok(!has(source,'.vk-migrated')&&!has(source,lock));
  query(target,db=>{
    for(const name of ['vk_commands','vk_managed'])assert.equal(db.prepare('SELECT count(*) n FROM '+name).get().n,0);
  });
}
test('cutover preserves expiry, actor, verified objects and replay protection, never transfers users',t=>{
  const {source,target,grant,bearer,run}=fixture(t);
  const before=[config,token,reader].map(name=>read(source,name));
  const live=openAccess(join(target,'access.sqlite'));
  t.after(()=>live.close());
  assert.deepEqual(run(),{code:0,report:{status:'migrated',commands:3,managed:1}});
  const backup=join(source,'.vk-migrated');
  assert.equal(statSync(backup).mode&0o777,0o700);
  for(const [index,name] of [config,token,reader].entries()){
    assert.ok(!has(source,name));
    assert.ok(read(backup,name)===before[index]&&read(target,name)===before[index]);
    assert.equal(statSync(join(target,name)).mode&0o777,0o600);
  }
  assert.ok(!has(source,lock)&&!has(target,lock));
  assert.equal(JSON.parse(read(target,reader)).expiresAt,grant.expiresAt);
  assert.equal(identifyReader(target,bearer,live),'vk-reader:fixture');
  assert.equal(live.members().length,1);
  assert.ok(live.vkOwned(account,'group',101));
  assert.equal(live.vkResult(account,id).state,'verified');
  assert.equal(live.reserveVkCommand('other',account,'d'.repeat(32),'request',proof),'duplicate');
  assert.equal(live.reserveVkCommand('other',account,id,'request',sha('other')),'duplicate');
  assert.equal(run().code,1);
});
test('pre-paired production access with matching reader hash remains unchanged',t=>{
  const {target,grant,run}=fixture(t);
  write(target,reader,{...grant,id:'production'});
  const prior=statSync(join(target,reader));
  assert.equal(run({sameOwner:false}).report.status,'existing_reader');
  assert.equal(statSync(join(target,reader)).ino,prior.ino);
  assert.equal(JSON.parse(read(target,reader)).id,'production');
});
for(const [reason,alter] of [
  ['owner not confirmed',()=>({sameOwner:false})],
  ['no staging grant',({source})=>{unlinkSync(join(source,reader));}],
  ['expired grant',({source,grant})=>{write(source,reader,{...grant,issuedAt:1,expiresAt:1+90*86400000});}],
  ['legacy grant',({source,grant})=>{write(source,reader,{id:grant.id,hash:grant.hash,expiresAt:Date.now()+60000});}],
  ['issuer inactive',({source})=>{query(source,db=>db.exec("UPDATE members SET active=0 WHERE name='owner'"));}],
  ['different bootstrap',({target})=>{query(target,db=>db.exec("UPDATE audit SET actor='other' WHERE action='enroll'"));}],
  ['production revocation',({target})=>{query(target,db=>db.exec("INSERT INTO audit(action,result) VALUES ('vk-reader:revoke','ok')"));}]
]){
  test('requires normal production pairing when '+reason,t=>{
    const f=fixture(t);
    const result=f.run(alter(f));
    assert.equal(result.code,0);
    assert.equal(result.report.status,'pair_required');
    assert.ok(!has(f.target,reader)&&!has(f.source,reader));
    assert.ok(has(f.target,config)&&has(f.target,token));
  });
}
for(const [reason,alter] of [
  ['wrong binding',()=>({binding:sha('unrelated')})],
  ['wrong token',({source})=>{write(source,token,{binding:sha('unknown'),token:'x',until:Date.now()+10000});}],
  ['unsafe permissions',({source})=>{chmodSync(join(source,config),0o644);}],
  ['hard link',({source})=>{linkSync(join(source,token),join(source,'alias'));}],
  ['symbolic link',({source})=>{unlinkSync(join(source,reader));symlinkSync(join(source,config),join(source,reader));}],
  ['unknown command',({source})=>{query(source,db=>db.exec("UPDATE vk_commands SET state='unknown'"));}],
  ['pending command',({source})=>{query(source,db=>db.exec("UPDATE vk_commands SET state='pending'"));}],
  ['orphan object',({source})=>{query(source,db=>db.exec("UPDATE vk_managed SET command='missing'"));}],
  ['conflicting reader',({target,grant})=>{write(target,reader,{...grant,hash:sha('other')});}]
]){
  test('refuses '+reason+' before moving files',t=>{
    const f=fixture(t);
    assert.equal(f.run(alter(f)).code,1);
    untouched(f);
  });
}
test('an active OAuth lock and existing production configuration are never replaced',t=>{
  const {source,target,run}=fixture(t);
  for(const existing of [lock,config,token]){
    write(target,existing,'reserved');
    assert.equal(run().code,1);
    assert.equal(read(target,existing),'reserved');
    assert.ok(!has(source,lock)&&has(source,config));
    unlinkSync(join(target,existing));
  }
});
test('failure at COMMIT restores staging files and rolls back production rows',t=>{
  const f=fixture(t);
  const before=read(f.source,config);
  const exec=DatabaseSync.prototype.exec;
  let injected=false;
  t.mock.method(DatabaseSync.prototype,'exec',function(sql){
    if(sql==='COMMIT'){
      injected=has(f.target,config)&&has(f.target,lock)&&!has(f.source,config);
      throw Error(before);
    }
    return exec.call(this,sql);
  });
  assert.equal(f.run().code,1);
  assert.ok(injected);
  untouched(f);
  assert.ok(read(f.source,config)===before);
});
test('ambiguous commit leaves the backup and both locks for manual recovery',t=>{
  const f=fixture(t);
  const exec=DatabaseSync.prototype.exec;
  t.mock.method(DatabaseSync.prototype,'exec',function(sql){
    const result=exec.call(this,sql);
    if(sql==='COMMIT')throw Error('interrupted after commit');
    return result;
  });
  assert.deepEqual(f.run(),{code:2,report:{status:'recovery_required'}});
  assert.ok(has(f.source,lock)&&has(f.target,lock));
  assert.ok(!has(f.source,config)&&has(join(f.source,'.vk-migrated'),config)&&has(f.target,config));
});
