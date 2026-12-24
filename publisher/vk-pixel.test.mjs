import test from 'node:test';
import assert from 'node:assert/strict';
import {pixelReport} from './vk-pixel.mjs';

const when=Date.parse('2026-12-22T21:15:00Z');
const purchase={id:8851454,condition:'jse',substr:'Purchase',goal_type:'purchase',
  name:'private',value:100,last_event_at:'2026-12-21 10:11:12',hits_count:8};
const hit={counter_id:3813629,goal:'jse:Purchase',source:'topmail',conversion_type:'total',count:3};
const row={date:'2026-12-22',goals:[hit,{...hit,goal:'jse:Checkout',count:2},{...hit,conversion_type:'postclick'},
  {...hit,counter_id:99},{...hit,goal:'private'}]};
function fake(data,goal=purchase){
  return {get:async p=>{
    if(p==='v2/remarketing/counters/3813629/goals.json')return {count:1,items:[goal]};
    if(p!=='v2/statistics/goals/users/day.json?id=123&date_from=2026-11-24&date_to=2026-12-23&attribution=conversion&conversion_type=total')throw Error('wrong path');
    return data;
  }};
}
test('Пиксель VK. Учитывается только сумма по выбранному счётчику, без повторного сложения кликов и просмотров',async()=>{
  const r=await pixelReport(fake({items:[{id:123,rows:[row],total:{goals:row.goals}}]}),123,when);
  assert.deepEqual(r.attributed.totals,{'jse:Purchase':3,'jse:Checkout':2});
  assert.equal(r.attributed.totalsChecked,true);
  assert.equal(r.attributed.missingDates.length,29);
  assert.equal(r.attributed.missingDates.includes(row.date),false);
  assert.equal(r.attributed.currentDayIncomplete,true);
  assert.deepEqual(r.purchaseActivity,{last_event_at:purchase.last_event_at,hits_count:8});
  assert.doesNotMatch(JSON.stringify(r),/private|value/);
});
test('Пиксель VK. Неполные данные, чужой кабинет, дубли и несовпадение итогов не дают ложного нуля',async()=>{
  for(const payload of [{count:2,items:[]},{items:[{id:333,rows:[row]}]},
     {items:[{id:123,rows:[row,row]}]},
    {items:[{id:123,rows:[row],total:{goals:row.goals}}],total:{goals:[]}},{items:[{id:123,rows:[row],total:{goals:[]}}]},
    {items:[{id:123,rows:[{...row,goals:[hit,hit]}]}]}]){
    const r=await pixelReport(fake(payload),123,when);
    assert.ok(r.reportError);
    assert.equal(r.attributed,undefined);
  }
});
test('Пиксель VK. Пустая выборка, нулевая ценность и отказ API не доказывают отсутствие оплат',async()=>{
  const empty=await pixelReport(fake({items:[]},{...purchase,value:0,last_event_at:'private',hits_count:null}),123,when);
  assert.deepEqual(empty.purchaseActivity,{});
  assert.equal(empty.attributed.status,'no_rows');
  assert.equal(empty.attributed.missingDates.length,30);
  const err=await pixelReport({get:async()=>{throw Error('private_403');}},123,when);
  assert.equal(err.reportError,'403');
  assert.equal(err.metadataError,'403');
  assert.doesNotMatch(JSON.stringify(err),/private/);
});
