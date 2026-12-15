const now = Date.now();
const payload = msg.payload || {};
const alerts = global.get('nc3Alerts');
const ntfySettings = global.get('ntfySettings');
const state = flow.get('classroom') || {
  online: false,
  events: [],
  sequence: 0,
  messages: {},
  pending: {},
  ntfyTopic: ntfySettings?.load() || ''
};

function snapshot() {
  const { ntfyTopic, ...publicState } = state;
  const { address, ...email } = alerts.snapshot();
  return {
    topic: 'classroom/state',
    payload: { ...publicState, ntfyConfigured: Boolean(ntfyTopic), nc3: { ...email, addressSet: Boolean(address) } }
  };
}
const save = () => flow.set('classroom', state);
const report = (area, message) => { state.messages[area] = message; };
const log = (kind, text) => {
  state.events.unshift({ id: ++state.sequence, time: Date.now(), kind, text });
  state.events.length = Math.min(state.events.length, 40);
};

function setAvailability(online) {
  if (online !== state.online) log('connection', online ? 'ESP32 đã kết nối.' : 'Mất kết nối với ESP32.');
  state.online = online;
}

function expireCommands() {
  for (const [area, command] of Object.entries(state.pending)) {
    if (command.deadline > now && state.online) continue;
    delete state.pending[area];
    report(area, state.online ? 'Hết thời gian chờ phản hồi từ ESP32.' : 'Mất kết nối trước khi ESP32 xác nhận.');
  }
}

function finish(area, message, matches) {
  const pending = state.pending[area];
  if (!pending || pending.id !== message.commandId) return false;
  delete state.pending[area];
  if (!message.applied) {
    report(area, 'ESP32 báo không thể áp dụng lệnh.');
    return false;
  }
  if (!matches(pending.change)) {
    report(area, 'Trạng thái ESP32 trả về khác yêu cầu.');
    return false;
  }
  report(area, 'ESP32 đã xác nhận lệnh.');
  return true;
}

function notifyWindow(open) {
  const channel = state.ntfyTopic;
  const notify = global.get('ntfyNotify');
  if (!channel || !notify) return;

  Promise.resolve().then(() => notify(channel, open)).then(() => {
    log('ntfy', open ? 'Đã gửi thông báo mở cửa sổ.' : 'Đã gửi thông báo đóng cửa sổ.');
  }).catch(() => {
    log('ntfy', 'Gửi thông báo cửa sổ thất bại.');
  }).finally(() => {
    save();
    node.send([snapshot(), null]);
  });
}

function acceptReading() {
  if (state.deviceId && state.deviceId !== payload.deviceId) return;
  if (payload.retained) return;
  state.deviceId = payload.deviceId;
  if (payload.kind === 'availability') {
    setAvailability(payload.status === 'online');
    if (state.online) state.lastSeen = payload.receivedAt;
    expireCommands();
    return;
  }

  state.lastSeen = payload.receivedAt;
  setAvailability(true);
  expireCommands();
  const { receivedAt } = payload;
  switch (payload.kind) {
    case 'environment':
      state.cb1 = payload;
      break;
    case 'sensing':
      if (payload.lightAdc !== undefined || payload.lightPercent !== undefined) {
        state.lightMeasurement = { adc: payload.lightAdc, percent: payload.lightPercent, receivedAt };
      }
      if (payload.distanceCm !== undefined) state.distanceMeasurement = { value: payload.distanceCm, receivedAt };
      break;
    case 'control': {
      const { device, applied, on, color, brightness, open, angle } = payload;
      if (payload.snapshot && payload.commandId !== 'sync-' + device) break;
      if (!payload.snapshot && state.pending[device]?.id !== payload.commandId) break;
      if (device === 'led') {
        const confirmed = typeof on === 'boolean' && typeof color === 'string' && Number.isInteger(brightness);
        if (applied && confirmed) state.led = { on, color, brightness, receivedAt };
        if (finish(device, payload, change => confirmed && on === change.on && (!on ||
            (color === change.color && brightness === change.brightness)))) {
          log('control', on ? 'Đã bật đèn RGB.' : 'Đã tắt đèn RGB.');
        }
      } else {
        const confirmed = typeof open === 'boolean';
        if (applied && confirmed) state.window = { open, angle, receivedAt };
        if (finish(device, payload, change => confirmed && open === change.open)) {
          log('control', open ? 'ESP32 đã áp dụng lệnh mở cửa sổ.' : 'ESP32 đã áp dụng lệnh đóng cửa sổ.');
          notifyWindow(open);
        }
      }
      break;
    }
    case 'security': {
      if (payload.commandId && state.pending.security?.id !== payload.commandId) break;
      const previous = state.security;
      const { armed, motion, buzzer, ready } = payload;
      state.security = { armed, motion, buzzer, ready, receivedAt };
      if (armed !== (previous?.armed ?? false)) {
        log('pir', armed ? 'Đã bật giám sát ngoài giờ.' : 'Đã tắt giám sát ngoài giờ.');
      }
      if (armed && motion && !previous?.motion) log('pir', 'PIR phát hiện chuyển động.');
      if (buzzer !== (previous?.buzzer ?? false)) log('pir', buzzer ? 'Còi cảnh báo đã bật.' : 'Còi cảnh báo đã tắt.');
      finish('security', payload, change => change.clear ? !buzzer : armed === change.armed);
      break;
    }
  }
}

