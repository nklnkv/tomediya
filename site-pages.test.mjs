import test from 'node:test';
import assert from 'node:assert/strict';
import {eventPage, homePage, sitemap, upcoming} from './site-pages.mjs';

const event = {
  id:'17-23', title:'Шоу «А & Б»', start:'2099-01-03T17:30:00.000Z',
  venue:'Клуб', address:'ул. Примерная, 1', price:500, currency:'RUB',
  poster:'https://example.org/poster.jpg', url:'https://example.org/?event=17&show=23'
};

test('список и карта сайта не содержат прошедшие сеансы из кеша', () => {
  const events = upcoming([event, {...event,id:'17-22',start:'2099-01-03T16:30:00Z'}],
    Date.parse('2099-01-03T17:00:00Z'));
  for (const body of [homePage(events),sitemap(events)]) {
    assert.match(body, /\/events\/17-23/);
    assert.doesNotMatch(body, /\/events\/17-22/);
  }
  assert.match(homePage(events), /4 января 2099 г., 00:30/);
  assert.equal((sitemap([]).match(/<loc>/g) || []).length, 1);
});

test('до загрузки JavaScript сеанс и ссылка на билеты доступны в HTML', () => {
  const page = eventPage(event);
  assert.match(page, /<article id="detail">/);
  assert.match(page, /<h1>Шоу «А &amp; Б»<\/h1>/);
  assert.match(page, /<p class="detail-info">Клуб, Томск, ул\. Примерная, 1 · Билеты от 500 ₽<\/p>/);
  assert.equal(page.split('href="https://example.org/?event=17&amp;show=23"').length - 1, 1);
  assert.doesNotMatch(eventPage({...event, url:null}), /Билеты на Qtickets/);
});

test('экранирует данные Qtickets отдельно для HTML и JSON-LD', () => {
  const injection = '</script><img src=x onerror="alert(1)"> $& {{title}}';
  const detail = eventPage({...event, description:injection, disclaimer:injection});
  assert.doesNotMatch(detail, /<img src=x/);
  assert.match(detail, /&lt;\/script&gt;.*\$&amp; {{title}}/);
  assert.match(detail, /event=17&amp;show=23/);
  const schema = JSON.parse(detail.match(/<script type="application\/ld\+json">(.+?)<\/script>/s)[1]);
  assert.equal(schema.description, injection);
  assert.equal(schema.name, event.title);
  assert.equal(schema.offers.price, 500);
  assert.equal(schema.location.address.streetAddress, event.address);
  assert.doesNotMatch(eventPage({...event, price:null}), /"offers"/);
  assert.doesNotMatch(homePage([{...event, title:injection}]), /<img src=x/);
});
