const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const express = require('express');
const { historyResponse } = require('../dashboard/nc2/history.cjs');
const { mountChat } = require('../dashboard/chat/service.cjs');

function cursor(rows) {
  return {
    sort() { return this; },
    limit(size) { return cursor(rows.slice(0, size)); },
    async toArray() { return rows; }
  };
}

test('NC2 rejects invalid range readings and records timestamp of the first extremum', async () => {
  const readings = [0, 1.9, 2, 400, 401, 2, null];
  const start = Date.parse('2026-12-15T17:00:00.000Z');
  const collection = {
    find(filter) {
      assert.equal(filter.kind, 'sensing');
      assert.equal(filter.recordedAt.$gte.getTime(), start);
      assert.equal(filter.recordedAt.$lt.getTime(), start + 24 * 60 * 60 * 1000);
      const { $gte, $lte, $type } = filter.distanceCm;
      assert.deepEqual([$gte, $lte, $type], [2, 400, 'number']);
      return cursor(readings.map((distanceCm, index) => ({ distanceCm, recordedAt: new Date(start + 1000 * index) }))
        .filter(row => typeof row.distanceCm === $type && row.distanceCm >= $gte && row.distanceCm <= $lte));
    }
  };
  const { statusCode, payload } = await historyResponse(collection, { metric: 'distanceCm', from: '2026-12-16', to: '2026-12-16' });
  assert.equal(statusCode, 200);
  assert.equal(payload.count, 3);
  assert.equal(payload.min, 2);
  assert.equal(payload.minAt, start + 2000);
  assert.equal(payload.max, 400);
  assert.equal(payload.maxAt, start + 3000);
  assert.equal(payload.mean, 404 / 3);
});

test('NC2 retains extrema from samples and weights buckets by count', async () => {
  const start = Date.parse('2026-12-15T17:00:00.000Z');
  const collection = {
    find() { return cursor(Array(361)); },
    aggregate([, { $bucket: { output } }]) {
      assert.deepEqual(output.smallest.$top.sortBy, { temperature: 1, recordedAt: 1 });
      assert.deepEqual(output.largest.$top.sortBy, { temperature: -1, recordedAt: 1 });
      assert.deepEqual(output.largest.$top.output, { value: '$temperature', at: '$recordedAt' });
      return cursor([
        { firstAt: new Date(start), lastAt: new Date(start + 180000), count: 360, value: 25, sum: 9000,
          smallest: { value: 20, at: new Date(start + 1000) }, largest: { value: 30, at: new Date(start + 2000) } },
        { firstAt: new Date(start + 240000), lastAt: new Date(start + 240000), count: 1, value: 45, sum: 45,
          smallest: { value: 45, at: new Date(start + 240000) }, largest: { value: 45, at: new Date(start + 240000) } }
      ]);
    }
  };
  const { statusCode, payload } = await historyResponse(collection, { metric: 'temperature', from: '2026-12-16', to: '2026-12-16' });
  assert.equal(statusCode, 200);
  assert.equal(payload.aggregated, true);
  assert.deepEqual(payload.points, [{ at: start + 90000, value: 25 }, { at: start + 240000, value: 45 }]);
  assert.equal(payload.count, 361);
  assert.equal(payload.mean, 9045 / 361);
  assert.equal(payload.minAt, start + 1000);
  assert.equal(payload.maxAt, start + 240000);
});

async function testChat(t, options) {
  const app = express();
  function asTestUser(req, res, next) {
    req.classroomUser = { username: req.get('x-test-username') || 'test-user' };
    next();
  }
  mountChat(app, { getState: () => ({}), auth: { requireUser: asTestUser, requireCsrf: (_, __, next) => next() }, ...options });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return async (question, username = 'test-user') => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/classroom/chat`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-test-username': username },
      body: JSON.stringify(typeof question === 'string' ? { question } : question)
    });
    return { status: res.status, ...await res.json() };
  };
}


test('NC9 reports stale samples and uses the selected historical range', async t => {
  const range = {metric:'temperature', from:'2026-12-01', to:'2026-12-02'};
  const ask = await testChat(t, {
    getState: () => ({online:false,cb1:{temperature:28,receivedAt:Date.now()-60000}}),
    archive: {history: async query => {
      assert.deepEqual(query, range);
      return {statusCode:200,payload:{count:2,min:25,max:29,mean:27}};
    }}
  });
  assert.match((await ask('Nhiệt độ?')).answer, /mẫu cũ/);
  assert.match((await ask({question:'Trung bình?',range})).answer, /27 °C/);
});
