const retainedAvailability = msg.retain && msg.topic === 'classroom/device/availability';
const record = global.get('nc1Normalize')(retainedAvailability ? { ...msg, retain: false } : msg);
if (!record) {
  node.status({ fill: 'yellow', shape: 'ring', text: 'Bỏ qua mẫu không hợp lệ hoặc retained' });
  return null;
}

node.status({ fill: 'green', shape: 'dot', text: record.deviceId + ' · ' + record.kind });
const { recordedAt, ...reading } = record;
const snapshot = msg.payload.snapshot === true && ['control', 'security'].includes(record.kind);
const overview = {
  topic: record.kind === 'environment' ? 'cb1/validated' : 'classroom/validated',
  payload: { ...reading, receivedAt: recordedAt.getTime(), retained: Boolean(retainedAvailability), snapshot }
};
const noMeasurement = record.kind === 'environment' && record.temperature === null;
const recoveredMotion = snapshot && record.kind === 'security' && record.missedMotionCount > 0;
const archive = retainedAvailability || (snapshot && !recoveredMotion) || noMeasurement
  ? null : { topic: record.topic, payload: record };
return [overview, archive];
