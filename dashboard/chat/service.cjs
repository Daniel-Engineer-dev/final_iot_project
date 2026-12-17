const express = require('express');
const { dayStart, EVENING_START_HOUR } = require('../nc2/history.cjs');

const sensorFreshnessMs = 15000;
const deviceFreshnessMs = 45000;
const dayMs = 24 * 60 * 60 * 1000;
const vietnamOffset = 7 * 60 * 60 * 1000;
const metrics = {
  temperature: { name: 'Nhiệt độ', unit: '°C' },
  humidity: { name: 'Độ ẩm', unit: '%RH' },
  lightAdc: { name: 'Ánh sáng', unit: 'ADC' },
  lightPercent: { name: 'Ánh sáng', unit: '%' },
  distanceCm: { name: 'Khoảng cách', unit: 'cm' }
};
const closeTerms = [
  ['temperature', /\bnhiệt\b|bao nhiêu độ(?! ẩm)|mấy độ|temperature/u],
  ['humidity', /độ ẩm|ẩm độ|humidity/u],
  ['distanceCm', /khoảng cách|siêu âm|distance/u],
  ['led', /đèn|\bled\b/u],
  ['window', /cửa|servo/u],
  ['security', /giám sát|chuyển động|còi|\bpir\b/u]
];
const lightTerms = /ánh sáng|quang trở|\blight\b|\badc\b/u;
const statistics = [
  ['mean', /trung bình|bình quân|\baverage\b/u],
  ['min', /thấp nhất|nhỏ nhất|\bmin\b/u],
  ['max', /cao nhất|lớn nhất|\bmax\b/u]
];
const historyTerms = /lịch sử|hôm (?:nay|qua|kia)|ngày\s*(?:\d|mai|kia)|tuần|tháng|năm (?:nay|ngoái|trước)|(?:giờ|phút|ngày|tiếng)\s+(?:qua|trước|gần đây)|gần đây|vừa qua/u;
const currentTerms = /hiện tại|hiện giờ|hiện thời|bây giờ|ngay lúc này/u;
const eveningTerms = /tối (?:hôm )?(?:qua|nay)/u;
const otherPeriods = /(?:đêm|chiều|trưa|(?<!ánh )sáng) (?:hôm )?(?:qua|nay)/u;
const clockTerms = /(?:lúc|vào)\s+\d{1,2}(?::\d{2}|\s*(?:giờ|h\b))/u;
const datesPattern = /\b(?:\d{1,4}[-./]\d{1,2}[-./]\d{1,4}|\d{1,2}\/\d{1,2})\b/gu;
const dateFormat = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Ho_Chi_Minh'
});

function isoDate(now) {
  return new Date(now + vietnamOffset).toISOString().slice(0, 10);
}

