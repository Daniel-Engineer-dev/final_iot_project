const fs = require('node:fs');
const path = require('node:path');
const RED = require('node-red');

const root = path.resolve(__dirname, '..');
const userDir = path.join(root, '.runtime');
const flowFile = path.join(userDir, 'flows.json');
fs.mkdirSync(userDir, { recursive: true });
fs.writeFileSync(flowFile, JSON.stringify(require('./flows.cjs')(), null, 2) + '\n');

const port = Number(process.env.PORT || 1888);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT không hợp lệ');

const server = require('node:http').createServer();
const app = require('express')();
server.on('request', app);
RED.init(server, { userDir, flowFile, httpAdminRoot: '/editor', httpNodeRoot: '/', nodesDir: path.join(root, 'node_modules', '@flowfuse', 'node-red-dashboard') });
app.use('/editor', RED.httpAdmin);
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
