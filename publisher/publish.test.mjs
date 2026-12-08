import test from 'node:test';
import assert from 'node:assert/strict';
import {preview,startAt,ticketSettings} from './model.mjs';
import {publishOne,reconcile,syncIds} from './publish.mjs';

test('сверка сохраняет блокировку при совпадении и допускает повтор после двух пустых результатов',async()=>{
  const entry={state:'pending',externalId:'external-1',title:'Концерт',eventId:278789};
  let state={key:entry};
  const io={history:async()=>structuredClone(state),save:async h=>{state=h;},find:async column=>column==='external_id'?0:1};
  await assert.rejects(reconcile('key',io),/совпадение/);
  assert.equal(state.key.state,'pending');
  io.find=async column=>column==='id'?1:0;
  await assert.rejects(reconcile('key',io),/совпадение/);
  io.find=async()=>0;
  await reconcile('key',io);
  assert.equal(state.key.state,'not_found');
});

const row={row:2,name:'Тест',date:'12.12.2099',time:'23:30',scheme:'Рассадка',front:'1 200 ₽',other:'800 ₽',bar:'600 ₽',venue:'Клуб',address:'Адрес',poster:'https://drive.google.com/file/d/abc/view',description:'Анонс',city:'Томск',currency:'RUB',payment:'ИП Николаенков А.В.',age:'18+',gateway:'Все билеты',fee:'10%',website:'',notes:''};
function setup(records=[row],events=[]){
  let history={},sent=[];
  const io={sheet:async()=>({rows:records,source:'Импорт CSV'}),events:async()=>events,
    history:async()=>structuredClone(history),save:async h=>{history=structuredClone(h);},
    writeIds:async()=>{},poster:async()=>'data:image/png;base64,test',create:async data=>{sent.push(data);return {data:{id:1,url:'https://test.example/event',shows:data.shows.map((s,i)=>({...s,id:i+1}))}};}};
  const group=preview(records,events)[0];
  return {sent,io,group,input:{key:group.key,revision:group.revision,approveRows:true}};
}
test('расписание исключает прошедшие сеансы по томскому времени до группировки',()=>{
  const past={...row,date:'02.12.2026',time:'20:00'};
  const next={...row,row:3,date:'03.12.2026',time:'00:01'};
  const groups=preview([past,{...past,name:'Только вчера'},{...past,date:'03.12.2026',time:'00:00'},next],[],
    Date.parse('2026-12-02T17:00:00Z'));
  assert.equal(groups.length,1);
  assert.deepEqual(groups[0].records.map(r=>r.row),[3]);
  assert.equal(groups[0].shows.length,1);
  assert.deepEqual(groups[0].issues,[]);
});
test('одно активное мероприятие, два разных сеанса, цены по столикам и переход даты',async()=>{
  const {input,io,sent}=setup([row,{...row,row:3,name:'  ТЕСТ  ',date:'13.12.2099'},{...row,row:4}]);
  const result=await publishOne(input,io);
  assert.equal(result.shows.length,2);assert.equal(sent.length,1);
  const [first]=sent[0].shows;
  assert.equal(first.start_date,'2099-12-12T19:30:00+03:00');assert.equal(first.finish_date,'2099-12-12T21:00:00+03:00');
  assert.equal(sent[0].event_type_id,18);assert.ok(sent[0].is_active&&first.is_active);
  assert.equal(sent[0].mail_template_id,31);
  assert.equal(sent[0].ticket_id,35);
  assert.equal(first.scheme_properties.zones.TABLES.rows[5].price_id,'#0');
  assert.equal(first.scheme_properties.zones.TABLES.price_id,'#1');assert.equal(first.scheme_properties.zones.BAR.price_id,'#2');
});
test('входные билеты и общая квота шлюза',()=>{
  const s=ticketSettings({...row,scheme:'Место в зале',general:'700',quantity:'50'});
  assert.deepEqual(s.scheme_properties.seats['mesto-v-zale-1;1'],{max_quantity:'50',shared_max_quantity:'50'});
  assert.equal(s.scheme_properties.zones.TABLES.disabled,'1');
});
test('отдельная публикация создаёт мероприятие только с выбранной датой',async()=>{
  const second={...row,row:3,date:'13.12.2099'};
  const {input,io,sent}=setup([row,second]);
  await assert.rejects(publishOne({...input,row:99},io),/Выберите актуальный сеанс/);
  const result=await publishOne({...input,row:3},io);
  assert.deepEqual(sent[0].shows.map(s=>Date.parse(s.start_date)),[startAt(second)]);
  assert.equal(result.shows.length,1);
});
test('отдельная публикация добавляет одну дату в привязанное мероприятие',async()=>{
  const old={id:71,is_active:1,start_date:'2099-12-10T12:00:00Z',prices:[{default_price:800}]};
  const selected={...row,row:3,date:'13.12.2099'};
  const {input,io}=setup([{...row,eventId:'41'},selected],[{id:41,name:'Название в Qtickets',shows:[old]}]);
  io.planAddition=async group=>{
    assert.equal(group.eventId,41);
    assert.deepEqual(group.shows.map(s=>s.start),[startAt(selected)]);
    return {old:[old]};
  };
  io.appendShows=async()=>[old,{id:72,start_date:new Date(startAt(selected)).toISOString(),is_active:1}];
  assert.equal((await publishOne({...input,row:3},io)).shows[0].id,72);
});
test('для публикации лучшего и сольного стендапа требуется комик',async()=>{
  for(const template of ['Лучший стендап','Сольный концерт']){
    const blank={...row,template},filled={...blank,row:3,time:'19:00',participants:['Комик']};
    const {io,input,sent}=setup([blank,filled]);
    await assert.rejects(publishOne({...input,row:2},io),/одного комика/);
    await publishOne({...input,row:3},io);
    assert.equal(sent[0].shows.length,1);
  }
});
test('совпадение возвращает существующий ID без повторного запроса создания',async()=>{
  const {io,input,sent}=setup([row],[{id:11,name:' ТЕСТ ',url:'https://test.example/event',shows:[{id:22,start_date:new Date(startAt(row)).toISOString()}]}]);
  assert.equal((await publishOne(input,io)).shows[0].id,22);assert.equal(sent.length,0);
});
test('отклоняет неоднозначность, несовместимые цены и неправильные даты',()=>{
  assert.ok(setup([row],[{name:'тест'},{name:'Тест'}]).group.issues.length);
  assert.ok(setup([row,{...row,bar:'900 ₽'}]).group.issues.length);
  assert.throws(()=>startAt({...row,date:'31.02.2099'}));assert.throws(()=>startAt({...row,time:'24:30'}));
});
test('не отправляет при изменённом предпросмотре или при отсутствии одобрения',async()=>{
  const {io,input,sent}=setup();io.sheet=async()=>({rows:[{...row,bar:'900'}],source:'Google Sheets'});
  await assert.rejects(publishOne(input,io),/изменились/);assert.equal(sent.length,0);
  const draft=setup();await assert.rejects(publishOne({...draft.input,approveRows:false},draft.io),/подтвердите сеансы/);
});
test('не повторяет запрос после неопределённого ответа',async()=>{
  const {io,input}=setup();let attempts=0;io.create=async()=>{attempts++;throw Error('timeout');};
  await assert.rejects(publishOne(input,io),/timeout/);
  await assert.rejects(publishOne(input,io),/сверки/);assert.equal(attempts,1);
});



