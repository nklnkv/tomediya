import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openPosterQueue} from './poster-queue.mjs';
import {finishPosterJob} from './render-posters.mjs';
import {ProvodError} from './provod.mjs';

async function fixture(t){
  const output=await mkdtemp(join(tmpdir(),'tomediya-recovery-'));
  t.after(()=>rm(output,{recursive:true,force:true}));
  const directory=join(output,'jobs');
  await mkdir(directory);
  const job={id:'fixture',name:'Лучший стендап',date:'05.12.2026',time:'22:00',scope:'session',
    formats:['qtickets','post','story'],dimensions:{story:[1080,1920]},needsPhoto:true,toDrive:true,phase:'submitted'};
  const stage=join(output,'.job-'+job.id);
  await mkdir(stage);
  await writeFile(join(directory,'fixture.json'),JSON.stringify(job));
  const options={directory,output,photo:()=>assert.fail('Повторная генерация фото')};
  return {job,stage,options};
}

test('перезапуск завершает только недостающую сторис, затем отдельно повторяет выгрузку',async t=>{
  const {job,stage,options}=await fixture(t);
  for(const name of ['photo.png','qtickets.png','post.png'])await writeFile(join(stage,name),name);
  await writeFile(join(stage,'story.html'),'<img src="photo.png">');
  let captures=0,uploads=0;
  options.finish=(j,p)=>finishPosterJob(j,p,{root:options.output,launch:async()=>({close:async()=>{}}),
    render:async(_b,html,size)=>{
      assert.deepEqual(size,[1080,1920]);assert.match(html,/data:image\/png;base64,/);captures++;return Buffer.from('story');
    }});
  options.upload=async()=>{if(++uploads===1)throw Error('timeout');return {driveUrl:'folder'};};
  const first=await openPosterQueue(options);
  await Promise.all([first.recover(),first.recover()]);
  assert.equal(first.statuses()[0].phase,'upload');
  assert.equal(await readFile(join(options.output,job.id,'post.png'),'utf8'),'post.png');
  const second=await openPosterQueue(options);
  await second.recover();await second.recover();
  assert.equal(second.statuses()[0].phase,'done');
  assert.equal(captures,1);assert.equal(uploads,2);
});

test('после отправки без сохранённого фото требуется явное подтверждение',async t=>{
  const {job,options}=await fixture(t);
  const queue=await openPosterQueue(options);
  await queue.recover();await queue.recover();
  assert.equal(queue.statuses()[0].phase,'uncertain');
  assert.match(queue.statuses()[0].error,/перезапустилась/);
  await assert.rejects(queue.start({...job,title:job.name}),/Подтвердите/);
});

test('при сбое обработки фото видна причина, повтор без подтверждения запрещён',async t=>{
  const {job,options}=await fixture(t);
  await rm(join(options.directory,'fixture.json'));
  options.prepare=async (input,id)=>({...job,id,photoOnly:true,streamExport:true});
  let submissions=0;
  options.photo=async (_names,_job,_refresh,hooks)=>{
    await hooks.submitting();
    submissions++;
    throw new ProvodError('provod.ai · HTTP 504. ID запроса — req-123.');
  };
  const queue=await openPosterQueue(options);
  const input={title:job.name,date:job.date,time:job.time,photoOnly:true};
  await assert.rejects(queue.start(input),/HTTP 504.*req-123.*списания/);
  const restored=await openPosterQueue(options);
  await restored.recover();
  assert.equal(restored.statuses()[0].phase,'uncertain');
  assert.match(restored.statuses()[0].error,/HTTP 504.*req-123/);
  await assert.rejects(restored.start(input),/Подтвердите/);
  assert.equal(submissions,1);
});
