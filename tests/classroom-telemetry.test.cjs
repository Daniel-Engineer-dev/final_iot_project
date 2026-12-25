const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const asyncFs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { normalize, ENV_TOPIC, SENSING_TOPIC, SECURITY_TOPIC, AVAILABILITY_TOPIC, CONTROL_TOPIC } =
  require('../dashboard/nc1/records.cjs');
const { createArchive } = require('../dashboard/nc1/archive.cjs');
const { createAlerts } = require('../dashboard/nc3/alerts.cjs');

const deviceId = 'esp32-unit-test';
const firstBoot = '0123456789abcdef';
const nextBoot = 'fedcba9876543210';
const nodes = require('../dashboard/flows.json');
const code = id => nodes.find(n => n.id === id).func;
const route = new Function('msg', 'global', 'node', 'context', code('nc1_route'));
const actions = {};
for (const id of ['sim','view','command','rows','pir','measure','ack']) {
  actions[id] = new Function('msg', 'global', 'flow', 'node', 'Date', code(id));
}
const notify = new (Object.getPrototypeOf(async () => {}).constructor)('msg','global',code('notify'));
const securityState = { armed: true, ready: true, motion: false, buzzer: false };

function createHarness() {
  const stored = new Map();
  const context = new Map();
  let now = Date.now();
  const notifications = [];
  class TestDate extends Date {
    static now() { return now; }
  }
  const mocks = new Map([
    ['nc1Normalize', msg => normalize(msg, new Date(now))],
    ['nc3Alerts', { snapshot: () => ({}) }],
    ['ntfySettings', { load: () => 'test-channel' }],
    ['ntfyNotify', async (_channel, open) => notifications.push(open)]
  ]);
  const node = { status() {}, send() {} };
  function handle(msg) {
    const run = id => actions[id](msg, mocks, stored, node, TestDate);
    if (msg.topic === 'classroom/action') return run('command');
    if (msg.topic !== 'tick') {
      if (run('sim')) {
        const branch = {control:'ack', security:'pir', sensing:'measure', environment:'measure'};
        const id = branch[msg.payload.kind];
        const result = id && run(id);
        if (id === 'ack' && result?.[1]) notify(result[1], mocks);
      }
    }
    return [run('view')];
  }
  const ingest = (topic, payload) => {
    const routed = route({ topic, payload: { deviceId, ...payload } }, mocks, node, context);
    return routed ? { output: routed[0] && handle(routed[0]), archived: routed[1] } : null;
  };
  return {
    ingest, handle, notifications, advance: ms => { now += ms; }, time: () => now,
    state: () => stored.get('classroom'),
    action: payload => handle({ topic: 'classroom/action', payload })[1]
  };
}

function securityFrame(seq, bootId, overrides = {}) {
  return { ...securityState, seq, bootId, motionCount: 0, missedMotionCount: 0, ...overrides };
}

test('QoS 1 retries preserve the first receipt and a reboot can reuse sequence numbers', async t => {
  const system = createHarness();
  const directory = await asyncFs.mkdtemp(path.join(os.tmpdir(), 'classroom-retry-'));
  t.after(() => asyncFs.rm(directory, { recursive: true, force: true }));
  const archive = createArchive({ directory });
  const frame = { seq: 7, bootId: firstBoot, temperature: 27, humidity: 53 };
  const first = system.ingest(ENV_TOPIC, frame);
  const at = system.state().cb1.receivedAt;
  system.advance(5000);
  const retry = system.ingest(ENV_TOPIC, frame);
  assert.equal(system.state().cb1.receivedAt, at);
  assert.equal(retry.output, null);
  await Promise.all([archive.enqueue(first.archived.payload), archive.enqueue(retry.archived.payload)]);
  const reopened = createArchive({ directory });
  await reopened.enqueue(retry.archived.payload);
  assert.equal((await reopened.flush()).pending, 1);
  const light = { seq: 8, bootId: firstBoot, lightAdc: 2600 };
  await reopened.enqueue(system.ingest(SENSING_TOPIC, light).archived.payload);
  const older = system.ingest(SENSING_TOPIC, { ...light, seq: 6, lightAdc: 100 });
  assert.equal(system.state().lightMeasurement.adc, 2600);
  await reopened.enqueue(older.archived.payload);
  const next = system.ingest(ENV_TOPIC, { ...frame, bootId: nextBoot, temperature: 28 });
  assert.equal(system.state().cb1.temperature, 28);
  assert.equal(system.ingest(ENV_TOPIC, frame).output, null);
  assert.equal(system.state().cb1.temperature, 28);
  assert.equal(system.ingest(SENSING_TOPIC, { ...light, seq: 10 }).output, null);
  await reopened.enqueue(next.archived.payload);
  assert.equal((await reopened.flush()).pending, 4);
  assert.equal(system.ingest(ENV_TOPIC, { ...frame, bootId: 'invalid' }), null);
});

