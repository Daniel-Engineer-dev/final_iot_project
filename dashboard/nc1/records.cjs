const ENV_TOPIC = 'classroom/env/telemetry';
const SENSING_TOPIC = 'classroom/sensing/telemetry';
const CONTROL_TOPIC = 'classroom/control/state';
const SECURITY_TOPIC = 'classroom/security/event';
const AVAILABILITY_TOPIC = 'classroom/device/availability';
const DEVICE_TOPICS = [ENV_TOPIC, SENSING_TOPIC, CONTROL_TOPIC, SECURITY_TOPIC, AVAILABILITY_TOPIC];

const inRange = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const isId = value => typeof value === 'string' && /^[a-z0-9_-]{1,48}$/i.test(value);
const isSeq = value => Number.isSafeInteger(value) && value >= 0;
const isBoolean = value => typeof value === 'boolean';
const isError = value => typeof value === 'string' && /^[a-z0-9_-]{1,48}$/i.test(value);
const isBootId = value => typeof value === 'string' && /^[a-f0-9]{16}$/.test(value);
const isCounter = value => Number.isInteger(value) && inRange(value, 0, 0xffffffff);
const distanceFailures = new Set(['HIGH_BEFORE_TRIGGER', 'NO_RISE', 'NO_FALL', 'ECHO_TIMEOUT', 'OUT_OF_RANGE', 'INVALID_READING']);

function normalize(msg, recordedAt = new Date()) {
  const { topic, payload, retain } = msg;
  if (retain || !payload || !isId(payload.deviceId) || (payload.seq !== undefined && !isSeq(payload.seq))) {
    return null;
  }
  const { deviceId, seq } = payload;
  const base = { topic, deviceId, recordedAt };
  if (seq !== undefined) base.seq = seq;
  if ((topic === ENV_TOPIC || topic === SENSING_TOPIC) && payload.bootId !== undefined) {
    if (!isBootId(payload.bootId) || !isSeq(seq)) return null;
    base.bootId = payload.bootId;
  }

  switch (topic) {
    case ENV_TOPIC: {
      const { temperature, humidity } = payload;
      if (!isSeq(seq)) return null;
      if (!(temperature === null && humidity === null) &&
          (!inRange(temperature, -40, 80) || !inRange(humidity, 0, 100))) return null;
      return { ...base, kind: 'environment', temperature, humidity };
    }
    case SENSING_TOPIC: {
      const { lightAdc, lightPercent, distanceCm } = payload;
      if (![lightAdc, lightPercent, distanceCm].some(value => value !== undefined)) return null;
      const record = { ...base, kind: 'sensing' };
      if (lightAdc !== undefined) {
        record.lightAdc = Number.isInteger(lightAdc) && inRange(lightAdc, 0, 4095) ? lightAdc : null;
      }
      if (lightPercent !== undefined) {
        record.lightPercent = inRange(lightPercent, 0, 100) ? lightPercent : null;
      }
      if ((Number.isFinite(record.lightAdc) || Number.isFinite(record.lightPercent)) && isBoolean(payload.lightCalibrated)) {
        record.lightCalibrated = payload.lightCalibrated;
      }
      if (distanceCm !== undefined) {
        record.distanceCm = inRange(distanceCm, 2, 400) ? distanceCm : null;
        if (record.distanceCm !== null) {
          if (payload.distanceStatus === 'OK') record.distanceStatus = 'OK';
        } else if (distanceCm !== null) {
          record.distanceStatus = Number.isFinite(distanceCm) ? 'OUT_OF_RANGE' : 'INVALID_READING';
        } else if (distanceFailures.has(payload.distanceStatus)) {
          record.distanceStatus = payload.distanceStatus;
        }
        if (isSeq(payload.distanceEchoUs)) record.distanceEchoUs = payload.distanceEchoUs;
        if (Number.isInteger(payload.distanceAttempts) && inRange(payload.distanceAttempts, 1, 3)) {
          record.distanceAttempts = payload.distanceAttempts;
        }
      }
      return record;
    }
    case CONTROL_TOPIC: {
      const { commandId, device, applied, error } = payload;
      if (!isId(commandId) || !['led', 'window'].includes(device) || !isBoolean(applied)) return null;
      if (payload.snapshot !== undefined && !isBoolean(payload.snapshot)) return null;
      if (error !== undefined && (applied || !isError(error))) return null;
      if (payload.snapshot === true && commandId !== 'sync-' + device) return null;
      if (payload.snapshot !== true && commandId === 'sync-' + device) return null;
      const record = { ...base, kind: 'control', commandId, device, applied };
      if (error !== undefined) record.error = error;
      if (device === 'led') {
        if (isBoolean(payload.on)) record.on = payload.on;
        if (typeof payload.color === 'string' && /^#[0-9a-f]{6}$/i.test(payload.color)) {
          record.color = payload.color.toLowerCase();
        }
        if (Number.isInteger(payload.brightness) && inRange(payload.brightness, 0, 100)) {
          record.brightness = payload.brightness;
        }
        if (applied && (record.on === undefined || record.color === undefined || record.brightness === undefined)) return null;
      } else {
        if (isBoolean(payload.open)) record.open = payload.open;
        if (Number.isInteger(payload.angle) && inRange(payload.angle, 0, 180)) record.angle = payload.angle;
        if (applied && (record.open === undefined || (payload.angle !== undefined && record.angle === undefined))) return null;
      }
      return record;
    }
    case SECURITY_TOPIC: {
      const { armed, motion, buzzer, ready, commandId, applied, error, bootId, motionCount, missedMotionCount } = payload;
      if (![armed, motion, buzzer].every(isBoolean)) return null;
      if (payload.snapshot !== undefined && !isBoolean(payload.snapshot)) return null;
      const record = { ...base, kind: 'security', armed, motion, buzzer };
      if (ready !== undefined) {
        if (!isBoolean(ready)) return null;
        record.ready = ready;
      }
      if ([commandId, applied, error].some(value => value !== undefined)) {
        if (payload.snapshot === true || !isId(commandId) || !isBoolean(applied) ||
            (error !== undefined && (applied || !isError(error)))) return null;
        Object.assign(record, { commandId, applied });
        if (error !== undefined) record.error = error;
      }
      if ([bootId, motionCount, missedMotionCount].some(value => value !== undefined)) {
        if (!isBootId(bootId) || !isSeq(seq) || !isCounter(motionCount) ||
            !isCounter(missedMotionCount) || missedMotionCount > motionCount) return null;
        Object.assign(record, { bootId, motionCount, missedMotionCount });
      }
      if (payload.snapshot === true) record.snapshot = true;
      return record;
    }
    case AVAILABILITY_TOPIC: {
      const { status, bootId, buildTime } = payload;
      if (!['online', 'offline'].includes(status)) return null;
      if (bootId !== undefined && !isBootId(bootId)) return null;
      const record = { ...base, kind: 'availability', status };
      if (bootId !== undefined) record.bootId = bootId;
      if (typeof buildTime === 'string' && /^[A-Z][a-z]{2} [ 0-9][0-9] \d{4} \d{2}:\d{2}:\d{2}$/.test(buildTime)) {
        record.buildTime = buildTime;
      }
      return record;
    }
    default:
      return null;
  }
}

module.exports = { normalize, DEVICE_TOPICS, ENV_TOPIC, SENSING_TOPIC, CONTROL_TOPIC, SECURITY_TOPIC, AVAILABILITY_TOPIC };
