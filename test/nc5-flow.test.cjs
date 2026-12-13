const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes, scryptSync } = require('node:crypto');
const { io } = require('socket.io-client');

test('NC5 HTTP, sessions and actual Node-RED command flow', { timeout: 30000 }, async t => {
  const port = 18993;
  const base = 'http://127.0.0.1:' + port;
  const password = randomBytes(20).toString('hex');
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, 64);
  const hash = ['scrypt', 16384, 8, 1, salt.toString('base64'), key.toString('base64')].join('$');
  const accounts = ['viewer', 'operator'].map(role => ({
    _id: role, username: role + '_test', role, enabled: true, passwordHash: hash
  }));
  const fixture = `
    const { MongoClient } = require('mongodb');
    const accounts = ${JSON.stringify(accounts)};
    MongoClient.prototype.db = () => ({
      collection: () => ({ findOne: async ({ username }) => accounts.find(user => user.username === username) })
    });
    require('./dashboard/start.cjs');
  `;
  const child = spawn(process.execPath, ['-e', fixture], {
    env: { ...process.env, PORT: String(port), NC5_PREVIEW: '0', NC5_TEST_RUNTIME: '1' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  t.after(() => child.kill());
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  for (let i = 0; i < 60 && !logs.includes('Started flows') && child.exitCode === null; i++) await wait(100);
  assert.match(logs, /Started flows/);
  const request = (path, options = {}) => fetch(base + path, { redirect: 'manual', ...options });
  const post = (path, payload, cookie) => request(path, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json', ...(cookie && { cookie }) },
    body: JSON.stringify(payload)
  });
  const login = (username, pw) => post('/api/auth/login', { username, password: pw });
  assert.equal((await request('/dashboard/tai-khoan')).status, 302);
  assert.equal((await request('/editor/flows')).status, 404);
  assert.equal((await login('viewer_test', 'wrong')).status, 401);
  async function session(username) {
    const response = await login(username, password);
    assert.equal(response.status, 200);
    const json = await response.json();
    assert.deepEqual(Object.keys(json.user).sort(), ['id', 'role', 'username']);
    assert.equal(json.user.username, username);
    const setCookie = response.headers.get('set-cookie');
    assert.match(setCookie, /HttpOnly; SameSite=Strict/);
    return setCookie.split(';')[0];
  }
  const viewer = await session('viewer_test');
  const operator = await session('operator_test');
  assert.notEqual(viewer, operator);
  function socket(cookie) {
    const client = io(base, {
      path: '/dashboard/socket.io', reconnection: false, extraHeaders: { origin: base, ...(cookie && { cookie }) },
      timeout: 3500
    });
    t.after(() => client.close());
    return client;
  }
  const connect = client => new Promise((resolve, reject) => {
    client.once('connect', resolve);
    client.once('connect_error', reject);
  });
  await assert.rejects(connect(socket()), /Cần đăng nhập/);
  const clients = [socket(viewer), socket(operator)];
  await Promise.all(clients.map(connect));
  const [viewerSocket, operatorSocket] = clients;
  async function windowState() {
    const response = await request('/dashboard/_debug/datastore/widget_control', { headers: { cookie: viewer } });
    assert.equal(response.status, 200);
    const body = await response.text();
    return body ? JSON.parse(body).payload?.window?.open : undefined;
  }
  for (let i = 0; i < 40 && await windowState() === undefined; i++) await wait(100);
  assert.equal(await windowState(), false);
  viewerSocket.emit('widget-send', 'widget_control', { payload: { action: 'window', open: true } });
  await wait(900);
  assert.equal(await windowState(), false);
  operatorSocket.emit('widget-send', 'widget_control', { payload: { action: 'window', open: true } });
  for (let i = 0; i < 25 && !await windowState(); i++) await wait(100);
  assert.equal(await windowState(), true);
  const disconnected = new Promise(resolve => viewerSocket.once('disconnect', resolve));
  assert.equal((await post('/api/auth/logout', {}, viewer)).status, 200);
  await disconnected;
  assert.equal((await request('/api/auth/session', { headers: { cookie: viewer } })).status, 401);
  assert.equal((await request('/api/auth/session', { headers: { cookie: operator } })).status, 200);
});
