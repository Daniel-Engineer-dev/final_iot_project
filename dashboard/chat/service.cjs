const express = require('express');
const { EVENING_START_HOUR } = require('../nc2/history.cjs');

const sensorFreshnessMs = 15000;
const deviceFreshnessMs = 45000;
const metrics = {
  temperature: { name: 'Nhiệt độ', unit: '°C' },
  humidity: { name: 'Độ ẩm', unit: '%RH' },
  lightAdc: { name: 'Ánh sáng', unit: 'ADC' },
  lightPercent: { name: 'Ánh sáng', unit: '%' },
  distanceCm: { name: 'Khoảng cách', unit: 'cm' }
};
const dateFormat = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Ho_Chi_Minh'
});

function observation(value, at, now, freshnessMs, disconnected) {
  if (value === null || value === undefined || !Number.isFinite(at) || at <= 0 || at > now + 1000) return undefined;
  return { value, at: new Date(at).toISOString(), stale: disconnected || now - at >= freshnessMs };
}

function contextFor(state, now, requested) {
  if (!state) return {};
  const { cb1, lightMeasurement, distanceMeasurement, led, window, security } = state;
  const active = value => value === true ? 'bật' : 'tắt';
  const disconnected = state.online !== true;
  const sensor = (value, at) => observation(Number.isFinite(value) ? value : null, at, now, sensorFreshnessMs, disconnected);
  const device = (value, at, unsynced = false) => observation(value, at, now, deviceFreshnessMs, disconnected || unsynced);
  const distance = distanceMeasurement?.value;
  const readings = {
    temperature: sensor(cb1?.temperature, cb1?.receivedAt),
    humidity: sensor(cb1?.humidity, cb1?.receivedAt),
    lightAdc: sensor(lightMeasurement?.adc, lightMeasurement?.receivedAt),
    lightPercent: sensor(lightMeasurement?.percent, lightMeasurement?.receivedAt),
    distanceCm: sensor(distance >= 2 && distance <= 400 ? distance : null, distanceMeasurement?.receivedAt),
    led: device(typeof led?.on === 'boolean' ? active(led.on) : null, led?.receivedAt),
    window: device(typeof window?.open === 'boolean' ? (window.open ? 'mở' : 'đóng') : null, window?.receivedAt),
    security: device([security?.armed, security?.motion, security?.buzzer].every(value => typeof value === 'boolean')
      ? `Giám sát ${active(security.armed)}, ${security.motion ? 'phát hiện' : 'không phát hiện'} chuyển động, còi ${active(security.buzzer)}`
      : null, security?.receivedAt, state.securitySynced === false)
  };
  return Object.fromEntries([...requested].filter(name => readings[name]).map(name => {
    const unit = metrics[name]?.unit;
    return [name, unit ? { ...readings[name], unit } : readings[name]];
  }));
}

function formatValue(value, unit) {
  return value.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + (unit === '%' ? '%' : ` ${unit}`);
}

const formatDate = date => date.split('-').reverse().join('/');

function historySummary(history) {
  const { metric, from, to, count, unit } = history;
  const dateRange = from === to ? `ngày ${formatDate(from)}` : `từ ${formatDate(from)} đến ${formatDate(to)}`;
  const labels = { min: 'Thấp nhất', max: 'Cao nhất', mean: 'Trung bình' };
  const hours = history.period === 'evening' ? ` (${EVENING_START_HOUR}:00–24:00)` : '';
  const evidence = [`${metrics[metric].name} ${dateRange}${hours} có ${count} mẫu.`];
  for (const name of Object.keys(labels)) {
    if (!Number.isFinite(history[name])) continue;
    const at = history[`${name}At`];
    const time = Number.isFinite(at) ? ` lúc ${dateFormat.format(at)}` : '';
    evidence.push(`${labels[name]} ${formatValue(history[name], unit)}${time}.`);
  }
  return evidence;
}

function currentSummary(readings, requested, state) {
  const names = { led: 'Đèn', window: 'Cửa sổ', security: 'An ninh' };
  const otherLight = { lightAdc: 'lightPercent', lightPercent: 'lightAdc' };
  const evidence = Array.from(requested, key => {
    const point = readings[key];
    const name = metrics[key]?.name || names[key];
    if (!point && requested.has(otherLight[key]) && (readings[otherLight[key]] || key === 'lightAdc')) return '';
    if (!point) return `${name} chưa có dữ liệu.`;
    const value = point.unit ? formatValue(point.value, point.unit) : point.value;
    const time = dateFormat.format(new Date(point.at));
    return `${name}: ${value} (${point.stale ? 'mẫu cũ, ' : ''}${time}).`;
  }).filter(Boolean);
  if (state?.online === false) evidence.unshift('ESP32 đang ngoại tuyến. Các số đo còn hiển thị là dữ liệu nhận gần nhất.');
  if (state?.online === true && state.securitySynced === false && requested.has('security')) {
    evidence.unshift('ESP32 đang đồng bộ lại trạng thái giám sát.');
  }
  return evidence;
}

