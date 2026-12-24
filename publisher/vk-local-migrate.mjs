// One offline cutover. Stop the staging publisher first. Do not mount either
// directory in the other publisher. A crash leaves the OAuth locks in place.
import {createHash} from 'node:crypto';
import {
  closeSync,constants as fs,fstatSync,fsyncSync,linkSync,lstatSync,mkdirSync,openSync,
  readFileSync,realpathSync,renameSync,rmdirSync,unlinkSync,writeFileSync
} from 'node:fs';
import {networkInterfaces} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {parseEnv} from 'node:util';
import {accountBinding} from './vk-command-binding.mjs';
import {readerSummary} from './vk-reader.mjs';

const credentials='vk-ads.env',token='vk-ads-token.json',reader='vk-ads-reader.json';
const limits={[credentials]:4096,[token]:16384,[reader]:1024};
const sha=s=>createHash('sha256').update(s).digest('hex');
class Refused extends Error{}
function requireOk(ok,code='unsafe_files'){if(!ok)throw new Refused(code);}
const info=path=>lstatSync(path,{throwIfNoEntry:false});
const same=(a,b)=>a&&b&&a.dev===b.dev&&a.ino===b.ino;
function syncDir(dir){
  const fd=openSync(dir,fs.O_DIRECTORY|fs.O_RDONLY|fs.O_NOFOLLOW);
  try{fsyncSync(fd);}finally{closeSync(fd);}
}
function directory(path){
  const st=info(path);
  requireOk(st?.isDirectory()&&realpathSync(path)===path&&st.uid===process.geteuid()&&!(st.mode&0o022));
  for(const suffix of ['','-wal','-shm','-journal']){
    const item=info(join(path,'access.sqlite'+suffix));
    if(!item&&suffix)continue;
    requireOk(item?.isFile()&&item.uid===st.uid&&item.nlink===1&&!(item.mode&0o022)&&(suffix||item.size>0));
  }
  return st;
}
function privateFile(dir,name){
  const path=join(dir,name);
  if(name===reader&&!info(path))return null;
  const fd=openSync(path,fs.O_RDONLY|fs.O_NOFOLLOW|fs.O_NONBLOCK);
  try{
    const st=fstatSync(fd);
    requireOk(st.isFile()&&st.uid===process.geteuid()&&st.nlink===1&&[0o600,0o400].includes(st.mode&0o7777)
      &&st.size>0&&st.size<=limits[name]);
    const data=readFileSync(fd);
    requireOk(data.length===st.size);
    return {path,name,st,data};
  }finally{closeSync(fd);}
}
function unchanged(file){
  const st=info(file.path);
  return same(st,file.st)&&st.ctimeMs===file.st.ctimeMs&&st.size===file.st.size;
}
function validateCredentials(config,cache){
  const env=parseEnv(config.data.toString());
  const pair=[env.VK_ADS_CLIENT_ID,env.VK_ADS_CLIENT_SECRET];
  const good=value=>typeof value==='string'&&/^[!-~]{1,4096}$/.test(value);
  const saved=JSON.parse(cache.data.toString());
  requireOk(Object.keys(env).length===2&&pair.every(good)&&saved?.binding===sha(JSON.stringify(pair))&&
    good(saved.token)&&Number.isSafeInteger(saved.until)&&(saved.until>Date.now()||good(saved.refresh)),
    'credentials_invalid');
}
function firstAdmin(db,name){
  // Match openAccess.isBootstrapAdmin without initializing or migrating user accounts.
  const first=db.prepare("SELECT id,actor FROM audit WHERE action='enroll' AND result='ok' ORDER BY id LIMIT 1").get();
  return first?.actor===name&&Boolean(db.prepare(`SELECT 1 FROM members m JOIN audit a ON a.target=m.name
    WHERE m.name=? AND m.active=1 AND a.actor='CLI' AND a.action='invite' AND a.result='ok' AND a.id<?`).get(name,first.id));
}
function validReader(dir,file,db){
  if(!file)return null;
  const grant=JSON.parse(file.data.toString());
  const view=readerSummary(dir,{isBootstrapAdmin:name=>firstAdmin(db,name)});
  if(!view?.renewable||grant?.version!==2||view.id!==grant.id||!unchanged(file))return null;
  return grant;
}
function decideReader(source,target,old,current,from,to,sameOwner){
  const prior=validReader(source,old,from);
  if(current){
    const granted=validReader(target,current,to);
    requireOk(granted&&granted.hash===prior?.hash,'reader_conflict');
    return 'existing_reader';
  }
  // A prior production revocation must not be undone by this migration.
  if(sameOwner&&prior&&firstAdmin(to,prior.issuer)&&
    !to.prepare("SELECT 1 FROM audit WHERE action GLOB 'vk-reader:*' AND result='ok' LIMIT 1").get())
    return 'migrated';
  return 'pair_required';
}
function copyJournal(from,to,binding){
  for(const db of [from,to]){
    requireOk(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='trigger' AND tbl_name IN ('vk_commands','vk_managed')").get(),
      'journal_conflict');
  }
  requireOk(!to.prepare('SELECT 1 FROM vk_commands LIMIT 1').get()&&
    !to.prepare('SELECT 1 FROM vk_managed LIMIT 1').get(),'journal_conflict');
  const accounts=from.prepare('SELECT DISTINCT account FROM vk_commands LIMIT 2').all();
  requireOk(accounts.length===1&&/^[1-9]\d*$/.test(accounts[0].account)&&
    sha('tomediya/vk/v1/'+accounts[0].account)===binding,'account_mismatch');
  requireOk(!from.prepare("SELECT 1 FROM vk_commands WHERE state NOT IN ('verified','accepted','rejected') LIMIT 1").get(),
    'unfinished_commands');
  requireOk(!from.prepare(`SELECT 1 FROM vk_managed m LEFT JOIN vk_commands c
    ON m.account=c.account AND m.command=c.id AND c.state='verified' WHERE c.id IS NULL LIMIT 1`).get(),
    'journal_conflict');
  const counts={};
  for(const [table,cols,key] of [
    ['vk_commands','id,account,actor,at,operation,proof,state,receipt','commands'],
    ['vk_managed','account,kind,object_id,command','managed']
  ]){
    const fields=cols.split(',');
    const insert=to.prepare(`INSERT INTO ${table}(${cols}) VALUES(${fields.map(()=>'?')})`);
    const rows=from.prepare(`SELECT ${cols} FROM ${table}`);
    rows.setReadBigInts(true);
    counts[key]=0;
    for(const row of rows.iterate()){
      if(key==='commands')requireOk(/^[a-f0-9]{32}$/.test(row.id)&&/^[a-f0-9]{64}$/.test(row.proof),'journal_conflict');
      requireOk(insert.run(...fields.map(k=>row[k])).changes===1,'journal_conflict');
      counts[key]++;
    }
    requireOk(counts[key]===to.prepare(`SELECT count(*) n FROM ${table}`).get().n,'journal_conflict');
  }
  return counts;
}

