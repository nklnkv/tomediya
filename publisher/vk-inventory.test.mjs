import {test} from 'node:test';
import assert from 'node:assert/strict';
import {audienceCatalog,readCreatives} from './vk-inventory.mjs';
test('VK: каталог отдаёт только метаданные, отличает неполную выборку и ошибку от пустоты',async()=>{
  const data=await audienceCatalog({get:async path=>{
    if(path.includes('counters'))throw Error('read_remarketing_403');
    if(path.includes('lookalike'))return {items:[],count:0};
    return {items:[{id:14,name:'Тест',download:'secret',relations:[{object_type:'remarketing_users_list',
      params:{source_id:27,type:'positive',leak:'secret'}}]}],count:2};
  }});
  assert.equal(data.counters.error,'403');
  assert.equal(data.segments.complete,false);
  assert.equal(data.similar.complete,true);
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
