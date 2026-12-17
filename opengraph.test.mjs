import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parse} from 'parse5';
import {createPreviewCache,socialHead} from './opengraph.mjs';
import {bundledOpenGraph} from './web-template.mjs';
import {validateHtml} from './publisher/html-posters.mjs';
import previews from './assets/event-opengraph.json' with {type:'json'};

test('Open Graph uses the local date, escapes editorial text and versions the JPEG',()=>{
  const event={id:'99-4',title:'Тест "$&" </title><script>',description:'A & B',start:'2099-01-03T18:00:00Z'};
  const html=socialHead('<head><title>Событие</title><meta name="description" content="Расписание"></head>','https://stage.tomediya.ru',event,{version:'abc',values:{time:'01:00'}});
  const head=parse(html).childNodes[0].childNodes[0];
  const tags=Object.fromEntries(head.childNodes.filter(node=>node.tagName==='meta').map(n=>n.attrs.map(a=>a.value)));
  assert.deepEqual(head.childNodes.filter(n=>n.tagName==='title').map(n=>n.childNodes[0].value),['Событие']);
  assert.equal(head.childNodes.filter(n=>n.attrs?.some(a=>a.name==='name' && a.value==='description')).length,1);
  assert.equal(tags.description,'Расписание');
  assert.equal(tags['og:title'],event.title+' — Томедия');
  assert.match(tags['og:description'],/^4 января · 01:00 .*A & B$/);
  assert.equal(tags['og:image'],'https://stage.tomediya.ru/opengraph/99-4.jpg?v=abc');
  assert.equal(tags['twitter:image'],tags['og:image']);
  assert.ok(!html.includes('<script>'));
});

test('All Figma social layouts bind event fields, including templates renamed in the catalog',()=>{
  assert.equal(Object.keys(previews).length,17);
  for(const name of Object.keys(previews)){
    const layout=bundledOpenGraph(name);
    assert.deepEqual(layout.canvas,[1200,630]);
    assert.match(layout.html,/data-field="description"/);
    if(layout.usesSchedule===false)assert.doesNotMatch(layout.html,/data-field="(?:date|time)"/);
    validateHtml(layout.html);
  }
  for(const [alias,key] of [['Комедийная битва','битва'],['Шоу для женщин','стендап для женщин'],['Съемка сольника','съёмка сольника']])
    assert.equal(bundledOpenGraph(alias),bundledOpenGraph(key));
});

test('Social previews render once per version and a new schedule replaces pending background work',async()=>{
  const ready=Promise.withResolvers(),resume=Promise.withResolvers();
  let launched=0,closed=0;
  const rendered=[];
  const cache=createPreviewCache(async()=>{
    launched++;
    return {close(){closed++;}};
  },async(_browser,{version})=>{
    rendered.push(version);
    if(version==='a'){ready.resolve();await resume.promise;}
    return Buffer.from(version);
  });
  const a={version:'a'},b={version:'b'};
  const first=cache.warm([a,{version:'stale'}]);
  await ready.promise;
  const hit=cache.get(a);
  const latest=cache.warm([a,b,b,{version:'c'}]);
  resume.resolve();
  await Promise.all([first,latest]);
  assert.equal((await hit).toString(),'a');
  assert.equal((await cache.get(b)).toString(),'b');
  await cache.warm([a,b]);
  assert.deepEqual(rendered,['a','b','c']);
  assert.equal(launched,2);
  assert.equal(closed,launched);
});

test('A requested preview jumps ahead of the remaining background work',async()=>{
  const ready=Promise.withResolvers(),resume=Promise.withResolvers(),rendered=[];
  const cache=createPreviewCache(async()=>({close(){}}),async(_browser,{version})=>{
    rendered.push(version);
    if(version==='first'){ready.resolve();await resume.promise;}
    return Buffer.from(version);
  });
  const warm=cache.warm([{version:'first'},{version:'last'}]);
  await ready.promise;
  const direct=cache.get({version:'requested'});
  resume.resolve();
  await Promise.all([warm,direct]);
  assert.deepEqual(rendered,['first','requested','last']);
});
