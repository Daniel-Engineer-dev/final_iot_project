const valid = msg.req.headers['x-light-source'] === 'usb' &&
  typeof msg.payload === 'string' && /^[0-9]{1,4}$/.test(msg.payload) && Number(msg.payload) <= 4095;
const sample = valid ? { topic: 'light', payload: Number(msg.payload) } : null;
msg.statusCode = valid ? 204 : 400;
msg.payload = '';
return [sample, msg];
