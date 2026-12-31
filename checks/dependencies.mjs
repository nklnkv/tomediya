import {unzipSync,strFromU8} from 'fflate';
import {DOMParser} from '@xmldom/xmldom';
import {parse} from 'parse5';
import {launchRenderer} from '../publisher/html-posters.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createHash,generateKeyPairSync} from 'node:crypto';
import http from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdtemp,mkdir,readdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import sharp from 'sharp';
import {DatabaseSync} from 'node:sqlite';
import {importSchedule} from '../publisher/schedule-db.mjs';
import {openAccess,newSeed,otp} from '../publisher/access.mjs';
import {signedRequest} from '../deploy/assistant/client.mjs';

const project=resolve(import.meta.dirname,'..');
const headers=['Название','Дата','Начало','Схема','Первый ряд, ₽','Второй ряд, ₽','Бар, ₽','Место в зале, ₽','Описание','Афиша — ссылка','Площадка','Адрес','Страница продаж','Уточнения','Город','Возраст','Валюта','Получатель платежей','Передача по шлюзу','Количество билетов','Сервисный сбор','Шаблон афиши','Короткий текст для афиши','Ссылка Qtickets','ID мероприятия Qtickets','ID сеанса Qtickets',...Array.from({length:8},(_,i)=>'Участник '+(i+1))];
const solo='сольный концерт',name='Тестовый артист';
const show={id:202,event_id:101,is_active:1,start_date:'2099-01-02T18:00:00+07:00',prices:[]};
const event={id:101,is_active:1,name,description:'Текст из Qtickets.\nВажно! Строго 18+.',url:'https://example.org/tickets',currency_id:'RUB'};
async function listen(server){
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return 'http://127.0.0.1:'+server.address().port;
}
async function close(server){await new Promise(resolve=>server.close(resolve));}
async function startService(script,cwd,env){
  const reservation=http.createServer();
  const origin=await listen(reservation);
  await close(reservation);
  const port=new URL(origin).port;
  const child=spawn(process.execPath,['--import',new URL('./offline-services.mjs',import.meta.url).href,join(project,script)],{
    cwd,windowsHide:true,env:{...env,PORT:port,PUBLISHER_PORT:port,PUBLISHER_ORIGIN:env.PUBLISHER_ORIGIN??origin},stdio:['ignore','pipe','pipe']
  });
  let log='';
  child.stderr.on('data',chunk=>{log+=chunk;});
  child.stdout.on('data',chunk=>{log+=chunk;});
  const exited=once(child,'exit');
  async function stop(){if(child.exitCode===null&&child.signalCode===null)child.kill();await exited;}
  try{
    for(let i=0;i<200;i++){
      if(child.exitCode!==null)throw Error(script+' exited: '+log);
      if(await fetch(origin).then(()=>true,()=>false))return {origin,stop};
      await delay(50);
    }
    throw Error('Startup timeout: '+script+' '+log);
  }catch(error){await stop();throw error;}
}
async function request(origin,path,body){
  const response=await fetch(origin+path,body===undefined?{}:{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!response.ok)throw Error(path+' returned '+response.status+' '+(await response.text()).slice(0,350));
  return response;
}
async function json(origin,path,body){return (await request(origin,path,body)).json();}
async function bytes(origin,path,body){return Buffer.from(await (await request(origin,path,body)).arrayBuffer());}

const production='https://tomediya.ru';
const stage='https://stage.tomediya.ru';
const attr=(node,key)=>node.attrs.find(a=>a.name===key)?.value;
const text=node=>node.value??(node.childNodes??[]).map(text).join('');

// Inspect the response before JavaScript can fetch or replace any content.
function checkPage(html,path,artist,origin=production){
  const nodes=[];
  function visit(node){
    if(node.tagName)nodes.push(node);
    node.childNodes?.forEach(visit);
  }
  visit(parse(html));
  const tags=tag=>nodes.filter(node=>node.tagName===tag);
  function single(values,label){
    assert.equal(values.length,1,origin+path+' must have exactly one '+label);
    assert.ok(values[0]?.trim(),label+' must have a value');
    return values[0];
  }
  const meta=key=>single(tags('meta').filter(node=>attr(node,key.startsWith('og:')?'property':'name')===key)
    .map(node=>attr(node,'content')),key);
  const canonical=tags('link').filter(node=>attr(node,'rel')==='canonical');
  if(origin===production||canonical.length)assert.deepEqual(canonical.map(node=>attr(node,'href')),[production+path]);
  const title=single(tags('title').map(text),'title'),description=meta('description');
  if(artist){
    for(const value of [title,description]){
      assert.ok(value.includes(artist));
      assert.match(value,/18:00/);
    }
    assert.deepEqual(tags('h1').map(text),[artist]);
  }else{
    assert.match(title,/афиша.*Томске/);
    assert.match(description,/Томске/);
  }
  assert.equal(meta('og:title'),artist?artist+' — Томедия':'Томедия — афиша стендапа');
  assert.equal(meta('og:url'),origin+path);
  assert.equal(meta('twitter:card'),'summary_large_image');
  assert.equal(meta('twitter:description'),meta('og:description'));
  const image=new URL(meta('og:image'));
  assert.equal(image.origin,origin);
  assert.match(image.pathname,/^\/opengraph\/(?:index|\d+-\d+)\.jpg$/);
  assert.ok(image.searchParams.get('v'));
  assert.equal(meta('twitter:image'),image.href);
  return {tags,title,description,image:image.pathname+image.search};
}

async function checkStageIndexing(site,host){
  // Use the real Host header, including in the case where no preview flag is set.
  for(const path of ['/','/events/101-202','/robots.txt','/sitemap.xml']){
    const response=await new Promise((resolve,reject)=>{
      http.get(site+path,{headers:host?{Host:host}:{}},resolve).on('error',reject);
    });
    response.setEncoding('utf8');
    let body='';
    for await(const part of response)body+=part;
    assert.equal(response.statusCode,path==='/sitemap.xml'?404:200,path);
    if(path==='/robots.txt')assert.match(body,/Disallow: \//);
    else if(path!=='/sitemap.xml'){
      assert.match(response.headers['x-robots-tag'],/\bnoindex\b/i);
      checkPage(body,path,path==='/'?null:name,stage);
    }
  }
}

async function checkPublicIndexing(site){
  const origin=production;
  const sessions=['/events/101-202','/events/103-204'];
  const robots=await (await request(site,'/robots.txt')).text();
  assert.ok(robots.includes('Sitemap: '+origin+'/sitemap.xml'));
  const sitemap=await request(site,'/sitemap.xml');
  assert.match(sitemap.headers.get('content-type'),/^(application|text)\/xml\b/);
  const xml=new DOMParser().parseFromString(await sitemap.text(),'application/xml');
  const locations=Array.from(xml.getElementsByTagName('loc'),node=>node.textContent.trim());
  assert.deepEqual(locations.sort(),['/',...sessions].map(path=>origin+path));

  const index=await request(site,'/');
  assert.doesNotMatch(index.headers.get('x-robots-tag')||'',/\bnoindex\b/i);
  const home=checkPage(await index.text(),'/');
  const links=home.tags('a').map(node=>attr(node,'href'));
  for(const path of sessions)assert.ok(links.includes(path),'Missing link to '+path);

  const path=sessions[0],query='?utm_source=x';
  const response=await request(site,path+query);
  assert.equal(response.redirected,false);
  assert.doesNotMatch(response.headers.get('x-robots-tag')||'',/\bnoindex\b/i);
  const first=checkPage(await response.text(),path,name);
  const second=checkPage(await (await request(site,sessions[1])).text(),sessions[1],'Другой артист');
  for(const key of ['title','description'])assert.equal(new Set([home,first,second].map(page=>page[key])).size,3);
  const detail=first.tags;
  assert.match(text(detail('article')[0]),/Текст из Qtickets\./);
  assert.deepEqual(detail('a').map(node=>attr(node,'href')).filter(url=>url===event.url),[event.url]);
  const structured=detail('script').filter(node=>attr(node,'type')==='application/ld+json')
    .map(node=>JSON.parse(text(node))).find(data=>data['@type']==='Event');
  assert.ok(structured,'Missing Event JSON-LD');
  assert.equal(structured.name,name);
  assert.equal(Date.parse(structured.startDate),Date.parse(show.start_date));
  assert.equal(structured.url,origin+path);

  const tag=response.headers.get('etag');
  assert.ok(tag);
  const head=await fetch(site+path+query,{method:'HEAD'});
  assert.equal(head.status,200);
  assert.equal(head.headers.get('etag'),tag);
  assert.equal(await head.text(),'');
  assert.equal((await fetch(site+path+query,{headers:{'If-None-Match':tag}})).status,304);
  const redirect=await fetch(site+path+'/'+query,{redirect:'manual'});
  assert.equal(redirect.status,308);
  assert.equal(new URL(redirect.headers.get('location'),origin).href,origin+path+query);
  assert.equal((await fetch(site+'/events/101-999',{redirect:'manual'})).status,404);
  const api=await request(site,'/api/events');
  assert.match(api.headers.get('x-robots-tag'),/\bnoindex\b/i);
  await api.body.cancel();
}

async function checkSnow(browser,site){
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  try{
    await page.clock.install();
    const events=Array.from({length:8},(_,i)=>({
      id:'101-'+(202+i),title:name,start:new Date(Date.UTC(2099,0,i+1,13)).toISOString(),important:i===0,url:'/'
    }));
    await page.route('**/api/events',route=>route.fulfill({json:{events}}));
    await page.goto(site);
    const sky=page.locator('.snowfall');
    await sky.waitFor();
    assert.equal(await page.locator('.snow-toggle').count(),0);
    const lights=page.locator('body > svg.viewport-lights');
    await lights.locator('.led').first().waitFor({state:'attached'});
    assert.equal(await page.locator('header .led').count(),0);
    assert.ok(await lights.evaluate(el=>{
      const style=getComputedStyle(el);
      const rect=el.getBoundingClientRect();
      const lamps=[...el.querySelectorAll('.led')];
      const edges=new Set(lamps.map(lamp=>{
        const {e:x,f:y}=lamp.getScreenCTM();
        const gaps=[y-rect.top,rect.right-x,rect.bottom-y,x-rect.left];
        return gaps.indexOf(Math.min(...gaps));
      }));
      return style.position==='fixed' && style.pointerEvents==='none' &&
        el.getAttribute('aria-hidden')==='true' && edges.size===4 &&
        el.getAnimations({subtree:true}).length===lamps.length &&
        lamps.every(lamp=>['0','1'].includes(getComputedStyle(lamp.querySelector('.emission')).opacity));
    }));
    assert.ok(await sky.evaluate(el=>{
      const rect=el.getBoundingClientRect();
      return rect.top>document.querySelector('header').getBoundingClientRect().bottom &&
        rect.bottom<document.querySelector('nav').getBoundingClientRect().top &&
        getComputedStyle(el).pointerEvents==='none' && el.ariaHidden==='true';
    }));
    await page.locator('.story-icon .snow-cap').first().waitFor();
    // Measure the actual ridge, excluding the moving flakes on the other canvas.
    // Even several landings together should grow over many frames.
    const sample=await page.evaluateHandle(()=>({frames:0,previous:null}));
    await page.waitForFunction(state=>{
      const el=document.querySelector('.event-poster .snow-cap');
      if(!el)return false;
      const {width,height}=el;
      const pixels=el.getContext('2d').getImageData(0,0,width,height).data;
      const columns=new Uint32Array(width);
      for(let i=0;i<width*height;i++)columns[i%width]+=pixels[4*i+3];
      if(state.previous){
        const scale=width/el.clientWidth;
        const growth=columns.some((v,i)=>v>state.previous[i]);
        if(columns.some((v,i)=>v-state.previous[i]>255*scale))throw Error('Snow jumped over a pixel in one frame');
        if(growth)state.frames++;
      }
      state.previous=columns;
      return state.frames>=8;
    },sample,{timeout:10000});
    await sample.dispose();
    // Let a ridge form, then check how much of it stays on the moving card.
    await page.clock.runFor(15000);
    // Every painted column must reach the actual curved rim, including
    // the two tapered ends. Allow half a CSS pixel for antialiasing.
    assert.ok(await page.locator('.story-icon .snow-cap').first().evaluate(el=>{
      const clip=el.parentElement.querySelector('.story-rim').style.clipPath;
      const rim=new Path2D(clip.match(/path\("(.+)"\)/)[1]);
      const probe=document.createElement('canvas').getContext('2d');
      const {width,height}=el, scale=width/el.clientWidth;
      const pixels=el.getContext('2d').getImageData(0,0,width,height).data;
      let columns=0;
      for(let x=0;x<width;x++){
        let y=height-1;
        while(y>=0 && pixels[4*(y*width+x)+3]<64)y--;
        if(y<0)continue;
        if(!probe.isPointInPath(rim,(x+.5)/scale,el.offsetTop+(y+1)/scale+.5))return false;
        columns++;
      }
      return columns>0;
    }),'Snow must touch the rounded story rim');
    const coverage=()=>page.locator('.event-poster .snow-cap').first().evaluate(el=>{
      const pixels=el.getContext('2d').getImageData(0,0,el.width,el.height).data;
      let sum=0;
      for(let i=3;i<pixels.length;i+=4)sum+=pixels[i];
      return sum;
    });
    const before=await coverage();
    const content=page.locator('.page-content');
    for(let i=0;i<8;i++){
      await content.evaluate(el=>el.scrollTop+=2);
      await page.clock.runFor(48);
    }
    const slow=await coverage();
    assert.ok(before>0 && slow>=before*.99,'Snow should stick during slow scrolling');
    await content.evaluate(el=>el.scrollTop+=110);
    await page.clock.runFor(160);
    const fast=await coverage();
    assert.ok(fast>0 && fast<slow*.8,'A flick should dislodge snow and leave some frost');
    assert.ok(await page.locator('.snow-cap').evaluateAll(nodes=>nodes.every(el=>
      getComputedStyle(el).pointerEvents==='none' && el.ariaHidden==='true')));
    // The removed toggle must not leave returning visitors stuck with snow off.
    await page.evaluate(()=>localStorage.setItem('snow','off'));
    await page.reload();
    await sky.waitFor();
    assert.equal(await page.locator('.snow-toggle').count(),0);
    await page.emulateMedia({reducedMotion:'reduce'});
    await sky.waitFor({state:'detached'});
    assert.equal(await lights.evaluate(el=>el.getAnimations({subtree:true}).length),0);
    assert.equal(await page.locator('.snow-cap:visible').count(),0);
    await page.emulateMedia({reducedMotion:'no-preference'});
    await sky.waitFor();
    assert.equal(await sky.count(),1);
  }finally{await page.close();}
}

async function checkBooking(browser,site){
  const page=await browser.newPage({viewport:{width:375,height:667},isMobile:true,hasTouch:true});
  try{
    const events=[11,15].map((hour,index)=>({
      id:'101-'+(202+index),title:'Лучший стендап',start:new Date(Date.UTC(2099,11,4,hour)).toISOString()
    }));
    await page.route('https://tomediya.ru/**',async route=>{
      const url = new URL(route.request().url());
      const response = await page.request.get(site+url.pathname+url.search);
      await route.fulfill({response});
    });
    await page.route('https://mc.yandex.ru/**',route=>route.fulfill({
      contentType:'text/javascript',body:'window.ym.a[1][2]("1234567890123456789")'
    }));
    await page.route('**/api/events',route=>route.fulfill({json:{events}}));
    await page.route('https://cdn.qtickets.tech/openapi.js',route=>route.fulfill({
      contentType:'text/javascript',body:'window.qTickets=class{constructor(options){window.checkout=options}}'
    }));
    await page.goto('https://tomediya.ru/events/101-202?yclid=12345678901234567890&utm_source=yandex&utm_medium=cpc&utm_campaign=717602071&utm_content=112233445566');
    const buttons=page.locator('.session-tickets .buy-tickets');
    await buttons.nth(1).waitFor();
    assert.deepEqual(await buttons.allTextContents(),['Купить билет на 18:00','Купить билет на 22:00']);
    assert.equal(await page.locator('.session-tickets a').count(),0);
    await buttons.nth(1).tap();
    const dialog=page.locator('#booking[open]');
    await dialog.waitFor();
    await page.locator('.snowfall').waitFor({state:'hidden'});
    await page.locator('.viewport-lights').waitFor({state:'hidden'});
    await page.evaluate(()=>document.fonts.ready);
    assert.match(await dialog.locator('.booking-date').textContent(),/22:00/);
    const geometry=await dialog.evaluate(el=>{
      const rect=selector=>el.querySelector(selector).getBoundingClientRect();
      const close=rect('button'),bar=rect('.booking-bar'),title=rect('#booking-title');
      return [bar.x,bar.y,bar.width,bar.height,Math.abs(title.x+title.width/2-187.5)<0.1,close.width,close.height,
        close.x+close.width/2,close.bottom-el.getBoundingClientRect().bottom,rect('.booking-body').bottom<=close.top];
    });
    assert.deepEqual(geometry,[16,16,343,48,true,48,48,187.5,8,true]);
    await page.waitForFunction(()=>window.checkout?.request.show_id===203);
    assert.equal(await page.evaluate(()=>window.checkout.request.custom),'tm1_y_12345678901234567890');
    assert.equal(await page.evaluate(()=>window.checkout.request.utm_content),'tm1_y_12345678901234567890');
    assert.equal(await page.evaluate(()=>window.checkout.request.utm_campaign),'717602071');
    const fallback = new URL(await dialog.locator('.booking-fallback a').first().getAttribute('href'));
    assert.equal(fallback.searchParams.get('utm_content'),'tm1_y_12345678901234567890');
    for(const width of [320,719,720,1440,375]){
      await page.setViewportSize({width,height:667});
      const type=await dialog.evaluate(el=>['#booking-title','.booking-date'].map(selector=>{
        const style=getComputedStyle(el.querySelector(selector));
        return [style.fontSize,style.lineHeight,style.fontWeight,style.fontVariationSettings];
      }));
      const mobile=width<720;
      assert.deepEqual(type,[
        [mobile?'12px':'16px',mobile?'12px':'16px','1000','"wdth" 200'],
        [mobile?'9px':'12px',mobile?'12px':'16px','700','"wdth" 200']
      ],'Booking typography at '+width+'px');
    }
    await page.evaluate(()=>window.checkout.handlers.complete());
    await dialog.locator('button').tap();
    await dialog.waitFor({state:'hidden'});
    await page.locator('.snowfall').waitFor();
    await page.locator('.viewport-lights').waitFor();
    assert.ok(await page.locator('.snowfall').evaluate(el=>el.width>0 && el.height>0));
    // Keep the VK click independent of both Yandex and the UTM ad number.
    // The local routes above serve all scripts and replace the remote SDK.
    await page.goto('https://tomediya.ru/events/101-202?utm_source=vk&utm_medium=paid_social&utm_content=ad01&vk_click_id=test-vk_123456');
    await buttons.nth(1).tap();
    await page.waitForFunction(()=>window.checkout?.request.show_id===203);
    const vkRequest=await page.evaluate(()=>window.checkout.request);
    assert.equal(vkRequest.vk_click_id,'test-vk_123456');
    assert.equal(vkRequest.utm_content,'ad01');
    assert.equal(vkRequest.custom,'tm1_c_1234567890123456789');
    const vkLinks=await dialog.locator('.booking-fallback a').evaluateAll(nodes=>nodes.map(a=>a.href));
    assert.equal(vkLinks.length,2);
    for (const href of vkLinks) {
      const params=new URL(href).searchParams;
      assert.deepEqual(params.getAll('vk_click_id'),[vkRequest.vk_click_id]);
      assert.equal(params.get('utm_content'),'ad01');
    }
    // A new campaign replaces the old yclid. A speculative preload must not
    // freeze the checkout without a ClientID before the counter has responded.
    await page.route('https://mc.yandex.ru/**',route=>route.fulfill({
      contentType:'text/javascript',body:'window.deliverClient=window.ym.a[1][2]'
    }));
    await page.goto('https://tomediya.ru/events/101-202?utm_source=club&utm_content=poster');
    await page.waitForFunction(()=>window.qTickets && window.deliverClient);
    assert.equal(await page.evaluate(()=>Boolean(window.checkout)),false);
    await page.evaluate(()=>{
      document.querySelector('.buy-tickets').click();
      window.deliverClient('1234567890123456789');
    });
    await page.waitForFunction(()=>window.checkout?.request.show_id===202);
    const request=await page.evaluate(()=>window.checkout.request);
    assert.equal(request.custom,'tm1_c_1234567890123456789');
    assert.equal(request.utm_source,'club');
    assert.equal(request.utm_content,'poster');
    assert.equal(request.vk_click_id,undefined);
    const alternate=new URL(await dialog.locator('.booking-fallback a').last().getAttribute('href'));
    assert.equal(alternate.searchParams.get('custom'),request.custom);
    assert.equal(alternate.searchParams.get('utm_content'),'poster');
  }finally{await page.close();}
}

async function checkCenteredRow(rail){
  const [left,right,overflow]=await rail.evaluate(el=>{
    const box=el.getBoundingClientRect();
    return [el.firstElementChild.getBoundingClientRect().left-box.left,
      box.right-el.lastElementChild.getBoundingClientRect().right,el.scrollWidth-el.clientWidth];
  });
  assert.equal(overflow,0);
  assert.ok(Math.abs(left-right)<=1,'Equal margins for a row that fits: '+left+' / '+right);
}

async function checkImportantScroll(page){
  const rail=page.locator('#important-events');
  const result=await rail.evaluate(async el=>{
    const story=el.children[0],face=story.querySelector('.story-face');
    const wheel=(deltaX,deltaY,options={})=>{
      const event=new WheelEvent('wheel',{deltaX,deltaY,cancelable:true,bubbles:true,...options});
      el.dispatchEvent(event);
      return [event.defaultPrevented,el.scrollLeft];
    };
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    const max=el.scrollWidth-el.clientWidth;
    await frame();
    const steps=[wheel(0,-50),wheel(0,120)];
    const trace=[];
    for(let i=0;i<60 && el.scrollLeft<120;i++){
      await frame();
      trace.push(el.scrollLeft);
    }
    // Let the final fractional pixel settle before reversing.
    await frame();
    await frame();
    steps.push(wheel(0,-60));
    for(let i=0;i<60 && el.scrollLeft>60;i++)await frame();
    await frame();
    await frame();
    steps.push(wheel(2,10),wheel(30,2),wheel(0,20,{ctrlKey:true}));
    const settled=el.scrollLeft;
    for(let i=0;i<20;i++)wheel(0,0.25);
    const fine=el.scrollLeft-settled;
    for(let i=0;i<20;i++)wheel(0,-0.25);
    const reverse=el.scrollLeft-settled;
    const start=story.getBoundingClientRect().left-el.getBoundingClientRect().left+settled;
    const samples=[];
    for (const hidden of [0.25,0.5,0.75,1]){
      el.scrollLeft=start+story.offsetWidth*hidden;
      await frame();
      await frame();
      const box=story.getBoundingClientRect(),paint=face.getBoundingClientRect();
      samples.push([Math.abs((paint.left+paint.right-box.left-box.right)/2),Number(getComputedStyle(story).opacity)]);
    }
    el.scrollLeft=max;
    const end=wheel(0,60);
    el.scrollLeft=0;
    return {steps,trace,settled,fine,reverse,samples,end,max,snap:getComputedStyle(el).scrollSnapType};
  });
  assert.equal(result.snap,'none');
  assert.deepEqual(result.steps,[[false,0],[true,0],[true,120],[true,70],[false,70],[false,70]]);
  assert.ok(new Set(result.trace.filter(x=>x>0 && x<120)).size>=3,'Wheel notches should be animated');
  assert.ok(result.trace.every((x,i,positions)=>x>=(positions[i-1]??0) && x<=120),'No bounce or overshoot');
  assert.equal(result.settled,70,'Small trackpad movements stay direct');
  assert.deepEqual([result.fine,result.reverse],[5,0],'Preserve fractional trackpad steps');
  assert.deepEqual(result.end,[false,result.max],'Return vertical scrolling to the page at the far end');
  for(const [index,[drift,opacity]] of result.samples.entries()){
    assert.ok(drift<2,'A story must not slide back towards the middle of a wide rail');
    assert.ok(Math.abs(opacity-[0.890625,0.65,0.409375,0.3][index])<0.001);
  }
}

async function checkCalendarMask(browser,site){
  const page=await browser.newPage({viewport:{width:375,height:667},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  try{
    const events=Array.from({length:18},(_,i)=>({
      id:'101-'+(i+1),title:name,start:new Date(Date.UTC(2099,0,i+1,13)).toISOString(),url:'/'
    }));
    await page.route('**/api/events',route=>route.fulfill({json:{events}}));
    await page.goto(site);
    const dates=page.locator('#dates');
    await dates.locator('.date').first().waitFor();
    const featured=dates.locator('.date.featured');
    assert.equal(await featured.count(),0);
    await page.locator('.rail img').evaluateAll(imgs=>Promise.all(imgs.map(img=>img.decode())));
    await page.evaluate(()=>document.fonts.ready);
    const hints=await page.locator('.shortcuts button:disabled small').evaluateAll(nodes=>nodes.map(el=>{
      const hint=el.getBoundingClientRect(),button=el.parentElement.getBoundingClientRect();
      return [hint.top-button.top,hint.height>0 && hint.bottom<=button.bottom];
    }));
    assert.deepEqual(hints,[[22,true],[22,true]]);
    assert.equal(await page.locator('nav').evaluate(nav=>getComputedStyle(nav).backgroundColor),'rgba(0, 0, 0, 0)');
    assert.ok(await page.locator('.calendar-blur').isVisible());
    const calendar=await page.locator('.calendar').evaluate(el=>{
      const style=getComputedStyle(el);
      const color=selector=>getComputedStyle(el.querySelector(selector)).color;
      return [style.paddingTop,style.paddingBottom,el.offsetHeight,color('.date b'),color('.date small:not(.weekend)'),color('.date .weekend')];
    });
    assert.deepEqual(calendar,['24px','24px',159,'rgb(240, 238, 227)','rgb(163, 162, 154)','rgb(255, 73, 128)']);
    const card=page.locator('.event-list-item').nth(2);
    for(const reducedMotion of ['no-preference','reduce']){
      await page.emulateMedia({reducedMotion});
      const opacity=await card.evaluate(async item=>{
        const calendar=document.querySelector('nav').getBoundingClientRect();
        const scroller=document.querySelector('.page-content');
        const samples=[];
        for(const overlap of [-2,8,calendar.height/2,calendar.height]){
          scroller.scrollTop+=item.getBoundingClientRect().bottom-calendar.top-overlap;
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          samples.push(Number(getComputedStyle(item).opacity));
        }
        return samples;
      });
      assert.equal(opacity[0],1);
      assert.ok(opacity[1]<0.98 && opacity[1]>0.85,'Start fading at the top of the calendar');
      assert.ok(Math.abs(opacity[2]-0.65)<0.01);
      assert.ok(Math.abs(opacity[3]-0.3)<0.01,'Finish fading at the bottom of the calendar');
    }
    // Isolate the actual mask from the dates, selection and artwork underneath.
    await page.addStyleTag({content:`
      .rail { background:black }
      #dates { background:white }
      .calendar-month, #dates::before, .rail > button { opacity:0 !important }
    `});
    async function checkEdges(left,right){
      await page.locator('#prev').waitFor({state:left?'visible':'hidden'});
      await page.locator('#next').waitFor({state:right?'visible':'hidden'});
      const {data,info}=await sharp(await dates.screenshot()).greyscale().raw().toBuffer({resolveWithObject:true});
      const pixel=(x,y)=>data[y*info.width+x];
      for(const [x,fade] of [[10,left],[info.width-10,right]]){
        assert.equal(pixel(x,5),255,'The month must remain unmasked');
        assert.equal(pixel(x,35),fade?0:255,'Only scrollable edges should fade');
      }
      assert.equal(pixel(50,35),255);
    }
    await checkEdges(false,true);
    await page.locator('#next').tap();
    await checkEdges(true,true);
    await dates.evaluate(el=>el.scrollLeft=el.scrollWidth);
    await checkEdges(true,false);
    await page.locator('#prev').tap();
    await checkEdges(true,true);
    await page.setViewportSize({width:820,height:667});
    await checkEdges(false,false);
    await checkCenteredRow(dates);
    assert.ok(await dates.evaluate(el=>Math.abs(el.querySelector('[aria-pressed=true]').offsetLeft-
      parseFloat(el.style.getPropertyValue('--selection-x')))<=1),'Selected day stays aligned after resize');
    for(const width of [320,479,480,714,719,720,1200,1440]){
      await page.setViewportSize({width,height:667});
      const gaps=await page.locator('.event-face h2:visible').evaluateAll(nodes=>nodes.map(heading=>
        heading.nextElementSibling.getBoundingClientRect().top-heading.getBoundingClientRect().bottom));
      assert.ok(gaps.length && gaps.every(gap=>gap===16),'Date to poster gap at '+width+'px');
    }
    for(const [index,event] of events.slice(0,3).entries()){
      event.id=(101+index)+'-'+(index+1);
      event.start=events[0].start;
      event.important=true;
    }
    // Keep the rail scrollable even on the widest desktop layout.
    for(let i=3;i<11;i++)Object.assign(events[i],{id:(101+i)+'-'+(i+1),important:true});
    events[0].title='Важное мероприятие в Томедии';
    const soloBundle=unzipSync(await readFile(join(project,'publisher/bundled/solo-recording.zip')));
    events[0].webLayouts={important:'/test-icon'};
    await page.route('**/test-icon',route=>route.fulfill({contentType:'text/html',
      body:strFromU8(soloBundle['important.html']).replaceAll('{{PHOTO}}','/event-cards/comedian.png')}));
    await page.reload();
    const first=page.locator('.story-link').first();
    await first.locator('.story-flow-canvas img').nth(1).waitFor({timeout:5000});
    assert.equal(await first.locator('iframe').count(),0);
    await page.emulateMedia({reducedMotion:'no-preference'});
    const sizes=await first.evaluate(async link=>{
      const icon=link.querySelector('.story-icon');
      const images=[...icon.querySelectorAll('img')];
      await Promise.all(images.map(img=>img.decode()));
      const breath=icon.getAnimations().find(a=>a.animationName==='story-breathe');
      breath.pause();
      return [0,800,1600,3200].map(t=>{
        breath.currentTime=t;
        return [icon,...images].map(el=>Math.round(el.getBoundingClientRect().width*100)/100);
      });
    });
    assert.deepEqual(sizes,[[140,112,112],[144.9,115.92,115.92],[149.8,119.84,119.84],[140,112,112]]);
    assert.equal(await first.locator('.story-rim').evaluate(el=>getComputedStyle(el,'::before').animationDuration),'8s');
    // At 45 degrees the spinning gradient extends furthest beyond the icon.
    assert.equal(await page.locator('#important-events').evaluate(rail=>{
      const gradient=rail.getAnimations({subtree:true}).find(a=>a.animationName==='story-gradient');
      gradient.pause();
      gradient.currentTime=1000;
      return rail.scrollHeight-rail.clientHeight;
    }),0,'The animated rim must not add vertical scrolling to the important events');
    await checkImportantScroll(page);
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.evaluate(()=>document.fonts.ready);
    for(const width of [375,714,1008,1200]){
      await page.setViewportSize({width,height:667});
      const spacing=await page.evaluate(()=>{
        const rect=selector=>document.querySelector(selector).getBoundingClientRect();
        const story=rect('.story-face'),cards=[...document.querySelectorAll('.event-card')].map(el=>el.getBoundingClientRect());
        const firstDate=rect('#events h2');
        return [story.top-rect('header').bottom,story.left-cards[0].left,
          rect('.story-link:nth-child(2)').left-story.right,firstDate.top-story.bottom,
          cards[1].left===cards[0].left?cards[1].top-cards[0].bottom:cards[1].left-cards[0].right,
          rect('.event-list-item:nth-child(4) h2').top-cards[2].bottom];
      });
      assert.deepEqual(spacing.slice(0,5),[16,0,8,48,16]);
      assert.deepEqual(await page.evaluate(()=>['.story-date','.story-title','.event-list-item h2','.event-weekday',
        '.month-name','.shortcuts button','footer'].map(sel=>{
        const style=getComputedStyle(document.querySelector(sel));
        return [style.fontSize,style.lineHeight];
      })),[['10px','12px'],['12px','16px'],['12px','12px'],['12px','16px'],['10px','12px'],['12px','12px'],['8px','12px']]);
      if(width<720)assert.equal(spacing[5],48);
    }
    // The top-ranked event starts on Sunday in Tomsk, still Saturday in UTC.
    Object.assign(events[3],{id:'104-4',important:true,importantRank:0,start:'2099-01-03T18:00:00Z'});
    await page.setViewportSize({width:375,height:667});
    await page.reload();
    await featured.waitFor({timeout:5000});
    assert.equal(await featured.getAttribute('data-date'),'2099-01-04');
    assert.equal(await first.locator('time').getAttribute('datetime'),await featured.getAttribute('data-date'));
    const featuredStyle=()=>featured.evaluate(el=>{
      const style=getComputedStyle(el);
      const outline=getComputedStyle(document.getElementById('dates'),'::before');
      return [el.ariaPressed,style.backgroundImage.startsWith('conic-gradient'),style.backgroundOrigin,
        style.color,getComputedStyle(el.querySelector('small')).color,outline.backgroundImage.startsWith('conic-gradient')];
    });
    const filled=['false',true,'border-box','rgb(24, 24, 25)','rgb(24, 24, 25)',false];
    assert.deepEqual(await featuredStyle(),filled);
    await featured.tap();
    assert.deepEqual(await featuredStyle(),['true',false,'padding-box','rgb(240, 238, 227)','rgb(163, 162, 154)',true]);
    await dates.locator('.date').first().tap();
    assert.deepEqual(await featuredStyle(),filled);
  }finally{await page.close();}
}

test('чат: владелец разрешает правки, клиент меняет только выбранную запись, отзыв останавливает запросы',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'tomediya-chat-'));
  const state=join(dir,'.publisher'),portraits=join(dir,'portraits');
  const backend='https://panel.tomediya.ru';
  const sessions=['02.01.2099','03.01.2099'].map(date=>{
    const values={'Название':name,'Дата':date,'Начало':'18:00','Шаблон афиши':solo,'Участник 1':name};
    return headers.map(k=>values[k]||'');
  });
  importSchedule([headers,...sessions],join(state,'schedule.sqlite'));
  const store=openAccess(join(state,'access.sqlite'));
  let server;
  t.after(async()=>{await server?.stop();store.close();await rm(dir,{recursive:true,force:true});});
  const seed=newSeed();
  await store.enroll(store.invite(null,'owner'),'local-test-secret',seed,otp(seed,Math.floor(Date.now()/30000)));
  const session=store.session('owner',seed);
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  await mkdir(portraits);
  server=await startService('publisher/server.mjs',dir,{PATH:process.env.PATH,TOMEDIYA_DATA_DIR:dir,
    COMEDIANS_DIR:portraits,PUBLISHER_ORIGIN:backend,TEST_SERVICE_ORIGIN:'http://127.0.0.1:1'});
  // All traffic stays on the loopback fixture. The Host and Origin are those of
  // the trusted TLS proxy so the real production account gate is exercised.
  function send({headers,body},path='/api/assistant'){
    return new Promise((resolve,reject)=>{
      const req=http.request(server.origin+path,{method:'POST',headers:{Host:new URL(backend).host,...headers}},res=>{
        const parts=[];
        res.on('data',part=>parts.push(part));
        res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(parts).toString()}));
      });
      req.on('error',reject);req.end(body);
    });
  }
  const manage=fields=>send({body:new URLSearchParams(fields).toString(),headers:{
    Cookie:'__Host-publisher='+session,Origin:backend,'Content-Type':'application/x-www-form-urlencoded'
  }},'/account/assistant');
  const sign=(path,input)=>signedRequest(privateKey,input?'POST':'GET','/api/'+path,input);
  const get=async path=>{
    const response=await send(sign(path));
    assert.equal(response.status,200,response.body.slice(0,160));
    return JSON.parse(response.body);
  };
  assert.equal((await send(sign('assistant-status'))).status,403);
  const grant=await manage({action:'grant',revision:'none',publicKey:publicKey.export({format:'jwk'}).x,scopes:'read,edit'});
  assert.equal(grant.status,200,grant.body);
  assert.deepEqual((await get('assistant-status')).scopes,['read','edit']);
  const {rows}=await get('schedule');
  assert.equal(rows.length,2);
  const chosen=rows.filter(s=>s.date==='03.01.2099'&&s.name===name);
  assert.equal(chosen.length,1);
  const id=chosen[0].id;
  const {revision}=await get('schedule-record?id='+id);
  const input={mode:'session',id,revision,changes:{time:'19:30'}};
  const edit=sign('schedule-save',input);
  const saved=await send(edit);
  assert.equal(saved.status,200,saved.body);
  assert.equal((await send(edit)).status,409);
  assert.equal((await send(sign('schedule-save',input))).status,400);
  assert.deepEqual((await get('schedule')).rows.map(r=>r.time),['18:00','19:30']);
  assert.equal((await get('schedule-record?id='+id)).record.time,'19:30');
  const bytes=(await sharp({create:{width:8,height:8,channels:3,background:'black'}}).png().toBuffer()).toString('base64');
  assert.equal((await send(sign('comedians',{name,bytes}))).status,201);
  assert.ok((await get('comedians')).includes(name));
  assert.ok((await get('templates')).some(v=>v.key==='большая жирная викторина'));
  for(const path of ['delete-session','drive-connect','publish','render-posters'])
    assert.equal((await send(sign(path,{photoOnly:true,refreshPhoto:true}))).status,403);
  const revoke=await manage({action:'revoke',revision:JSON.parse(grant.body).assistantRevision});
  assert.equal(revoke.status,200);
  assert.ok(JSON.parse(revoke.body).assistantHistory.some(x=>x.action==='POST /api/schedule-save'&&x.result==='200'));
  assert.ok(!revoke.body.includes(bytes));
  assert.equal((await send(sign('schedule'))).status,403);
});

