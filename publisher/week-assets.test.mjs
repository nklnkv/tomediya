import test from 'node:test';
import assert from 'node:assert/strict';
import {unzipSync} from 'fflate';
import {weekAssets} from './week-assets.mjs';

const monday=Date.UTC(2026,11,14);
const session=(date,row=2)=>({date,row,time:'20:00',name:'Пенный стендап'});

test('недельный архив начинается с анонсов и сохраняет PNG сеансов и объединённых сольников',async()=>{
  const solo={...session('16.12.2026'),name:'Комик',template:'Сольный концерт'};
  const rows=[session('21.12.2026',6),session('20.12.2026',4),{...solo,row:3,time:'22:00'},solo,session('13.12.2026',5)];
  const labels=[];
  let closed=0;
  const browser={close:async()=>{closed++;}};
  const {filename,bytes}=await weekAssets(monday,rows,{
    launch:async()=>browser,
    renderAnnouncement:async(label,b)=>{
      assert.equal(b,browser);
      labels.push(label);
      return {post:Buffer.from('video-post'),story:Buffer.from('video-story')};
    },
    render:async(row,{format},exportPng,b)=>{
      assert.equal(b,browser);
      assert.equal(exportPng,true);
      return Buffer.from(format+'-'+row.row);
    }
  });
  assert.equal(closed,1);
  assert.deepEqual(labels,['16 — 20 декабря']);
  assert.equal(filename,'tmd_assets_1412-2012.zip');
  const files=unzipSync(bytes);
  assert.deepEqual(Object.keys(files).slice(0,2).sort(),['posts/00_Анонс.mp4','stories/00_Анонс.mp4']);
  assert.deepEqual(Object.fromEntries(Object.entries(files).map(([k,v])=>[k,Buffer.from(v).toString()])),{
    'posts/00_Анонс.mp4':'video-post',
    'stories/00_Анонс.mp4':'video-story',
    'posts/2026-12-16_20-00_22-00_Комик_2.png':'post-2',
    'stories/2026-12-16_20-00_22-00_Комик_2.png':'story-2',
    'posts/2026-12-20_20-00_Пенный стендап_4.png':'post-4',
    'stories/2026-12-20_20-00_Пенный стендап_4.png':'story-4',
  });
});

test('даты анонса учитывают смену месяца, года и несколько сеансов в один день',async()=>{
  for(const [week,first,last,expected] of [
    [Date.UTC(2026,10,30),'30.11.2026','06.12.2026','30 ноября — 6 декабря'],
    [Date.UTC(2026,11,28),'30.12.2026','03.01.2027','30 декабря — 3 января'],
    [monday,'16.12.2026','16.12.2026','16 декабря'],
  ]){
    const labels=[];
    await weekAssets(week,[{...session(last,3),time:'22:00'},session(first)],{
      launch:async()=>({close:async()=>{}}),
      render:async()=>Buffer.from('png'),
      renderAnnouncement:async label=>{
        labels.push(label);
        return {post:Buffer.from('post'),story:Buffer.from('story')};
      },
    });
    assert.deepEqual(labels,[expected]);
  }
});

test('ошибка подготовки анонса прерывает выгрузку и закрывает браузер',async()=>{
  let closed=0;
  await assert.rejects(weekAssets(monday,[session('16.12.2026')],{
    launch:async()=>({close:async()=>{closed++;}}),
    render:async()=>Buffer.from('png'),
    renderAnnouncement:async()=>{throw Error('Ошибка видео');},
  }),/Ошибка видео/);
  assert.equal(closed,1);
});

test('некорректная или пустая неделя не запускает рендер',async()=>{
  const options={launch:()=>assert.fail('Запуск браузера')};
  await assert.rejects(weekAssets(Date.UTC(2026,11,15),[],options),/Выберите неделю/);
  await assert.rejects(weekAssets(monday,[session('21.12.2026')],options),/нет сеансов/);
});
