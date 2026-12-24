import test from 'node:test';
import assert from 'node:assert/strict';
import {startAttribution,ticketLink} from './public/attribution.js';

const click = '12345678901234567890';
const client = '9876543210987654321';
const vk = 'testVK-Az_12345.6789~z';
const vkQuery = '?utm_source=vk&utm_medium=paid_social&utm_campaign=club&utm_content=ad01&utm_term=similar&vk_click_id='+vk;
const checkout = 'https://tomediya.qtickets.ru/123-show';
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
  t.mock.timers.tick(70*60_000);
  assert.equal(params().custom,'tm1_y_'+click);
  const reopened = startAttribution(page('?yclid='+click,'',storage));
  t.mock.timers.tick(50*60_000);
  assert.equal(reopened().custom,undefined);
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

test('own Direct ads get a second carrier, without rewriting the landing or partner fields',()=>{
  const content='1234567891234567890_search';
  const query='?utm_source=yandex&utm_medium=cpc&utm_campaign=solo_281711_717608926&utm_content='+content+
    '&utm_term=standup&yclid='+click;
  const win=page(query);
  const params=startAttribution(win);
  assert.equal(win.location.search,query);
  assert.deepEqual(params(),{utm_source:'yandex',utm_medium:'cpc',utm_campaign:'solo_281711_717608926',
    utm_content:'tm1_y_'+click,custom:'tm1_y_'+click,utm_term:'standup'});
  assert.equal(params('https://qtickets.ru/show/123?utm_content=partner').utm_content,'partner');
  assert.equal(startAttribution(page(query.replace('solo_281711_717608926','other')))().utm_content,content);
  assert.equal(startAttribution(page(query.replace('yandex','vk')))().custom,undefined);
  assert.equal(startAttribution(page(query+'&gclid=extra'))().custom,undefined);
  assert.equal(startAttribution(page(query+'&utm_source=yandex'))().custom,undefined);
});

test('all four Direct templates retain click evidence if checkout returns only UTM fields',()=>{
  const ad='1234567891234567890';
  const target='https://tomediya.qtickets.ru/event/123';
  for (const [campaign,suffix] of [
    ['717602071',''],['solo_281711_717608926','_search'],
    ['717602079',''],['solo_281711_717602079','_context']
  ]) {
    const query='?utm_source=yandex&utm_medium=cpc&utm_campaign='+campaign+'&utm_content='+ad+suffix;
    const storage=new Map();
    startAttribution(page(query+'&yclid='+click,'',storage));
    const params=startAttribution(page('','https://tomediya.ru/',storage));
    const values=params(target);
    const link=new URL(ticketLink(target,values));
    assert.equal(values.utm_content,'tm1_y_'+click);
    assert.equal(link.searchParams.get('utm_content'),values.custom);
    assert.equal(link.searchParams.get('utm_campaign'),campaign);
    const win=page(query);
    const untracked=startAttribution(win);
    win.ym.a[1][2](client);
    assert.equal(untracked(target).utm_content,ad+suffix);
    assert.equal(untracked(target).custom,'tm1_c_'+client);
    const wrong=ad+(campaign.endsWith('717602079')?'_search':'_context');
    const inconsistent=page(query.replace(ad+suffix,wrong)+'&yclid='+click);
    assert.equal(startAttribution(inconsistent)(target).utm_content,wrong);
  }
});

test('landing evidence is sent once without a goal, second hit, or plaintext click',async()=>{
  const win=page();
  win.location.hash='#events?yclid='+click+'&utm_source=yandex';
  win.crypto=globalThis.crypto;
  const params=startAttribution(win);
  assert.equal(params().custom,'tm1_y_'+click);
  startAttribution(win);
  const {createHash}=await import('node:crypto');
  const expected=createHash('sha256').update('tomediya:click:v1:'+click).digest('hex');
  for(let n=0;n<40 && win.ym.a.length<3;n++) await new Promise(resolve=>setTimeout(resolve,5));
  assert.deepEqual(win.ym.a.map(a=>a[1]),['init','getClientID','params']);
  assert.deepEqual(win.ym.a[2][2],{tm_click_v1:expected});
  assert.ok(!JSON.stringify(win.ym.a).includes(click));
  const other=page('?yclid='+click);
  other.location.hash='#dates&yclid=123456789';
  assert.deepEqual(startAttribution(other)(),{});
});

