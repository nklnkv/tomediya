import {backup,DatabaseSync} from 'node:sqlite';
import {constants,createReadStream,createWriteStream,existsSync,lstatSync,mkdirSync,mkdtempSync,readdirSync,realpathSync,renameSync,rmSync} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {join,dirname,sep} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {scheduleFile} from './schedule-db.mjs';
import {portraitDirectory} from '../card-data-paths.mjs';

// Keep the full catalog, including hidden files. Refuse links and special files
// instead of reading outside the mounted directory or archiving a partial set.
async function copyPortraits(source,target){
  const before=lstatSync(source,{bigint:true});
  if(before.isDirectory()){
    mkdirSync(target,{mode:0o700});
    for(const entry of readdirSync(source)){
      await copyPortraits(join(source,entry),join(target,entry));
    }
  }else if(before.isFile()){
    const original=createHash('sha256'),copy=createHash('sha256');
    const input=createReadStream(source,{flags:constants.O_RDONLY|constants.O_NOFOLLOW});
    input.on('data',chunk=>original.update(chunk));
    await pipeline(input,createWriteStream(target,{flags:'wx',mode:0o600}));
    for await(const chunk of createReadStream(target))copy.update(chunk);
    if(!original.digest().equals(copy.digest()))throw Error('Не удалось проверить копию портрета.');
  }else throw Error('В каталоге портретов есть ссылка или специальный файл.');
  const after=lstatSync(source,{bigint:true});
  if(before.ino!==after.ino||before.ctimeNs!==after.ctimeNs)throw Error('Каталог портретов изменился во время копирования.');
}

// Run before the first profile migration, while the publisher cannot accept writes.
export async function backupBeforeProfiles(file=scheduleFile,portraits=portraitDirectory()){
  const db=new DatabaseSync(file,{readOnly:true});
  let temp;
  try{
    db.exec('BEGIN');
    const migrated=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='comedian_profiles'").get();
    const folder=join(dirname(file),'backups');
    mkdirSync(folder,{recursive:true,mode:0o700});
    if(!lstatSync(folder).isDirectory()||!lstatSync(portraits).isDirectory()||
       (realpathSync(folder)+sep).startsWith(realpathSync(portraits)+sep)){
      throw Error('Проверьте каталоги портретов и резервных копий.');
    }
    // A database copied from an existing installation may already have the table
    // but no local backup. Only skip if this installation has a complete snapshot.
    if(migrated && readdirSync(folder,{withFileTypes:true}).some(entry=>
      entry.isDirectory() && entry.name.startsWith('before-profiles-') &&
      existsSync(join(folder,entry.name,'schedule.sqlite')) && existsSync(join(folder,entry.name,'comedians'))
    ))return;
    temp=mkdtempSync(join(folder,'.before-profiles-'));
    const snapshot=join(temp,'schedule.sqlite');
    await backup(db,snapshot);
    const copy=new DatabaseSync(snapshot);
    try{
      if(copy.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('Копия SQLite повреждена.');
      copy.prepare('SELECT 1 FROM sessions LIMIT 1').get();
    }finally{copy.close();}
    await copyPortraits(portraits,join(temp,'comedians'));
    const target=join(folder,'before-profiles-'+randomUUID());
    renameSync(temp,target);
    temp=undefined;
    return target;
  }finally{
    db.close();
    if(temp)rmSync(temp,{recursive:true,force:true});
  }
}

export function backupSchedule(file=scheduleFile){
  const folder=join(dirname(file),'backups');
  mkdirSync(folder,{recursive:true});
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tomsk'}).format(new Date());
  const target=join(folder,'schedule-'+day+'.sqlite');
  if(existsSync(target))return;
  const temp=target+'.'+randomUUID()+'.tmp';
  const db=new DatabaseSync(file,{readOnly:true});
  try{db.prepare('VACUUM INTO ?').run(temp);renameSync(temp,target);}
  finally{db.close();rmSync(temp,{force:true});}
}
