const { randomBytes } = require('node:crypto');

const lifetime = 2 * 60 * 60 * 1000;
const cookie = 'nc5_session';
const actions = {
  widget_control: ['led', 'window', 'timeout', 'ntfy'],
  widget_security: ['arm', 'motion', 'clearMotion', 'connection'],
  widget_history: ['email', 'testEmail'],
  widget_chat: ['chat']
};

module.exports = function createSessions(origin) {
  const sessions = new Map();
  const sockets = new Map();
  const attempts = new Map();
  const headers = { 'Cache-Control': 'no-store' };

  function fromRequest(req) {
    const token = req.headers.cookie?.match(/(?:^|; *)nc5_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    const session = sessions.get(token);
    return session?.expires > Date.now() ? session : undefined;
  }

  function revoke(session) {
    if (!session) return;
    sessions.delete(session.token);
    clearTimeout(session.timer);
    for (const socket of session.sockets) socket.disconnect(true);
  }

  function finish(msg, statusCode, payload, setCookie) {
    delete msg.req.body;
    msg.payload = payload;
    msg.statusCode = statusCode;
    msg.headers = setCookie ? { ...headers, 'Set-Cookie': setCookie } : headers;
    return msg;
  }

  function cookieValue(token, age) {
    const secure = origin.startsWith('https:') ? '; Secure' : '';
    return cookie + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age + secure;
  }

  function allowLoginAttempt(req) {
    const ip = req.socket.remoteAddress;
    const now = Date.now();
    const record = attempts.get(ip);
    const bucket = record?.until > now ? record : { until: now + 60000, count: 0 };
    attempts.set(ip, bucket);
    return ++bucket.count <= 12;
  }

  function begin(req, user) {
    revoke(fromRequest(req));
    const token = randomBytes(32).toString('hex');
    const session = { token, user, expires: Date.now() + lifetime, sockets: new Set() };
    session.timer = setTimeout(() => revoke(session), lifetime).unref();
    sessions.set(token, session);
    return cookieValue(token, lifetime / 1000);
  }

  function end(req) {
    revoke(fromRequest(req));
    return cookieValue('', 0);
  }

  function ioMiddleware(socket, next) {
    const session = fromRequest(socket.request);
    const requestOrigin = socket.request.headers.origin;
    if (!session || (requestOrigin && requestOrigin !== origin)) return next(new Error('Cần đăng nhập'));
    session.sockets.add(socket);
    sockets.set(socket.id, session);
    socket.once('disconnect', () => {
      sockets.delete(socket.id);
      session.sockets.delete(socket);
    });
    socket.use((packet, proceed) => {
      const [event, widget, message] = packet;
      if (!fromRequest(socket.request)) return socket.disconnect(true);
      if (event === 'widget-load') return proceed();
      if (event !== 'widget-send' || sockets.get(socket.id) !== session) return;
      if (!message?.payload || !Object.hasOwn(actions, widget) || !actions[widget].includes(message.payload.action)) return;
      packet[2] = { payload: message.payload };
      proceed();
    });
    next();
  }

  function roleForSocket(socketId) {
    const session = sockets.get(socketId);
    if (session?.expires > Date.now() && sessions.get(session.token) === session) return session.user.role;
  }

  function dashboard(req, res, next) {
    res.setHeader('Cache-Control', 'no-store');
    if (!fromRequest(req)) return res.redirect('/login');
    next();
  }

  return {
    ioMiddleware, dashboard, finish, begin, end, allowLoginAttempt, roleForSocket,
    isSameOrigin: req => req.headers.origin === origin,
    userForRequest: req => fromRequest(req)?.user ?? null
  };
};