async function generate({ key, model, question, context, history, fetcher }) {
  const instructions = [
    'Bạn là trợ lý của phòng học thông minh. Trả lời bằng tiếng Việt, ngắn gọn.',
    'Chỉ dựa trên dữ liệu JSON máy chủ cung cấp. Thời điểm là ISO 8601, hãy quy đổi sang giờ Việt Nam khi hiển thị.',
    'Nếu trường thiếu, hãy nói thiếu dữ liệu. Mỗi số đo có đơn vị unit. Trường stale=true là mẫu cũ.',
    'Khi ESP32 ngoại tuyến hoặc còn đồng bộ giám sát, hãy nêu trạng thái đó. minAt, maxAt là timestamp mili giây của mẫu cực trị.',
    'Không tự thêm số đo hay suy diễn về dữ liệu. Bạn chỉ trả lời câu hỏi, không thể điều khiển thiết bị.'
  ].join(' ');
  const response = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: instructions }] },
      contents: [{ role: 'user', parts: [{ text: JSON.stringify({ question, context, history }) }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 1000 }
    })
  });
  if (!response.ok) throw new Error(`Gemini HTTP ${response.status}`);
  const result = await response.json();
  const responseText = result.candidates?.[0]?.content?.parts?.filter(part => !part.thought)
    .map(part => part.text || '').join('').trim();
  if (!responseText) throw new Error('Gemini empty response');
  return responseText.slice(0, 2200);
}

const defaultModel = 'gemini-3.1-flash-lite';

function mountChat(app, { auth, getState, archive, apiKey, model = defaultModel, fetcher = fetch }) {
  const limiter = new Map();
  const key = apiKey?.trim();
  const modelName = typeof model === 'string' && /^gemini-[a-z0-9.-]+$/i.test(model.trim()) ? model.trim() : defaultModel;

  function takeSlot(name, now) {
    for (const [username, expires] of limiter) if (expires <= now) limiter.delete(username);
    if (limiter.has(name) || limiter.size >= 300) return false;
    limiter.set(name, now + 15000);
    return true;
  }

  app.post('/api/classroom/chat', auth.requireUser, auth.requireCsrf, express.json({ limit: '2kb' }), async (req, res) => {
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question || question.length > 240) return res.status(400).json({ error: 'Nhập câu hỏi từ 1 đến 240 ký tự.' });
    const now = Date.now();
    const localReply = (answer, notice) => res.json({ answer, provider: null, evidence: [], notice });
    const rateLimited = () => res.status(429).json({ error: 'Hãy đợi vài giây trước khi gửi câu hỏi tiếp theo.' });
    const requested = new Set([...Object.keys(metrics), 'led', 'window', 'security']);
    const state = getState();
    const readings = contextFor(state, now, requested);
    const range = req.body.range;
    let history;
    if (range) {
      const {metric, from, to} = range;
      if (!Object.hasOwn(metrics, metric)) return localReply('Chọn một đại lượng.');
      if (!takeSlot(req.classroomUser.username, now)) return rateLimited();
      const result = await archive.history({metric, from, to});
      if (result.statusCode !== 200) return localReply(result.payload.error);
      if (!result.payload.count) return localReply('Chưa có mẫu trong khoảng đã chọn.');
      const {count, min, max, mean, minAt, maxAt} = result.payload;
      history = {metric, from, to, count, min, max, mean, minAt, maxAt, unit:metrics[metric].unit};
    }
    const evidence = history ? historySummary(history) : [];
    if (!history) evidence.push(...currentSummary(readings, requested, state));
    const answer = evidence.join(' ');
    if (!history && !Object.keys(readings).length) return localReply(answer);
    if (!key) return localReply(answer, 'Gemini chưa được cấu hình.');
    if (!history && state?.online !== true) {
      return localReply(answer);
    }
    if (!history && !takeSlot(req.classroomUser.username, now)) return rateLimited();
    const context = history ? null : { online: state?.online === true, requested: [...requested], readings };
    try {
      const reply = await generate({ key, model: modelName, question, context, history, fetcher });
      res.json({ answer: reply, provider: 'Gemini', evidence });
    } catch {
      localReply(answer, 'Gemini chưa phản hồi. Dữ liệu từ hệ thống vẫn được hiển thị.');
    }
  });
}

module.exports = { mountChat };
