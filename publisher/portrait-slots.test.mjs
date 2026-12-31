import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import sharp from 'sharp';
import {portraitSlots,posterParticipants} from '../sheet-values.mjs';

const dir=await mkdtemp(join(tmpdir(),'tomediya-portraits-'));
after(()=>rm(dir,{recursive:true,force:true}));
process.env.TOMEDIYA_DATA_DIR=dir;
process.env.SCHEDULE_DB=join(dir,'schedule.sqlite');
process.env.POSTER_TEMPLATE_DIR=join(dir,'templates');
const {contactSheet}=await import('./photo-source.mjs');
const {importSchedule}=await import('./schedule-db.mjs');
const {saveTemplate}=await import('./template-library.mjs');
const {validateHtml}=await import('./html-posters.mjs');
const {preparePosterJob}=await import('./render-posters.mjs');
const {previewMarkup,livePoster,templatePortraits}=await import('./live-posters.mjs');
const {editPortraitSheet,rememberPhoto}=await import('./poster-photo.mjs');
const names=['Алёна','Борис','Вера','Григорий','Дмитрий','Евгений'];
const template='большая жирная викторина';
const layout=count=>'<main><h1 data-field="name">Игра</h1>'+Array.from({length:count},(_,i)=>
  '<div data-portrait-slot="'+(i+1)+'"><img src="{{PHOTO}}"></div>').join('')+'</main>';

test('при импорте шести портретов проверяются номера слотов и наличие сменного фото в каждом',()=>{
  validateHtml(layout(4));
  validateHtml(layout(6));
  for(const html of [layout(5),layout(7),layout(6).replace('slot="5"','slot="6"'),
    layout(6).replace('<img src="{{PHOTO}}">',''),layout(6).replace('<main>','<main data-photo-composition="group-four">')])
    assert.throws(()=>validateHtml(html),/шести портретов/);
});

test('порядок портретов соответствует сетке плагина 2 × 2 и 3 × 2',async()=>{
  const colors=[[255,0,0],[0,255,0],[0,0,255],[255,255,0],[0,255,255],[255,0,255]];
  for(const count of [4,6]){
    const participants=names.slice(0,count);
    assert.equal(portraitSlots(layout(count)),count);
    const photo=await contactSheet(participants,name=>{
      const [r,g,b]=colors[names.indexOf(name)];
      return sharp({create:{width:12,height:12,channels:3,background:{r,g,b}}}).png().toBuffer();
    },12);
    const {width,height}=await sharp(photo).metadata();
    assert.deepEqual([width,height],[12*count/2,24]);
    const pixels=await sharp(photo).resize(count/2,2,{kernel:'nearest'}).removeAlpha().raw().toBuffer();
    assert.deepEqual(pixels,Buffer.from(colors.slice(0,count).flat()));
  }
  assert.equal(portraitSlots('data-photo-composition="group-four"'),4);
  assert.equal(portraitSlots('<img src="{{PHOTO}}">'),undefined);
  assert.deepEqual(posterParticipants(names.slice(0,3),'стендап'),names.slice(0,3));
  assert.deepEqual(posterParticipants(names.slice(0,3),'сольный концерт'),[names[0]]);
  assert.deepEqual(posterParticipants(names,'стендап'),[names[0]]);
  for(const key of ['лучший','Лучший стендап'])
    assert.deepEqual(posterParticipants(names.slice(0,2),key),names.slice(0,2));
  assert.deepEqual(posterParticipants(names.slice(0,2),'сольный концерт'),[names[0]]);
  assert.deepEqual(posterParticipants(names.slice(0,2),'другое шоу'),[names[0]]);
});

