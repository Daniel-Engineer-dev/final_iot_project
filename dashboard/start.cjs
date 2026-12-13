const fs = require('node:fs');
const path = require('node:path');
const RED = require('node-red');

const root = path.resolve(__dirname, '..');
const port = Number(process.env.PORT || 1888);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT không hợp lệ');
const originalDir = path.join(root, '.runtime');
const preview = process.env.NC5_PREVIEW === '1';
if (preview && port === 1888) throw new Error('Bản thử NC5 cần cổng riêng');
const userDir = preview ? path.join(originalDir, 'nc5-preview') :
  process.env.NC5_TEST_RUNTIME === '1' ? path.join(originalDir, 'nc5-test') : originalDir;
const flowFile = path.join(userDir, 'flows.json');
fs.mkdirSync(userDir, { recursive: true });
if (preview) {
  for (const name of ['.config.runtime.json', 'flows_cred.json']) {
    const target = path.join(userDir, name);
    const source = path.join(originalDir, name);
    if (!fs.existsSync(target) && fs.existsSync(source)) fs.copyFileSync(source, target);
  }
}
fs.writeFileSync(flowFile, JSON.stringify(require('./flows.cjs')(), null, 2) + '\n');

const server = require('node:http').createServer();
const app = require('express')();
const origin = 'http://127.0.0.1:' + port;
const sessions = require('./session.cjs')(origin);
async function getUsers() {
  const config = RED.nodes.getNode('ba1ac169b8e49935');
  if (!config?.db) throw new Error('Chưa có kết nối Atlas');
  return (await config.db()).collection('users');
}
app.use((req, res, next) => {
  if (req.headers.host !== '127.0.0.1:' + port) return res.sendStatus(421);
  next();
});
app.get('/login', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'login.html'));
});
app.use('/api/auth', require('express').json({ limit: '4kb' }));
app.use('/dashboard', sessions.dashboard);
server.on('request', app);
RED.init(server, { userDir, flowFile, httpAdminRoot: preview ? '/editor' : false, httpNodeRoot: '/',
  dashboard: { middleware: sessions.dashboard, ioMiddleware: sessions.ioMiddleware, maxHttpBufferSize: 16384 },
  functionGlobalContext: {
    nc5: { ...sessions, getUsers, ...require('./auth.cjs').cryptoForFunction }
  },
  nodesDir: [
  path.join(root, 'node_modules', '@flowfuse', 'node-red-dashboard'),
  path.join(root, 'node_modules', 'node-red-contrib-mongodb4')
] });
if (preview) app.use('/editor', RED.httpAdmin);
app.use('/', RED.httpNode);
server.on('error', error => {
  console.error(error.message);
  process.exit(1);
});

RED.start().then(() => {
  server.listen(port, '127.0.0.1', () => {
    console.log('Xem dashboard tại http://127.0.0.1:' + port + '/dashboard/');
  });
}).catch(error => {
  console.error(error);
  process.exit(1);
});