function isoInputDate(text) {
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(text);
  if (!parts) return text;
  const [, day, month, year] = parts;
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

function historyRange(question, now, inputDates) {
  if (clockTerms.test(question) || otherPeriods.test(question) || /ngày (?:mai|kia)/u.test(question)) return null;
  const day = isoDate(now);
  const evening = question.match(eveningTerms);
  if (evening) {
    const rest = question.replace(eveningTerms, '').replace(/lịch sử/gu, '');
    if (inputDates.length || eveningTerms.test(rest) || historyTerms.test(rest)) return null;
    const date = evening[0].endsWith('qua') ? isoDate(now - dayMs) : day;
    return { from: date, to: date, period: 'evening' };
  }
  if (inputDates.length) {
    if (inputDates.length === 1 && /(?:đến|tới) hôm nay/u.test(question)) {
      const from = isoInputDate(inputDates[0]);
      return dayStart(from) <= dayStart(day) ? { from, to: day } : null;
    }
    const needsTwoDates = /\btừ\s+(?:ngày\s+)?\d|(?:đến|tới)\s+(?:ngày|\d|$)/u.test(question);
    if (inputDates.length > 2 || (inputDates.length === 1 && needsTwoDates) || /hôm (?:nay|qua|kia)/u.test(question)) return null;
    const [from, to = from] = inputDates.map(isoInputDate);
    const start = dayStart(from);
    const end = dayStart(to);
    return Number.isFinite(start) && Number.isFinite(end) && start <= end ? { from, to } : null;
  }

  const lastDays = question.match(/\b(\d+)\s*ngày\s+(?:qua|gần đây)/u);
  if (lastDays) {
    const count = Number(lastDays[1]);
    return count >= 1 && count <= 31 ? { from: isoDate(now - (count - 1) * dayMs), to: day } : null;
  }
  if (/\d+\s*(?:tuần|tháng|năm)/u.test(question)) return null;
  if (/tuần (?:này|trước)/u.test(question)) {
    const weekday = (new Date(now + vietnamOffset).getUTCDay() + 6) % 7;
    const monday = now - weekday * dayMs;
    return question.includes('tuần trước')
      ? { from: isoDate(monday - 7 * dayMs), to: isoDate(monday - dayMs) }
      : { from: isoDate(monday), to: day };
  }
  if (/tháng (?:này|trước)/u.test(question)) {
    const first = day.slice(0, 8) + '01';
    if (question.includes('tháng này')) return { from: first, to: day };
    const to = isoDate(dayStart(first) - dayMs);
    return { from: to.slice(0, 8) + '01', to };
  }
  const datesMentioned = question.match(/hôm (?:nay|qua|kia)/gu) || [];
  const unsupported = /\btuần|tháng|năm (?:nay|ngoái|trước)|(?:giờ|phút|ngày|tiếng)\s+(?:qua|trước|gần đây)|gần đây|vừa qua|ngày\s*\d|hôm kia/u;
  if (datesMentioned.length > 1 || unsupported.test(question)) return null;
  const requestedDay = datesMentioned[0] === 'hôm qua' ? isoDate(now - dayMs) : day;
  return { from: requestedDay, to: requestedDay };
}

function requestedReadings(question, queriesHistory) {
  const requested = new Set(closeTerms.filter(([, pattern]) => pattern.test(question)).map(([name]) => name));
  if (lightTerms.test(question)) {
    const adc = /\badc\b/u.test(question);
    const percent = /phần trăm|%|tương đối/u.test(question);
    if (adc || (!percent && !queriesHistory)) requested.add('lightAdc');
    if (percent || !adc) requested.add('lightPercent');
  }
  if (!requested.size && !queriesHistory && /tổng quan|trạng thái hệ thống|tình trạng phòng học/u.test(question)) {
    return new Set([...Object.keys(metrics), 'led', 'window', 'security']);
  }
  return requested;
}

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
    const normalized = question.normalize('NFC').toLocaleLowerCase('vi');
    const inputDates = Array.from(normalized.matchAll(datesPattern), match => match[0]);
    const selectedStats = statistics.filter(([, pattern]) => pattern.test(normalized)).map(([name]) => name);
    const live = currentTerms.test(normalized);
    const dated = inputDates.length > 0 || eveningTerms.test(normalized) || otherPeriods.test(normalized) ||
      clockTerms.test(normalized) || historyTerms.test(normalized.replace(/hôm nay/gu, ''));
    const comparesToday = /so (?:với|sánh)|chênh lệch/u.test(normalized) && /hôm nay/u.test(normalized);
    const queriesHistory = selectedStats.length > 0 || dated || comparesToday || (!live && historyTerms.test(normalized));
    const compare = live && queriesHistory;
    const requested = requestedReadings(normalized, queriesHistory);
    const state = !queriesHistory || compare ? getState() : undefined;
    const readings = contextFor(state, now, requested);
    let history;
    if (queriesHistory) {
      const candidates = Array.from(requested).filter(metric => Object.hasOwn(metrics, metric));
      if (candidates.length !== 1) {
        return localReply('Bạn muốn xem lịch sử của nhiệt độ, độ ẩm, ánh sáng hay khoảng cách? Hãy chọn một đại lượng.');
      }
      const metric = candidates[0];
      const range = historyRange(normalized, now, inputDates);
      if (!range) return localReply('Bạn muốn xem ngày nào? Hãy nhập ngày hoặc khoảng ngày theo DD/MM/YYYY hoặc YYYY-MM-DD.');
      if (!takeSlot(req.classroomUser.username, now)) return rateLimited();
      let result;
      try {
        result = await archive.history({ metric, ...range });
      } catch {
        result = { statusCode: 503 };
      }
      if (result.statusCode === 400) {
        return localReply('Khoảng ngày chưa hợp lệ. Hãy nhập theo dạng DD/MM/YYYY hoặc YYYY-MM-DD.');
      }
      if (result.statusCode !== 200 || !result.payload.count) {
        const message = result.statusCode !== 200
          ? 'Chưa truy vấn được lịch sử trên MongoDB. Bạn có thể thử lại sau.'
          : `${metrics[metric].name} chưa có mẫu lưu trong khoảng ngày đã chọn.`;
        const present = compare ? currentSummary(readings, requested, state) : [];
        return localReply([message, ...present].join(' '));
      }
      const { count } = result.payload;
      history = { metric, ...range, count, unit: metrics[metric].unit };
      for (const stat of selectedStats.length ? selectedStats : ['min', 'max', 'mean']) {
        history[stat] = result.payload[stat];
        if (stat !== 'mean') history[`${stat}At`] = result.payload[`${stat}At`];
      }
    } else if (!requested.size) {
      return localReply('Bạn muốn hỏi số đo nào hoặc trạng thái thiết bị nào trong phòng học?');
    }

    const evidence = history ? historySummary(history) : [];
    if (!history || compare) evidence.push(...currentSummary(readings, requested, state));
    const answer = evidence.join(' ');
    if ((!history || compare) && !Object.keys(readings).length) return localReply(answer);
    if (!key) return localReply(answer, 'Gemini chưa được cấu hình.');
    if ((!history || compare) && (state?.online !== true || (requested.has('security') && state.securitySynced === false))) {
      return localReply(answer);
    }
    if (!history && !takeSlot(req.classroomUser.username, now)) return rateLimited();
    const context = history && !compare ? null : { online: state?.online === true, requested: [...requested], readings };
    try {
      const reply = await generate({ key, model: modelName, question, context, history, fetcher });
      res.json({ answer: reply, provider: 'Gemini', evidence });
    } catch {
      localReply(answer, 'Gemini chưa phản hồi. Dữ liệu từ hệ thống vẫn được hiển thị.');
    }
  });
}

module.exports = { mountChat };