test('первый запуск панели проверяет копию старой базы и портретов до изменения схемы',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'tomediya-migration-'));
  t.after(()=>rm(dir,{force:true,recursive:true}));
  const state=join(dir,'.publisher'),file=join(state,'schedule.sqlite'),portraits=join(dir,'portraits');
  const row={'Название':name,'Дата':'02.01.2099','Начало':'18:00','Шаблон афиши':solo};
  importSchedule([headers,headers.map(k=>row[k]||'')],file);
  const env={PATH:process.env.PATH,TOMEDIYA_DATA_DIR:dir,COMEDIANS_DIR:portraits,TEST_SERVICE_ORIGIN:'http://127.0.0.1:1'};
  const read=(file,sql)=>{
    const db=new DatabaseSync(file,{readOnly:true});
    try{return db.prepare(sql).get();}finally{db.close();}
  };
  const migrated="SELECT 1 FROM sqlite_master WHERE type='table' AND name='comedian_profiles'";
  // A missing mounted directory must stop the server before any migration.
  await assert.rejects(startService('publisher/server.mjs',dir,env),/ENOENT.*portraits/);
  assert.equal(read(file,migrated),undefined);
  await mkdir(portraits);
  const portrait=await sharp({create:{width:8,height:8,channels:3,background:'black'}}).png().toBuffer();
  await writeFile(join(portraits,name+'.png'),portrait);
  const service=await startService('publisher/server.mjs',dir,env);
  try{
    const backups=join(state,'backups');
    const copies=(await readdir(backups)).filter(n=>n.startsWith('before-profiles-'));
    assert.equal(copies.length,1);
    const snapshot=join(backups,copies[0]);
    assert.equal(read(join(snapshot,'schedule.sqlite'),migrated),undefined);
    assert.deepEqual(await readFile(join(snapshot,'comedians',name+'.png')),portrait);
    assert.equal(read(file,'SELECT name FROM comedian_profiles').name,name);
  }finally{await service.stop();}
});