test('Sensing isolates invalid fields and keeps zero, null and the distance boundaries', () => {
  const system = createHarness();
  for (const distanceCm of [0, 1.9, 401]) {
    const payload = { seq: 1, lightAdc: 2800, lightPercent: 68, distanceCm };
    const { archived } = system.ingest(SENSING_TOPIC, payload);
    assert.equal(archived.payload.lightAdc, 2800);
    assert.equal(archived.payload.lightPercent, 68);
    assert.equal(archived.payload.distanceCm, null);
    assert.equal(system.state().distanceMeasurement.status, 'OUT_OF_RANGE');
  }
  for (const distanceCm of [2, 400]) {
    const { archived } = system.ingest(SENSING_TOPIC, { seq: 2, lightAdc: 0, lightPercent: 101, distanceCm });
    assert.equal(archived.payload.distanceCm, distanceCm);
    assert.equal(archived.payload.lightAdc, 0);
    assert.equal(archived.payload.lightPercent, null);
  }
  const { archived } = system.ingest(SENSING_TOPIC, { seq: 3, lightAdc: 'oops', lightPercent: 0, distanceCm: 20 });
  assert.equal(archived.payload.lightAdc, null);
  assert.equal(archived.payload.lightPercent, 0);
  assert.equal(system.state().distanceMeasurement.value, 20);
  const stuckEcho = system.ingest(SENSING_TOPIC, {
    seq: 4, lightAdc: 2800, distanceCm: null, distanceStatus: 'HIGH_BEFORE_TRIGGER'
  });
  assert.equal(stuckEcho.archived.payload.distanceStatus, 'HIGH_BEFORE_TRIGGER');
  assert.match(system.state().distanceMeasurement.error, /ECHO đã ở mức cao/);
});

test('Dashboard shows an unsuccessful attempt and keep its time separate from the last valid time', async () => {
  const system = createHarness();
  system.advance(-10_000);
  const validAt = system.time();
  system.ingest(SENSING_TOPIC, { seq: 1, distanceCm: 20.5 });
  system.advance(5_000);
  const attemptAt = system.time();
  const { output, archived } = system.ingest(SENSING_TOPIC, {
    seq: 2, lightAdc: 2800, distanceCm: null, distanceStatus: 'ECHO_TIMEOUT', distanceEchoUs: 0, distanceAttempts: 3
  });
  assert.equal(archived.payload.distanceCm, null);
  assert.equal(archived.payload.distanceEchoUs, 0);
  assert.equal(archived.payload.distanceAttempts, 3);
  assert.equal(system.state().distanceMeasurement.receivedAt, attemptAt);
  assert.equal(system.state().distanceMeasurement.lastValidAt, validAt);
  const displayTime = value => new Date(value).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

  const distance = actions.rows(output[0], null, null, null, Date)[4].payload;
  assert.match(distance, /Không đo được xung ECHO trong 26 ms/);
  assert.ok(distance.includes(displayTime(attemptAt)));
});

test('NC8 rejects malformed ACKs and waits for a fresh state after losing MQTT', () => {
  const system = createHarness();
  system.ingest(AVAILABILITY_TOPIC, { status: 'online', bootId: firstBoot, buildTime: 'Dec  6 2026 20:00:00' });
  assert.equal(system.state().firmwareBuildTime, 'Dec  6 2026 20:00:00');
  assert.equal(system.action({ action: 'arm', armed: true }), null);
  system.ingest(SECURITY_TOPIC, securityFrame(1, firstBoot, { snapshot: true, armed: false }));
  const { payload: command } = system.action({ action: 'arm', armed: true });
  assert.equal(system.ingest(SECURITY_TOPIC, securityFrame(2, firstBoot, { commandId: command.commandId })), null);
  assert.equal(system.ingest(SECURITY_TOPIC, securityFrame(2, firstBoot, { applied: true })), null);
  assert.equal(system.ingest(SECURITY_TOPIC, securityFrame(2, firstBoot, { snapshot: true, commandId: command.commandId, applied: true })), null);
  assert.equal(system.state().pending.security.id, command.commandId);
  system.ingest(SECURITY_TOPIC, securityFrame(2, firstBoot, { commandId: 'wrong-id', applied: true }));
  assert.equal(system.state().pending.security.id, command.commandId);
  system.ingest(SECURITY_TOPIC, securityFrame(2, firstBoot, { commandId: command.commandId, applied: true }));
  assert.equal(system.state().pending.security, undefined);

  system.ingest(SECURITY_TOPIC, securityFrame(3, firstBoot, { motion: true, buzzer: true, motionCount: 1 }));
  assert.equal(system.state().security.buzzer, true);
  system.ingest(AVAILABILITY_TOPIC, { status: 'offline', bootId: firstBoot });
  assert.equal(system.state().online, false);
  assert.equal(system.state().securitySynced, false);
  // An earlier delivery must not mark the ESP32 online or make the alarm current.
  system.ingest(SECURITY_TOPIC, securityFrame(3, firstBoot, { snapshot: true, motion: true, buzzer: true, motionCount: 1 }));
  assert.equal(system.state().online, false);
  system.ingest(AVAILABILITY_TOPIC, { status: 'online', bootId: firstBoot });
  assert.equal(system.action({ action: 'clearMotion' }), null);
  system.ingest(SECURITY_TOPIC, securityFrame(4, firstBoot, { snapshot: true, motionCount: 1 }));
  assert.equal(system.state().securitySynced, true);
  assert.equal(system.state().security.buzzer, false);
  system.ingest(SECURITY_TOPIC, securityFrame(5, firstBoot, { motion: true, buzzer: true, motionCount: 2 }));
  const clear = system.action({ action: 'clearMotion' }).payload;
  system.ingest(SECURITY_TOPIC, securityFrame(6, firstBoot, { commandId: clear.commandId, applied: true, motion: true, motionCount: 2 }));
  assert.equal(system.state().security.motion, true);
  assert.equal(system.state().security.buzzer, false);
  system.advance(45_000);
  assert.equal(system.action({ action: 'arm', armed: false }), null);
});

