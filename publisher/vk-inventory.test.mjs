import {test} from 'node:test';
import assert from 'node:assert/strict';
import {audienceCatalog,readCreatives} from './vk-inventory.mjs';
test('VK: каталог отдаёт только метаданные, отличает неполную выборку и ошибку от пустоты',async()=>{
  const data=await audienceCatalog({get:async path=>{
    if(path.includes('counters'))throw Error('read_remarketing_403');
    if(path.startsWith('v3/remarketing/users_lists'))return {items:[],count:0};
    return {items:[{id:14,name:'Тест',download:'secret',relations:[{object_type:'remarketing_users_list',
      params:{source_id:27,type:'positive',leak:'secret'}}]}],count:2};
  }});
  assert.equal(data.counters.error,'403');
  assert.equal(data.segments.complete,false);
  assert.equal(data.lists.complete,true);
  assert.equal(data.segments.items[0].relations[0].source,27);
  assert.doesNotMatch(JSON.stringify(data),/secret/);
});
test('VK: игнорируем чужие и удалённые объявления, не принимаем смену группы',async()=>{
  const banner=[{id:1,status:'deleted'},{id:2,status:'blocked'},{id:3,status:'blocked',ad_group_id:4}];
  await assert.rejects(readCreatives({list:async()=>({banner}),get:async path=>{
    assert.match(path,/_id__in=3&/);
    return {items:[{...banner[2],ad_group_id:5}],count:1};
  }},(_,id)=>id!==2),/changed/);
});
test('VK: уточняем источник и исключения составной аудитории без выдачи списка',async()=>{
  const data=await audienceCatalog({get:async path=>{
    if(path.startsWith('v2/remarketing/segments/42/relations.json'))return {items:[
      {object_type:'remarketing_users_list',params:{source_id:87,type:'negative',ignored:'private'}}]};
    if(path.includes('/segments.json?'))return {count:1,items:[{id:42,pass_condition:0,relations_count:1,
      relations:[{object_id:6,object_type:'remarketing_users_list'}]}]};
    return {count:0,items:[]};
  }});
  const segment=data.segments.items[0];
  assert.equal(segment.condition,0);
  assert.equal(segment.relations[0].source,87);
  assert.equal(segment.relations[0].type,'negative');
  assert.doesNotMatch(JSON.stringify(data),/private/);
});
test('VK: счётчики читаем без параметров, для групп различаем остановку и цель',async()=>{
  const data=await audienceCatalog({get:async path=>{
    if(path.includes('counters'))assert.equal(path,'v2/remarketing/counters.json');
    return {count:0,items:[]};
  }});
  assert.equal(data.counters.complete,true);
  const api={list:async()=>({banner:[],group:[{id:7,status:'blocked'}]}),get:async()=>({items:[
    {id:7,status:'blocked',delivery:'not_delivering',autobidding_mode:'max_goals',issues:[{code:'STOPPED'}]}]})};
  const {delivery}=await readCreatives(api,()=>true);
  assert.equal(delivery[0].goal,null);
  assert.equal(delivery[0].delivery,'not_delivering');
  assert.deepEqual(delivery[0].issues,['STOPPED']);
  api.get=async()=>{throw Error('unavailable');};
  assert.deepEqual(await readCreatives(api,()=>true),{items:[],delivery:null});
});
