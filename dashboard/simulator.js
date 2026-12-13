const at = Date.now();
const makeReading = (step, time) => ({
  time,
  temperature: Number((26.4 + Math.sin(step / 3) * 1.4).toFixed(1)),
  humidity: Math.round(63 + Math.cos(step / 4) * 6),
  light: null,
  distance: Math.round(48 + Math.cos(step / 3) * 15)
});
let state = flow.get('preview');
if (!state) {
  const history = Array.from({ length: 24 }, (_, i) => makeReading(i, at - (23-i)*60000));
  state = {
    step: 24, history, readings: history.at(-1), online: true,
    led: { on: false, color: '#23c6a6', brightness: 60 }, window: { open: false },
    pending: {}, sequence: 0, timeoutNext: false, messages: {}, armed: false,
    motion: false, buzzer: false, threshold: 30, wasHot: false, emailAddress: '',
    ntfyTopic: '', events: [], role: 'operator'
  };
}

const action = msg.topic === 'light' && Number.isInteger(msg.payload) ? 'light' :
  msg.topic === 'tick' ? 'tick' : msg.payload?.action;
const payload = msg.payload || {};
const names = { guest: 'Khách', viewer: 'Chỉ xem', operator: 'Điều khiển' };
const asMessage = () => ({ topic: 'preview', payload: state });
const save = () => flow.set('preview', state);
const report = (area, text) => { state.messages[area] = text; };
const log = (kind, text) => {
  state.events.unshift({ id: ++state.sequence, time: Date.now(), kind, text });
  state.events.splice(40);
};
function emailCheck() {
  const hot = state.readings.temperature >= state.threshold;
  if (hot && !state.wasHot && state.emailAddress) {
    log('Email', 'Giả lập gửi cảnh báo nhiệt độ tới ' + state.emailAddress);
  }
  state.wasHot = hot;
}
function control(device, change) {
  if (state.pending[device]) return report(device, 'Đang chờ lệnh trước hoàn thành.');
  if (!state.online) return report(device, 'ESP32 đang ngoại tuyến.');
  const commandId = 'demo-' + ++state.sequence;
  const timeOut = state.timeoutNext;
  state.timeoutNext = false;
  state.pending[device] = commandId;
  report(device, commandId + ' · Đang chờ phản hồi');
  save();
  setTimeout(() => {
    state = flow.get('preview');
    if (!state || state.pending[device] !== commandId) return;
    delete state.pending[device];
    if (timeOut || !state.online) {
      report(device, commandId + ' · Hết thời gian chờ');
    } else if (state.role !== 'operator') {
      report(device, commandId + ' · Phiên xem trước đã đổi quyền');
    } else {
      Object.assign(state[device], change);
      report(device, commandId + ' · ESP32 giả lập đã áp dụng');
      if (device === 'window' && state.ntfyTopic) {
        log('ntfy', 'Giả lập thông báo cửa sổ ' + (change.open ? 'mở' : 'đóng') + ' · ' + commandId);
      }
    }
    save();
    node.send(asMessage());
  }, timeOut ? 2200 : 550);
}

