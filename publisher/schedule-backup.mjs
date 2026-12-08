import {DatabaseSync} from 'node:sqlite';
import {existsSync,mkdirSync,renameSync,rmSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {scheduleFile} from './schedule-db.mjs';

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
