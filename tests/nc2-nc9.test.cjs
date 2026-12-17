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
  function asTestViewer(req, res, next) {
    req.classroomUser = { username: req.get('x-test-username') || 'test-viewer' };
    next();
  }
  mountChat(app, { getState: () => ({}), auth: { requireUser: asTestViewer, requireCsrf: (_, __, next) => next() }, ...options });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return async (question, username = 'test-viewer') => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/classroom/chat`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-test-username': username },
      body: JSON.stringify({ question })
    });
    return { status: res.status, ...await res.json() };
  };
}

test('NC9 selects live light units and prioritizes a current reading over today', async t => {
  const now = Date.now();
  const state = { online: true, lightMeasurement: { percent: 68, receivedAt: now }, cb1: { temperature: 27.6, receivedAt: now } };
  const chat = await testChat(t, { getState: () => state, archive: { history() { throw new Error('Current readings must not query history'); } } });

  assert.match((await chat('Ánh sáng hiện tại bao nhiêu phần trăm?')).answer, /68%/u);
  assert.match((await chat('Nhiệt độ hiện tại hôm nay?')).answer, /27,6 °C/u);
  state.lightMeasurement.adc = 2800;
  assert.match((await chat('ADC hiện tại?')).answer, /2\.800 ADC/u);
  const general = await chat('Cho tôi biết ánh sáng');
  assert.match(general.answer, /2\.800 ADC/u);
  assert.match(general.answer, /68%/u);
  assert.doesNotMatch(general.answer, /Nhiệt độ/u);
});

test('NC9 parses Vietnam calendar days, date ranges and exact extrema', async t => {
  const now = Date.parse('2026-12-15T17:01:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  const calls = [];
  const chat = await testChat(t, {
    archive: { async history(query) {
      calls.push(query);
      return { statusCode: 200, payload: { count: 10, mean: 18, min: 0, max: 42,
        minAt: Date.parse('2026-12-15T17:00:12Z'), maxAt: Date.parse('2026-12-15T17:00:42Z') } };
    } }
  });

  const max = await chat('Nhiệt độ cao nhất lúc mấy giờ?', 'max-viewer');
  assert.match(max.answer, /42 °C/u);
  assert.match(max.answer, /00:00:42/u);
  assert.doesNotMatch(max.answer, /Trung bình/u);
  await chat('Ánh sáng trung bình hôm qua?', 'percent-viewer');
  await chat('ADC cao nhất hôm qua?', 'adc-viewer');
  await chat('Nhiệt độ ngày 15/12/2026', 'dmy-viewer');
  await chat('Nhiệt độ từ 2026-12-14 đến 16/12/2026', 'range-viewer');
  await chat('Nhiệt độ tuần này', 'week-viewer');
  await chat('Nhiệt độ tuần trước', 'last-week');
  await chat('Nhiệt độ tháng trước', 'last-month');
  await chat('Nhiệt độ tháng này', 'this-month');
  await chat('Nhiệt độ từ 1/12/2026 đến hôm nay', 'until-today');
  await chat('Nhiệt độ 7 ngày qua', 'days-viewer');
  assert.deepEqual(calls, [
    { metric: 'temperature', from: '2026-12-16', to: '2026-12-16' },
    { metric: 'lightPercent', from: '2026-12-15', to: '2026-12-15' },
    { metric: 'lightAdc', from: '2026-12-15', to: '2026-12-15' },
    { metric: 'temperature', from: '2026-12-15', to: '2026-12-15' },
    { metric: 'temperature', from: '2026-12-14', to: '2026-12-16' },
    { metric: 'temperature', from: '2026-12-14', to: '2026-12-16' },
    { metric: 'temperature', from: '2026-12-07', to: '2026-12-13' },
    { metric: 'temperature', from: '2026-11-01', to: '2026-11-30' },
    { metric: 'temperature', from: '2026-12-01', to: '2026-12-16' },
    { metric: 'temperature', from: '2026-12-01', to: '2026-12-16' },
    { metric: 'temperature', from: '2026-12-10', to: '2026-12-16' }
  ]);
});

test('NC9 uses only the previous evening in Vietnam, even across a year boundary', async t => {
  const now = Date.parse('2026-12-31T17:01:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  const times = ['10:59:59', '11:00:00', '16:59:59', '17:00:00'];
  const rows = times.map((time, index) => ({
    recordedAt: new Date('2026-12-31T' + time + 'Z'), temperature: [41, 22, 28, 44][index]
  }));
  const collection = {
    find({ recordedAt }) {
      assert.equal(recordedAt.$gte.toISOString(), '2026-12-31T11:00:00.000Z');
      assert.equal(recordedAt.$lt.toISOString(), '2026-12-31T17:00:00.000Z');
      return cursor(rows.filter(row => row.recordedAt >= recordedAt.$gte && row.recordedAt < recordedAt.$lt));
    }
  };
  const chat = await testChat(t, {
    getState: () => ({ online: true, cb1: { temperature: 44, receivedAt: now } }),
    archive: { history: query => historyResponse(collection, query) }
  });
  for (const [user, question] of [
    ['first', 'Nhiệt độ tối qua?'], ['second', 'Nhiệt độ cao nhất tối hôm qua?'],
    ['third', 'Lịch sử nhiệt độ tối qua?']
  ]) {
    const { answer } = await chat(question, user);
    assert.match(answer, /31\/12\/2026/u);
    assert.match(answer, /18:00.*24:00/u);
    assert.match(answer, /28 °C.*23:59:59/u);
    assert.doesNotMatch(answer, /44 °C|41 °C/u);
  }
});

test('NC9 keeps both sides of live versus historical questions and reports missing history', async t => {
  const now = Date.parse('2026-12-16T03:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  const chat = await testChat(t, {
    getState: () => ({ online: true, cb1: { temperature: 27.5, receivedAt: now } }),
    archive: { async history({ from }) {
      assert.equal(from, '2026-12-15');
      return { statusCode: 200, payload: { count: 2, mean: 22.5 } };
    } }
  });
  const { answer } = await chat('Nhiệt độ hôm qua so với hiện tại?');
  assert.match(answer, /22,5 °C/u);
  assert.match(answer, /27,5 °C/u);
  assert.match(answer, /15\/12\/2026/u);
  const empty = await testChat(t, {
    getState: () => ({ online: true, cb1: { temperature: 27.5, receivedAt: now } }),
    archive: { async history() { return { statusCode: 200, payload: { count: 0 } }; } }
  });
  const missing = await empty('Nhiệt độ cao nhất tối qua?');
  assert.match(missing.answer, /chưa có mẫu/u);
  assert.doesNotMatch(missing.answer, /27,5/u);
  const mixed = await empty('So với tối qua, nhiệt độ hiện tại thế nào?', 'mixed');
  assert.match(mixed.answer, /chưa có mẫu/u);
  assert.match(mixed.answer, /27,5 °C/u);
  const unavailable = await testChat(t, {
    getState: () => ({ online: true, cb1: { temperature: 27.5, receivedAt: now } }),
    archive: { async history() { throw new Error('offline'); } }
  });
  const partial = await unavailable('So với tối qua, nhiệt độ hiện tại thế nào?');
  assert.match(partial.answer, /Chưa truy vấn được lịch sử/u);
  assert.match(partial.answer, /27,5 °C/u);
});

test('NC9 does not spend the query interval on clarifications or unrelated input', async t => {
  let queried = 0;
  let generated = 0;
  const chat = await testChat(t, {
    archive: { async history() { queried++; return { statusCode: 200, payload: { count: 0 } }; } },
    apiKey: 'stub-key', async fetcher() { generated++; return { ok: false }; }
  });
  assert.match((await chat('Xin chào')).answer, /Bạn muốn hỏi/u);
  assert.match((await chat('Lịch sử hôm nay?')).answer, /chọn một đại lượng/u);
  assert.match((await chat('Nhiệt độ ngày 31/02/2026')).answer, /Bạn muốn xem ngày nào/u);
  assert.match((await chat('Nhiệt độ 15.12.2026')).answer, /Bạn muốn xem ngày nào/u);
  assert.match((await chat('Nhiệt độ từ 15/12/2026')).answer, /Bạn muốn xem ngày nào/u);
  assert.match((await chat('Nhiệt độ lúc 8:00 hôm qua')).answer, /Bạn muốn xem ngày nào/u);
  assert.match((await chat('Nhiệt độ ngày mai')).answer, /Bạn muốn xem ngày nào/u);
  assert.match((await chat('Nhiệt độ 2 tuần trước')).answer, /Bạn muốn xem ngày nào/u);
  assert.match((await chat('Lịch sử nhiệt độ hôm nay')).answer, /chưa có mẫu/u);
  assert.equal(queried, 1);
  assert.equal(generated, 0);
  assert.equal((await chat('Lịch sử nhiệt độ hôm nay')).status, 429);
});

test('NC9 marks old or offline readings, separates device freshness and limits model context', async t => {
  const now = Date.now();
  const state = { online: true, securitySynced: true,
    cb1: { temperature: 27.6, humidity: 51, receivedAt: now - 20000 },
    security: { armed: true, motion: false, buzzer: false, receivedAt: now - 20000 }
  };
  const contexts = [];
  const chat = await testChat(t, {
    getState: () => state, apiKey: 'stub-key', async fetcher(_url, options) {
      contexts.push(JSON.parse(JSON.parse(options.body).contents[0].parts[0].text));
      return { ok: false };
    }
  });
  const pir = await chat('PIR đang hoạt động thế nào?', 'pir-viewer');
  assert.doesNotMatch(pir.answer, /mẫu cũ/u);
  assert.equal(contexts[0].context.readings.security.stale, false);
  assert.deepEqual(Object.keys(contexts[0].context.readings), ['security']);
  assert.match((await chat('Độ ẩm hiện tại?', 'humidity-viewer')).answer, /51 %RH \(mẫu cũ/u);
  assert.match((await chat('Độ ẩm hiện tại?', 'humidity-viewer')).error, /đợi vài giây/u);
  assert.deepEqual(Object.keys(contexts[1].context.readings), ['humidity']);
  assert.equal(contexts[1].context.readings.humidity.unit, '%RH');

  state.online = false;
  const offline = await chat('Độ ẩm hiện tại?', 'humidity-viewer');
  assert.match(offline.answer, /ngoại tuyến/u);
  assert.match(offline.answer, /51 %RH \(mẫu cũ/u);
  delete state.cb1;
  assert.match((await chat('Nhiệt độ hiện tại?')).answer, /ngoại tuyến.+chưa có dữ liệu/u);

  state.online = true;
  state.securitySynced = false;
  const resync = await chat('PIR đang hoạt động thế nào?', 'pir-viewer');
  assert.match(resync.answer, /đồng bộ.+mẫu cũ/u);
  assert.equal(contexts.length, 2);
});

test('NC9 provides Gemini only the requested valid reading and retains independent evidence', async t => {
  const time = Date.now();
  const answer = 'Mức ánh sáng tương đối đang là 68%.';
  const chat = await testChat(t, {
    getState: () => ({ online: true, cb1: { temperature: 27.6, receivedAt: time },
      lightMeasurement: { percent: 68, adc: 2800, receivedAt: time } }),
    apiKey: 'stub-key', async fetcher(_url, options) {
      const body = JSON.parse(options.body);
      const data = JSON.parse(body.contents[0].parts[0].text);
      assert.deepEqual(Object.keys(data.context.readings), ['lightPercent']);
      assert.equal(data.context.readings.lightPercent.value, 68);
      assert.equal(data.context.readings.lightPercent.unit, '%');
      assert.equal(data.context.readings.lightPercent.at, new Date(time).toISOString());
      return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: answer }] } }] }) };
    }
  });
  const result = await chat('Ánh sáng hiện tại bao nhiêu phần trăm?');
  assert.equal(result.provider, 'Gemini');
  assert.equal(result.answer, answer);
  assert.match(result.evidence[0], /^Ánh sáng: 68%/u);
});
