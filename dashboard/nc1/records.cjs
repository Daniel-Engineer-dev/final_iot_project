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

function normalize(msg, recordedAt = new Date()) {
  const { topic, payload, retain } = msg;
  if (retain || !payload || !isId(payload.deviceId) || (payload.seq !== undefined && !isSeq(payload.seq))) {
    return null;
  }
  const { deviceId, seq } = payload;
  const base = { topic, deviceId, recordedAt };
  if (seq !== undefined) base.seq = seq;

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
        if (lightAdc !== null && (!Number.isInteger(lightAdc) || !inRange(lightAdc, 0, 4095))) return null;
        record.lightAdc = lightAdc;
      }
      if (lightPercent !== undefined) {
        if (lightPercent !== null && !inRange(lightPercent, 0, 100)) return null;
        record.lightPercent = lightPercent;
      }
      if (distanceCm !== undefined) {
        if (distanceCm !== null && !inRange(distanceCm, 0, 400)) return null;
        record.distanceCm = distanceCm;
      }
      return record;
    }
    case CONTROL_TOPIC: {
      const { commandId, device, applied, error } = payload;
      if (!isId(commandId) || !['led', 'window'].includes(device) || !isBoolean(applied)) return null;
      const record = { ...base, kind: 'control', commandId, device, applied };
      if (isError(error)) record.error = error;
      if (device === 'led') {
        if (isBoolean(payload.on)) record.on = payload.on;
        if (typeof payload.color === 'string' && /^#[0-9a-f]{6}$/i.test(payload.color)) {
          record.color = payload.color.toLowerCase();
        }
        if (Number.isInteger(payload.brightness) && inRange(payload.brightness, 0, 100)) {
          record.brightness = payload.brightness;
        }
      } else {
        if (isBoolean(payload.open)) record.open = payload.open;
        if (Number.isInteger(payload.angle) && inRange(payload.angle, 0, 180)) record.angle = payload.angle;
      }
      return record;
    }
    case SECURITY_TOPIC: {
      const { armed, motion, buzzer } = payload;
      if (![armed, motion, buzzer].every(isBoolean)) return null;
      const record = { ...base, kind: 'security', armed, motion, buzzer };
      if (isBoolean(payload.ready)) record.ready = payload.ready;
      if (isId(payload.commandId) && isBoolean(payload.applied)) {
        record.commandId = payload.commandId;
        record.applied = payload.applied;
        if (isError(payload.error)) record.error = payload.error;
      }
      return record;
    }
    case AVAILABILITY_TOPIC: {
      const { status } = payload;
      if (!['online', 'offline'].includes(status)) return null;
      return { ...base, kind: 'availability', status };
    }
    default:
      return null;
  }
}

module.exports = { normalize, DEVICE_TOPICS, ENV_TOPIC, SENSING_TOPIC, CONTROL_TOPIC, SECURITY_TOPIC, AVAILABILITY_TOPIC };
