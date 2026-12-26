import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {installBundledTemplates} from './install.mjs';
import {customSet,listTemplates,listTemplatesWithPhotoFormats,manageTemplate} from '../template-library.mjs';
import {posterDocument} from '../render-posters.mjs';
import {bindHtml} from '../../web-template.mjs';

const name='большая жирная викторина';
async function temporaryCatalog(t){
  const dir=await mkdtemp(join(tmpdir(),'tomediya-bzhv-'));
  const previous=process.env.POSTER_TEMPLATE_DIR;
  process.env.POSTER_TEMPLATE_DIR=dir;
  t.after(async()=>{
    if(previous===undefined)delete process.env.POSTER_TEMPLATE_DIR;
    else process.env.POSTER_TEMPLATE_DIR=previous;
    await rm(dir,{recursive:true,force:true});
  });
}

test('БЖВ добавляется как новый комплект из семи форматов со сменным текстом и шестью портретами',async t=>{
  await temporaryCatalog(t);
  const archive=await readFile(new URL('bzhv.zip',import.meta.url),'base64');
  const report=await manageTemplate({name,action:'bundle',archive});
  assert.equal(report.revision,'new');
  assert.ok(report.plan.every(v=>!v.replace));
  assert.deepEqual(report.plan.map(v=>v.key).sort(),['banner','important','opengraph','post','qtickets','site','story']);
  await installBundledTemplates();
  const entries=await listTemplatesWithPhotoFormats();
  const entry=entries.find(e=>e.key===name);
  assert.deepEqual(entry.photoFormats,['qtickets','post','story']);
  assert.equal(entry.portraitSlots,6);
  assert.equal(entry.groupPhoto,false);
  assert.ok(entry.hasBanner&&entry.hasOpenGraph);
  const set=await customSet(name);
  const {web}=set;
  for(const format of ['qtickets','post','story','site','banner','opengraph']){
    const html=set[format]??web[format].html;
    const slots=Array.from(html.matchAll(/data-portrait-slot="(\d+)"/g),m=>Number(m[1]));
    assert.deepEqual(slots.sort(),[1,2,3,4,5,6],format);
    assert.equal(html.match(/\{\{PHOTO\}\}/g)?.length,6,format);
  }
  assert.ok(web.site.siteFlow);
  assert.match(web.site.html,/data-flow-role="button"/);
  for(const state of ['default','hover','pressed'])assert.ok(web.site.html.includes(`data-button-state="${state}"`),state);
  assert.ok(web.important.iconOnly);
  assert.deepEqual(web.important.canvas,[140,140]);
  assert.ok(!web.important.html.includes('{{PHOTO}}'));
  const event={name:'Зимняя викторина',caption:'Игра для команд',date:'05.01.2027',time:'19:45',
    participants:['Первый','Второй','Третий','Четвёртый','Пятый','Шестой']};
  for(const format of ['site','opengraph']){
    const html=bindHtml(web[format].html,{...event,description:event.caption});
    assert.ok(html.includes(event.name)&&html.includes(event.caption),format);
    assert.equal(html.includes(event.time),format==='site',format);
  }
  for(const format of ['qtickets','post','story']){
    const {html,participants}=await posterDocument(event,name,format);
    assert.deepEqual(participants,event.participants,format);
    assert.ok(html.includes(event.name)&&html.includes(event.caption),format);
    assert.equal(html.includes('5 января'),format!=='qtickets',format);
    assert.equal(html.includes(event.time),format!=='qtickets',format);
  }
  await manageTemplate({key:name,action:'delete'});
  await installBundledTemplates();
  assert.deepEqual(await listTemplatesWithPhotoFormats(),entries.filter(e=>e.key!==name));
});

test('установка БЖВ сохраняет ранее добавленный редактором шаблон',async t=>{
  await temporaryCatalog(t);
  const key='Большая  жирная викторина';
  await manageTemplate({name:key,action:'create',format:'post',html:'<main><h1 data-field="name">Своя версия</h1></main>'});
  const before=(await listTemplates()).find(e=>e.key===key);
  const original=await customSet(key);
  await installBundledTemplates();
  assert.deepEqual((await listTemplates()).filter(e=>[name,key].includes(e.key)),[before]);
  assert.deepEqual(await customSet(key),original);
});
