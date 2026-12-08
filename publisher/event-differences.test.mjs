import {test} from 'node:test';
import assert from 'node:assert/strict';
import {eventDifferences} from './event-differences.mjs';
import {preview,unpublishedSessions} from './model.mjs';
test('После переименования сравнивает по ID и обновляет цену только нужной зоны',()=>{
  const row={row:2,name:'Новое имя',eventId:'17',eventType:'Юмор',date:'01.01.2035',time:'19:00',showId:'20',scheme:'Место в зале',general:'450 ₽'};
  const show={id:20,start_date:'2035-01-01T19:00:00+07:00',prices:[{id:12,default_price:600},{id:14,default_price:300}],scheme_properties:{zones:{'mesto-v-zale':{price_id:'14'}}}};
  const event={id:17,name:'Старое имя',event_type_id:18,shows:[show]};
  const [group]=preview([row],[event],0);
  assert.equal(group.kind,'duplicate');assert.equal(group.eventId,17);
  const changes=eventDifferences([row],event);
  assert.deepEqual(changes.map(c=>c.data),[{name:'Новое имя'},{event_type_id:25},{prices:[{id:12},{id:14,default_price:450}]}]);
  assert.notEqual(changes[2].token,eventDifferences([{...row,general:'500'}],event)[2].token);
});
test('перенос и переименование сохраняют связь с исходным сеансом, даже когда новое время занято',()=>{
  const row={row:24,name:'Новое название',eventId:'17',showId:'20',date:'19.12.2035',time:'22:06'};
  const show={id:20,start_date:'2035-12-19T18:00:00+03:00',open_date:'2035-12-19T17:30:00+03:00',
    finish_date:'2035-12-19T19:30:00+03:00',sale_finish_date:null};
  const event={id:17,name:'Старое название',shows:[show,{id:21,start_date:'2035-12-19T18:06:00+03:00'}]};
  const [group]=preview([row],[event],0);
  assert.deepEqual(group.existing,[{row:24,id:20}]);
  assert.deepEqual(group.shows,[]);assert.deepEqual(unpublishedSessions([row],[event],0),[]);
  const move=eventDifferences([row],event).find(d=>d.row===24);
  assert.equal(move.path,'shows/20');
  assert.deepEqual(move.data,{start_date:'2035-12-19T18:06:00+03:00',open_date:'2035-12-19T17:36:00+03:00',finish_date:'2035-12-19T19:36:00+03:00'});
  const updated={...event,shows:[{...show,...move.data}]};
  assert.ok(!eventDifferences([row],updated).some(d=>d.row===24));
  assert.deepEqual(preview([{...row,showId:'99'}],[event],0)[0].existing,[]);
});
