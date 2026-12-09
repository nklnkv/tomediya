import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createReader} from './qtickets-read.mjs';

test('стенд читает списки и схему с соответствующим ключом и отклоняет операции записи', async t => {
  const calls = [];
  const reader = createReader({rest:'catalog', partners:'seats'}, async (url, opts) => {
    calls.push([url, opts.method, opts.headers.Authorization, opts.redirect]);
    return Response.json({data:[]});
  });
  reader.listen(0, '127.0.0.1');
  await once(reader, 'listening');
  t.after(() => new Promise(resolve => reader.close(resolve)));
  const base = 'http://127.0.0.1:' + reader.address().port;
  const list = '/api/rest/v1/shows?payload=%7B%7D';
  const map = '/api/partners/v1/events/seatmap/11/22';
  for (const path of [list,map]) {
    const res = await fetch(base + path);
    assert.deepEqual(await res.json(), {data:[]});
  }
  for (const method of ['POST','PUT','PATCH','DELETE']) {
    assert.equal((await fetch(base + list,{method})).status,405);
  }
  assert.equal((await fetch(base + '/api/rest/v1/orders')).status,404);
  assert.equal((await fetch(base + '/api/rest/v1/events?_method=DELETE')).status,400);
  assert.deepEqual(calls, [
    ['https://qtickets.ru' + list, 'GET', 'Bearer catalog', 'error'],
    ['https://qtickets.ru' + map, 'GET', 'Bearer seats', 'error']
  ]);
});
