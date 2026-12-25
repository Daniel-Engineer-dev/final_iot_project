import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { createServer, connect, isIPv4 } from 'node:net';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import records from '../dashboard/nc1/records.cjs';

const loopback = '127.0.0.1';
const environment = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(environment)) process.loadEnvFile(environment);
const lanIp = process.env.CB1_MQTT_LAN_IP?.trim();
const port = Number(process.env.MQTT_PORT || 1883);
const root = fileURLToPath(new URL('..', import.meta.url));
const runtime = resolve(root, process.env.MQTT_RUNTIME || '.runtime');
const { DEVICE_TOPICS } = records;
const commandTopics = ['classroom/control/cmd', 'classroom/security/cmd'];
const deviceUser = 'cb1-device';

function devicePassword() {
  const file = join(runtime, 'cb1-mqtt-password.txt');
  try {
    writeFileSync(file, randomBytes(18).toString('hex') + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const value = readFileSync(file, 'utf8').trim();
  if (!value || /[\r\n\0]/.test(value)) throw new Error('Mật khẩu MQTT thiết bị không hợp lệ.');
  return value;
}

// Windows có thể dùng bản Mosquitto cài trong Ubuntu WSL.
const linuxDir = process.platform === 'win32' && process.env.MQTT_WSL_DIR;
function executable(name) {
  if (!linuxDir) return [name];
  return ['wsl.exe', '-d', 'Ubuntu', '--exec', 'env',
    'LD_LIBRARY_PATH=' + linuxDir + '/lib/x86_64-linux-gnu', linuxDir + '/' + name];
}

function executables() {
  if (linuxDir) return {broker:'sbin/mosquitto', passwd:'bin/mosquitto_passwd'};
  const windows = process.platform === 'win32';
  const installed = windows && process.env.ProgramFiles && join(process.env.ProgramFiles, 'mosquitto', 'mosquitto.exe');
  const broker = process.env.MOSQUITTO_BIN || (installed && existsSync(installed) ? installed : 'mosquitto');
  const passwdName = windows ? 'mosquitto_passwd.exe' : 'mosquitto_passwd';
  const passwd = process.env.MOSQUITTO_PASSWD_BIN || (isAbsolute(broker) ? join(dirname(broker), passwdName) : passwdName);
  return { broker, passwd };
}

function writeConfig(cwd, passwd) {
  const conf = ['per_listener_settings true', 'persistence false', 'max_packet_size 8192',
    `listener ${port} ${loopback}`, 'allow_anonymous true'];
  if (lanIp) {
    const passwordFile = join(cwd, 'passwd');
    // Convert in place so the device password does not appear in process arguments or logs.
    writeFileSync(passwordFile, `${deviceUser}:${devicePassword()}\n`, { mode: 0o600 });
    const [program, ...args] = executable(passwd);
    const result = spawnSync(program, [...args, '-U', 'passwd'], { cwd, windowsHide: true, timeout: 10000 });
    if (result.error || result.status !== 0) {
      throw new Error('Không tạo được tệp xác thực. Kiểm tra cài đặt mosquitto_passwd.');
    }
    const acl = [`user ${deviceUser}`, ...DEVICE_TOPICS.map(topic => `topic write ${topic}`),
      ...commandTopics.map(topic => `topic read ${topic}`)];
    writeFileSync(join(cwd, 'device.acl'), acl.join('\n') + '\n', { mode: 0o600 });
    const listener = linuxDir ? `listener ${port + 1} ${loopback}` : `listener ${port} ${lanIp}`;
    conf.push(listener, 'allow_anonymous false', 'password_file passwd', 'acl_file device.acl');
  }
  writeFileSync(join(cwd, 'mosquitto.conf'), conf.join('\n') + '\n', { mode: 0o600 });
}

if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('MQTT_PORT không hợp lệ.');
if (lanIp && (!isIPv4(lanIp) || lanIp === '0.0.0.0' || lanIp.startsWith('127.'))) {
  throw new Error('CB1_MQTT_LAN_IP phải là địa chỉ IPv4 Wi-Fi của máy chạy broker.');
}

if (lanIp && !Object.values(networkInterfaces()).flat().some(card => card.address === lanIp)) {
  throw new Error('Chưa có IP ' + lanIp + '. Bật hotspot hoặc sửa CB1_MQTT_LAN_IP trong .env.');
}

mkdirSync(runtime, { recursive: true });
const session = mkdtempSync(join(runtime, 'mosquitto-session-'));
process.once('exit', () => rmSync(session, { recursive: true, force: true }));
const { broker, passwd } = executables();
try {
  writeConfig(session, passwd);
  const [program, ...args] = executable(broker);
  const child = spawn(program, [...args, '-c', 'mosquitto.conf'], { cwd: session, stdio: 'inherit', windowsHide: true });
  // Chỉ chuyển kết nối từ ESP32 đến cổng có xác thực của broker.
  if (linuxDir && lanIp) {
    const bridge = createServer(device => {
      const target = connect(port + 1, loopback);
      device.on('error', () => target.destroy());
      target.on('error', () => device.destroy());
      device.pipe(target).pipe(device);
    });
    bridge.on('error', error => {
      console.error('Kiểm tra IP hotspot và cổng MQTT:', error.message);
      child.kill();
      process.exitCode = 1;
    });
    bridge.listen(port, lanIp);
    child.once('exit', () => bridge.close());
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill());
  const [code, signal] = await new Promise((done, reject) => {
    child.once('error', reject);
    child.once('exit', (status, reason) => done([status, reason]));
  });
  process.exitCode ??= code ?? (signal === 'SIGTERM' ? 0 : 1);
} catch (error) {
  console.error(error.code === 'ENOENT'
    ? 'Không tìm thấy Eclipse Mosquitto. Cài Mosquitto hoặc điền MOSQUITTO_BIN trong .env.'
    : error.message);
  process.exitCode = 1;
}
