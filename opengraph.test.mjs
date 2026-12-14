import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parse} from 'parse5';
import {socialHead} from './opengraph.mjs';
import {bundledOpenGraph} from './web-template.mjs';
import {validateHtml} from './publisher/html-posters.mjs';
import previews from './assets/event-opengraph.json' with {type:'json'};

test('Open Graph uses the local date, escapes editorial text and versions the JPEG',()=>{
  const event={id:'99-4',title:'Тест "$&" </title><script>',description:'A & B',start:'2099-01-03T18:00:00Z'};
  const html=socialHead('<title>Событие</title>','https://stage.tomediya.ru',event,{version:'abc',values:{time:'01:00'}});
  const head=parse(html).childNodes[0].childNodes[0];
  const tags=Object.fromEntries(head.childNodes.filter(node=>node.tagName==='meta').map(n=>n.attrs.map(a=>a.value)));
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
    validateHtml(layout.html);
  }
  for(const [alias,key] of [['Комедийная битва','битва'],['Шоу для женщин','стендап для женщин'],['Съемка сольника','съёмка сольника']])
    assert.equal(bundledOpenGraph(alias),bundledOpenGraph(key));
});
