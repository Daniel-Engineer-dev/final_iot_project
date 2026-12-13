const { authenticate, verifyPassword } = require('./auth.cjs');

async function login() {
  if (!nc5.isSameOrigin(msg.req)) {
    return nc5.finish(msg, 403, { error: 'Yêu cầu không hợp lệ.' });
  }
  if (!nc5.allowLoginAttempt(msg.req)) {
    return nc5.finish(msg, 429, { error: 'Thử lại sau một phút.' });
  }
  const { username, password } = msg.payload ?? {};
  try {
    const users = await nc5.getUsers();
    const user = await authenticate(users, username, password);
    if (!user) {
      return nc5.finish(msg, 401, { error: 'Tên đăng nhập hoặc mật khẩu không đúng.' });
    }
    const cookie = nc5.begin(msg.req, user);
    return nc5.finish(msg, 200, { user }, cookie);
  } catch (error) {
    node.warn('NC5: tra cứu tài khoản thất bại (' + error.name + ')');
    return nc5.finish(msg, 503, { error: 'Chưa kết nối được cơ sở dữ liệu tài khoản.' });
  }
}

function session() {
  const user = nc5.userForRequest(msg.req);
  return nc5.finish(msg, user ? 200 : 401, { user });
}

function logout() {
  if (!nc5.isSameOrigin(msg.req)) {
    return nc5.finish(msg, 403, { error: 'Yêu cầu không hợp lệ.' });
  }
  const cookie = nc5.end(msg.req);
  return nc5.finish(msg, 200, { user: null }, cookie);
}

// Node-RED receives these bodies as editable JavaScript in On Message.
function body(fn) {
  const source = fn.toString();
  return source.slice(source.indexOf('{') + 1, source.lastIndexOf('}')).trimEnd()
    .split('\n').slice(1).map(line => line.slice(2)).join('\n');
}

const handlers = {
  login: [
    "const nc5 = global.get('nc5');",
    'const { scrypt, timingSafeEqual } = nc5;',
    "const ROLES = new Set(['viewer', 'operator']);",
    'const MAX_PASSWORD_BYTES = 1024;',
    '',
    verifyPassword.toString(),
    '',
    authenticate.toString(),
    '',
    body(login)
  ].join('\n'),
  session: "const nc5 = global.get('nc5');\n" + body(session),
  logout: "const nc5 = global.get('nc5');\n" + body(logout)
};

module.exports = function nc5Flow() {
  const z = '540ddd3c275105af';
  const nodes = [{ id: z, type: 'tab', label: 'NC5 · Đăng nhập và phân quyền', disabled: false, info: '' }];
  const routes = [
    ['login', 'post', 'Nhận yêu cầu đăng nhập', 'Xác thực và tạo phiên'],
    ['session', 'get', 'Nhận yêu cầu xem phiên', 'Đọc phiên hiện tại'],
    ['logout', 'post', 'Nhận yêu cầu đăng xuất', 'Hủy phiên đăng nhập']
  ];
  for (const [index, [operation, method, input, handler]] of routes.entries()) {
    const y = 100 + index * 80;
    nodes.push(
      { id: 'nc5_in_' + operation, type: 'http in', z, name: input,
        url: '/api/auth/' + operation, method, upload: false, x: 190, y, wires: [['nc5_' + operation]] },
      { id: 'nc5_' + operation, type: 'function', z, name: handler,
        func: handlers[operation],
        outputs: 1, x: 485, y, wires: [['nc5_response']] }
    );
  }
  nodes.push({ id: 'nc5_response', type: 'http response', z, name: 'Trả kết quả HTTP',
    statusCode: '', headers: {}, x: 775, y: 180, wires: [] });
  return nodes;
};
