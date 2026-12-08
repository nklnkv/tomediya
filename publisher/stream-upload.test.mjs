import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openPosterQueue} from './poster-queue.mjs';

test('выгрузка нового комплекта передаёт форматы без локального архива',async t=>{
  const root=await mkdtemp(join(tmpdir(),'tomediya-stream-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  let uploads=0;
  const queue=await openPosterQueue({directory:join(root,'jobs'),output:join(root,'posters'),
    driveConnected:async()=>true,
    prepare:async(input,id)=>({...input,id,name:input.title,streamExport:true,formats:['post','story'],needsPhoto:false}),
    finish:()=>assert.fail('Запись локального комплекта'),
    upload:async(id,job)=>{assert.equal(id,job.id);uploads++;return {driveUrl:'folder'};}});
  const result=await queue.start({title:'Шоу',scope:'session',date:'01.01.2035',time:'19:00',exportOnly:true});
  assert.equal(result.driveUrl,'folder');assert.equal(uploads,1);assert.deepEqual(await readdir(root),['jobs']);
});
