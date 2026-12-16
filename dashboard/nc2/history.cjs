const DAY_MS = 24 * 60 * 60 * 1000;
const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;
const MAX_POINTS = 360;
const EVENING_START_HOUR = 18;
const metrics = {
  temperature: { kind: 'environment', min: -40, max: 80 },
  humidity: { kind: 'environment', min: 0, max: 100 },
  lightAdc: { kind: 'sensing', min: 0, max: 4095 },
  lightPercent: { kind: 'sensing', min: 0, max: 100 },
  distanceCm: { kind: 'sensing', min: 2, max: 400 }
};

function dayStart(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
  const time = Date.parse(`${day}T00:00:00+07:00`);
  if (!Number.isFinite(time) || new Date(time + VIETNAM_OFFSET_MS).toISOString().slice(0, 10) !== day) return NaN;
  return time;
}

function recordExtrema(result, min, minAt, max, maxAt) {
  if (result.min === null || min < result.min || (min === result.min && minAt < result.minAt)) {
    result.min = min;
    result.minAt = minAt;
  }
  if (result.max === null || max > result.max || (max === result.max && maxAt < result.maxAt)) {
    result.max = max;
    result.maxAt = maxAt;
  }
}

async function historyResponse(collection, query = {}) {
  const { metric, from, to } = query;
  if (typeof metric !== 'string' || !Object.hasOwn(metrics, metric)) {
    return { statusCode: 400, payload: { error: 'Hãy chọn một loại số đo hợp lệ.' } };
  }
  const firstDay = dayStart(from);
  const lastDay = dayStart(to);
  const evening = query.period === 'evening';
  if (!Number.isFinite(firstDay) || !Number.isFinite(lastDay) || firstDay > lastDay ||
      (query.period !== undefined && (!evening || from !== to))) {
    return { statusCode: 400, payload: { error: 'Khoảng ngày không hợp lệ. Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.' } };
  }
  if (!collection) return { statusCode: 503, payload: { error: 'Node-RED chưa cấu hình được MongoDB cho lịch sử.' } };

  // Limit the source records before computing either raw or grouped extrema.
  const start = firstDay + (evening ? EVENING_START_HOUR * 3600000 : 0);
  const end = lastDay + DAY_MS;
  const { kind, min, max } = metrics[metric];
  const filter = { kind, recordedAt: { $gte: new Date(start), $lt: new Date(end) },
    [metric]: { $type: 'number', $gte: min, $lte: max } };
  const result = { metric, from, to, points: [], count: 0, min: null, max: null,
    minAt: null, maxAt: null, mean: null, aggregated: false };

  try {
    const raw = await collection.find(filter, { maxTimeMS: 4500, projection: { _id: 0, recordedAt: 1, [metric]: 1 } })
      .sort({ recordedAt: 1, _id: 1 }).limit(MAX_POINTS + 1).toArray();
    if (raw.length <= MAX_POINTS) {
      let sum = 0;
      for (const row of raw) {
        const value = row[metric];
        const at = row.recordedAt.getTime();
        result.points.push({ at, value });
        recordExtrema(result, value, at, value, at);
        sum += value;
      }
      result.count = raw.length;
      result.mean = raw.length ? sum / raw.length : null;
      return { statusCode: 200, payload: result };
    }

    const interval = (end - start) / MAX_POINTS;
    const boundaries = Array.from({ length: MAX_POINTS + 1 }, (_, i) =>
      new Date(i === MAX_POINTS ? end : start + Math.floor(i * interval)));
    const field = `$${metric}`;
    const groups = await collection.aggregate([
      { $match: filter },
      { $bucket: { groupBy: '$recordedAt', boundaries, output: {
        count: { $sum: 1 }, value: { $avg: field }, sum: { $sum: field },
        smallest: { $top: { sortBy: { [metric]: 1, recordedAt: 1 }, output: { value: field, at: '$recordedAt' } } },
        largest: { $top: { sortBy: { [metric]: -1, recordedAt: 1 }, output: { value: field, at: '$recordedAt' } } },
        firstAt: { $min: '$recordedAt' }, lastAt: { $max: '$recordedAt' }
      } } }
    ], { maxTimeMS: 4500 }).toArray();
    let sum = 0;
    for (const group of groups) {
      const at = Math.round((group.firstAt.getTime() + group.lastAt.getTime()) / 2);
      result.points.push({ at, value: group.value });
      result.count += group.count;
      const { smallest, largest } = group;
      recordExtrema(result, smallest.value, smallest.at.getTime(), largest.value, largest.at.getTime());
      sum += group.sum;
    }
    result.mean = result.count ? sum / result.count : null;
    result.aggregated = true;
    return { statusCode: 200, payload: result };
  } catch {
    return { statusCode: 503, payload: { error: 'Chưa truy vấn được MongoDB. Kiểm tra kết nối rồi thử lại.' } };
  }
}

module.exports = { dayStart, historyResponse, EVENING_START_HOUR };
