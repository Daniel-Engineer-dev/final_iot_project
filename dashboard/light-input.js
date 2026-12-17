const adc = typeof msg.payload === 'string' && /^[0-9]{1,4}$/.test(msg.payload) ? Number(msg.payload) : NaN;
msg.payload = '';
if (!Number.isInteger(adc) || adc > 4095) {
  msg.statusCode = 400;
  return [null, msg];
}

const bright = Number(env.get('LIGHT_BRIGHT_ADC') || '4095');
const dark = Number(env.get('LIGHT_DARK_ADC') || '0');
if (bright === dark || ![bright, dark].every(n => Number.isInteger(n) && n >= 0 && n <= 4095)) {
  node.error('Invalid light calibration endpoints');
  msg.statusCode = 500;
  return [null, msg];
}
const level = Math.trunc(100 * (adc - dark) / (bright - dark));
const percent = Math.min(100, Math.max(0, level));
msg.statusCode = 204;
return [{ topic: 'light/usb', payload: { adc, percent, receivedAt: Date.now(), source: 'usb' } }, msg];
