// Run interactively on the machine; never pass passwords as command arguments.
const { MongoClient } = require('mongodb');
const { randomBytes, scrypt: scryptCallback } = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(scryptCallback);

async function secret(label) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Cần chạy trong terminal tương tác.');
  process.stdout.write(label);
  const input = process.stdin;
  input.setRawMode(true);
  input.resume();
  input.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let value = '';
    const finish = (error) => {
      input.removeListener('data', onData);
      input.setRawMode(false);
      input.pause();
      process.stdout.write('\n');
      if (error) reject(error); else resolve(value);
    };
    const onData = chunk => {
      for (const c of chunk) {
        if (c === '\u0003') return finish(new Error('Đã hủy.'));
        if (c === '\r' || c === '\n') return finish();
        if (c === '\u007f' || c === '\b') value = value.slice(0, -1);
        else if (c >= ' ') value += c;
      }
    };
    input.on('data', onData);
  });
}

async function passwordFor(username) {
  for (;;) {
    const p = await secret(`Mật khẩu mới cho ${username} (ít nhất 12 ký tự): `);
    const confirmation = await secret('Nhập lại mật khẩu: ');
    if (p.length >= 12 && p === confirmation) return p;
    console.log('Mật khẩu quá ngắn hoặc không khớp. Hãy nhập lại.');
  }
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$16384$8$1$${salt.toString('base64')}$${key.toString('base64')}`;
}

async function main() {
  console.log('Tạo hai tài khoản thử nghiệm: viewer_test (chỉ xem), operator_test (điều khiển).');
  console.log('Mật khẩu không hiện trên màn hình. Nhấn Ctrl+C để hủy.');
  const mongoPassword = await secret('Mật khẩu MongoDB của nodered_app: ');
  const viewerPassword = await passwordFor('viewer_test');
  const operatorPassword = await passwordFor('operator_test');
  const client = new MongoClient('mongodb+srv://cluster0.dcx1id2.mongodb.net/', {
    auth: { username: 'nodered_app', password: mongoPassword }, authSource: 'admin', serverSelectionTimeoutMS: 15000
  });
  try {
    await client.connect();
    const users = client.db('smart_classroom').collection('users');
    const names = ['viewer_test', 'operator_test'];
    if (await users.countDocuments({ username: { $in: names } })) {
      throw new Error('Một trong hai tên đã tồn tại; không ghi đè tài khoản cũ.');
    }
    const createdAt = new Date();
    const documents = [
      { username: names[0], passwordHash: await hashPassword(viewerPassword), role: 'viewer', enabled: true, createdAt },
      { username: names[1], passwordHash: await hashPassword(operatorPassword), role: 'operator', enabled: true, createdAt }
    ];
    const result = await users.insertMany(documents, { ordered: true });
    console.log(`Đã tạo ${result.insertedCount} tài khoản thử nghiệm.`);
  } finally {
    await client.close();
  }
}
main().catch(error => { console.error('Không hoàn tất:', error.message); process.exitCode = 1; });