test('panel writes → preview, export and public website read the same data across working directories', {timeout:120_000},async()=>{
  const root=await mkdtemp(join(tmpdir(),'tomediya-dependencies-'));
  const data=join(root,'shared'),panelCwd=join(root,'panel'),siteCwd=join(root,'site');
  const services=[];
  const portrait=await sharp({create:{width:64,height:64,channels:3,background:'#124488'}}).png().toBuffer();
  const processed=await sharp({create:{width:2048,height:2048,channels:3,background:'#bc2348'}}).png().toBuffer();
  let edits=0,soloPrompt;
  const colors=[[18,68,136],[255,0,0],[0,255,0],[0,0,255]];
  const outputColors=[[188,35,72],[56,76,96],[80,40,120],[120,90,60]];
  const uploaded=[];
  const soloResponse=Promise.withResolvers();
  const upstream=http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://fixture');
    let result;
    if(req.method==='GET'&&url.pathname.startsWith('/api/rest/v1/')){
      const resource=url.pathname.split('/').pop();
      const payload=JSON.parse(url.searchParams.get('payload'));
      const data=payload.page!==1?[]:resource==='shows'?[show,{...show,id:204,event_id:103}]:resource==='events'?[event,{...event,id:103,name:'Другой артист'}]:[];
      result={data,paging:{total:data.length}};
    }else if(url.pathname==='/api/partners/v1/events/seatmap/101/202'){
      result={seatmap:{id:202}};
    }else if(url.pathname==='/api/partners/v1/events/offers/101/202'){
      result={offers:[{id:7}],currency_id:'RUB'};
    }else if(url.pathname==='/drive/v3/files'){
      if(req.method==='GET')result={files:[]};
      else if(req.method==='POST'){
        const parts=[];for await(const chunk of req)parts.push(chunk);
        result={id:JSON.parse(Buffer.concat(parts)).name==='qtickets.png'?'poster':'folder'};
      }
    }else if(req.method==='PATCH'&&url.pathname==='/upload/drive/v3/files/poster'){
      const parts=[];for await(const chunk of req)parts.push(chunk);
      const file=Buffer.concat(parts);uploaded.push(file);
      result={md5Checksum:createHash('md5').update(file).digest('hex')};
    }else if(req.method==='GET'&&url.pathname==='/v1/key'){
      assert.equal(req.headers.authorization,'Bearer fixture');
      result={data:{is_management_key:false,limit_remaining:null,spend_limits:[],label:'not for client'}};
    }else if(req.method==='GET'&&url.pathname==='/aitunnel/v1/aitunnel/key'){
      assert.equal(req.headers.authorization,'Bearer fixture-aitunnel');
      result={allowed_models:['gpt-image-2.5-sunburst'],name:'not for client'};
    }else if(req.method==='POST'&&['/v1/images/edits','/aitunnel/v1/images/edits'].includes(url.pathname)){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      if(!Buffer.concat(chunks).includes(Buffer.from('frame.png'))){res.writeHead(400);return res.end();}
      edits++;
      if(edits===1)await Promise.race([soloResponse.promise,delay(8000)]);

      const form=await new Response(Buffer.concat(chunks),{headers:{'content-type':req.headers['content-type']}}).formData();
      const aitunnel=edits>1;
      assert.equal(url.pathname,aitunnel?'/aitunnel/v1/images/edits':'/v1/images/edits');
      assert.equal(req.headers.authorization,aitunnel?'Bearer fixture-aitunnel':'Bearer fixture');
      const field=aitunnel?'image':'image[]';
      assert.equal(form.get('model'),'gpt-image-2.5-sunburst');
      assert.equal(form.has('response_format'),false);
      assert.equal(form.get('output_format'),'png');
      assert.equal(form.get('size'),'2048x2048');
      assert.equal(form.get('quality'),'medium');
      assert.equal(form.get('n'),'1');
      assert.equal(form.getAll(field).length,1);
      assert.equal(form.get(field).type,'image/png');
      const prompt=form.get('prompt');
      const source=Buffer.from(await form.get(field).arrayBuffer());
      if(edits===6){
        assert.match(prompt,/four selected comedians together/);
        assert.doesNotMatch(prompt,/SOLO PORTRAIT/);
        for(const [x,y,expected] of [[100,300,[24,24,25]],[100,1300,colors[1]],[400,1300,colors[2]],[900,1300,colors[3]]]){
          const pixel=await sharp(source).extract({left:x,top:y,width:1,height:1}).removeAlpha().raw().toBuffer();
          assert.deepEqual([...pixel],expected);
        }
        result={data:[{b64_json:processed.toString('base64')}]};
      }else{
        if(edits===1)soloPrompt=prompt;
        assert.match(prompt,/SOLO PORTRAIT/);
        assert.equal(prompt,soloPrompt);
        const i=Math.max(0,edits-2);
        const pixel=await sharp(source).extract({left:1024,top:1536,width:1,height:1}).removeAlpha().raw().toBuffer();
        assert.deepEqual([...pixel],colors[i]);
        const [r,g,b]=outputColors[i];
        const output=i===0?processed:await sharp({create:{width:2048,height:2048,channels:3,background:{r,g,b}}}).png().toBuffer();
        result={data:[{b64_json:output.toString('base64')}]};
      }
    }else{res.writeHead(404);return res.end();}
    res.setHeader('content-type','application/json');res.end(JSON.stringify(result));
  });
  try{
    const fixture=await listen(upstream);
    for(const dir of [panelCwd,siteCwd])await mkdir(dir);
    // Whitelist the OS environment. Never inherit live API, OAuth or DB settings.
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|systemroot|windir|temp|tmp|tmpdir|home|userprofile|localappdata|programfiles(?:\(x86\))?|playwright_browsers_path|poster_chromium_path)$/i.test(k)));
    Object.assign(env,{TOMEDIYA_DATA_DIR:data,TEST_SERVICE_ORIGIN:fixture,QTICKETS_TOKEN:'fixture',QTICKETS_PARTNERS_TOKEN:'fixture',PROVOD_API_KEY:'fixture',AITUNNEL_API_KEY:'fixture-aitunnel'});
    const values={'Название':name,'Дата':'02.01.2099','Начало':'18:00','Шаблон афиши':solo,'ID мероприятия Qtickets':'101','ID сеанса Qtickets':'202','Участник 1':name};
    const second={...values,'Название':'Другой артист','ID мероприятия Qtickets':'103','ID сеанса Qtickets':'204'};
    importSchedule([headers,...[values,second].map(row=>headers.map(k=>row[k]||''))],join(data,'.publisher','schedule.sqlite'));
    const boot=async(script,cwd)=>{const service=await startService(script,cwd,env);services.push(service);return service.origin;};
    const panel=await boot('publisher/server.mjs',panelCwd);
    const site=await boot('server.mjs',siteCwd);
    await checkPublicIndexing(site);
    await checkStageIndexing(site,'stage.tomediya.ru');
    for(const flag of ['STAGING_SITE','STAGING_SCHEDULE_PREVIEW','STAGING_QTICKETS_READ']){
      const staging=await startService('server.mjs',siteCwd,{...env,[flag]:'1'});
      try{await checkStageIndexing(staging.origin);}finally{await staging.stop();}
    }
    const script=await request(panel,'/app.js');
    assert.equal(script.headers.get('content-encoding'),'gzip');
    assert.ok((await script.arrayBuffer()).byteLength>Number(script.headers.get('content-length')));
    const cached=await fetch(panel+'/app.js',{headers:{'if-none-match':script.headers.get('etag')}});
    assert.equal(cached.status,304);
    const preview=await json(panel,'/api/preview');
    assert.equal(preview.qticketsError,undefined);
    assert.ok(preview.groups.some(g=>g.eventId===event.id));
    assert.ok((await json(panel,'/api/templates')).find(t=>t.key===solo)?.photoFormats.includes('post'));
    assert.equal((await json(panel,'/api/drive-status')).connected,false);
    const input={row:2,title:name,date:values['Дата'],time:values['Начало'],template:solo};
    await json(panel,'/api/comedians',{name,bytes:portrait.toString('base64')});
    assert.deepEqual(await json(panel,'/api/comedians'),[name]);
    assert.deepEqual(await bytes(panel,'/portraits/'+encodeURIComponent(name)),portrait);
    const [profile]=await json(panel,'/api/comedian-profiles');
    const portraitUrl=(entry,size)=>'/portraits/'+entry.id+'/'+entry.photoVersion+'/'+size+'.webp';
    const small=await request(panel,portraitUrl(profile,320));
    assert.equal(small.headers.get('content-type'),'image/webp');
    assert.match(small.headers.get('cache-control'),/private, max-age=86400, immutable/);
    assert.equal(small.headers.get('vary'),'Cookie');
    const smallBytes=Buffer.from(await small.arrayBuffer());
    assert.equal((await sharp(smallBytes).metadata()).format,'webp');
    assert.deepEqual(await bytes(panel,portraitUrl(profile,320)),smallBytes);
    const renamedProfile=await json(panel,'/api/comedian-profiles',{...profile,name:'Новое имя',archived:true});
    assert.equal(renamedProfile.photoVersion,profile.photoVersion);
    assert.deepEqual(await json(panel,'/api/comedians'),[]);
    assert.deepEqual(await bytes(panel,'/portraits/'+encodeURIComponent(renamedProfile.name)),portrait);
    const renamedRecord=await json(panel,'/api/schedule-record?id=2');
    assert.deepEqual(renamedRecord.record.participants,[renamedProfile.name]);
    assert.deepEqual((await json(panel,'/api/preview')).groups.find(g=>g.eventId===event.id).records[0].participants,[renamedProfile.name]);
    await json(panel,'/api/schedule-save',{mode:'session',id:2,revision:renamedRecord.revision,changes:{participants:[renamedProfile.name]}});
    const newPortrait=await json(panel,'/api/comedian-profiles',{...renamedProfile,name,archived:false,bytes:processed.toString('base64')});
    assert.notEqual(newPortrait.photoVersion,profile.photoVersion);
    for(const size of [320,800]){
      const content=await bytes(panel,portraitUrl(newPortrait,size));
      const info=await sharp(content).metadata();
      assert.deepEqual([info.format,info.width,info.height],['webp',size,size]);
    }
    const stale=await request(panel,portraitUrl(profile,320));
    assert.match(stale.headers.get('cache-control'),/no-store/);
    await stale.arrayBuffer();
    await json(panel,'/api/replace-portrait',{name,bytes:portrait.toString('base64')});
    assert.deepEqual(await bytes(panel,'/portraits/'+encodeURIComponent(name)),portrait);
    assert.deepEqual((await json(panel,'/api/schedule-record?id=2')).record.participants,[name]);
    assert.deepEqual(await json(panel,'/api/comedians'),[name]);
    const thumbnail='/api/poster-thumbnail?row=2&format=post';
    const original=await bytes(panel,thumbnail);
    const record=await json(panel,'/api/schedule-record?id=2');
    await json(panel,'/api/schedule-save',{mode:'event',id:2,revision:record.revision,changes:{important:'1',caption:'Новая подпись'}});
    const publicCard=async()=>{const {events}=await json(site,'/api/events');assert.equal(events.length,2);return events.find(e=>e.id==='101-202');};
    const before=await publicCard();
    assert.deepEqual([before.important,before.template,before.caption],[true,solo,'Новая подпись']);
    const placeholder=await bytes(panel,thumbnail);
    assert.notDeepEqual(placeholder,original);
    assert.equal(edits,0);
    const photoInput={...input,scope:'session',refreshPhoto:true,photoOnly:true,background:true};
    const job=await json(panel,'/api/render-posters',photoInput);
    const soloPhase=async()=>(await json(panel,'/api/poster-jobs')).find(j=>j.id===job.id)?.phase;
    try{
      for(let i=0;i<100&&!edits;i++)await delay(30);
      const preparing=(await json(panel,'/api/poster-jobs')).find(j=>j.id===job.id);
      assert.equal(preparing?.phase,'submitted',preparing?.error);
      const current=await json(panel,'/api/schedule-record?id=2');
      await json(panel,'/api/schedule-save',{mode:'event',id:2,revision:current.revision,changes:{caption:'Подпись во время обработки'}});
      await assert.rejects(json(panel,'/api/render-posters',photoInput),/уже выполняется задача/);
    }finally{soloResponse.resolve();}
    for(let i=0;i<100&&await soloPhase()!=='done';i++)await delay(50);
    assert.equal(await soloPhase(),'done');
    const html=await (await request(panel,'/api/live-poster?row=2&format=post')).text();
    const previewPhotoUrl=source=>source.match(/\/preview-photo\/[a-f0-9]{64}\.webp\?v=[a-f0-9]{24}/)?.[0];
    const originalUrl=source=>previewPhotoUrl(source).split('.webp')[0]+'.png';
    const image=previewPhotoUrl(html);
    assert.ok(image,'The rendered poster must reference a processed photo');
    assert.ok(!html.includes('data:font/ttf;base64,'));
    const fontUrl=html.match(/\/MartianGrotesk\.ttf\?v=[a-f0-9]{24}/)[0];
    for(const url of [image,fontUrl]){
      const response=await request(panel,url);
      assert.match(response.headers.get('cache-control'),/private, max-age=\d+, immutable/);
      assert.equal(response.headers.get('vary'),'Cookie');
      const asset=Buffer.from(await response.arrayBuffer());
      if(url===image){
        const info=await sharp(asset).metadata();
        assert.deepEqual([info.format,info.width,info.height],['webp',1280,1280]);
      }else assert.deepEqual(asset,await readFile(join(project,'assets/poster-templates/MartianGrotesk.ttf')));
    }
    assert.deepEqual(await bytes(panel,originalUrl(html)),processed);
    const [thumb,duplicate]=await Promise.all([request(panel,thumbnail),bytes(panel,thumbnail)]);
    assert.equal(thumb.headers.get('content-type'),'image/webp');
    assert.match(thumb.headers.get('cache-control'),/private/);
    const etag=thumb.headers.get('etag');
    assert.ok(etag);
    const mini=Buffer.from(await thumb.arrayBuffer());
    const meta=await sharp(mini).metadata();
    assert.deepEqual([meta.format,meta.width,meta.height],['webp',256,320]);
    assert.deepEqual(mini,duplicate);
    assert.notDeepEqual(mini,placeholder);
    const revalidate=()=>fetch(panel+thumbnail,{headers:{'If-None-Match':etag}});
    assert.equal((await revalidate()).status,304);
    const photoFile=join(data,'outputs','poster-photos',originalUrl(html).split('/').pop());
    await writeFile(photoFile,portrait);
    const next=previewPhotoUrl(await (await request(panel,'/api/live-poster?row=2&format=post')).text());
    assert.notEqual(next,image);
    const outdatedPreview=await request(panel,image);
    assert.match(outdatedPreview.headers.get('cache-control'),/no-store/);
    assert.deepEqual(Buffer.from(await outdatedPreview.arrayBuffer()),await bytes(panel,next));
    const updated=await revalidate();
    assert.equal(updated.status,200);
    assert.notDeepEqual(Buffer.from(await updated.arrayBuffer()),mini);
    await writeFile(photoFile,processed);
    assert.deepEqual(await bytes(panel,thumbnail),mini);
    assert.deepEqual(await bytes(panel,thumbnail+'&v=unchanged'),mini);
    const after=await publicCard();
    assert.notEqual(after.photo,before.photo);
    const published=await sharp(await bytes(site,after.photo)).raw().toBuffer({resolveWithObject:true});
    assert.deepEqual([published.info.width,published.info.height],[324,440]);
    assert.ok(published.data[0]>published.data[2],'The public image must use the processed portrait');
    const exported=await sharp(await bytes(panel,'/api/export-poster',{...input,format:'post'})).metadata();
    assert.deepEqual([exported.width,exported.height],[1080,1350]);
    assert.deepEqual(await json(site,'/api/seatmap/101-202'),{seatmap:{id:202},offers:[{id:7}],currency:'RUB'});
    const state=join(data,'.publisher');
    await writeFile(join(state,'drive-client.json'),JSON.stringify({web:{client_id:'fixture',client_secret:'fixture'}}));
    await writeFile(join(state,'drive-token.json'),JSON.stringify({access_token:'fixture',refresh_token:'fixture',expiry_date:Date.now()+3600_000}));
    assert.equal((await json(panel,'/api/drive-status')).connected,true);
    await json(panel,'/api/render-posters',{...input,scope:'qtickets',exportOnly:true});
    assert.equal(uploaded.length,1);
    assert.equal((await sharp(uploaded[0]).metadata()).width,1080);
    assert.equal((await json(panel,'/api/schedule-record?id=2')).record.poster,'https://drive.google.com/file/d/poster/view');
    const browser=await launchRenderer();
    let archive,flowArchive;
    try{
      await checkCalendarMask(browser,site);
      await checkSnow(browser,site);
      await checkBooking(browser,site);
      const secondRecord=await json(panel,'/api/schedule-record?id=3');
      await json(panel,'/api/schedule-save',{id:3,mode:'event',revision:secondRecord.revision,changes:{important:'1'}});
      const initialOrder=await json(panel,'/api/important-order');
      assert.deepEqual(initialOrder.items.map(item=>item.key),['id:101','id:103']);
      const catalogPage=await browser.newPage();
      const catalogRequests=[];
      catalogPage.on('request',req=>{
        if(req.url().includes('/api/'))catalogRequests.push(new URL(req.url()).pathname);
      });
      await catalogPage.goto(panel+'/#comedians');
      const thumb=catalogPage.locator('.comic-card img').first();
      await thumb.evaluate(img=>img.decode());
      const thumbUrl=await thumb.getAttribute('src');
      assert.match(thumbUrl,/\/320\.webp$/);
      assert.deepEqual(catalogRequests,['/api/comedian-profiles']);
      // A decoded in-memory image can be reused without a second Resource Timing entry.
      const transferred=()=>catalogPage.evaluate(url=>performance.getEntriesByName(location.origin+url)
        .reduce((total,entry)=>total+entry.transferSize,0),thumbUrl);
      const firstTransfer=await transferred();
      assert.ok(firstTransfer>0);
      await thumb.click();
      const editorImage=catalogPage.locator('.comic-photo img');
      await editorImage.evaluate(img=>img.decode());
      assert.equal(await editorImage.getAttribute('src'),thumbUrl.replace('320.webp','800.webp'));
      await catalogPage.getByText('К списку комиков',{exact:true}).click();
      await thumb.evaluate(img=>img.decode());
      assert.equal(await transferred(),firstTransfer);
      async function checkTemplateButtons(page,height){
        await page.getByRole('tab',{name:'Шаблоны афиш'}).click();
        const label=page.getByRole('button',{name:'Импорт ZIP',exact:true});
        assert.deepEqual(await label.evaluate(button=>[
          button.getBoundingClientRect().height,
          getComputedStyle(button.querySelector('.g-button__text')).lineHeight
        ]),[height,height+'px']);
        const refresh=page.locator('.template-list .photo-refresh').first();
        const {width,actualHeight,dx,dy}=await refresh.evaluate(button=>{
          const box=button.getBoundingClientRect();
          const icon=button.querySelector('svg').getBoundingClientRect();
          return {width:box.width,actualHeight:box.height,
            dx:icon.x+icon.width/2-(box.x+box.width/2),
            dy:icon.y+icon.height/2-(box.y+box.height/2)};
        });
        assert.deepEqual([width,actualHeight],[height,height]);
        assert.ok(Math.abs(dx)<1&&Math.abs(dy)<1,`Template icon offset: ${dx}, ${dy}`);
      }
      await checkTemplateButtons(catalogPage,28);
      await catalogPage.close();
      const phone=await browser.newPage({viewport:{width:320,height:680},isMobile:true,hasTouch:true});
      await phone.goto(panel+'/#comedians');
      await checkTemplateButtons(phone,40);
      await phone.close();
      const schedulePage=await browser.newPage();
      await schedulePage.goto(panel);
      const beforeCheck=edits;
      const checked=schedulePage.waitForResponse(r=>r.url().endsWith('/api/provod-check'));
      const checkKey=schedulePage.getByRole('button',{name:'Проверить ключ'});
      await checkKey.click();
      assert.deepEqual(await (await checked).json(),{ok:true});
      await schedulePage.getByText('provod.ai принял ключ панели.',{exact:false}).waitFor();
      await schedulePage.getByRole('radio',{name:'AITUNNEL'}).check();
      await schedulePage.reload();
      const checkedAitunnel=schedulePage.waitForResponse(r=>r.url().endsWith('/api/aitunnel-check'));
      await checkKey.click();
      assert.deepEqual(await (await checkedAitunnel).json(),{ok:true});
      await schedulePage.getByText('AITUNNEL принял ключ панели.',{exact:false}).waitFor();
      assert.equal(await schedulePage.getByRole('link',{name:'Баланс',exact:true}).getAttribute('href'),'https://aitunnel.ru/panel/purchase');
      assert.equal(edits,beforeCheck);
      const tile=schedulePage.locator('.session .live-tile').first();
      await tile.scrollIntoViewIfNeeded();
      await tile.locator('img').evaluate(img=>img.decode());
      assert.equal(await schedulePage.locator('.live-tile iframe').count(),0);
      const imagePending=Promise.withResolvers(),releaseImage=Promise.withResolvers();
      await schedulePage.route('**/preview-photo/*.webp?*',async route=>{
        imagePending.resolve();await releaseImage.promise;await route.continue();
      });
      await tile.click();
      const frame=schedulePage.locator('.html-poster iframe[src^="/api/live-poster?"]');
      const poster=schedulePage.locator('.html-poster');
      await frame.waitFor();
      try{
        await Promise.race([imagePending.promise,delay(4500).then(()=>{throw Error('Missing preview request');})]);
        assert.equal(await frame.evaluate(el=>getComputedStyle(el).opacity),'0');
        assert.ok(await poster.locator('canvas').evaluate(el=>el.getContext('2d').getImageData(el.width/2,el.height/2,1,1).data[3]>0));
      }finally{releaseImage.resolve();}
      await poster.locator('canvas').waitFor({state:'detached'});
      assert.equal(await frame.evaluate(el=>getComputedStyle(el).opacity),'1');
      assert.ok(await frame.evaluate(el=>Array.from(el.contentDocument.fonts).some(f=>f.family.includes('Martian')&&f.status==='loaded')));
      await schedulePage.unroute('**/preview-photo/*.webp?*');
      await schedulePage.keyboard.press('Escape');
      await schedulePage.locator('.qt-differences summary').click();
      const imported=schedulePage.waitForResponse(r=>r.url().endsWith('/api/import-event-description')&&r.request().method()==='POST');
      await schedulePage.getByRole('button',{name:'Загрузить из Qtickets',exact:true}).click();
      const result=await imported;
      assert.equal(result.status(),200);
      const refreshed=(await json(panel,'/api/preview')).groups.find(g=>g.key===result.request().postDataJSON().key);
      assert.deepEqual([refreshed.local.description,refreshed.local.disclaimer],['Текст из Qtickets.','Важно! Строго 18+.']);
      assert.ok(!refreshed.differences.some(d=>d.field==='description'));
      const viewTabs=schedulePage.getByRole('tablist',{name:'Вид расписания'});
      for(const width of [375,1400]){
        await schedulePage.setViewportSize({width,height:737});
        assert.ok(await viewTabs.evaluate(el=>el.getBoundingClientRect().right<=innerWidth&&el.scrollWidth<=el.clientWidth+1));
      }
      await viewTabs.getByRole('tab',{name:/Нет в Qtickets/}).click();
      await schedulePage.getByRole('tabpanel',{name:/Нет в Qtickets/}).waitFor();
      await viewTabs.getByRole('tab',{name:'Важные мероприятия',exact:true}).click();
      await schedulePage.getByRole('tabpanel',{name:'Важные мероприятия',exact:true}).waitFor();
      assert.equal(new URL(schedulePage.url()).hash,'#important');
      await schedulePage.route('**/api/preview',route=>route.fulfill({status:503,contentType:'application/json',body:'{"error":"Qtickets unavailable"}'}));
      const importantRequests=[];
      schedulePage.on('request',req=>{if(req.url().includes('/api/'))importantRequests.push(new URL(req.url()).pathname);});
      await schedulePage.reload();
      const handles=schedulePage.locator('.order-grip');
      await handles.nth(1).waitFor();
      assert.deepEqual(importantRequests,['/api/important-order']);
      const firstHandle=await handles.first().boundingBox(),secondHandle=await handles.nth(1).boundingBox();
      await schedulePage.mouse.move(secondHandle.x+15,secondHandle.y+15);
      await schedulePage.mouse.down();
      await schedulePage.mouse.move(secondHandle.x+15,secondHandle.y+3);
      await schedulePage.locator('.important-order .moving').waitFor();
      await schedulePage.waitForFunction(y=>Math.abs(document.querySelector('.moving .order-grip').getBoundingClientRect().y-y)<1,secondHandle.y-12);
      await schedulePage.keyboard.press('Escape');
      await schedulePage.mouse.up();
      assert.equal(await schedulePage.locator('.important-order .moving').count(),0);
      assert.equal((await json(panel,'/api/important-order')).revision,initialOrder.revision);
      const saved=schedulePage.waitForResponse(r=>r.url().endsWith('/api/important-order')&&r.request().method()==='POST');
      await schedulePage.mouse.move(secondHandle.x+15,secondHandle.y+15);
      await schedulePage.mouse.down();
      await schedulePage.mouse.move(firstHandle.x+15,firstHandle.y+5,{steps:10});
      await schedulePage.mouse.up();
      assert.equal((await saved).status(),200);
      const reordered=await json(panel,'/api/important-order');
      assert.deepEqual(reordered.items.map(item=>item.key),['id:103','id:101']);
      await assert.rejects(json(panel,'/api/important-order',{revision:initialOrder.revision,keys:['id:101','id:103']}),/изменился/);
      await schedulePage.goto(site);
      const links=schedulePage.locator('#important-events .story-link');
      await links.nth(1).waitFor();
      await checkCenteredRow(schedulePage.locator('#important-events'));
      assert.deepEqual(await links.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href'))),['/events/103-204','/events/101-202']);
      // Swiping changes the corners but never shifts or resizes the artwork.
      const frames=await links.evaluateAll(async nodes=>{
        const rail=document.getElementById('important-events');
        rail.style.width='240px';
        const frames=nodes.map(node=>({poses:[],gradient:getComputedStyle(node.querySelector('.story-rim'),'::before').backgroundImage}));
        for(const x of [0,40,80,0]){
          rail.scrollLeft=x;
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          nodes.forEach((node,i)=>{
            const ctx=document.createElement('canvas').getContext('2d');
            const edges=['.story-rim','.story-outline','.story-art'].map(selector=>{
              const clip=node.querySelector(selector).style.clipPath;
              const path=new Path2D(clip.split('"')[1]);
              return [[-1,0],[0,-1],[1,0],[0,1]].map(([dx,dy])=>{
                for(let d=0;d<32;d+=0.1){
                  if(ctx.isPointInPath(path,70+dx*(70-d),70+dy*(70-d)))return d;
                }
                throw Error('Missing story contour: '+selector);
              });
            });
            frames[i].poses.push(edges);
            const opacity=Number(getComputedStyle(node).opacity);
            if(opacity<0.3||opacity>1)throw Error('Important card opacity outside 30–100%');
            const paint=getComputedStyle(node.querySelector('.story-rim'),'::before').backgroundImage;
            if(paint!==frames[i].gradient)throw Error('Scrolling must preserve the gradient angle');
          });
        }
        rail.removeAttribute('style');
        return frames;
      });
      assert.notDeepEqual(frames[0].poses,frames[1].poses);
      assert.notEqual(frames[0].gradient,frames[1].gradient);
      for(const frame of frames)assert.match(frame.gradient,/conic-gradient/);
      for(const {poses} of frames){
        assert.deepEqual(poses[0],poses.at(-1));
        assert.notDeepEqual(poses[0],poses[1],'Scrolling moves the corners, not just their curvature');
        for(const [rim,outline,art] of poses){
          for(let side=0;side<4;side++){
            assert.ok(art[side]>=13.99,'Clip inside the 112px artwork');
            assert.ok(Math.abs(outline[side]-rim[side]-4)<0.35,'Consistent 4px rim');
            assert.ok(Math.abs(art[side]-outline[side]-2)<0.25,'Consistent 2px gap');
          }
        }
      }
      const animations=()=>links.evaluateAll(nodes=>nodes.map(node=>[
        getComputedStyle(node.querySelector('.story-icon')).animationName,
        getComputedStyle(node.querySelector('.story-rim'),'::before').animationName
      ]));
      assert.deepEqual(await animations(),[['story-breathe','story-gradient'],['none','none']]);
      await schedulePage.emulateMedia({reducedMotion:'reduce'});
      assert.deepEqual(await animations(),[['none','none'],['none','none']]);
      await schedulePage.emulateMedia({reducedMotion:'no-preference'});
      await schedulePage.goto(panel+'/#important');
      await schedulePage.getByRole('button',{name:'Убрать из важных: Другой артист'}).click();
      await schedulePage.waitForFunction(()=>document.querySelector('.important-order ol')?.getAttribute('aria-busy')==='false');
      assert.deepEqual((await json(panel,'/api/important-order')).items.map(item=>item.key),['id:101']);
      const afterRemoval=(await json(site,'/api/events')).events.find(event=>event.id==='103-204');
      assert.equal(afterRemoval.important,false);
      await schedulePage.goto(site);
      await links.first().waitFor();
      assert.deepEqual(await links.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href'))),['/events/101-202']);
      await schedulePage.close();
      const plugin=unzipSync(await bytes(panel,'/figma-template-plugin.zip'));
      const page=await browser.newPage();
      await page.setContent(strFromU8(plugin['ui.html']));
      archive=await page.evaluate(async()=>{
        const files=Object.entries({site:[375,210],important:[140,174],banner:[344,115],opengraph:[1200,630],post:[1080,1350],qtickets:[640,379],story:[1080,1920]}).map(([format,size])=>{
          const [width,height]=format==='important'?[140,140]:size;
          const fields=['important','banner'].includes(format)?[]:[{field:'name',layer:'name',value:'Название',css:{color:'white'},rect:{x:4,y:4,w:100,h:20}}];
          return {format,name:format,label:format,size,width,height,iconOnly:format==='important',fields,groups:[],
            svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+width+' '+height+'"><rect width="100%" height="100%" fill="#123456"/><text id="name">Макет</text></svg>'};
        });
        window.onmessage({data:{pluginMessage:{files,title:'Сольный концерт'}}});
        const link=document.querySelector('#downloads a');
        if(!link)throw Error(document.querySelector('#status').textContent);
        const blob=await (await fetch(link.href)).blob();
        return new Promise(resolve=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.readAsDataURL(blob);});
      });
      flowArchive=await page.evaluate(async()=>{
        const css={position:'relative',display:'flex',width:'100%',height:'100%',gap:'12px','align-items':'flex-end'};
        const flow={role:'group',css,children:[
          {role:'group',css:{position:'absolute',top:'4px',right:'4px',bottom:'4px',left:'4px'}},
          {role:'name',text:'Заголовок',css:{flex:'1 1 0%','min-width':'0','overflow-wrap':'anywhere'}},
          {role:'button',css:{display:'flex',background:'#ff3366',padding:'8px','flex-shrink':'0'},
            children:[{role:'text',text:'Купить билет',css:{}}]}
        ]};
        const file={name:'site',label:'site',format:'site',width:375,height:210,size:[375,210],flow,
          svg:'<svg xmlns="http://www.w3.org/2000/svg"/>'};
        window.onmessage({data:{pluginMessage:{files:[file],title:'Тест Auto Layout'}}});
        const link=document.querySelector('#downloads a:last-child');
        const blob=await (await fetch(link.href)).blob();
        return new Promise(resolve=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.readAsDataURL(blob);});
      });
    }finally{await browser.close();}
    const bundle={key:solo,action:'bundle',archive};
    const plan=await json(panel,'/api/template-manage',bundle);
    assert.deepEqual(plan.plan.map(v=>v.key),['site','important','banner','opengraph','post','qtickets','story']);
    assert.equal(plan.plan.find(v=>v.key==='banner').replace,true);
    const previewUrl='/api/web-template?'+new URLSearchParams({key:solo,format:'banner'});
    assert.match(await (await request(panel,previewUrl)).text(),/data:image\/webp;base64,/);
    const socialUrl=async path=>{
      const html=await (await request(site,path)).text();
      return checkPage(html,path,path==='/'?null:name).image;
    };
    const brand=await socialUrl('/');
    assert.match(brand,/^\/opengraph\/index.jpg/);
    const originalPreview=await socialUrl('/events/101-202');
    assert.match(originalPreview,/^\/opengraph\/101-202.jpg/);
    const defaultBanner=(await publicCard()).webLayouts.banner;
    assert.match(await (await request(site,defaultBanner)).text(),/data:image\/webp;base64,/);
    await json(panel,'/api/template-manage',{...bundle,apply:true,revision:plan.revision});
    const updatedPreview=await socialUrl('/events/101-202');
    assert.notEqual(updatedPreview,originalPreview);
    assert.ok((await (await request(panel,'/api/template-preview?'+new URLSearchParams({key:solo,format:'opengraph'}))).text()).includes('#123456'));
    const picture=await bytes(site,updatedPreview);
    const socialMeta=await sharp(picture).metadata();
    assert.deepEqual([socialMeta.format,socialMeta.width,socialMeta.height],['jpeg',1200,630]);
    const rgb=await sharp(picture).extract({left:600,top:315,width:1,height:1}).raw().toBuffer();
    assert.ok([18,52,86].every((v,i)=>Math.abs(rgb[i]-v)<4));
    for(const card of (await json(site,'/api/events')).events){
      for(const format of ['site','important','banner']){
        const layout=await request(site,card.webLayouts[format]);
        assert.match(layout.headers.get('content-security-policy'),/sandbox/);
        const html=await layout.text();
        assert.ok(html.includes('#123456'));
        if(format==='site')assert.ok(html.includes('>'+card.title+'</div>'));
      }
    }
    assert.match(await (await request(panel,previewUrl)).text(),/#123456/);
    const viewer=await launchRenderer();
    try{
      const page=await viewer.newPage({reducedMotion:'reduce'});
      await page.setViewportSize({width:375,height:716});
      const apiRequest=Promise.withResolvers(),bannerRequest=Promise.withResolvers();
      await page.route('**/api/events',route=>apiRequest.resolve(route),{times:1});
      await page.route('**/event-layout/**',route=>bannerRequest.resolve(route),{times:1});
      await page.goto(site+'/events/101-202',{waitUntil:'domcontentloaded'});
      const heading=page.locator('.detail-heading h1'),tickets=page.locator('.session-tickets');
      const cover=page.locator('.detail-hero > .placeholder-block');
      assert.ok(await heading.isVisible());
      assert.equal(await heading.textContent(),name);
      assert.ok(await page.locator('.detail-info').isVisible());
      assert.ok(await tickets.locator('a').isVisible());
      assert.equal(await tickets.locator('a').getAttribute('href'),event.url);
      assert.equal(await tickets.locator('button').count(),0);
      assert.ok(await cover.isVisible());
      assert.equal(await cover.evaluate(el=>getComputedStyle(el,'::after').animationName),'none');
      const heroBounds=await page.locator('.detail-hero').boundingBox();
      await (await apiRequest.promise).continue();
      await tickets.locator('.buy-tickets').waitFor();
      assert.equal(await tickets.locator('a').count(),0);
      assert.equal(await tickets.locator('button').count(),1);
      assert.ok(await page.locator('.detail-info').isHidden());
      assert.deepEqual(await page.locator('.detail-hero').boundingBox(),heroBounds);
      await page.evaluate(()=>document.fonts.ready);
      assert.deepEqual(await page.evaluate(()=>{
        const rect=s=>document.querySelector(s).getBoundingClientRect();
        const gap=(a,b)=>rect(b).top-rect(a).bottom;
        return [gap('.detail-heading','.session-tickets'),gap('.session-tickets','.description'),
          gap('.description','.disclaimer'),...['h1','.detail-start','.description','.disclaimer p'].map(s=>getComputedStyle(document.querySelector(s)).fontSize)];
      }),[24,48,48,'14px','10px','12px','12px']);
      assert.ok(await cover.isVisible());
      await (await bannerRequest.promise).continue();
      const banner=page.locator('.detail-hero iframe');
      await banner.contentFrame().locator('rect[fill="#123456"]').waitFor({state:'attached'});
      await cover.waitFor({state:'detached'});
      for(const width of [393,320,768]){
        await page.setViewportSize({width,height:716});
        await page.waitForFunction(()=>{
          const frame=document.querySelector('.detail-hero iframe');
          return Math.abs(frame.getBoundingClientRect().width-frame.parentElement.clientWidth)<1;
        },null,{timeout:3000});
        const bounds=await banner.boundingBox(),heading=await page.locator('.detail-heading').boundingBox();
        assert.ok(Math.abs(bounds.width/bounds.height-344/115)<0.01);
        assert.ok(Math.abs(heading.y-bounds.y-bounds.height-16)<1);
        // Check the paint at both far edges, not just the iframe dimensions.
        const {data,info}=await sharp(await page.locator('.detail-hero').screenshot()).removeAlpha().raw().toBuffer({resolveWithObject:true});
        for(const [x,y] of [[info.width-3,Math.floor(info.height/2)],[Math.floor(info.width/2),info.height-3]]){
          const offset=(y*info.width+x)*info.channels;
          assert.deepEqual([...data.subarray(offset,offset+3)],[18,52,86]);
        }
      }
      await page.setViewportSize({width:1280,height:720});
      await page.goto(site);
      for(const selector of ['.event-card .catalog-artwork','.story-flow-canvas > img']){
        const frame=page.locator(selector).first();
        await frame.scrollIntoViewIfNeeded();
        if(selector.endsWith('img')) await frame.evaluate(img=>img.decode());
        else await frame.contentFrame().locator('rect[fill="#123456"]').waitFor({state:'attached'});
        const image=await sharp(await frame.screenshot()).removeAlpha().raw().toBuffer({resolveWithObject:true});
        const center=(Math.floor(image.info.height/2)*image.info.width+Math.floor(image.info.width/2))*image.info.channels;
        assert.deepEqual([...image.data.subarray(center,center+3)],[18,52,86]);
      }
      for (const format of ['site','important']) {
        await page.goto(panel+'/event-cards/?'+new URLSearchParams({template:'basic',imported:solo,format}));
        const art=page.locator('.catalog-artwork');
        await art.contentFrame().locator('rect[fill="#123456"]').waitFor({state:'attached',timeout:5000});
        const screenshot=sharp(await art.screenshot());
        const {width,height}=await screenshot.metadata();
        const pixel=await screenshot.extract({left:Math.floor(width/2),top:Math.floor(height/2),width:1,height:1}).removeAlpha().raw().toBuffer();
        assert.deepEqual([...pixel],[18,52,86]);
        if (format==='site') assert.equal(await page.locator('.event-title').textContent(),solo);
      }
      const update={...bundle,archive:flowArchive};
      const nextPlan=await json(panel,'/api/template-manage',update);
      await json(panel,'/api/template-manage',{...update,apply:true,revision:nextPlan.revision});
      for (const url of [site,panel+'/event-cards/?'+new URLSearchParams({template:'basic',imported:solo})]) {
        await page.goto(url);
        const card=page.locator('.event-card:has(.site-flow)').first();
        const button=card.locator('.event-buy');
        await button.waitFor({timeout:5000});
        assert.equal(await button.textContent(),'Купить билет');
        assert.equal(await button.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 51, 102)');
        for (const width of [375,820]) {
          await page.setViewportSize({width,height:800});
          const title=card.locator('.event-title');
          await title.evaluate(el=>el.textContent='Длинное название мероприятия '.repeat(3));
          const titleBox=await title.boundingBox(),buttonBox=await button.boundingBox();
          assert.ok(titleBox.width>0 && titleBox.height>0 && titleBox.x+titleBox.width<=buttonBox.x);
        }
      }
      for(const width of [375,820]){
        await page.setViewportSize({width,height:700});
        const margins=await page.locator('.site-flow').evaluate(flow=>{
          const bg=flow.firstElementChild,outer=flow.getBoundingClientRect(),inner=bg.getBoundingClientRect();
          return [inner.left-outer.left,outer.right-inner.right,inner.top-outer.top,outer.bottom-inner.bottom]
            .map(distance=>distance*210/outer.height);
        });
        assert.ok(margins.every(value=>Math.abs(value-4)<0.05),'Figma STRETCH must preserve all four background insets');
      }
      const podkaty={...bundle,archive:await readFile(join(project,'publisher/staging/podkaty.zip'),'base64')};
      const statePlan=await json(panel,'/api/template-manage',podkaty);
      await json(panel,'/api/template-manage',{...podkaty,apply:true,revision:statePlan.revision});
      await page.goto(panel+'/event-cards/?'+new URLSearchParams({template:'basic',imported:solo}));
      const buy=page.locator('.site-flow .event-buy');
      const stroke=page.locator('.site-flow > [aria-hidden=true]').last();
      assert.match(await stroke.evaluate(el=>getComputedStyle(el).boxShadow),/rgb\(255, 73, 128\).*inset/);
      assert.equal(await stroke.evaluate(el=>getComputedStyle(el).pointerEvents),'none');
      const visibleState=()=>buy.locator('[data-button-state]:visible').getAttribute('data-button-state');
      await page.mouse.move(0,0);
      assert.equal(await visibleState(),'default');
      await buy.hover();
      assert.equal(await visibleState(),'hover');
      await page.mouse.down();
      assert.equal(await visibleState(),'pressed');
      await page.mouse.up();
      assert.equal(await visibleState(),'hover');
    }finally{await viewer.close();}
    await assert.rejects(json(panel,'/api/template-manage',{...bundle,apply:true,revision:plan.revision}));
    assert.ok((await json(panel,'/api/templates')).find(t=>t.key===solo).applications.some(f=>f.key==='post'));
    await json(panel,'/api/template-manage',{action:'rename',key:solo,name:'Сольный тест'});
    assert.equal((await json(panel,'/api/schedule-record?id=2')).record.template,'Сольный тест');
    assert.equal((await publicCard()).template,solo);
    assert.ok((await json(panel,'/api/templates')).find(t=>t.key==='Сольный тест')?.applications.length);
    for(const [origin,path] of [[panel,'/'],[site,'/'],[site,'/events/101-202']]){
      const page=await (await request(origin,path)).text();
      const assets=[...page.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css|svg))"/g)].map(m=>m[1]);
      assert.ok(assets.length);for(const asset of assets)await request(origin,asset);
    }
    for(const origin of [panel,site])assert.ok((await bytes(origin,'/MartianGrotesk.ttf')).length>1000);
    assert.equal(edits,1);
    const four='пьяные комики',lineup=[name,'Второй','Третий','Четвёртый'];
    const packaged=(await json(panel,'/api/templates')).find(t=>t.key===four);
    assert.deepEqual(new Set(packaged.webFormats),new Set(['site','important']));
    const select=async(mode,changes)=>json(panel,'/api/schedule-save',{id:2,mode,
      revision:(await json(panel,'/api/schedule-record?id=2')).revision,changes});
    await select('template',{template:four});
    assert.notDeepEqual(await bytes(panel,thumbnail),mini);
    const fourInput={...input,template:four,scope:'session',refreshPhoto:true,photoOnly:true,photoProvider:'aitunnel'};
    await assert.rejects(json(panel,'/api/render-posters',fourInput),/четырёх/);
    for(const [i,n] of lineup.slice(1).entries()){
      const face=await sharp({create:{width:64,height:64,channels:3,background:['#ff0000','#00ff00','#0000ff'][i]}}).png().toBuffer();
      await json(panel,'/api/comedians',{name:n,bytes:face.toString('base64')});
    }
    await select('session',{participants:lineup});
    const fourJob=await json(panel,'/api/render-posters',{...fourInput,background:true});
    let phase;
    for(let i=0;i<240;i++){
      phase=(await json(panel,'/api/poster-jobs')).find(j=>j.id===fourJob.id)?.phase;
      if(['done','uncertain','failed'].includes(phase))break;
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    assert.equal(phase,'done');
    assert.equal((await json(panel,'/api/poster-jobs')).find(j=>j.id===fourJob.id)?.photoProvider,'aitunnel');
    assert.equal(edits,5);
    const withFour=await publicCard();assert.ok(withFour.photo);
    const renderedFour=await (await request(panel,'/api/live-poster?row=2&format=post')).text();
    assert.ok(previewPhotoUrl(renderedFour));
    const assembled=await bytes(panel,originalUrl(renderedFour));
    for(const path of ['/api/web-template?format=site','/api/template-preview?format=post']){
      const preview=await (await request(panel,path+'&key='+encodeURIComponent(four))).text();
      assert.ok(preview.includes(assembled.toString('base64')));
    }
    for(const photo of [assembled,await bytes(site,withFour.photo)]){
      const samples=await sharp(photo).resize(2,2,{kernel:'nearest'}).removeAlpha().raw().toBuffer();
      assert.ok(samples.every((v,i)=>Math.abs(v-outputColors.flat()[i])<5));
    }
    const layout=await (await request(site,withFour.webLayouts.site)).text();
    for(let i=1;i<=4;i++)assert.ok(layout.includes('data-portrait-slot="'+i+'"'));
    const output=await bytes(panel,'/api/export-poster',{...fourInput,format:'post'});
    assert.equal((await sharp(output).metadata()).width,1080);
    const battleInput={...fourInput,template:'битва'};
    const battle=(await json(panel,'/api/templates')).find(t=>t.key===battleInput.template);
    assert.deepEqual([battle.groupPhoto,battle.portraitSlots],[true,4]);
    await select('template',{template:battle.key});
    assert.equal((await publicCard()).photo,null);
    await json(panel,'/api/render-posters',battleInput);
    assert.equal(edits,6);
    const groupCard=await publicCard();
    assert.ok(groupCard.photo && groupCard.photo!==withFour.photo);
    for(const url of Object.values(groupCard.webLayouts)){
      const html=await (await request(site,url)).text();
      assert.ok(html.includes('data-photo-composition="group-four"'));
      assert.match(url,/\?v=[a-f0-9]{64}$/);
      if(url===groupCard.webLayouts.banner)assert.match(html,/data:image\/webp;base64,/);
      else assert.ok(html.includes(groupCard.photo));
      assert.match((await request(site,url)).headers.get('cache-control'),/immutable/);
    }
    const battleBrowser=await launchRenderer();
    try{
      const page=await battleBrowser.newPage({viewport:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true});
      // The shared frame must preserve the exported artwork bounds and portrait.
      await page.goto(panel+'/event-cards/?template=basic&imported=шоу+для+женщин&format=important');
      const icon=page.locator('.story-art iframe').contentFrame();
      const bounds=await icon.locator('main img').last().evaluate(img=>{
        const bg=img.closest('[style*="background-image"]');
        const rect=bg.getBoundingClientRect();
        const photo=img.getBoundingClientRect();
        return [rect.left,rect.top,rect.right,rect.bottom,
          ...[photo.left,photo.top,photo.width,photo.height].map(Math.round)];
      });
      assert.deepEqual(bounds,[14,14,126,126,28,32,62,59]);
      const layers=page.locator('.story-icon > .story-rim, .story-icon > .story-outline, .story-icon > .story-art');
      assert.deepEqual(await layers.evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).clipPath.startsWith('path('))),[true,true,true]);
      for (const url of [site, panel+'/event-cards/?template=basic&imported=битва&format=important']) {
        await page.goto(url);
        const thumb=page.locator('.story-link').first();
        await thumb.scrollIntoViewIfNeeded();
        const photo=thumb.locator('.story-flow-canvas img');
        await photo.waitFor();
        const geometry=await photo.evaluate(async img=>{
          await img.decode();
          const canvas=img.closest('.story-flow-canvas');
          const mask=img.parentElement;
          const inner=mask.parentElement;
          return [canvas.offsetWidth,canvas.offsetHeight,inner.offsetLeft+inner.clientLeft,inner.offsetTop+inner.clientTop,inner.clientWidth,inner.clientHeight,mask.offsetWidth,mask.offsetHeight,
            getComputedStyle(mask).clipPath.startsWith('polygon('),getComputedStyle(img).objectFit,
            getComputedStyle(inner).backgroundImage.startsWith('linear-gradient(')];
        });
        assert.deepEqual(geometry,[140,140,14,14,112,112,82,98,true,'cover',true]);
        assert.equal(await thumb.locator('iframe').count(),0);
      }
      for(const url of [panel+'/event-cards/?'+new URLSearchParams({template:'basic',imported:'битва'}),site]){
        await page.goto(url);
        const card=page.locator('.event-card').filter({has:page.locator('.site-flow img[style*="object-fit"]')}).first();
        const photo=card.locator('img[style*="object-fit"]').first();
        await photo.waitFor({timeout:5000});
        assert.equal(await photo.evaluate(el=>getComputedStyle(el).objectFit),'cover');
        assert.match(await photo.evaluate(el=>getComputedStyle(el.parentElement).clipPath),/^polygon\(/);
        if(url.startsWith(panel))assert.equal(await card.locator('.event-caption').innerText(),'Комики смешно отвечают\nна вопросы');
      }
    }finally{await battleBrowser.close();}
    for(const format of ['qtickets','post','story']){
      const html=await (await request(panel,'/api/live-poster?row=2&format='+format)).text();
      assert.ok(previewPhotoUrl(html));
      assert.deepEqual(await bytes(panel,originalUrl(html)),processed);
    }
    await select('session',{participants:[...lineup].reverse()});
    const changed=await publicCard();
    assert.equal(changed.photo,null);
    assert.notEqual(changed.webLayouts.important,groupCard.webLayouts.important);
    const outdated=await fetch(site+groupCard.webLayouts.important,{redirect:'manual'});
    assert.equal(outdated.status,302);
    assert.equal(outdated.headers.get('location'),changed.webLayouts.important);
    assert.deepEqual(await readdir(panelCwd),[]);
    assert.deepEqual(await readdir(siteCwd),[]);
    assert.ok((await readdir(join(data,'.publisher','backups'))).some(file=>file.endsWith('.sqlite')));
    assert.equal(JSON.parse(await readFile(join(data,'.publisher','poster-jobs',job.id+'.json'))).phase,'done');
    // Restart while the thumbnail renderer is still warm.
    await bytes(panel,thumbnail);
    await services.shift().stop();
    const restarted=await boot('publisher/server.mjs',siteCwd);
    assert.equal((await json(restarted,'/api/poster-jobs')).find(j=>j.id===job.id)?.phase,'done');
    assert.equal((await json(restarted,'/api/schedule-record?id=2')).record.caption,'Подпись во время обработки');
    assert.deepEqual(await bytes(restarted,originalUrl(html)),processed);
  }finally{
    await Promise.all(services.map(service=>service.stop()));
    await close(upstream);
    await rm(root,{recursive:true,force:true});
  }
});