function sendCommand(device, change) {
  expireCommands();
  if (state.pending[device]) {
    report(device, 'Đang chờ lệnh trước hoàn thành.');
    return null;
  }
  if (!state.online) {
    report(device, 'ESP32 đang ngoại tuyến.');
    return null;
  }

  const commandId = now.toString(36) + '-' + (++state.sequence).toString(36);
  state.pending[device] = { id: commandId, deadline: now + 8000, change };
  report(device, 'Đã gửi lệnh, đang chờ ESP32 xác nhận.');
  return {
    topic: device === 'security' ? 'classroom/security/cmd' : 'classroom/control/cmd',
    qos: 1,
    retain: false,
    payload: { commandId, device, ...change }
  };
}

function handleAction() {
  switch (payload.action) {
    case 'led': {
      const { color, brightness, on } = payload;
      if (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) &&
          Number.isInteger(brightness) && brightness >= 0 && brightness <= 100 && typeof on === 'boolean') {
        return sendCommand('led', { color: color.toLowerCase(), brightness, on });
      }
      report('led', 'Kiểm tra màu và độ sáng của đèn.');
      break;
    }
    case 'window':
      if (typeof payload.open === 'boolean') return sendCommand('window', { open: payload.open });
      break;
    case 'arm':
      if (typeof payload.armed === 'boolean') return sendCommand('security', { armed: payload.armed });
      break;
    case 'clearMotion':
      return sendCommand('security', { clear: true });
    case 'email':
      alerts.configure(payload);
      break;
    case 'testEmail':
      alerts.test();
      break;
    case 'ntfy': {
      const topic = typeof payload.channel === 'string' ? payload.channel.trim() : '';
      if (!/^[a-z0-9_-]{3,64}$/i.test(topic)) {
        report('ntfy', 'Nhập 3–64 ký tự gồm chữ, số, dấu gạch ngang hoặc gạch dưới.');
        break;
      }
      try {
        ntfySettings?.save(topic);
        state.ntfyTopic = topic;
        report('ntfy', 'Đã lưu kênh. Theo dõi kênh này trong ứng dụng ntfy trên điện thoại.');
      } catch {
        report('ntfy', 'Không lưu được kênh thông báo.');
      }
      break;
    }
  }
  return null;
}

let command = null;
if (msg.topic === 'tick') {
  if (state.lastSeen && now - state.lastSeen > 20_000) setAvailability(false);
  expireCommands();
} else if (msg.topic === 'cb1/validated' || msg.topic === 'classroom/validated') {
  acceptReading();
} else if (msg.topic === 'nc1/status') {
  state.nc1 = payload;
} else if (msg.topic === 'classroom/action' && !msg._client) {
  command = handleAction();
} else {
  return null;
}
save();
return [snapshot(), command];
