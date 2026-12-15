import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, isIPv4 } from 'node:net';
import { fileURLToPath } from 'node:url';
import { Aedes } from 'aedes';
import records from '../dashboard/nc1/records.cjs';

const loopback = '127.0.0.1';
const environment = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(environment)) process.loadEnvFile(environment);
const lanIp = process.env.CB1_MQTT_LAN_IP;
const port = Number(process.env.MQTT_PORT || 1883);
const { DEVICE_TOPICS, AVAILABILITY_TOPIC } = records;
const commandTopics = ['classroom/control/cmd', 'classroom/security/cmd'];
const isLocal = client => client?.conn?.remoteAddress === loopback;
let lanPassword;

if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('MQTT_PORT không hợp lệ');
if (lanIp) {
  if (!isIPv4(lanIp) || lanIp === '0.0.0.0' || lanIp.startsWith('127.')) {
    throw new Error('CB1_MQTT_LAN_IP phải là địa chỉ IPv4 Wi-Fi của máy chạy broker.');
  }
  const runtime = new URL('../.runtime/', import.meta.url);
  const passwordFile = new URL('cb1-mqtt-password.txt', runtime);
  mkdirSync(runtime, { recursive: true });
  try {
    writeFileSync(passwordFile, randomBytes(18).toString('hex') + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  lanPassword = readFileSync(passwordFile, 'utf8').trim();
  if (!lanPassword) throw new Error('Mật khẩu MQTT trong .runtime/cb1-mqtt-password.txt đang trống.');
}

const broker = await Aedes.createBroker({
  authenticate(client, username, password, callback) {
    const deviceAllowed = lanIp && username === 'cb1-device' && password?.toString() === lanPassword;
    callback(null, isLocal(client) || Boolean(deviceAllowed));
  },
  authorizePublish(client, packet, callback) {
    const allowedDevicePacket = DEVICE_TOPICS.includes(packet.topic)
      && (!packet.retain || packet.topic === AVAILABILITY_TOPIC);
    const allowedCommand = isLocal(client) && commandTopics.includes(packet.topic) && !packet.retain;
    if (allowedDevicePacket || allowedCommand) return callback(null);
    callback(new Error('Không được phép gửi bản tin tới topic MQTT này.'));
  },
  authorizeSubscribe(client, subscription, callback) {
    callback(null, isLocal(client) || commandTopics.includes(subscription.topic) ? subscription : null);
  }
});

for (const address of [loopback, ...(lanIp ? [lanIp] : [])]) {
  const server = createServer(broker.handle);
  server.on('error', error => {
    console.error(`Không mở được MQTT tại ${address}:${port}. ${error.message}`);
    process.exit(1);
  });
  server.listen(port, address, () => console.log(`MQTT phòng học đang nghe tại ${address}:${port}`));
}