test('calendar review reads iCal and provod.ai, edits a draft, adds a session and deduplicates retries',{timeout:90000},async()=>{
  const root=await mkdtemp(join(tmpdir(),'tomediya-calendar-'));
  const services=[];
  const data=join(root,'shared'),cwd=join(root,'panel');
  let calls=0;
  const existing='Существующее шоу';
  const upstream=http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://fixture');
    const send=json=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(json));};
    if(url.pathname.startsWith('/api/rest/v1/'))return send({data:[],paging:{total:0}});
    if(url.pathname==='/calendar/ical/shows%40calendar/private-fixture/basic.ics'){
      res.setHeader('content-type','text/calendar');
      return res.end(['BEGIN:VCALENDAR','VERSION:2.0','X-WR-CALNAME:Афиша',
        'BEGIN:VEVENT','UID:new@google.com','DTSTART:20990102T183500Z','SUMMARY:Премьера','LOCATION:Клуб',
        'DESCRIPTION:Анонс.\\nВажно! Вход с 18 лет.','END:VEVENT',
        'BEGIN:VEVENT','UID:show@google.com','DTSTART;VALUE=DATE:20990104','SUMMARY:'+existing,'END:VEVENT',
        'BEGIN:VEVENT','UID:outside','DTSTART:20990104T170000Z','SUMMARY:За пределами периода','END:VEVENT',
        'BEGIN:VEVENT','UID:cancel','DTSTART:20990104T102000Z','STATUS:CANCELLED','END:VEVENT','END:VCALENDAR'].join('\r\n'));
    }
    if(url.pathname==='/v1/chat/completions'){
      calls++;
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const payload=JSON.parse(Buffer.concat(chunks));
      assert.equal(req.headers.authorization,'Bearer fixture');
      assert.equal(payload.model,'gpt-4.1-mini');
      const data=JSON.parse(payload.messages[1].content);
      assert.ok(!JSON.stringify(payload).includes('private-fixture'));
      assert.equal(data.events.length,2);
      assert.equal(data.events[0].date,'2099-01-03');assert.equal(data.events[0].time,'01:35');
      assert.equal(data.events[0].text,'Анонс.\nВажно! Вход с 18 лет.');
      const fields=payload.response_format.json_schema.schema.properties.events.items.required;
      const events=data.events.map((entry,index)=>({...Object.fromEntries(fields.map(key=>[key,''])),
        index,relevant:true,name:entry.title,description:'Анонс.',disclaimer:'Важно! Вход с 18 лет.',
        participants:['Тестовый комик'],venue:'Клуб',scheme:'Место в зале',general:'450',timeHint:index===1?'19:30':''}));
      return send({choices:[{message:{content:JSON.stringify({events})}}]});
    }
    res.writeHead(404);res.end();
  });
  let browser;
  try{
    const fixture=await listen(upstream);
    await mkdir(cwd);
    const values={'Название':existing,'Дата':'02.01.2099','Начало':'18:00','ID мероприятия Qtickets':'101','Описание':'Исходное описание.'};
    importSchedule([headers,headers.map(k=>values[k]||'')],join(data,'.publisher','schedule.sqlite'));
    const env={PATH:process.env.PATH,TOMEDIYA_DATA_DIR:data,TEST_SERVICE_ORIGIN:fixture,QTICKETS_TOKEN:'fixture',PROVOD_API_KEY:'fixture'};
    const service=await startService('publisher/server.mjs',cwd,env);services.push(service);
    const panel=service.origin;
    assert.deepEqual(await json(panel,'/api/calendar-status'),{connected:false,name:''});
    await assert.rejects(json(panel,'/api/calendar-feed',{url:'http://localhost/private.ics'}),/адрес iCal/);
    browser=await launchRenderer();
    const page=await browser.newPage();await page.goto(panel);
    await page.getByRole('button',{name:'Импорт из Google Календаря'}).click();
    const dialog=page.getByRole('dialog');
    await dialog.getByLabel('Ссылка iCal').fill('https://calendar.google.com/calendar/ical/shows%40calendar/private-fixture/basic.ics');
    await dialog.getByRole('button',{name:'Подключить календарь'}).click();
    await dialog.getByText('Афиша',{exact:true}).waitFor();
    assert.deepEqual(await json(panel,'/api/calendar-status'),{connected:true,name:'Афиша'});
    await dialog.locator('input[type=date]').nth(0).fill('2099-01-03');
    await dialog.locator('input[type=date]').nth(1).fill('2099-01-04');
    await dialog.getByRole('button',{name:'Разобрать события'}).click();
    const first=dialog.locator('.calendar-row').nth(0),second=dialog.locator('.calendar-row').nth(1);
    await second.waitFor();
    assert.equal(calls,1);
    assert.equal((await json(panel,'/api/preview')).groups.length,1);
    await first.getByText('Проверить и исправить').click();
    await first.getByLabel('Название',{exact:true}).fill('Проверенная премьера');
    await second.getByText('Проверить и исправить').click();
    assert.equal(await second.getByLabel('Начало по Томску').inputValue(),'19:30');
    await page.route('**/api/calendar-save',async route=>{
      const body=route.request().postDataJSON();
      const invalid=structuredClone(body);
      invalid.rows[1].time='25:00';
      await assert.rejects(json(panel,'/api/calendar-save',invalid),/время/);
      assert.equal((await json(panel,'/api/preview')).groups.length,1);
      await route.continue();
    });
    const saveResponse=page.waitForResponse(r=>r.url().endsWith('/api/calendar-save'));
    await dialog.getByRole('button',{name:'Сохранить выбранные (2)'}).click();
    const response=await saveResponse;
    assert.deepEqual(await response.json(),{saved:2,skipped:0});
    assert.deepEqual(await json(panel,'/api/calendar-save',response.request().postDataJSON()),{saved:0,skipped:2});
    const groups=(await json(panel,'/api/preview')).groups;
    const draft=groups.find(g=>g.title==='Проверенная премьера'),session=groups.find(g=>g.title===existing);
    assert.equal(draft.local.time,'01:35');assert.equal(draft.local.disclaimer,'Важно! Вход с 18 лет.');
    assert.equal(session.records.length,2);assert.equal(session.local.description,'Исходное описание.');
    const repeated=await json(panel,'/api/calendar-review',{from:'2099-01-03',to:'2099-01-04'});
    assert.deepEqual([repeated.total,repeated.skipped],[0,2]);
  }finally{
    await browser?.close();
    await Promise.all(services.map(service=>service.stop()));
    await close(upstream);
    await rm(root,{recursive:true,force:true});
  }
});

