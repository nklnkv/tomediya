import test from 'node:test';
import assert from 'node:assert/strict';
import {startAttribution,ticketLink} from './public/attribution.js';

const click = '12345678901234567890';
const client = '9876543210987654321';
function page(search='',referrer='',storage=new Map()) {
  const scripts = [];
  return {
    scripts,location:{protocol:'https:',hostname:'tomediya.ru',search},
    document:{referrer,createElement:()=>({}),head:{append:script=>scripts.push(script)}},
    sessionStorage:{
      getItem:key=>storage.get(key)??null,
      setItem:(key,value)=>storage.set(key,value),
      removeItem:key=>storage.delete(key)
    }
  };
}

test('click and campaign survive internal navigation, but not a new source',()=>{
  const storage=new Map();
  const landing=startAttribution(page('?yclid='+click+'&utm_source=direct&utm_campaign=solo&utm_content=ad2','',storage));
  const detail=startAttribution(page('','https://tomediya.ru/',storage));
  assert.deepEqual(detail(),landing());
  assert.deepEqual(detail(),{custom:'tm1_y_'+click,utm_source:'direct',utm_campaign:'solo',utm_content:'ad2'});
  assert.deepEqual(startAttribution(page('?utm_source=vk','',storage))(),{utm_source:'vk'});
  assert.deepEqual(startAttribution(page('','https://external.example/',storage))(),{});
  assert.deepEqual(startAttribution(page('','https://tomediya.ru/',storage))(),{});
  startAttribution(page('?yclid='+click,'',storage));
  assert.equal(startAttribution(page('?yclid=111111111111','',storage))().custom,'tm1_y_111111111111');
  assert.deepEqual(startAttribution(page('?yclid=oops','',storage))(),{});
});

test('stale click expires on the current page and a subsequent page',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-01-01T00:00:00Z')});
  const storage=new Map();
  const win=page('?yclid='+click,'',storage);
  const params=startAttribution(win);
  win.ym.a[1][2](client);
  assert.equal(params().custom,'tm1_y_'+click);
  t.mock.timers.tick(30*60_000);
  assert.equal(params().custom,'tm1_c_'+client);
  assert.deepEqual(startAttribution(page('','https://tomediya.ru/',storage))(),{});
});

test('no duplicate counter, and late ClientID is kept as a string',async()=>{
  const win=page();
  const a=startAttribution(win),b=startAttribution(win);
  assert.equal(win.scripts.length,1);
  assert.deepEqual(win.ym.a.map(call=>call[1]),['init','getClientID']);
  assert.ok(a.pending());
  win.ym.a[1][2](client);
  await b.ready;
  assert.equal(a().custom,'tm1_c_'+client);
  assert.equal(b().custom,a().custom);
  const existing=page();
  existing.ym=(...args)=>existing.ym.a.push(args);
  existing.ym.a=[[113839061,'init',{}]];
  startAttribution(existing);
  assert.equal(existing.scripts.length,0);
  assert.deepEqual(existing.ym.a.map(call=>call[1]),['init','getClientID']);
});

test('restricted storage, blocked analytics and malformed query do not block checkout',async()=>{
  const win=page('?yclid='+click);
  Object.defineProperty(win,'sessionStorage',{get(){throw Error('blocked');}});
  const params=startAttribution(win);
  win.scripts[0].onerror();
  await params.ready;
  assert.equal(params().custom,'tm1_y_'+click);
  for (const search of ['?yclid='+click+'&yclid=99999999','?yclid=no','?utm_content=tm1_y_'+click])
    assert.deepEqual(startAttribution(page(search))(),{});
  const stage=page('?yclid='+click);
  stage.location.hostname='stage.tomediya.ru';
  assert.deepEqual(startAttribution(stage)(),{});
  assert.equal(stage.scripts.length,0);
});

test('only trusted Qtickets destinations are tagged, preserving custom, campaign fields and fragment',()=>{
  const params=startAttribution(page('?yclid='+click+'&utm_medium=cpc'));
  const original='https://tomsk.qtickets.events/123-show?utm_source=club&custom=partner&x=1#tickets';
  const fields=params(original);
  assert.deepEqual(fields,{utm_medium:'cpc',utm_source:'club',custom:'partner',utm_content:'tm1_y_'+click});
  const direct=new URL(ticketLink(original,fields));
  assert.deepEqual(Object.fromEntries(direct.searchParams),{...fields,x:'1'});
  assert.equal(direct.hash,'#tickets');
  const fallback=new URL(ticketLink('https://qtickets.ru/show/123',fields));
  assert.deepEqual(Object.fromEntries(fallback.searchParams),fields);
  for (const href of ['https://qtickets.ru.evil.example/','https://qtickets.ru@evil.example/',
    'https://evil.example/','http://qtickets.ru/','https://qtickets.ru:8081/','invalid'])
    assert.equal(ticketLink(href,params(href)),href);
});