test('ошибка Google сохраняет подтверждённые ID для повтора без отправки в Qtickets',async()=>{
  const {io,input,sent}=setup();
  io.writeIds=async()=>{throw Error('HTTP 503');};
  await assert.rejects(publishOne(input,io),/ID пока не записаны/);
  assert.equal((await io.history())[input.key].idsPending,true);
  await assert.rejects(publishOne(input,io),/повторите запись/);
  io.writeIds=async(key,entry)=>{
    assert.equal(key,input.key);
    assert.deepEqual(entry.shows,[{id:1,start:'2099-12-12T19:30:00+03:00'}]);
  };
  await syncIds(input.key,io);
  assert.equal(sent.length,1);
  assert.ok(!(await io.history())[input.key].idsPending);
});

test('после добавления даты записывает ID добавленного сеанса',async()=>{
  const old={id:71,is_active:1,start_date:'2099-12-10T12:00:00Z',prices:[{default_price:800}]};
  const {io,input}=setup([row],[{id:41,name:row.name,shows:[old]}]);
  io.planAddition=async()=>({old:[old]});
  const start=new Date(startAt(row)).toISOString();
  io.appendShows=async()=>[old,{id:72,start_date:start,is_active:1}];
  let written;
  io.writeIds=async(key,entry)=>{written=[entry.eventId,entry.shows];};
  await publishOne(input,io);
  assert.deepEqual(written,[41,[{id:72,start}]]);
});

test('запись ID находит перенесённую строку, пропускает записанные ID и защищает конфликтующие',async()=>{
  const {idUpdates}=await import('./sheet-ids.mjs');
  const headers=['Название','Начало','Дата','Статус','Схема','Первый ряд, ₽','Второй ряд, ₽','Бар, ₽','Место в зале, ₽','Описание','Афиша — ссылка','Площадка','Адрес','Страница продаж','Уточнения','Город','Возраст','Валюта','Получатель платежей','Передача по шлюзу','Количество билетов','Сервисный сбор','ID сеанса Qtickets','ID мероприятия Qtickets'];
  const values=[headers,['Другой концерт','23:30','12.12.2099'],[' ТЕСТ ','23:30','12.12.2099']];
  const shows=[{start:new Date(startAt(row)).toISOString(),id:72}];
  const plan=()=>idUpdates(values,'тест',41,shows);
  assert.deepEqual(plan(),[{range:"'Афиша'!X3",values:[['41']]},{range:"'Афиша'!W3",values:[['72']]}]);
  values[2][22]='72';values[2][23]='41';
  assert.deepEqual(plan(),[]);
  values[2][22]='91';assert.throws(plan,/другой ID/);
  values.pop();assert.throws(plan,/изменились/);
});
