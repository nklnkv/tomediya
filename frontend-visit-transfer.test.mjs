import test from 'node:test';
import assert from 'node:assert/strict';
import {receiveVisit,shareVisit} from './public/visit-transfer.js';
import {startAttribution} from './public/attribution.js';

const origin = 'https://tomediya.ru';
const detail = '/events/321-456';
const visit = () => ({click:'1234567890123456789',utm:{utm_campaign:'club'},expires:Date.now()+60_000});

function setup(t,read=visit) {
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1_800_000_000_000});
  const channels = new Set();
  class Channel {
    constructor(name) { this.name=name; channels.add(this); }
    close() { channels.delete(this); }
    postMessage(data) {
      for (const other of channels) if (other !== this && this.name === other.name) {
        queueMicrotask(()=>{ if (channels.has(other)) other.onmessage?.({data:structuredClone(data)}); });
      }
    }
  }
  function page(href,referrer=origin+'/') {
    const listeners = new Map();
    return {
      location:new URL(href), crypto, BroadcastChannel:Channel, setTimeout, clearTimeout, listeners,
      get sessionStorage() { throw Error('disabled'); },
      get localStorage() { throw Error('disabled'); },
      document:{referrer,addEventListener:(type,fn)=>listeners.set(type,fn)},
      addEventListener:(type,fn)=>listeners.set(type,fn),
      history:{state:{existing:1},replaceState(state,title,path) {
        assert.deepEqual(state,this.state);
        href = new URL(path,href).href;
        this.owner.location.href = href;
      }}
    };
  }
  function child(href,referrer) {
    const win=page(href,referrer);
    win.history.owner=win;
    return win;
  }
  const sender=page(origin+'/');
  if (typeof read==='string') {
    sender.location.search=read;
    startAttribution(sender);
  } else shareVisit(sender,read);
  function open(options={ctrlKey:true},href=detail,card=false) {
    let raw=href;
    const link={
      get href() { return new URL(raw,origin).href; },
      set href(value) { raw=value; },
      getAttribute:()=>raw, setAttribute:(name,value)=>{raw=value;}, hasAttribute:()=>false
    };
    const target={closest:selector=>{
      if (!card && selector==='a[href]') return link;
      if (card && selector==='.event-card.has-detail') return {querySelector:()=>link};
      return null;
    }};
    const type=options.type || 'click';
    sender.listeners.get(type)({type,target,isTrusted:true,button:0,...options});
    const result=link.href;
    t.mock.timers.tick(0);
    assert.equal(raw,href,'restore original href, including relative URLs');
    return result;
  }
  return {child,open,sender,channels};
}

