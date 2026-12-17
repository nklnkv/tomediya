import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync,statSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {backupBeforeProfiles} from './schedule-backup.mjs';

function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'tomediya-backup-'));
  const file=join(dir,'schedule.sqlite'),portraits=join(dir,'comedians'),folder=join(dir,'backups');
  const db=new DatabaseSync(file);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  db.exec("PRAGMA journal_mode=WAL;CREATE TABLE sessions (name TEXT);INSERT INTO sessions VALUES ('Стендап')");
  mkdirSync(portraits);
  writeFileSync(join(portraits,'Толя.png'),Buffer.alloc(200000,123));
  return {db,file,portraits,folder};
}

test('до миграции сохраняются согласованный снимок SQLite с WAL и все портреты',async t=>{
  const {db,file,portraits,folder}=fixture(t);
  mkdirSync(join(portraits,'.hidden'));
  writeFileSync(join(portraits,'.hidden','other.webp'),'test');
  const first=await backupBeforeProfiles(file,portraits);
  assert.ok(first.startsWith(join(folder,'before-profiles-')));
  if(process.platform!=='win32')assert.equal(statSync(first).mode & 0o077,0);
  assert.deepEqual(readdirSync(first).sort(),['comedians','schedule.sqlite']);
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='comedian_profiles'").get().n,0);
  db.exec("UPDATE sessions SET name='Изменено'");
  writeFileSync(join(portraits,'Толя.png'),'new');
  const second=await backupBeforeProfiles(file,portraits);
  assert.notEqual(second,first);
  const copy=new DatabaseSync(join(first,'schedule.sqlite'),{readOnly:true});
  try{
    assert.equal(copy.prepare('SELECT name FROM sessions').get().name,'Стендап');
    assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  }finally{copy.close();}
  assert.deepEqual(readFileSync(join(first,'comedians','Толя.png')),Buffer.alloc(200000,123));
  assert.equal(readFileSync(join(first,'comedians','.hidden','other.webp'),'utf8'),'test');
  assert.equal(readFileSync(join(second,'comedians','Толя.png'),'utf8'),'new');
  db.exec('CREATE TABLE comedian_profiles (name TEXT)');
  assert.equal(await backupBeforeProfiles(file,portraits),undefined);
  assert.equal(readdirSync(folder).length,2);
});

test('ошибка каталога не оставляет частичной копии и не меняет предыдущую',async t=>{
  const {file,portraits,folder}=fixture(t);
  const saved=await backupBeforeProfiles(file,portraits);
  const existing=readdirSync(folder);
  await assert.rejects(backupBeforeProfiles(file,join(portraits,'missing')),{code:'ENOENT'});
  if(process.platform!=='win32'){
    symlinkSync(file,join(portraits,'link'));
    await assert.rejects(backupBeforeProfiles(file,portraits),/ссылка/);
  }
  assert.deepEqual(readdirSync(folder),existing);
  assert.deepEqual(readFileSync(join(saved,'comedians','Толя.png')),Buffer.alloc(200000,123));
});

test('повреждённая схема расписания останавливает перенос до публикации копии',async t=>{
  const {db,file,portraits,folder}=fixture(t);
  db.exec('DROP TABLE sessions');
  await assert.rejects(backupBeforeProfiles(file,portraits),/sessions/);
  assert.deepEqual(readdirSync(folder),[]);
});

test('перенесённая база с профилями получает одну локальную копию при первом запуске',async t=>{
  const {db,file,portraits,folder}=fixture(t);
  db.exec('CREATE TABLE comedian_profiles (name TEXT)');
  const snapshot=await backupBeforeProfiles(file,portraits);
  assert.deepEqual(readdirSync(snapshot).sort(),['comedians','schedule.sqlite']);
  assert.equal(await backupBeforeProfiles(file,portraits),undefined);
  assert.equal(readdirSync(folder).length,1);
});
