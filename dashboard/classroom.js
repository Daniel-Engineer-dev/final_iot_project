const now = Date.now();
const payload = msg.payload || {};
const alerts = global.get('nc3Alerts');
const ntfySettings = global.get('ntfySettings');
const SECURITY_MAX_AGE_MS = 45_000;
const distanceErrors = {
  HIGH_BEFORE_TRIGGER: 'ECHO đã ở mức cao trước khi kích đo',
  NO_RISE: 'Không nhận được xung ECHO',
  NO_FALL: 'Xung ECHO không kết thúc',
  OUT_OF_RANGE: 'Ngoài dải 2–400 cm',
  INVALID_READING: 'Số đo khoảng cách không hợp lệ'
};
const state = flow.get('classroom') || {
  online: false,
  securitySynced: false,
  events: [],
  sequence: 0,
  messages: {},
  pending: {},
  ntfyTopic: ntfySettings?.load() || ''
};

function snapshot() {
  const { ntfyTopic, ...publicState } = state;
  // USB previews never change MQTT state, history or command availability.
  const usb = flow.get('usbLight');
  const live = state.online && state.lightMeasurement && now - state.lightMeasurement.receivedAt < 15000;
  if (!live && usb && now - usb.receivedAt <= 3000) publicState.lightMeasurement = usb;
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
  if (!online) state.securitySynced = false;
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

function acceptSecurity() {
  const { armed, motion, buzzer, ready, receivedAt, bootId, seq, motionCount, missedMotionCount } = payload;
  const pending = state.pending.security;
  if (payload.commandId && (pending?.id !== payload.commandId || pending.deadline <= now || !state.online)) return;
  if (state.bootId && bootId && state.bootId !== bootId) return;
  if (!state.securitySynced && state.security && !payload.snapshot) return;

  const previous = state.security;
  const cursor = flow.get('classroomSecurityCursor');
  const sameBoot = cursor?.bootId === bootId;
  if (bootId) {
    if (sameBoot && (seq <= cursor.seq || motionCount < cursor.motionCount ||
        missedMotionCount < cursor.missedMotionCount)) return;
    if (cursor && !sameBoot && !payload.snapshot) return;

    const recovered = missedMotionCount - (sameBoot ? cursor.missedMotionCount : 0);
    const detected = sameBoot ? motionCount - cursor.motionCount - recovered : 0;
    if (recovered > 0) log('pir', 'PIR ghi nhận ' + recovered + ' lần chuyển động khi mất kết nối MQTT.');
    if (detected > 0) log('pir', detected === 1 ? 'PIR phát hiện chuyển động.' :
      'PIR phát hiện ' + detected + ' lần chuyển động.');
    flow.set('classroomSecurityCursor', { bootId, seq, motionCount, missedMotionCount });
  } else if (!payload.snapshot && armed && motion && !previous?.motion) {
    log('pir', 'PIR phát hiện chuyển động.');
  }

  if (state.securitySynced && !payload.snapshot) {
    if (armed !== (previous?.armed ?? false)) {
      log('pir', armed ? 'Đã bật giám sát ngoài giờ.' : 'Đã tắt giám sát ngoài giờ.');
    }
    if (buzzer !== (previous?.buzzer ?? false)) log('pir', buzzer ? 'Còi cảnh báo đã bật.' : 'Còi cảnh báo đã tắt.');
  }

  state.lastSeen = receivedAt;
  setAvailability(true);
  expireCommands();
  state.security = { armed, motion, buzzer, ready, receivedAt };
  state.securitySynced = true;
  if (payload.commandId) finish('security', payload, change => change.clear ? !buzzer : armed === change.armed);
}

function acceptReading() {
  if (state.deviceId && state.deviceId !== payload.deviceId) return;
  if (payload.retained) return;
  state.deviceId = payload.deviceId;
  if (payload.kind === 'availability') {
    if (payload.status === 'online') {
      if (state.bootId && state.bootId !== payload.bootId) {
        setAvailability(false);
        expireCommands();
      }
      state.bootId = payload.bootId;
      state.firmwareBuildTime = payload.buildTime;
      state.lastSeen = payload.receivedAt;
      setAvailability(true);
    } else if (!state.bootId || !payload.bootId || state.bootId === payload.bootId) {
      setAvailability(false);
    }
    expireCommands();
    return;
  }
  if (payload.kind === 'security') {
    acceptSecurity();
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
        state.lightMeasurement = { adc: payload.lightAdc, percent: payload.lightPercent,
          calibrated: payload.lightCalibrated, receivedAt };
      }
      if (payload.distanceCm !== undefined) {
        const previous = state.distanceMeasurement;
        const validAt = Number.isFinite(previous?.value) ? previous.receivedAt : previous?.lastValidAt;
        state.distanceMeasurement = {
          value: payload.distanceCm, receivedAt, lastValidAt: payload.distanceCm === null ? validAt : receivedAt,
          status: payload.distanceStatus, error: distanceErrors[payload.distanceStatus],
          echoUs: payload.distanceEchoUs, attempts: payload.distanceAttempts
        };
      }
      break;
    case 'control': {
      const { device, applied, on, color, brightness, open, angle } = payload;
      if (payload.snapshot && payload.commandId !== 'sync-' + device) break;
      if (!payload.snapshot && state.pending[device]?.id !== payload.commandId) break;
      if (device === 'led') {
        const confirmed = typeof on === 'boolean' && typeof color === 'string' && Number.isInteger(brightness);
        if (payload.snapshot) {
          if (applied && confirmed) state.led = { on, color, brightness, receivedAt };
        } else if (finish(device, payload, change => confirmed && on === change.on && (!on ||
            (color === change.color && brightness === change.brightness)))) {
          state.led = { on, color, brightness, receivedAt };
          log('control', on ? 'Đã bật đèn RGB.' : 'Đã tắt đèn RGB.');
        }
      } else {
        const confirmed = typeof open === 'boolean';
        if (payload.snapshot) {
          if (applied && confirmed) state.window = { open, angle, receivedAt };
        } else if (finish(device, payload, change => confirmed && open === change.open &&
            (angle === undefined || angle === change.angle))) {
          state.window = { open, angle, receivedAt };
          log('control', open ? 'ESP32 đã áp dụng lệnh mở cửa sổ.' : 'ESP32 đã áp dụng lệnh đóng cửa sổ.');
          notifyWindow(open);
        }
      }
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
  if (device === 'security' && (!state.securitySynced || now - state.security.receivedAt >= SECURITY_MAX_AGE_MS)) {
    report(device, 'Đang chờ ESP32 cập nhật trạng thái giám sát.');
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
      if (typeof payload.open === 'boolean') return sendCommand('window', { open: payload.open, angle: payload.open ? 50 : 0 });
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
} else if (msg.topic === 'light/usb') {
  flow.set('usbLight', payload);
} else if (msg.topic === 'nc1/status') {
  state.nc1 = payload;
} else if (msg.topic === 'classroom/action' && !msg._client) {
  command = handleAction();
} else {
  return null;
}
save();
return [snapshot(), command];
