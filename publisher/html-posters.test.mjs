import test from 'node:test';
import assert from 'node:assert/strict';
import catalog from '../assets/poster-templates/catalog.json' with {type:'json'};
import {renderVariant} from './render-posters.mjs';
import {validateHtml} from './html-posters.mjs';
import {sizes} from './template-library.mjs';
import {soloPosterRow,posterPhotoKeys,sessionPhotoKey} from '../sheet-values.mjs';

const event={name:'Только <старый> стендап',caption:'Первая строка\nВторая строка',time:'18:00',date:'03.12.2026'};
test('сольные афиши одного дня показывают все времена и используют общий снимок',async()=>{
  const first={...event,template:'Сольный концерт',row:2,participants:['Комик']};
  const second={...first,row:3,time:'20:00',participants:[]},anotherDay={...first,row:4,date:'04.12.2026'};
  const rows=[second,anotherDay,first,{...first,time:'18:00:00'},{...first,name:'Другой артист',time:'23:00'}];
  const posters=[first,second].map(r=>soloPosterRow(r,rows));
  for(const poster of posters){
    assert.deepEqual(poster.posterTimes,['18:00','20:00']);
    assert.deepEqual(poster.participants,['Комик']);
    for(const format of ['post','story'])assert.match(await renderVariant(first.template,format,poster,null),/18:00 и 20:00/);
    assert.doesNotMatch(await renderVariant(first.template,'qtickets',poster,null),/18:00|20:00|3 декабря/);
  }
  const keys=posterPhotoKeys(posters[0],'комик');
  assert.deepEqual(keys,posterPhotoKeys(posters[1],'комик'));
  assert.ok(keys.includes(sessionPhotoKey(second,'комик')));
  assert.notEqual(keys[0],posterPhotoKeys(soloPosterRow(anotherDay,rows),'комик')[0]);
  assert.equal(soloPosterRow({...first,template:'Пенный стендап'},rows).posterTimes,undefined);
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
