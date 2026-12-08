import assert from 'node:assert/strict';
import {devices, webkit} from 'playwright-core';

const browser = await webkit.launch();
try {
  const page = await browser.newPage({...devices['iPhone 16']});
  const errors = [];
  let documents = 0;
  page.on('crash', () => errors.push('WebKit page crashed'));
  page.on('pageerror', error => errors.push(error.message));
  page.on('load', () => documents++);
  await page.goto(process.env.SCROLL_TEST_URL || 'http://127.0.0.1:3000/', {waitUntil:'load'});
  const cards = page.locator('#events > .event-list-item');
  await cards.first().waitFor();
  const initial = await cards.count();
  const days = await page.locator('#dates .date').count();
  const frames = () => page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  async function scroll(top) {
    await page.evaluate(y => window.scrollTo({top:y, behavior:'instant'}), top);
    await frames();
  }
  // Exercise incremental loading before repeatedly reversing direction on the full list.
  for (let i = 0; i <= days && await page.locator('#events.has-more').count(); i++) {
    const edge = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    await scroll(Math.max(0, edge - 140));
    await scroll(Math.max(0, edge - 480));
    await scroll(await page.evaluate(() => document.documentElement.scrollHeight));
  }
  assert.equal(await page.locator('#events.has-more').count(), 0, 'List stopped loading');
  const count = await cards.count();
  assert.ok(count >= days && count >= initial);
  const extent = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  const step = Math.max(1, Math.round(page.viewportSize().height * 0.85));
  assert.ok(extent > step, 'The fixture needs more than one screen of events');
  await scroll(extent / 2);
  const incoming = await cards.evaluateAll(items => {
    const top = document.querySelector('header').getBoundingClientRect().bottom;
    const bottom = document.querySelector('nav').getBoundingClientRect().top;
    const above = items.findLast(item => item.getBoundingClientRect().bottom <= top);
    const below = items.find(item => item.getBoundingClientRect().top >= bottom);
    return [above,below].map(item => item && ({
      opacity:Number(getComputedStyle(item).opacity),
      angle:parseFloat(item.style.getPropertyValue('--wheel-tilt'))
    }));
  });
  assert.ok(incoming.every(row => row?.opacity === 0.1), 'Incoming cards should already be dimmed on both edges');
  assert.ok(await cards.evaluateAll(items => items.every(item =>
    getComputedStyle(item.querySelector('.event-face')).filter === 'none')), 'Scrolling should not blur any card');
  assert.ok(incoming[0].angle > 0 && incoming[1].angle < 0, 'Incoming cards should already tilt in opposite directions');
  for (let pass = 0; pass < 10; pass++) {
    for (let y = extent; y > 0; y -= step) await scroll(y);
    await scroll(0);
    for (let y = step; y < extent; y += step) await scroll(y);
    await scroll(extent);
    await scroll(extent - 120);
    await scroll(extent + step);
    assert.ok(await page.evaluate(() => Math.abs(document.documentElement.scrollHeight - innerHeight - scrollY) < 2), 'Did not reach the bottom');
    const tilted = await cards.evaluateAll(items => items.filter(item => getComputedStyle(item).perspective !== 'none').length);
    assert.ok(tilted <= 4, `Single column retained perspective on ${tilted} cards`);
  }
  await scroll(0);
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  assert.equal(await cards.count(), count);
  assert.equal(documents, 1, 'Unexpected page reload');
  assert.deepEqual(errors, []);
  console.log(`WebKit: 10 round trips, ${initial} → ${count} cards, ${days} dates, no crash or reload.`);
} finally {
  await browser.close();
}
