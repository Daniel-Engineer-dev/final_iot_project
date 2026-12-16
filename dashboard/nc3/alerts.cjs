const fs = require('node:fs');
const path = require('node:path');

const isEmail = value => typeof value === 'string' && value.length <= 254 &&
  /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(value);
const isThreshold = value => Number.isFinite(value) && value >= 10 && value <= 60;

const RESET_MARGIN = 1;
const COOLDOWN_MS = 5 * 60 * 1000;

function createAlerts({ file, from, transport }) {
  let state = { address: '', threshold: 30, hot: false, attemptedAt: 0, events: [] };
  let testing = false;
  let automaticSend;
  let status = '';
  if (fs.existsSync(file)) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!isEmail(saved.address) || !isThreshold(saved.threshold) || typeof saved.hot !== 'boolean' ||
          !Array.isArray(saved.events)) throw new Error('invalid alert state');
      state = { ...state, ...saved };
    } catch {
      status = 'Không đọc được cấu hình cảnh báo. Hãy lưu lại địa chỉ và ngưỡng.';
    }
  }

  function save(next) {
    const temporary = `${file}.tmp`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temporary, JSON.stringify(next) + '\n', { mode: 0o600, flush: true });
    fs.renameSync(temporary, file);
    state = next;
  }

  function configure(input) {
    const address = typeof input.address === 'string' ? input.address.trim() : '';
    const { threshold } = input;
    if (!isEmail(address) || !isThreshold(threshold)) {
      status = 'Nhập địa chỉ email hợp lệ và ngưỡng từ 10 đến 60 °C.';
      return;
    }
    try {
      const sameSettings = state.threshold === threshold && state.address === address;
      save({ ...state, address, threshold, hot: sameSettings && state.hot,
        attemptedAt: sameSettings ? state.attemptedAt : 0 });
      status = 'Đã lưu địa chỉ và ngưỡng cảnh báo.';
    } catch {
      status = 'Không lưu được cấu hình cảnh báo trên máy.';
    }
  }

  async function send(address, subject, text, label) {
    let outcome;
    let accepted = false;
    try {
      const result = await transport.sendMail({ from, to: address, subject, text });
      accepted = Boolean(result.accepted?.length);
      outcome = accepted ? 'SMTP đã nhận ' + label : 'SMTP từ chối ' + label;
    } catch {
      outcome = 'Không gửi được ' + label + '. Kiểm tra cấu hình SMTP.';
    }
    status = outcome;
    try {
      save({ ...state, events: [{ time: Date.now(), text: outcome }, ...state.events].slice(0, 20) });
    } catch {
      status += ' Không lưu được nhật ký.';
    }
    return accepted;
  }

  async function observe(sample) {
    const { temperature, receivedAt } = sample;
    const age = Date.now() - receivedAt;
    if (!Number.isFinite(temperature) || !Number.isFinite(receivedAt) ||
        age < 0 || age >= 15000 || !state.address) return;

    const { address, threshold } = state;
    if (automaticSend) {
      if (temperature <= threshold - RESET_MARGIN) automaticSend.cooled = true;
      return;
    }
    if (state.hot) {
      if (temperature > threshold - RESET_MARGIN) return;
      try {
        save({ ...state, hot: false });
      } catch {
        status = 'Không lưu được trạng thái đợt cảnh báo.';
      }
      return;
    }
    const attempt = Date.now();
    if (temperature <= threshold || !transport || attempt - state.attemptedAt < COOLDOWN_MS) return;
    automaticSend = { cooled: false };
    try {
      save({ ...state, attemptedAt: attempt });
      const time = new Date(receivedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
      const text = 'Nhiệt độ phòng là ' + temperature.toLocaleString('vi-VN') + ' °C, vượt ngưỡng ' +
        threshold.toLocaleString('vi-VN') + ' °C.\nThời điểm đo: ' + time + '.';
      const accepted = await send(address, '[Phòng học] Nhiệt độ vượt ngưỡng', text, 'email cảnh báo');
      if (accepted && state.attemptedAt === attempt && !automaticSend.cooled) save({ ...state, hot: true });
    } catch {
      status = 'Không lưu được trạng thái đợt cảnh báo.';
    } finally {
      automaticSend = undefined;
    }
  }

  async function test() {
    if (!state.address || !transport) {
      status = !state.address ? 'Hãy lưu địa chỉ nhận email trước.' : 'Chưa cấu hình Gmail SMTP.';
      return;
    }
    if (testing) return;
    testing = true;
    status = 'Đang gửi email kiểm tra…';
    try {
      await send(state.address, '[Phòng học] Kiểm tra cảnh báo email',
        'Đây là email kiểm tra cấu hình cảnh báo nhiệt độ của phòng học.', 'email kiểm tra');
    } finally {
      testing = false;
    }
  }

  function snapshot() {
    const { address, threshold, events } = state;
    return { address, threshold, events, configured: Boolean(transport), testing, status };
  }

  return { configure, observe, test, snapshot };
}

module.exports = { createAlerts, isEmail };
