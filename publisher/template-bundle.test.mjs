import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planBundle} from './template-bundle.mjs';

test('импорт сопоставляет по назначению и размеру, разрешает совпадения и отклоняет повтор формата',()=>{
  const variant=(file,size,format)=>({file,size,canvas:size,format,label:file,html:'<main><h1 data-field="name">Тест</h1></main>'});
  assert.equal(planBundle([variant('og',[1200,630])],[])[0].key,'opengraph');
  assert.throws(()=>planBundle([variant('og',[640,379],'opengraph')],[]),/1200 × 630/);
  const extras=[{key:'extra-a',label:'Экран',size:[800,800]},{key:'extra-b',label:'Квадрат',size:[800,800]}];
  const files=[variant('a',[800,800]),variant('b',[500,700]),variant('c',[1080,1350])];
  const plan=planBundle(files,extras);
  assert.deepEqual(plan.map(p=>p.key),['','new','post']);
  assert.deepEqual(plan[0].candidates.map(x=>x.key),['extra-a','extra-b']);
  assert.equal(planBundle(files,extras,{a:'extra-b'})[0].key,'extra-b');
  assert.throws(()=>planBundle(files,extras,{a:'qtickets'}));
  assert.throws(()=>planBundle([...files,variant('d',[1080,1350],'post')],extras));
  assert.throws(()=>planBundle([variant('d',[1080,1350],'story')],extras));
});

test('баннер без заголовка распознаётся по размеру и проверяется при явном назначении',()=>{
  const size=[344,115];
  const banner={file:'banner.html',label:'Баннер',size,canvas:size,html:'<main></main>'};
  assert.equal(planBundle([banner],[])[0].key,'banner');
  assert.throws(()=>planBundle([{...banner,format:'banner',canvas:[375,210]}],[]),/344 × 115/);
  assert.throws(()=>planBundle([{...banner,format:'site'}],[]),/data-field/);
});
