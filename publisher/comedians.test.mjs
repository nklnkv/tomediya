import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {PNG} from 'pngjs';

test('Каталог импортирует PNG один раз, сохраняет алиасы, защищает правки и архив',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'tomediya-comics-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  process.env.TOMEDIYA_DATA_DIR=dir;
  const {schedulePath,portraitDirectory}=await import('../card-data-paths.mjs');
  const {initializeComedians,listProfiles,listComedians,readComedian,saveProfile}=await import('./comedians.mjs');
  await mkdir(join(dir,'.publisher'));
  new DatabaseSync(schedulePath()).close();
  await mkdir(portraitDirectory(),{recursive:true});
  const image=new PNG({width:1,height:1});
  image.data.fill(255);
  const old=PNG.sync.write(image);
  image.data[0]=0;
  const replacement=PNG.sync.write(image);
  const bytes=replacement.toString('base64');
  for(const name of ['Толя','Tolya','WWW'])await writeFile(join(portraitDirectory(),name+'.png'),old);
  await initializeComedians();
  const original=listProfiles().find(p=>p.name==='Толя');
  assert.equal(new Set(listProfiles().map(p=>p.alias)).size,3);
  assert.match(original.alias,/^tolya(-2)?$/);
  for(const alias of ['www','stage','-bad','test.abc','а','a'.repeat(64),'tolya']){
    await assert.rejects(saveProfile({name:'Новый',alias,bytes}),/алиас|Алиас|длину/);
  }
  await assert.rejects(saveProfile({...original,telegram:'https://t.me.evil.org/test',bytes}),/Telegram/);
  await assert.rejects(saveProfile({...original,youtube:'javascript:alert(1)'}),/YouTube/);
  assert.deepEqual(await readComedian(original.name),old);
  const updated=await saveProfile({...original,name:'Анатолий',alias:'Tolya-Show',description:'Стендап\nи импровизация',
    youtube:'youtube.com/@tolya',telegram:'@tolya',bytes});
  assert.equal(updated.alias,'tolya-show');
  assert.equal(updated.youtube,'https://youtube.com/@tolya');
  assert.equal(updated.telegram,'https://t.me/tolya');
  await assert.rejects(saveProfile(original),/изменился/);
  const archived=await saveProfile({...updated,archived:true});
  await initializeComedians();
  assert.equal(listProfiles().length,3);
  assert.deepEqual(listProfiles().find(p=>p.id===original.id),archived);
  assert.ok(!listComedians().includes(updated.name));
  assert.deepEqual(await readComedian(updated.name),replacement);
  assert.deepEqual(await readComedian(original.name),replacement);
  await assert.rejects(saveProfile({name:'Второй',alias:updated.alias,bytes}),/занят/);
  await assert.rejects(saveProfile({name:'анатолий',bytes}),/имя/);
  await saveProfile({...archived,archived:false});
  assert.ok(listComedians().includes(updated.name));
});
