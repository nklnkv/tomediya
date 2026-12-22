import test from 'node:test';
import assert from 'node:assert/strict';
import {createVkAdsReport} from './vk-ads.mjs';

async function rejected(areas,catalog){
  const calls=[];
  const fetchImpl=async(url,init)=>{
    const u=new URL(url);
    calls.push([u.pathname,init.method]);
    if(u.pathname.endsWith('/token.json'))return Response.json({access_token:'test-value',expires_in:3600});
    assert.equal(init.method,'GET');
    if(u.pathname.endsWith('/user.json'))return Response.json({id:9,status:'active',account:{balance:0}});
    if(u.pathname.endsWith('/regions.json'))return Response.json(areas);
    if(u.pathname.endsWith('/packages.json'))return Response.json(catalog);
    return Response.json({count:0,items:[]});
  };
  const report=createVkAdsReport({fetchImpl,creationForAccount:id=>id===9?{result:'rejected'}:undefined,
    env:{VK_ADS_CLIENT_ID:'test',VK_ADS_CLIENT_SECRET:'fixture'}});
  const data=await report();
  assert.equal(data.testPlanPresence.status,'absent');
  assert.equal(data.status,'ok');
  assert.equal(calls.filter(([,method])=>method!=='GET').length,1);
  assert.doesNotMatch(JSON.stringify(data),/never-expose|test-value/);
  return data;
}

const area={id:882,parent_id:456,type:'city',name:'Tomsk',flags:['rb_active','never-expose']};
const pkg={id:444,status:'active',objective:['traffic'],package_request:'allowed',paid_event_type:0,
  priced_event_type:1,banner_format_id:123,url_types:{primary:[['external']]},description:'never-expose'};

test('VK: после отказа видны только справочные параметры доступных форматов и точное совпадение города',async()=>{
  const result=await rejected({count:2,items:[area,{...area,id:456,name:'Tomsk region'}]},
    {count:4,items:[pkg,{...pkg,id:445,package_request:'requested'},{...pkg,id:446,status:'blocked'},
      {...pkg,id:447,objective:['appinstalls']}]});
  assert.deepEqual(result.tomskRegion,{ok:true,id:882,parent:456,type:'city',flags:['rb_active']});
  assert.deepEqual(result.trafficPackages,{ok:true,active:3,traffic:2,allowed:1,complete:true,
    candidates:[{id:444,format:123,paid:0,optimized:1,primary:['external']}]});
});

test('VK: неполный или неоднозначный справочник не подтверждает настройки',async()=>{
  const partial=await rejected({count:3,items:[area]},{items:[pkg]});
  assert.equal(partial.tomskRegion.ok,false);
  assert.equal(partial.trafficPackages.complete,false);
  for(const other of [pkg,{...pkg,id:2,objective:null},{...pkg,id:2,package_request:undefined}]){
    const missing=await rejected({count:1,items:[area]},{count:2,items:[pkg,other]});
    assert.equal(missing.trafficPackages.complete,false);
  }
  const ambiguous=await rejected({count:2,items:[area,{...area,id:111}]},{items:[{}]});
  assert.equal(ambiguous.tomskRegion.ok,false);
  assert.equal(ambiguous.trafficPackages.ok,false);
});