test('первый сеанс: автосохранение состава не мешает сохранить дату и время', {timeout:30000}, async()=>{
  const root=await mkdtemp(join(tmpdir(),'tomediya-session-'));
  const upstream=http.createServer((req,res)=>{
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({data:[],paging:{total:0}}));
  });
  let browser,service;
  try{
    const fixture=await listen(upstream);
    importSchedule([headers,headers.map(k=>k==='Название'?'Другое шоу':'')],join(root,'.publisher','schedule.sqlite'));
    service=await startService('publisher/server.mjs',root,{PATH:process.env.PATH,HOME:root,
      TOMEDIYA_DATA_DIR:root,TEST_SERVICE_ORIGIN:fixture,QTICKETS_TOKEN:'fixture'});
    const {origin}=service;
    browser=await launchRenderer();
    const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Europe/Moscow'});
    page.setDefaultTimeout(5000);
    await page.goto(origin);
    await page.getByRole('button',{name:'Добавить мероприятие',exact:true}).click();
    const session=page.locator('#session-3');
    const date=session.locator('.session-date input:not([type=hidden])');
    const time=session.getByLabel('Время начала по Томску');
    const save=session.getByRole('button',{name:'Сохранить',exact:true});
    await date.focus();
    await date.pressSequentially('15012099');
    await time.fill('22:00');
    const comic=session.getByRole('combobox',{name:'Добавить комика'});
    await comic.fill('Артём');
    await comic.press('Enter');
    await session.locator('.participant-chip').filter({hasText:'Артём'}).waitFor();
    const result=page.waitForResponse(r=>r.url().endsWith('/api/schedule-save'));
    await save.click();
    const response=await result;
    assert.equal(response.status(),200,await response.text());
    const {record}=await json(origin,'/api/schedule-record?id=3');
    assert.deepEqual([record.date,record.time,record.participants],['15.01.2099','22:00',['Артём']]);
    await save.waitFor({state:'hidden'});

    // A second editor moves the session between lineup autosave and the following preview.
    await time.fill('22:15');
    await page.route('**/api/preview',async route=>{
      const {revision}=await json(origin,'/api/schedule-record?id=3');
      await json(origin,'/api/schedule-save',{id:3,mode:'session',revision,changes:{time:'22:30'}});
      await route.continue();
    },{times:1});
    await comic.fill('Алина');
    await comic.press('Enter');
    await session.locator('.participant-chip').filter({hasText:'Алина'}).waitFor();
    await save.click();
    await session.getByText('Сеанс изменился.',{exact:false}).waitFor();
    await session.getByRole('button',{name:'Отмена',exact:true}).click();
    assert.equal(await time.inputValue(),'22:30');
    const final=await json(origin,'/api/schedule-record?id=3');
    assert.deepEqual([final.record.time,final.record.participants],['22:30',['Артём','Алина']]);
  }finally{
    await browser?.close();
    await service?.stop();
    await close(upstream);
    await rm(root,{recursive:true,force:true});
  }
});