test('an unrelated visit drops the click, and other campaigns retain the 30 minute timeout',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-01-01T00:00:00Z')});
  const storage=new Map();
  startAttribution(page('?yclid='+click,'',storage));
  assert.deepEqual(startAttribution(page('','https://outside.example/',storage))(),{});
  const poster=startAttribution(page('?utm_source=poster','',storage));
  t.mock.timers.tick(30*60_000);
  assert.deepEqual(poster(),{});
});

test('VK survives internal navigation in its own field and preserves ClientID and UTM',async()=>{
  const storage=new Map();
  const win=page(vkQuery,'',storage);
  win.crypto=globalThis.crypto;
  const landing=startAttribution(win);
  const initial=landing(checkout);
  assert.deepEqual(initial,Object.fromEntries(new URLSearchParams(vkQuery)));
  const detail=page('','https://tomediya.ru/',storage);
  const params=startAttribution(detail);
  assert.deepEqual(params(checkout),initial);
  detail.ym.a[1][2](client);
  await params.ready;
  const request=params(checkout);
  assert.deepEqual(request,{...initial,custom:'tm1_c_'+client});
  const fallback=new URL(ticketLink('https://qtickets.ru/show/123?x=1#buy',request));
  assert.deepEqual(Object.fromEntries(fallback.searchParams),{x:'1',...request});
  assert.equal(fallback.hash,'#buy');
  for (const w of [win,detail]) {
    assert.deepEqual(w.ym.a.map(a=>a[1]),['init','getClientID']);
    assert.ok(!JSON.stringify(w.ym.a).includes(vk));
  }
});

test('VK ignores conflicting and malformed tags and never carries an earlier click forward',()=>{
  for (const query of [
    vkQuery+'&yclid='+click,vkQuery+'&vk_click_id='+vk,vkQuery+'&gclid=extra',vkQuery+'&fbclid=extra',
    vkQuery+'&utm_content=ad02',vkQuery.replace('source=vk','source=direct'),
    vkQuery.replace('source=vk','source='),vkQuery.replace('source=vk','source=newsletter'),
    ...['', 'a', 'a'.repeat(513),'%7B%7Bclick_id%7D%7D','vk%26foo%3Dbar','tm1_y_'+click,
        'abcdef%0A','abc+def','abcdefgh%2F123'].map(v=>'?vk_click_id='+v)
  ]) {
    const storage=new Map();
    startAttribution(page('?yclid='+click,'',storage));
    for (const win of [page(query,'',storage),page('','https://tomediya.ru/',storage)]) {
      const request=startAttribution(win)(checkout);
      assert.equal(request.vk_click_id,undefined);
      assert.equal(request.custom,undefined);
    }
  }
  const storage=new Map();
  startAttribution(page(vkQuery,'',storage));
  const direct=startAttribution(page('?yclid='+click,'',storage))(checkout);
  assert.equal(direct.vk_click_id,undefined);
  assert.equal(direct.custom,'tm1_y_'+click);
  startAttribution(page(vkQuery,'',storage));
  assert.deepEqual(startAttribution(page('','https://external.example/',storage))(checkout),{});
});

test('VK expires without a sliding timeout and does not depend on remote analytics',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1_800_000_000_000});
  const storage=new Map();
  const original=page(vkQuery,'',storage);
  const visit=startAttribution(original);
  original.scripts[0].onerror();
  await visit.ready;
  t.mock.timers.tick(70*60_000);
  const reload=startAttribution(page(vkQuery,'',storage));
  assert.equal(reload(checkout).vk_click_id,vk);
  t.mock.timers.tick(50*60_000);
  for (const params of [visit,reload,startAttribution(page('','https://tomediya.ru/',storage))])
    assert.deepEqual(params(checkout),{});
  const win=page();
  win.location.hash='#events?vk_click_id='+vk;
  Object.defineProperty(win,'sessionStorage',{get(){throw Error('disabled');}});
  assert.deepEqual(startAttribution(win)(checkout),{utm_source:'vk',vk_click_id:vk});
  win.location.search='?yclid='+click;
  assert.deepEqual(startAttribution(win)(checkout),{});
});

test('VK does not overwrite ticket partners or attach to untrusted links',()=>{
  const params=startAttribution(page(vkQuery));
  for (const href of [checkout+'?utm_source=partner',checkout+'?utm_content=their_ad',
    checkout+'?custom=partner',checkout+'?vk_click_id=existing',checkout+'?yclid='+click,
    'https://qtickets.ru.evil.example/','http://qtickets.ru/','https://other.example/']) {
    assert.ok(!params(href).vk_click_id);
    assert.equal(ticketLink(href,params(checkout)),href);
    assert.equal(ticketLink(href,params(href)),href);
  }
});
