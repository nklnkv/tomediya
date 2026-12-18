import {test} from 'node:test';
import assert from 'node:assert/strict';
import {advanceClump, sampleScroll, updateBank} from './public/snow-physics.js';

function ridge() {
  const layer = () => new Float32Array(81).fill(6,1,80);
  return {
    depth:layer(), powder:layer(), target:layer(), packed:new Float32Array(81),
    scale:1, span:320, start:0, base:0, slope:0, left:20, top:320, small:false
  };
}

function scene() {
  return {horizontal:{speed:0,delta:0,acceleration:0},vertical:{},width:390,height:700,clumps:[]};
}

function scroll(bank,world,y,dt) {
  sampleScroll(world.vertical,y,dt);
  bank.top = 320+y;
  updateBank(bank,dt,world);
}

test('fresh snow bonds under load but the surface stays loose after a long pause',()=>{
  const bank=ridge(), world=scene();
  for(let i=0;i<6000;i++)scroll(bank,world,0,.05);
  assert.equal(world.clumps.length,0);
  assert.equal(bank.depth[1],6);
  assert.ok(bank.packed[1]>4.9 && bank.packed[1]<=5);
  const before=bank.depth[1];
  scroll(bank,world,-100,.032);
  scroll(bank,world,-100,.032);
  assert.ok(world.clumps.length>0);
  assert.ok(bank.depth[1]<before && bank.depth[1]>=bank.packed[1]);
});

test('the same flick removes less bonded snow and never eats through the base',t=>{
  t.mock.method(Math,'random',()=>.5);
  function remaining(age) {
    const bank=ridge(), world=scene();
    for(let i=0;i<=age*20;i++)scroll(bank,world,0,.05);
    for(let i=1;i<=20;i++)scroll(bank,world,-94*(1-Math.cos(Math.PI*i/20)),.025);
    for(let i=0;i<bank.depth.length;i++) {
      assert.ok(bank.packed[i]>=0 && bank.packed[i]<=bank.depth[i]);
      assert.ok(bank.depth[i]<=bank.powder[i] && bank.powder[i]<=bank.target[i]);
    }
    return bank.depth.reduce((a,b)=>a+b,0);
  }
  assert.ok(remaining(45)>remaining(0));
});

test('a fast swipe lifts each clump at most five CSS pixels at different frame rates',()=>{
  for(const dt of [1/60,1/30,1/20]) {
    const bank=ridge(), world=scene();
    scroll(bank,world,0,dt);
    for(let t=dt;t<.7;t+=dt)scroll(bank,world,-110*(1-Math.cos(Math.PI*Math.min(1,t/.36))),dt);
    assert.ok(world.clumps.length>0);
    for(const c of world.clumps) {
      const start=c.y;
      while(c.age<1) {
        advanceClump(c,dt,12);
        assert.ok(c.y>=start-5);
      }
      assert.ok(c.y>start);
    }
  }
});
