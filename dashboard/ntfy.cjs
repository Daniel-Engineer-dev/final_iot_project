const fs = require('node:fs');
const path = require('node:path');

const validChannel = channel => typeof channel === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(channel);

function createNtfy({ file, token }) {
  return {
    load() {
      if (!fs.existsSync(file)) return '';
      const channel = fs.readFileSync(file, 'utf8').trim();
      return validChannel(channel) ? channel : '';
    },
    save(channel) {
      if (channel !== '' && !validChannel(channel)) throw new Error('Kênh ntfy không hợp lệ.');
      const temporary = file + '.tmp';
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(temporary, channel + '\n', { mode: 0o600, flush: true });
      fs.renameSync(temporary, file);
    },
    async notify(channel, open) {
      if (!validChannel(channel) || typeof open !== 'boolean') throw new Error('Thông báo ntfy không hợp lệ.');
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      const response = await fetch('https://ntfy.sh/', {
        method: 'POST', headers, redirect: 'error',
        body: JSON.stringify({
          topic: channel,
          title: 'Phòng học thông minh',
          message: open ? 'ESP32 đã xác nhận lệnh mở cửa sổ.' : 'ESP32 đã xác nhận lệnh đóng cửa sổ.'
        }),
        signal: AbortSignal.timeout(7000)
      });
      if (!response.ok) throw new Error('ntfy trả về HTTP ' + response.status);
    }
  };
}

module.exports = { createNtfy };
