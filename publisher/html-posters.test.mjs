import test from 'node:test';
import assert from 'node:assert/strict';
import catalog from '../assets/poster-templates/catalog.json' with {type:'json'};
import {renderVariant} from './render-posters.mjs';
import {validateHtml} from './html-posters.mjs';
import {sizes} from './template-library.mjs';
import {sessionPosterRow,posterPhotoKeys,sessionPhotoKey} from '../sheet-values.mjs';

const event={name:'Только <старый> стендап',caption:'Первая строка\nВторая строка',time:'18:00',date:'03.12.2026'};
test('сольные афиши одного дня показывают все времена и используют общий снимок',async()=>{
  const first={...event,template:'Сольный концерт',row:2,participants:['Комик']};
  const second={...first,row:3,time:'20:00',participants:[]},anotherDay={...first,row:4,date:'04.12.2026'};
  const rows=[second,anotherDay,first,{...first,time:'18:00:00'},{...first,name:'Другой артист',time:'23:00'}];
  const posters=[first,second].map(r=>sessionPosterRow(r,rows));
  for(const poster of posters){
    assert.deepEqual(poster.posterTimes,['18:00','20:00']);
    assert.deepEqual(poster.participants,['Комик']);
    for(const format of ['post','story'])assert.match(await renderVariant(first.template,format,poster,null),/18:00 и 20:00/);
    assert.doesNotMatch(await renderVariant(first.template,'qtickets',poster,null),/18:00|20:00|3 декабря/);
  }
  const keys=posterPhotoKeys(posters[0],'комик');
  assert.deepEqual(keys,posterPhotoKeys(posters[1],'комик'));
  assert.ok(keys.includes(sessionPhotoKey(second,'комик')));
  assert.notEqual(keys[0],posterPhotoKeys(sessionPosterRow(anotherDay,rows),'комик')[0]);
  assert.equal(sessionPosterRow({...first,template:'Пенный стендап'},rows).posterTimes,undefined);
});
test('все три формата каждого типа используют HTML-заголовок и векторную графику',async()=>{
  for(const name of Object.keys(catalog)){
    for(const format of Object.keys(sizes)){
      const html=await renderVariant(name,format,event,null);
      assert.match(html,/<section class="headline"/);
      assert.match(html,/Только &lt;старый&gt; стендап/);
      assert.match(html,/<svg\s/);
      assert.doesNotMatch(html,/<text\b/);
      if(format==='qtickets')assert.doesNotMatch(html,/18:00/);
    }
  }
});
test('пользовательский HTML может наследовать переносы и наружную обводку',async()=>{
  const post='<main class="poster"><h1 data-field="name">Образец</h1></main>';
  validateHtml(post);
  const html=await renderVariant('пример','post',event,{engine:'html',post,textLayout:'лучший стендап'});
  assert.equal(html.split('Только &lt;старый&gt; стендап').length,2);
  assert.match(html,/id="title-outline"/);
  assert.doesNotMatch(html,/Образец/);
  assert.throws(()=>validateHtml('<script></script>'+post));
});

test('в макете Qtickets из ZIP удаляются поля расписания вместе с их плашками',async()=>{
  const qtickets='<main><h1 data-field="name">Имя</h1><div class="time-badge"><span data-field="date">Дата</span><div data-field="time">Время</div><div data-flow-role="stroke"></div></div></main>';
  const template={engine:'html',qtickets,bundleFormats:['qtickets']};
  for(const row of [undefined,event,{...event,posterTimes:['18:00','20:00']}]){
    const html=await renderVariant('пример','qtickets',row,template);
    assert.doesNotMatch(html.slice(html.indexOf('<body>')),/time-badge|data-field="(?:date|time)"|18:00|20:00/);
    assert.match(html,/data-field="name"/);
  }
});

test('парный Лучший стендап использует обеих участниц для всех афиш и не берёт портрет первой',async()=>{
  const {createHash}=await import('node:crypto');
  const {applyCardLibrary}=await import('../site-card-library.mjs');
  const {posterDocument}=await import('./render-posters.mjs');
  const pair={name:'Лучший стендап',template:'лучший',date:'23.01.2099',time:'22:00',participants:['Алина','Катя'],
    caption:'Три опытных комика\nЛучшие шутки'};
  const row=sessionPosterRow(pair,[pair]);
  assert.equal(row.caption,'Два опытных комика\nЛучшие шутки');
  assert.equal(sessionPosterRow({...pair,caption:'Своя подпись'},[]).caption,'Своя подпись');
  assert.equal(sessionPosterRow({...pair,participants:[...pair.participants,'Юра']},[]).caption,pair.caption);
  for(const format of ['qtickets','post','story']){
    const doc=await posterDocument(row,'лучший стендап',format);
    assert.deepEqual(doc.participants,pair.participants);
    assert.match(doc.html,/Два опытных комика/);
  }
  const image=key=>createHash('sha256').update(sessionPhotoKey(pair,key)).digest('hex')+'.png';
  const library={templates:new Map([['лучший','лучший стендап']]),portraits:['Алина.png'],photos:[image('алина')],
    values:[['ID мероприятия Qtickets','ID сеанса Qtickets','Название','Дата','Начало','Шаблон афиши','Короткий текст для афиши','Участник 1','Участник 2'],
      ['1','2',pair.name,pair.date,pair.time,pair.template,pair.caption,...pair.participants]]};
  const card=()=>applyCardLibrary([{id:'1-2',title:pair.name}],library).cards[0];
  assert.equal(card().photo,null);
  assert.equal(card().caption,row.caption);
  library.photos.push(image('алина|катя'));
  assert.ok(card().photo);
  library.values[1][8]='Маша';
  assert.equal(card().photo,null);
});

test('Лучший стендап заимствует только фото ближайшего предыдущего сеанса своей группы',()=>{
  const base={name:'Лучший стендап',template:'Лучший стендап',eventId:'1',date:'31.12.2026',time:'22:00',participants:['А','Б','В']};
  const empty={...base,date:'01.01.2027',time:'10:00',participants:[]};
  const sameDay={...base,date:empty.date,time:'9:30',participants:['Г','Д','Е']};
  const future={...sameDay,time:'12:00'},foreign={...sameDay,time:'9:50',eventId:'2'};
  const rows=[future,foreign,{...sameDay,separateKey:'отдельное мероприятие',time:'9:55'},base,empty,sameDay];
  const result=sessionPosterRow(empty,rows);
  assert.deepEqual(result.participants,sameDay.participants);
  assert.deepEqual(posterPhotoKeys(result,'г|д|е'),posterPhotoKeys(sameDay,'г|д|е'));
  assert.equal(result.time,empty.time);
  assert.deepEqual(empty.participants,[]);
  assert.equal(sessionPosterRow(sameDay,rows),sameDay);
  assert.equal(sessionPosterRow(empty,[future,foreign]),empty);
  assert.equal(sessionPosterRow(empty,[base]).photoSource.date,base.date);
});
test('экспорт векторного изображения допускает локальную маску и отклоняет внешние ресурсы',()=>{
  const html=svg=>'<main data-field="name"><img src="data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64')+'"></main>';
  validateHtml(html('<svg xmlns="http://www.w3.org/2000/svg"><defs><clipPath id="a"><path d="M0 0h1v1z"/></clipPath></defs><g clip-path="url(#a)"><rect width="1" height="1" fill="#ffffff"/></g></svg>'));
  assert.throws(()=>validateHtml(html('<svg><image href="https://example.org/a.png"/></svg>')));
});
