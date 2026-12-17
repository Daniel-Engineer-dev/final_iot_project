const fs = require('node:fs');
const path = require('node:path');
const { isIPv4 } = require('node:net');
const RED = require('node-red');
const bcrypt = require('bcryptjs');
const nodemailer = require('nodemailer');
const { createArchive } = require('./nc1/archive.cjs');
const { normalize } = require('./nc1/records.cjs');
const { createAlerts, isEmail } = require('./nc3/alerts.cjs');
const { createAuth } = require('./auth/service.cjs');
const { mountChat } = require('./chat/service.cjs');
const { createNtfy } = require('./ntfy.cjs');

const root = path.resolve(__dirname, '..');
for (const file of ['.env', '.env.nc1', '.env.nc3']) {
  const environment = path.join(root, file);
  if (fs.existsSync(environment)) process.loadEnvFile(environment);
}

const userDir = path.resolve(root, process.env.CLASSROOM_RUNTIME || '.runtime/classroom');
const flowFile = path.join(userDir, 'flows.json');
const database = process.env.NC1_MONGODB_DB || 'smart_classroom';
const nc1Archive = createArchive({
  uri: process.env.NC1_MONGODB_URI,
  database,
  directory: path.join(userDir, 'nc1-outbox')
});

const smtpUser = process.env.NC3_GMAIL_USER?.trim();
const smtpPassword = process.env.NC3_GMAIL_APP_PASSWORD?.replace(/\s+/g, '');
const smtp = isEmail(smtpUser) && /^[a-z]{16}$/i.test(smtpPassword || '') ? nodemailer.createTransport({
  host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: smtpUser, pass: smtpPassword },
  connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 12000
}) : null;
const nc3Alerts = createAlerts({ file: path.join(userDir, 'nc3-alerts.json'), from: smtpUser, transport: smtp });
const ntfy = createNtfy({ file: path.join(userDir, 'ntfy-topic.txt'), token: process.env.NTFY_TOKEN });
const auth = createAuth({
  uri: process.env.NC5_LOCAL_ACCOUNTS === '1' ? undefined :
    process.env.NC5_MONGODB_URI || process.env.NC1_MONGODB_URI,
  database: process.env.NC5_MONGODB_DB || database,
  directory: userDir,
  operatorUsername: process.env.NC5_OPERATOR_USER,
  operatorPassword: process.env.NC5_OPERATOR_PASSWORD
});

fs.mkdirSync(userDir, { recursive: true });
fs.writeFileSync(flowFile, JSON.stringify(require('./flows.cjs')(), null, 2) + '\n');

const port = Number(process.env.PORT || 1888);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT không hợp lệ');
const host = process.env.CLASSROOM_HOST || '127.0.0.1';
if (!isIPv4(host) || host === '0.0.0.0') throw new Error('CLASSROOM_HOST phải là IPv4 của máy đang chạy.');
const adminUser = process.env.NODE_RED_ADMIN_USER || 'editor';
const adminPassword = process.env.NODE_RED_ADMIN_PASSWORD;
const editorAvailable = typeof adminPassword === 'string' && adminPassword.length >= 12;

const express = require('express');
const server = require('node:http').createServer();
const app = express();
app.set('trust proxy', 'loopback');
app.disable('x-powered-by');
server.on('request', app);

auth.mount(app);
// Reject remote and non-text uploads before Node-RED's HTTP body parsers run.
app.post('/sensing/light', (req, res, next) => {
  if (req.socket.remoteAddress !== '127.0.0.1' || req.headers['x-forwarded-for'] || req.headers.origin ||
      !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host)) return res.sendStatus(403);
  if (!req.is('text/plain') || req.headers['x-light-source'] !== 'usb') return res.sendStatus(400);
  next();
});
app.use('/api/nc2/history', auth.requireUser);
mountChat(app, {
  auth, getState: () => RED.nodes.getNode('sim')?.context().flow.get('classroom'),
  archive: nc1Archive, apiKey: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL
});
const actions = new Set(['led', 'window', 'arm', 'clearMotion', 'ntfy', 'email', 'testEmail']);
app.get('/api/classroom/settings', auth.requireOperator, (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ ntfyTopic: ntfy.load(), emailAddress: nc3Alerts.snapshot().address });
});
app.post('/api/classroom/action', auth.requireOperator, auth.requireCsrf, express.json({ limit: '4kb' }), (req, res) => {
  if (!actions.has(req.body?.action)) return res.status(400).json({ error: 'Lệnh không hợp lệ.' });
  const controller = RED.nodes.getNode('sim');
  if (!controller) return res.status(503).json({ error: 'Node-RED đang khởi tạo.' });
  controller.receive({ topic: 'classroom/action', payload: req.body });
  return res.status(202).json({ accepted: true });
});

RED.init(server, { userDir, flowFile, httpAdminRoot: '/editor', httpNodeRoot: '/',
  nodesDir: path.join(root, 'node_modules', '@flowfuse', 'node-red-dashboard'),
  adminAuth: editorAvailable ? {
    type: 'credentials',
    users: [{ username: adminUser, password: bcrypt.hashSync(adminPassword, 12), permissions: '*' }]
  } : undefined,
  dashboard: { middleware: auth.dashboardMiddleware, ioMiddleware: auth.ioMiddleware, maxHttpBufferSize: 16384 },
  functionGlobalContext: {
    nc1Normalize: normalize, nc1Archive, nc2History: nc1Archive.history, nc3Alerts,
    ntfyNotify: ntfy.notify, ntfySettings: ntfy, classroomAuth: auth
  }
});
app.use('/editor', (req, res, next) => {
  const local = req.socket.remoteAddress === host || req.socket.remoteAddress === '127.0.0.1';
  if (!editorAvailable || !local || req.headers['x-forwarded-for']) return res.sendStatus(404);
  next();
}, RED.httpAdmin);
app.use('/', RED.httpNode);
server.on('error', error => {
  console.error(error.message);
  process.exit(1);
});

RED.start().then(() => {
  server.listen(port, host, () => {
    console.log('Xem dashboard tại http://' + host + ':' + port + '/dashboard/');
  });
}).catch(error => {
  console.error(error);
  process.exit(1);
});