// Keep both publishers out of sharedGrant until the journal is durable.
function createFile(path,bytes,created){
  const fd=openSync(path,'wx',0o600);
  try{
    created.push({path,st:fstatSync(fd)});
    writeFileSync(fd,bytes);
    fsyncSync(fd);
  }finally{closeSync(fd);}
}
function removeOwn({path,st}){
  requireOk(same(st,info(path)));
  unlinkSync(path);
}
export function migrate({source,target,sameOwner=false,binding=accountBinding}){
  const locks=[],created=[],moved=[];
  const backup=join(source,'.vk-migrated');
  let from,to,backedUp=false,committing=false,committed=false,report;
  try{
    const src=directory(source),dst=directory(target);
    requireOk(!same(src,dst)&&!info(backup)&&!info(join(target,credentials))&&!info(join(target,token)),'target_conflict');
    for(const dir of [source,target]){
      const path=join(dir,token+'.lock');
      requireOk(!info(path),'oauth_busy');
      createFile(path,'',locks);
      syncDir(dir);
    }
    const config=privateFile(source,credentials),cache=privateFile(source,token);
    validateCredentials(config,cache);
    from=new DatabaseSync(join(source,'access.sqlite'),{readOnly:true});
    to=new DatabaseSync(join(target,'access.sqlite'));
    for(const db of [from,to])db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000');
    from.exec('BEGIN');
    to.exec('PRAGMA synchronous=FULL; BEGIN IMMEDIATE');
    const old=privateFile(source,reader),current=privateFile(target,reader);
    const status=decideReader(source,target,old,current,from,to,sameOwner);
    report={status,...copyJournal(from,to,binding)};

    mkdirSync(backup,{mode:0o700});
    backedUp=true;
    for(const file of [config,cache,old].filter(Boolean)){
      requireOk(unchanged(file));
      const saved=join(backup,file.name);
      renameSync(file.path,saved);
      moved.push({...file,saved});
    }
    syncDir(backup);
    syncDir(source);
    for(const file of [cache,config,...(status==='migrated'?[old]:[])]){
      const path=join(target,file.name);
      createFile(path,file.data,created);
      requireOk(privateFile(target,file.name).data.equals(file.data));
    }
    if(status==='existing_reader')requireOk(unchanged(current),'reader_conflict');
    if(status==='pair_required')requireOk(!info(join(target,reader)),'reader_conflict');
    else requireOk(validReader(target,privateFile(target,reader),to),'reader_conflict');
    syncDir(target);
    committing=true;
    to.exec('COMMIT');
    committed=true;
  }catch(error){
    try{
      if(committing&&!to.isTransaction)throw Error();
      for(const file of created.reverse())removeOwn(file);
      if(created.length)syncDir(target);
      if(to?.isTransaction)to.exec('ROLLBACK');
      for(const file of moved.reverse()){
        requireOk(same(info(file.saved),file.st));
        linkSync(file.saved,file.path); // Fails rather than overwriting a concurrent change.
        unlinkSync(file.saved);
      }
      if(backedUp){rmdirSync(backup);syncDir(source);}
      report={status:error instanceof Refused?error.message:'migration_failed'};
    }catch{report={status:'recovery_required'};}
  }finally{
    for(const db of [from,to]){
      try{db?.close();}catch{report={status:'recovery_required'};}
    }
    if(report?.status!=='recovery_required'){
      try{
        for(const lock of locks)removeOwn(lock);
        if(locks.length)syncDir(source);
        if(locks.length===2)syncDir(target);
      }catch{report={status:'recovery_required'};}
    }
  }
  return report.status==='recovery_required'?{code:2,report}:{code:committed?0:1,report};
}

if(import.meta.main){
  process.umask(0o077);
  const args=process.argv.slice(2);
  const valid=args[0]==='--apply'&&(args.length===1||args.length===2&&args[1]==='--same-owner');
  const isolated=Object.values(networkInterfaces()).flat().every(link=>link.internal);
  const {code,report}=valid&&isolated&&process.geteuid()===1000
    ?migrate({source:'/source',target:'/target',sameOwner:args.length===2})
    :{code:1,report:{status:'invalid_invocation'}};
  process.stdout.write(JSON.stringify(report)+'\n');
  process.exitCode=code;
}
