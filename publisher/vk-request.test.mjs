import test from 'node:test';
import assert from 'node:assert/strict';
import {vkRequest} from './vk-request.mjs';

const read={op:'request',method:'GET',path:'v2/statistics/ad_groups/day.json'};
test('VK Ads transport: requests cannot change origin, inject headers, select OAuth or write through GET',()=>{
  const options={token:'internal'};
  for(const path of ['https://ads.vk.ru/api/v2/user.json','//somewhere.test','v2/../v3/user.json','v2/%2f/user.json',
    'v2/oauth2/token.json','v2/OAuth2/token.json','v2/user.json?token=x','v2/#a.json','v3/a\\b.json','v3//x.json']){
    assert.throws(()=>vkRequest({...read,path},true,options));
  }
  for(const args of [{body:{}},{method:'POST'},{headers:{}},{query:{access_token:'abc'}},{query:{_method:'POST'}}])
    assert.throws(()=>vkRequest({...read,...args},true,options));
  assert.throws(()=>vkRequest(read,false,options));
  assert.throws(()=>vkRequest({...read,method:'PATCH',check:{path:read.path,before:{},after:{}}},false,options));
});
test('VK Ads transport: preserves filters, redacts credentials, restricts redirects',async()=>{
  const transport=vkRequest({...read,query:{fields:'id,status',_q:'Томск & ?'}},true,{
    token:'FIXTURE',credentials:['OTHER'],fetchImpl:async(url,init)=>{
      assert.equal(init.redirect,'error');
      assert.equal(init.headers.Authorization,'Bearer FIXTURE');
      assert.equal(new URL(url).searchParams.get('_q'),'Томск & ?');
      return Response.json({access_token:'x',ok:1,items:[{secret:'abc',msg:'OTHER',value:'FIXTURE',count:3}]});
    }});
  assert.deepEqual((await transport.send()).response,{ok:1,items:[{count:3}]});
});
test('VK Ads transport: multipart, DELETE, PATCH and PUT are single requests, even on throttle',async()=>{
  let n=0;
  for(const method of ['POST','PUT','PATCH','DELETE']){
    const form=method==='POST'?{file:{type:'image/png',filename:'a.png',base64:'YWJj'}}:undefined;
    const r=await vkRequest({...read,method,form},false,{token:'x',fetchImpl:async(url,init)=>{
      n++;assert.equal(init.method,method);
      if(form)assert.equal(await init.body.get('file').text(),'abc');
      return Response.json({error:'limited'},{status:429});
    }}).send();
    assert.equal(r.ok,false);
  }
  assert.equal(n,4);
});