test('новая дата в панели получает правила Qtickets, изменения подтверждаются до отправки',{timeout:45000},async()=>{
  const root=await mkdtemp(join(tmpdir(),'tomediya-price-check-'));
  const services=[],writes=[];
  const donor={...show,prices:[{id:7,default_price:600,color_theme:2,modifiers:[
    {type:'date',value:'450',active_from:'2099-01-01T14:00:00+03:00',active_to:'2099-01-02T14:00:00+03:00',sales_count_value:''},
    {type:'sales_count',value:'800',active_from:'',active_to:'',sales_count_value:'20'}
  ]}],scheme_properties:{zones:{BAR:{price_id:'7'}}}};
  const shows=[donor];
  let selected=[];
  const upstream=http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://fixture');
    const payload=JSON.parse(url.searchParams.get('payload'));
    let data;
    if(req.method==='GET'&&url.pathname.endsWith('/events'))data=[event];
    else if(req.method==='GET'&&url.pathname.endsWith('/shows/202'))data=donor;
    else if(req.method==='GET'&&url.pathname.endsWith('/shows')){
      if(payload.select.includes('prices.id'))selected=payload.select;
      data=shows;
    }else if(req.method==='PUT'&&url.pathname==='/api/rest/v1/events/101'){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const submission=JSON.parse(Buffer.concat(chunks)).data.shows;
      writes.push(submission);
      shows.push({...submission[1],id:209,event_id:101,is_active:1});
      data={id:101};
    }else{res.writeHead(404);res.end();return;}
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({data,paging:{total:data.length}}));
  });
  let browser;
  try{
    const fixture=await listen(upstream);
    const rows=['02.01.2099','09.01.2099'].map((date,i)=>({
      'Название':name,'Дата':date,'Начало':'18:00','ID мероприятия Qtickets':101,'ID сеанса Qtickets':i===0?202:''
    }));
    importSchedule([headers,...rows.map(row=>headers.map(k=>row[k]||''))],join(root,'.publisher','schedule.sqlite'));
    const service=await startService('publisher/server.mjs',root,{PATH:process.env.PATH,HOME:root,
      TOMEDIYA_DATA_DIR:root,TEST_SERVICE_ORIGIN:fixture,QTICKETS_TOKEN:'fixture'});
    services.push(service);
    const {origin}=service;
    browser=await launchRenderer();
    const page=await browser.newPage({viewport:{width:375,height:815}});
    page.setDefaultTimeout(7500);
    await page.goto(origin);
    await page.getByRole('button',{name:'Опубликовать сеанс',exact:true}).click();
    assert.ok(selected.includes('prices.modifiers')&&selected.includes('prices.color_theme'));
    const dialog=page.getByRole('dialog');
    await dialog.getByText('Бар · 600',{exact:false}).waitFor();
    await dialog.getByRole('button',{name:'По дате'}).click();
    const manual=dialog.locator('.price-rule').last();
    const manualPeriod=await manual.locator('input').evaluateAll(fields=>fields.map(field=>field.value));
    await dialog.getByRole('button',{name:'Сдвинуть к новому сеансу'}).click();
    assert.deepEqual(await manual.locator('input').evaluateAll(fields=>fields.map(field=>field.value)),manualPeriod);
    const approve=dialog.getByRole('checkbox');
    assert.ok(await approve.isDisabled());
    await manual.getByRole('button',{name:'Удалить правило'}).click();
    await approve.check();
    await dialog.getByRole('button',{name:'Поднять правило'}).last().click();
    assert.ok(!await approve.isChecked());
    await dialog.getByLabel('Новая цена в рублях').first().fill('950');
    assert.equal(writes.length,0);
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await approve.check();
    const submitted=page.waitForResponse(r=>r.url().endsWith('/api/publish-session'));
    await dialog.getByRole('button',{name:'Опубликовать сеанс',exact:true}).click();
    const response=await submitted;
    assert.equal(response.status(),200,await response.text());
    assert.equal(writes.length,1);
    const [existing,added]=writes[0];
    assert.deepEqual(existing,{id:202});
    assert.deepEqual(added.scheme_properties.zones.BAR,{price_id:'#0'});
    assert.deepEqual(added.prices,[{default_price:600,color_theme:2,modifiers:[
      {...donor.prices[0].modifiers[1],value:'950'},
      {...donor.prices[0].modifiers[0],active_from:'2099-01-08T14:00:00+03:00',active_to:'2099-01-09T14:00:00+03:00'}
    ]}]);
  }finally{
    await browser?.close();
    await Promise.all(services.map(service=>service.stop()));
    await close(upstream);
    await rm(root,{recursive:true,force:true});
  }
});