test('NC8 logs each recovered count once, including after a new ESP32 boot', async t => {
  const system = createHarness();
  system.ingest(AVAILABILITY_TOPIC, { status: 'online', bootId: firstBoot });
  system.ingest(SECURITY_TOPIC, securityFrame(1, firstBoot, { snapshot: true }));
  system.ingest(AVAILABILITY_TOPIC, { status: 'offline', bootId: firstBoot });
  system.ingest(AVAILABILITY_TOPIC, { status: 'online', bootId: firstBoot });
  const { archived: recovery } = system.ingest(SECURITY_TOPIC, securityFrame(2, firstBoot, {
    snapshot: true, motionCount: 3, missedMotionCount: 3
  }));
  const retransmission = system.ingest(SECURITY_TOPIC, securityFrame(3, firstBoot, {
    snapshot: true, motionCount: 3, missedMotionCount: 3
  })).archived;
  const log = () => system.state().events.filter(event => event.kind === 'pir');
  assert.deepEqual(log().map(event => event.text), ['PIR ghi nhận 3 lần chuyển động khi mất kết nối MQTT.']);

  const directory = await asyncFs.mkdtemp(path.join(os.tmpdir(), 'classroom-recovery-'));
  t.after(() => asyncFs.rm(directory, { recursive: true, force: true }));
  const archive = createArchive({ directory });
  await Promise.all([archive.enqueue(recovery.payload), archive.enqueue(retransmission.payload)]);
  assert.equal((await archive.flush()).pending, 1);
  const reopened = createArchive({ directory });
  await reopened.enqueue(retransmission.payload);
  assert.equal((await reopened.flush()).pending, 1);

  system.ingest(AVAILABILITY_TOPIC, { status: 'online', bootId: nextBoot });
  assert.equal(system.state().securitySynced, false);
  system.ingest(AVAILABILITY_TOPIC, { status: 'offline', bootId: firstBoot });
  assert.equal(system.state().online, true);
  system.ingest(SECURITY_TOPIC, securityFrame(4, firstBoot, { snapshot: true, motionCount: 4, missedMotionCount: 4 }));
  assert.equal(system.state().securitySynced, false);
  system.ingest(SECURITY_TOPIC, securityFrame(1, nextBoot, { snapshot: true, motionCount: 2, missedMotionCount: 2 }));
  assert.equal(system.state().securitySynced, true);
  assert.deepEqual(log().map(event => event.text), [
    'PIR ghi nhận 2 lần chuyển động khi mất kết nối MQTT.',
    'PIR ghi nhận 3 lần chuyển động khi mất kết nối MQTT.'
  ]);
});

test('Servo sends the fixed angle and only notifies ntfy after a matching applied ACK', async () => {
  const system = createHarness();
  system.ingest(AVAILABILITY_TOPIC, { status: 'online' });
  const first = system.action({ action: 'window', open: true }).payload;
  assert.equal(first.angle, 50);
  system.ingest(CONTROL_TOPIC, { commandId: first.commandId, device: 'window', applied: true, open: true, angle: 0 });
  assert.equal(system.state().window, undefined);
  const second = system.action({ action: 'window', open: false }).payload;
  assert.equal(second.angle, 0);
  const ack = { commandId: second.commandId, device: 'window', applied: true, open: false, angle: 0 };
  system.ingest(CONTROL_TOPIC, ack);
  system.ingest(CONTROL_TOPIC, ack);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(system.state().window.open, false);
  assert.deepEqual(system.notifications, [false]);
});

test('NC3 rejects future timestamps before attempting SMTP delivery', async t => {
  const directory = await asyncFs.mkdtemp(path.join(os.tmpdir(), 'classroom-alert-test-'));
  t.after(() => asyncFs.rm(directory, { recursive: true, force: true }));
  let sent = 0;
  const alerts = createAlerts({ file: path.join(directory, 'alerts.json'), from: 'sender@example.test',
    transport: { sendMail: async () => { sent++; return { accepted: ['receiver@example.test'] }; } } });
  alerts.configure({ address: 'receiver@example.test', threshold: 20 });
  await alerts.observe({ temperature: 30, receivedAt: Date.now() + 60_000 });
  assert.equal(sent, 0);
  await alerts.observe({ temperature: 30, receivedAt: Date.now() });
  assert.equal(sent, 1);
});