if (action === 'light') {
  if (!Number.isInteger(msg.payload) || msg.payload < 0 || msg.payload > 4095) return null;
  const bright = Number(env.get('LIGHT_BRIGHT_ADC') || '0');
  const dark = Number(env.get('LIGHT_DARK_ADC') || '4095');
  if (bright === dark || ![bright, dark].every(n => Number.isInteger(n) && n >= 0 && n <= 4095)) {
    node.error('Invalid light calibration endpoints');
    return null;
  }
  const percent = Math.round(100 * (msg.payload - dark) / (bright - dark));
  state.light = { raw: msg.payload, time: at };
  state.readings = { ...state.readings, light: Math.min(100, Math.max(0, percent)) };
} else if (action === 'tick') {
  if (state.light && at - state.light.time > 3000) {
    state.light = null;
    state.readings = { ...state.readings, light: null };
  }
  if (state.online) {
    state.readings = { ...makeReading(state.step++, at), light: state.light ? state.readings.light : null };
    state.history.push(state.readings);
    state.history.splice(60);
    emailCheck();
  }
} else if (action === 'role' && Object.hasOwn(names, payload.role)) {
  state.role = payload.role;
  report('account', 'Vai trò xem trước: ' + names[state.role]);
} else if (action === 'chat' && state.role !== 'guest') {
  const question = String(payload.question ?? '').trim().slice(0, 240);
  const q = question.toLocaleLowerCase('vi');
  if (question) {
    const { temperature, humidity, light, distance } = state.readings;
    const readings = 'Nhiệt độ ' + temperature + ' °C, độ ẩm ' + humidity + '%, ánh sáng ' + (light == null ? 'chưa có dữ liệu' : light + '%') + ' và khoảng cách ' + distance + ' cm.';
    const result = /cửa|đèn|thiết bị|servo/.test(q) ?
      'Cửa sổ ' + (state.window.open ? 'đang mở' : 'đang đóng') + ', LED ' + (state.led.on ? 'đang bật' : 'đang tắt') + '.' : readings;
    state.answer = { question, response: (state.online ? '' : 'ESP32 ngoại tuyến. Số đo có thể đã cũ. ') + result };
  }
} else if (state.role === 'operator') {
  switch (action) {
    case 'led': {
      const { color, brightness, on } = payload;
      if (/^#[0-9a-f]{6}$/i.test(color) && Number.isInteger(brightness) && brightness >= 0 && brightness <= 100 && typeof on === 'boolean') {
        control('led', { color, brightness, on });
      }
      break;
    }
    case 'window':
      if (typeof payload.open === 'boolean') control('window', { open: payload.open });
      break;
    case 'timeout':
      state.timeoutNext = !state.timeoutNext;
      break;
    case 'connection':
      state.online = !state.online;
      if (!state.online) { state.motion = false; state.buzzer = false; }
      log('Thiết bị', 'ESP32 ' + (state.online ? 'trực tuyến' : 'ngoại tuyến'));
      break;
    case 'arm':
      if (!state.online) { report('security', 'ESP32 đang ngoại tuyến.'); break; }
      state.armed = !state.armed;
      if (!state.armed) { state.motion = false; state.buzzer = false; }
      log('PIR', state.armed ? 'Bật chế độ giám sát' : 'Tắt chế độ giám sát');
      report('security', state.armed ? 'Đang giám sát' : 'Đã tắt giám sát');
      break;
    case 'motion':
      if (!state.online || !state.armed) { report('security', 'Cần bật giám sát và kết nối ESP32 trước.'); break; }
      state.motion = true;
      state.buzzer = true;
      log('PIR', 'Phát hiện chuyển động · Còi đang bật');
      report('security', 'Đã ghi nhận chuyển động.');
      break;
    case 'clearMotion':
      state.motion = false;
      state.buzzer = false;
      report('security', 'Đã xóa trạng thái chuyển động và tắt còi.');
      break;
    case 'email': {
      const addr = String(payload.address ?? '').trim();
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr) && Number.isFinite(payload.threshold) &&
        payload.threshold >= 10 && payload.threshold <= 60) {
        state.threshold = payload.threshold;
        state.emailAddress = addr;
        state.wasHot = false;
        emailCheck();
        report('email', 'Đã lưu cấu hình email giả lập.');
      } else report('email', 'Nhập email hợp lệ và ngưỡng 10–60 °C.');
      break;
    }
    case 'testEmail':
      if (state.emailAddress) log('Email', 'Giả lập email kiểm thử tới ' + state.emailAddress);
      report('email', state.emailAddress ? 'Đã ghi nhật ký email thử.' : 'Hãy lưu địa chỉ email trước.');
      break;
    case 'ntfy': {
      const topic = String(payload.channel ?? '').trim();
      if (/^[a-z0-9_-]{3,64}$/i.test(topic)) {
        state.ntfyTopic = topic;
        report('ntfy', 'Đã lưu kênh giả lập. Hãy thử mở hoặc đóng cửa sổ.');
      } else report('ntfy', 'Nhập 3–64 ký tự gồm chữ, số, dấu gạch hoặc gạch dưới.');
      break;
    }
  }
}
if (!action) return null;
save();
return asMessage();
