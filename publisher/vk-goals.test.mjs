import {test} from 'node:test';
import assert from 'node:assert/strict';
import {optimization} from './vk-goals.mjs';
test('VK: различаем счётчик TOP и внутренний ID, отделяем цель, оптимизацию и тип оплаты',async()=>{
  const client={list:async()=>({plan:[],group:[{id:7,status:'blocked'}]}),get:async path=>{
    if(path==='v2/goals.json')return {topmailru:[{counter_id:123,goal:'jse:purchase',description:'Покупка'}]};
    if(path==='v2/remarketing/counters.json')return {items:[{id:1,counter_id:123,working:true,users:['secret']}]};
    if(path.startsWith('v2/remarketing/counters/123/goals.json?'))return {items:[
      {condition:'jse',substr:'purchase',goal_type:'purchase',name:'Покупка',value:0}]};
    if(path.startsWith('v2/packages.json?'))return {items:[
      {id:42,status:'active',objective:['site_conversions'],priced_event_type:30,paid_event_type:0}]};
    if(path.startsWith('v2/ad_groups.json?'))return {items:[{id:7,status:'blocked',package_priced_event_type:1,priced_goal:null}]};
    throw Error('unexpected');
  }};
  const result=await optimization(client,()=>true);
  assert.equal(result.catalog[0].counter,123);
  assert.equal(result.counters[0].goals[0].type,'purchase');
  assert.equal(result.packages[0].priced,30);
  assert.equal(result.packages[0].paid,0);
  assert.equal(result.groups[0].goal,null);
  assert.equal(result.groups[0].priced,1);
  assert.doesNotMatch(JSON.stringify(result),/secret/);
});
