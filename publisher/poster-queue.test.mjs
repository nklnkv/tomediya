import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openPosterQueue} from './poster-queue.mjs';
import {finishPosterJob} from './render-posters.mjs';
import {ProviderError} from './image-providers.mjs';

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
    render:async(_b,html,size,_scale,{photo})=>{
      assert.deepEqual(size,[1080,1920]);
      assert.equal(html,'<img src="photo.png">');
      assert.equal(photo.toString(),'photo.png');
      captures++;return Buffer.from('story');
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
  assert.match(queue.statuses()[0].error,/перезапустилась.*provod\.ai/);
  await assert.rejects(queue.start({...job,title:job.name}),/Подтвердите/);
});

test('после перезапуска видны сервис и ошибка, смена сервиса тоже требует подтверждения повтора',async t=>{
  const {job,options}=await fixture(t);
  await rm(join(options.directory,'fixture.json'));
  options.prepare=async (input,id)=>({...job,id,photoProvider:input.photoProvider,photoOnly:true,streamExport:true});
  const submissions=[];
  options.photo=async (_names,task,_refresh,hooks)=>{
    await hooks.submitting();
    submissions.push(task.photoProvider);
    throw new ProviderError('HTTP 504. ID запроса — req-123.');
  };
  const queue=await openPosterQueue(options);
  const input={title:job.name,date:job.date,time:job.time,photoOnly:true,photoProvider:'aitunnel'};
  await assert.rejects(queue.start(input),/HTTP 504.*req-123.*списания.*AITUNNEL/);
  const restored=await openPosterQueue(options);
  await restored.recover();
  const [failed]=restored.statuses();
  assert.equal(failed.phase,'uncertain');
  assert.equal(failed.photoProvider,'aitunnel');
  assert.match(failed.error,/HTTP 504.*req-123.*AITUNNEL/);
  await assert.rejects(restored.start(input),/Подтвердите/);
  const retry={...input,photoProvider:'provod'};
  await assert.rejects(restored.start({...retry,confirmUncertain:['wrong-id']}),/Подтвердите/);
  assert.deepEqual(submissions,['aitunnel']);
  await assert.rejects(restored.start({...retry,confirmUncertain:[failed.id]}),/HTTP 504.*provod\.ai/);
  assert.deepEqual(submissions,['aitunnel','provod']);
  assert.deepEqual(restored.statuses().map(j=>j.photoProvider),['provod']);
});