test('БЖВ: шесть масок с большим PNG не переполняют канал Chromium', {timeout:45000}, async()=>{
  const {capture,documentHtml}=await import('../publisher/html-posters.mjs');
  const colors=[[236,21,31],[15,193,44],[22,31,217],[230,218,34],[211,25,209],[12,192,237]];
  const sheet=(cells,edge)=>sharp(Buffer.from(cells.flat()),{raw:{width:3,height:2,channels:3}})
    .resize(edge*3,edge*2,{kernel:'nearest'}).png({compressionLevel:0}).toBuffer();
  const photo=await sheet(colors,1024);
  // Six inline base64 copies of this PNG would exceed Chromium's 100 MiB limit.
  assert.ok(6*4*Math.ceil(photo.length/3)>100*1024*1024);
  const size=[192,32];
  const html=documentHtml(colors.map((_,i)=>
    `<div data-portrait-slot="${i+1}" style="position:absolute;left:${32*i}px;top:0;width:32px;height:32px;clip-path:circle(15px)">`+
    `<img src="{{PHOTO}}" style="position:absolute;width:96px;height:64px;left:-${32*(i%3)}px;top:-${32*Math.floor(i/3)}px"></div>`
  ).join(''),...size);
  const browser=await launchRenderer();
  try{
    async function check(bytes,expected){
      const png=await capture(browser,html,size,1,{photo:bytes});
      const {data,info}=await sharp(png).removeAlpha().raw().toBuffer({resolveWithObject:true});
      assert.deepEqual([info.width,info.height],size);
      for(const [i,color] of expected.entries()){
        const offset=(16*info.width+32*i+16)*3;
        assert.deepEqual([...data.subarray(offset,offset+3)],color,'Портрет '+(i+1));
      }
    }
    await check(photo,colors);
    const next=colors.toReversed();
    await check(await sheet(next,32),next);
  }finally{await browser.close();}
});