test('new tab handoff from a link or the body of a card needs no storage or exposed IDs',async t=>{
  const {open,child,channels}=setup(t,()=>({...source,client:'private',utm:{...source.utm,custom:'private'}}));
  const source=visit();
  const seen=new Set();
  for (const options of [{ctrlKey:true},{metaKey:true},{shiftKey:true},{type:'auxclick',button:1},
    {type:'contextmenu',button:2},{ctrlKey:true,card:true}]) {
    const href=open(options,detail,options.card);
    assert.match(href,/^https:\/\/tomediya\.ru\/events\/321-456#tmv=[a-f0-9]{32}$/);
    assert.ok(!seen.has(href));
    seen.add(href);
    const tab=child(href);
    const result=receiveVisit(tab);
    assert.equal(tab.location.href,origin+detail,'cleanup before counter init');
    assert.deepEqual(await result,source);
    assert.equal(channels.size,0);
  }
});

test('ordinary navigation, foreign URLs, existing parameters and untrusted events are untouched',async t=>{
  const {open,channels,child}=setup(t);
  for (const options of [{},{type:'auxclick',button:2},{isTrusted:false,ctrlKey:true},
    {defaultPrevented:true,ctrlKey:true}]) assert.equal(open(options),origin+detail);
  for (const href of [detail+'?utm_source=other',detail+'#dates','/events/123','/other',
    'https://other.example'+detail,'https://www.tomediya.ru'+detail,'http://tomediya.ru'+detail])
    assert.equal(open(undefined,href),new URL(href,origin).href);
  const tab=child(origin+detail+'#dates');
  assert.equal(await receiveVisit(tab),null);
  assert.equal(tab.location.href,origin+detail+'#dates');
  assert.equal(channels.size,0);
});

test('referrer, path and clean destination are required; a concurrent replay gets nothing',async t=>{
  const {open,child,channels}=setup(t);
  const href=open();
  for (const referrer of ['',origin+'/admin','https://other.example/','https://www.tomediya.ru/'])
    assert.equal(await receiveVisit(child(href,referrer)),null);
  const other=child(href.replace('#','?utm_source=other#'));
  assert.equal(await receiveVisit(other),null);
  assert.equal(other.location.href,origin+detail+'?utm_source=other');
  const wrong=receiveVisit(child(href.replace('321-456','555-555')));
  const first=receiveVisit(child(href));
  const second=receiveVisit(child(href));
  assert.deepEqual(await first,visit());
  t.mock.timers.tick(900);
  assert.equal(await second,null);
  assert.equal(await wrong,null);
  assert.equal(channels.size,0);
});

test('expired, missing and malformed visits are ignored, offers expire and close on navigation',async t=>{
  let source;
  const {open,sender,child,channels}=setup(t,()=>source);
  for (source of [null,{...visit(),click:'invalid'},{...visit(),expires:Date.now()},
    {...visit(),expires:Date.now()+7_200_001}]) assert.equal(open(),origin+detail);
  source=visit();
  const old=receiveVisit(child(open()));
  source={...visit(),click:'987654321'};
  await Promise.resolve();
  t.mock.timers.tick(900);
  assert.equal(await old,null);
  open();
  t.mock.timers.tick(45_000);
  assert.equal(channels.size,0);
  open();
  sender.listeners.get('pagehide')();
  assert.equal(channels.size,0);
});

test('unavailable messaging leaves clean navigation and an untagged fallback',async t=>{
  const {open,child,sender}=setup(t);
  const tab=child(open());
  tab.BroadcastChannel=sender.BroadcastChannel=class {constructor(){throw Error('disabled');}};
  assert.equal(open(),origin+detail);
  assert.equal(await receiveVisit(tab),null);
  assert.equal(tab.location.href,origin+detail);
});

test('new tab gets only the VK marker and its UTM, without putting it into the card URL',async t=>{
  const id='test_vk_AbCdEf1234';
  const {open,child,channels}=setup(t,'?utm_source=vk&utm_content=ad01&vk_click_id='+id);
  const href=open();
  assert.match(href,/#tmv=[a-f0-9]{32}$/);
  assert.ok(!href.includes(id));
  const tab=child(href);
  const params=startAttribution(tab);
  assert.equal(tab.location.href,origin+detail);
  await params.ready;
  assert.deepEqual(params('https://qtickets.ru/show/456'),
    {utm_source:'vk',utm_content:'ad01',vk_click_id:id});
  assert.equal(channels.size,0);
});

test('ambiguous and superseded VK offers never transfer',async t=>{
  let source;
  const {open,child,channels}=setup(t,()=>source);
  const vk={vkClick:'valid_vk_click',utm:{utm_source:'vk'},expires:Date.now()+60_000};
  for (source of [{...vk,click:visit().click},{...vk,utm:{utm_source:'direct'}},{...vk,vkClick:'invalid!'}])
    assert.equal(open(),origin+detail);
  source=vk;
  const pending=receiveVisit(child(open()));
  source={...vk,vkClick:'other_vk_click'};
  await Promise.resolve();
  t.mock.timers.tick(900);
  assert.equal(await pending,null);
  assert.equal(channels.size,0);
});