test('если шестой исходник недоступен, ни один портрет не отправляется на платную обработку',async()=>{
  const processed=[];
  const photo=await sharp({create:{width:12,height:12,channels:3,background:'#345678'}}).png().toBuffer();
  const edit=name=>{processed.push(name);return photo;};
  await assert.rejects(editPortraitSheet(names,name=>{
    if(name===names[5])throw Error('Нет портрета');
    return name;
  },edit),/Нет портрета/);
  assert.deepEqual(processed,[]);
  const sheet=await editPortraitSheet(names,name=>name,edit);
  assert.deepEqual(processed,names);
  const {width,height}=await sharp(sheet).metadata();
  assert.deepEqual([width,height],[3072,2048]);
});

test('для БЖВ нужны шесть разных участников. Фотографии из каталога не попадают в экспорт',async()=>{
  const html=layout(6).replace(/slot="(\d)"><img/g,(_,slot)=>{
    const i=Number(slot)-1;
    return `slot="${slot}"><img style="width: 300%; height: 200%; left: ${-100*(i%3)}%; top: ${i<3?0:-100}%;"`;
  });
  const save=(story,mode)=>saveTemplate({mode,type:template,variant:'Основной',engine:'html',files:{post:html,qtickets:html,story}});
  await save(html,'new');
  const headers=['Название','Дата','Начало','Схема','Первый ряд, ₽','Второй ряд, ₽','Бар, ₽','Место в зале, ₽',
    'Описание','Афиша — ссылка','Площадка','Адрес','Страница продаж','Уточнения','Город','Возраст','Валюта',
    'Получатель платежей','Передача по шлюзу','Количество билетов','Сервисный сбор','Шаблон афиши','Короткий текст для афиши',
    'Ссылка Qtickets','ID мероприятия Qtickets','ID сеанса Qtickets',...Array.from({length:8},(_,i)=>'Участник '+(i+1))];
  const lineups=[names.slice(0,5),[...names.slice(0,5),'алена'],names,[...names,'Жанна']];
  const input=i=>({row:i+2,scope:'session',title:'Игра',date:'01.01.2035',time:(16+i)+':00',template,format:'post',exportOnly:true});
  importSchedule([headers,...lineups.map((lineup,i)=>{
    const {title,date,time}=input(i);
    const values={'Название':title,'Дата':date,'Начало':time,'Шаблон афиши':template};
    lineup.forEach((name,j)=>{values['Участник '+(j+1)]=name;});
    return headers.map(key=>values[key]||'');
  })]);
  for(const i of [0,1,3])await assert.rejects(preparePosterJob(input(i),'id'),/шесть разных комиков/);
  const job=await preparePosterJob(input(2),'id');
  assert.deepEqual(job.participants,names);
  assert.equal(job.groupPhoto,false);
  const {photo:sample,html:sampleHtml}=await templatePortraits(template,html);
  assert.equal(sampleHtml,html);
  assert.match(sample,/^data:image\/webp;base64,/);
  const {width,height}=await sharp(Buffer.from(sample.split(',')[1],'base64')).metadata();
  assert.equal(width/height,3/2);
  assert.match((await previewMarkup(input(2))).html,/Фото ещё не подготовлено/);
  await assert.rejects(livePoster(input(2),true),/требуется фото/);
  const photo=await sharp({create:{width:30,height:20,channels:3,background:'#345678'}}).png().toBuffer();
  await rememberPhoto(names,job,photo);
  const catalog=await templatePortraits(template,html);
  assert.match(catalog.photo,/^data:image\/webp;base64,/);
  const preview=await previewMarkup(input(2));
  assert.ok(preview.photo);
  for(const rendered of [catalog.html,preview.html]){
    assert.equal(rendered.match(/width:750%;height:500%/g)?.length,6);
    assert.match(rendered,/left:-75%;top:-75%/);
    assert.match(rendered,/left:-575%;top:-325%/);
  }
  assert.equal((await previewMarkup(input(0))).photo,undefined);
  await save(layout(4),'replace');
  await assert.rejects(preparePosterJob(input(2),'id'),/разное число портретов/);
});
